"""部位大小與期望值：手算對照、成本要扣、異常價格不算、金額不送到伺服器。"""
import importlib
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "common"))
from ft_common import market, possize, twmarket  # noqa: E402
from ft_common.research import backtest as B  # noqa: E402


def _t(code, *rets):
    return [{"code": code, "ret": r} for r in rets]


def test_expectancy_by_hand():
    e = B.expectancy(_t("2330", *[-10] * 6, *[30] * 4), 0, 0)           # 勝率 40%、賺 30 賠 10；賣出證交稅 0.3%
    k = 1 - B.TAX
    assert e["value"] == pytest.approx(((.6 * .9 + .4 * 1.3) * k - 1) * 100, abs=.01) and e["win_rate"] == 40
    assert e["need"] == pytest.approx(e["avg_loss"] / (e["avg_loss"] + e["avg_win"]) * 100, abs=.05) and e["ex_top"] < e["value"]
    small = B.expectancy(_t("2330", *[.3] * 10), .001425, .001)          # 賺的比成本少 → 其實是賠
    assert small["value"] < 0 and small["wins"] == 0
    assert B.expectancy(_t("0050", 1.0), 0, 0)["value"] > B.expectancy(_t("2330", 1.0), 0, 0)["value"]   # ETF 稅比較低
    assert B.expectancy([], 0, 0) is None
    json.dumps(e, allow_nan=False)


def test_stop_test():
    c = np.tile(np.r_[np.linspace(100, 80, 20), np.linspace(80, 100, 20)], 20)
    t = possize.stop_test(c, 10)
    n = len(c) - possize.DAYS
    want = np.mean([c[i + 1:i + 61].min() <= c[i] * .9 for i in range(n)]) * 100
    assert t["hit"] == pytest.approx(want) and 10 <= t["loss"] < 12 and t["back"] == 100
    assert possize.stop_test(np.linspace(100, 200, 500), 10)["hit"] == 0 and possize.stop_test(c[:200], 10) is None


def test_costs_and_bad_prices(monkeypatch):
    assert possize.cost_pct("2330.TW") == pytest.approx(.585) and possize.cost_pct("0050.TW") == pytest.approx(.385) and possize.cost_pct("VOO") is None
    s = pd.Series(100.0, index=pd.bdate_range("2020-01-01", periods=600))
    s.iloc[300:] = 25
    monkeypatch.setattr(market, "history", lambda *a, **k: pd.DataFrame({"Close": s}))
    monkeypatch.setattr(market, "quotes", lambda x: [])
    monkeypatch.setattr(twmarket, "zh_name", lambda x: None)
    assert possize.read("2330.TW", 10)["test"] is None
    for bad in (("2330.TW", 0), ("2330.TW", 90), ("^TWII", 10), ("FUND:x", 10)):
        with pytest.raises(ValueError):
            possize.read(*bad)


def test_api_and_money_stays_in_browser(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    monkeypatch.setattr(market, "FAKE", True)
    monkeypatch.setattr(twmarket, "FAKE", True)
    sys.path.insert(0, str(ROOT / "terminal"))
    import app as appmod
    importlib.reload(appmod)
    from fastapi.testclient import TestClient
    c = TestClient(appmod.app)
    d = c.get("/api/possize", params={"s": "2330", "pct": 10}).json()
    assert d["symbol"] == "2330.TW" and d["rate"] == 1 and d["price"] > 0 and 0 <= d["test"]["hit"] <= 100
    assert c.get("/api/possize", params={"s": "VOO", "pct": 10}).json()["rate"] > 1
    assert c.get("/api/possize", params={"s": "2330", "pct": 0}).status_code == 400
    js = (ROOT / "terminal/static/app.js").read_text()
    body = js[js.index("function renderPosSize"):js.index("function drawPosSize")]
    assert body.count("api(") == 1 and "URLSearchParams({ s: v.sym.trim(), pct: +v.pct })" in body
