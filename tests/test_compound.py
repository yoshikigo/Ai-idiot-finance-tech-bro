"""複利預測：公式、模擬的中位數、目標反推、晚開始、AI 看不到金額。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from ft_common import compound as C, ollama  # noqa: E402


@pytest.fixture
def hist(monkeypatch):
    r = pd.Series(np.random.default_rng(2).normal(.015, .045, 180), index=pd.date_range("2011-01-31", periods=180, freq="ME"))
    monkeypatch.setattr(C, "monthly_returns", lambda mix: r)
    return r


def test_fixed_formula():
    P, V = C.fixed(5000, 100000, 20, 6, 0)
    q = 1.06 ** (1 / 12)
    assert P[-1] == 5000 * 240 + 100000
    assert V[-1] == pytest.approx(100000 * 1.06 ** 20 + 5000 * q * (q ** 240 - 1) / (q - 1))
    P, V = C.fixed(1000, 0, 3, 0, 10)
    assert V[-1] == pytest.approx(12000 * (1 + 1.1 + 1.21)) and P == pytest.approx(V)
    P5, V5 = C.fixed(5000, 100000, 20, 6, 0, delay=5)
    assert V5[-1] == pytest.approx(C.fixed(5000, 0, 15, 6, 0)[1][-1] + 100000 * 1.06 ** 20) and P5[-1] == 5000 * 180 + 100000


def test_simulation_uses_assumed_rate_not_history(hist):
    G, A, dd = C.paths(hist.to_numpy(), 20, 6, 0, 8000)
    assert np.median(G[-1]) == pytest.approx(1.06 ** 20, rel=.05)      # 歷史年化約 18%，但中位數跟著假設走
    lr = np.log1p(hist)
    assert np.log(G[-1]).std() == pytest.approx(lr.std() * np.sqrt(240), rel=.25) and (dd <= 0).all()
    G0, A0, d0 = C.paths(np.full(60, .01), 10, 6, 5)                   # 沒有波動＝固定報酬率
    assert 1000 * A0[-1][0] == pytest.approx(C.fixed(1000, 0, 10, 6, 5)[1][-1]) and d0.min() == pytest.approx(0, abs=1e-12)


def test_run(hist):
    r = C.run({"monthly": 5000, "lump": 50000, "years": 20, "rate": 6, "goal": 3e6})
    e = r["end"]
    assert e["p10"] < e["p50"] < e["p90"] and e["put"] == 1_250_000 and len(r["rows"]) == 21 and e["real"] < e["p50"]
    json.dumps(r, allow_nan=False)
    g = r["goal"]
    for need, p in ((g["need50"], .5), (g["need80"], .8)):             # 照反推的金額投，達標機率要對得上
        assert C.run({"monthly": need, "lump": 50000, "years": 20, "rate": 6, "goal": 3e6})["goal"]["prob"] == pytest.approx(p, abs=.002)
    x = r["rows"][r["cross"]] if r["cross"] else None
    assert x is None or x["fixed"] >= 2 * x["put"]
    assert "late" not in C.run({"years": 5}) and C.run({"monthly": 0, "lump": 1, "years": 1})["end"]["put"] == 1
    for bad in ({"years": 0}, {"rate": 99}, {"monthly": "x"}, {"monthly": float("nan")}, {"monthly": 0, "lump": 0}):
        with pytest.raises(ValueError):
            C.run(bad)
    with pytest.raises(ValueError, match="找不到"):
        C.run({"mix": [{"symbol": "zz"}]}, lambda s: None)


def test_monthly_returns_mix(monkeypatch):
    idx = pd.bdate_range("2015-01-01", "2025-12-31")
    a = pd.Series(100 * 1.0004 ** np.arange(len(idx)), index=idx)
    monkeypatch.setattr(C.dca, "prices", lambda s, d: a if s == "A.TW" else a * 0 + 10)
    monkeypatch.setattr(C.dca, "twd_rate", lambda c, d: None if c == "TWD" else pd.Series(np.linspace(30, 33, len(idx) - 500), index=idx[500:]))
    one = C.monthly_returns([{"symbol": "A.TW", "weight": 1}])
    fx = C.monthly_returns([{"symbol": "VOO", "weight": 1}])
    assert one.mean() == pytest.approx(1.0004 ** 21.7 - 1, rel=.02) and (fx > 0).all() and fx.index[0] > idx[500]
    mix = C.monthly_returns([{"symbol": "A.TW", "weight": 3}, {"symbol": "VOO", "weight": 1}])
    assert mix.iloc[-1] == pytest.approx(.75 * one.iloc[-1] + .25 * fx.iloc[-1])


def test_short_history_is_skipped(monkeypatch):
    idx = pd.bdate_range("2015-01-01", "2025-12-31")
    a = pd.Series(100 * 1.0004 ** np.arange(len(idx)), index=idx)
    monkeypatch.setattr(C.dca, "prices", lambda s, d: a if s == "A.TW" else a.iloc[-300:])
    monkeypatch.setattr(C.dca, "twd_rate", lambda c, d: None)
    r = C.run({"mix": [{"symbol": "A.TW", "weight": 1}, {"symbol": "NEW.TW", "weight": 9}]})
    assert r["skipped"] == ["NEW.TW"] and r["hist"]["months"] > 120
    with pytest.raises(ValueError, match="歷史不到"):
        C.run({"mix": [{"symbol": "NEW.TW"}]})


def test_ai_never_sees_money_or_symbols(hist, monkeypatch):
    r = C.run({"monthly": 7777, "lump": 654321, "years": 20, "rate": 6, "goal": 9876543, "mix": [{"symbol": "NVDA", "weight": 1}]})
    seen = {}

    def ask(llm, system, text, **k):
        seen["t"] = system + text
        return json.dumps({"summary": f"大約是本金的 {r['end']['mult']['p50']:.1f} 倍，但這是假設。", "drop": "建議你買進。"}, ensure_ascii=False)
    monkeypatch.setattr(ollama, "ask", ask)
    a = C.explain(r, {"model": "m"})
    assert set(a["notes"]) == {"summary"} and a["dropped"] == 1
    for secret in ("7777", "7,777", "654321", "654,321", "9876543", "9,876,543", "NVDA", f"{r['end']['p50']:.0f}", f"{r['end']['p50']:,.0f}"):
        assert secret not in seen["t"]
