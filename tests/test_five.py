"""五指標判讀：方向規則、沒有成交量、不偷看未來、回測統計、AI 註解的檢查。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from ft_common import five, market, ollama  # noqa: E402


def _df(c, vol=1000.0):
    idx = pd.bdate_range("2016-01-01", periods=len(c))
    c = pd.Series(np.asarray(c, float), index=idx)
    return pd.DataFrame({"Open": c, "High": c * 1.01, "Low": c * .99, "Close": c, "Volume": vol})


def _walk(n=2000, seed=1, drift=.0003):
    return 100 * np.exp(np.cumsum(np.random.default_rng(seed).normal(drift, .015, n)))


def _read(monkeypatch, df):
    monkeypatch.setattr(market, "history", lambda *a, **k: df)
    return five.read("AAPL")


def test_directions(monkeypatch):
    up = _read(monkeypatch, _df(100 * 1.004 ** (np.arange(400) ** 1.05)))
    assert up["summary"]["label"] == "偏多" and up["summary"]["bear"] == 0
    assert {i["key"]: i["dir"] for i in up["items"]}["vwap"] == 1 and "70 以上" in up["items"][0]["text"]
    dn = _read(monkeypatch, _df(1000 * .996 ** (np.arange(400) ** 1.05)))
    assert dn["summary"]["net"] <= -3 and dn["summary"]["label"] == "偏空"
    json.dumps(up, allow_nan=False)


def test_vwap_matches_hand_calc_and_no_volume(monkeypatch):
    df = _df(_walk(400))
    df["Volume"] = np.random.default_rng(3).integers(1, 9999, 400).astype(float)
    x, _ = five._dirs(df)
    t = df.iloc[-20:]
    assert x.vwap.iloc[-1] == pytest.approx((((t.High + t.Low + t.Close) / 3) * t.Volume).sum() / t.Volume.sum())
    r = _read(monkeypatch, _df(_walk(800), vol=0.0))
    v = next(i for i in r["items"] if i["key"] == "vwap")
    assert v["dir"] is None and r["summary"]["total"] == 4 and r["backtest"]["ok"]


def test_no_lookahead():
    df = _df(_walk(600))
    a, b = five._dirs(df)[1], five._dirs(df.iloc[:400])[1]
    pd.testing.assert_frame_equal(a.iloc[:400], b)


def test_stats_against_brute_force():
    rng = np.random.default_rng(5)
    f, m = rng.normal(0, 5, 300), rng.random(300) < .3
    s = five._stats(f, m)
    null = np.array([f[(np.flatnonzero(m) + k) % 300].mean() for k in range(20, 281)])
    p = (1 + (np.abs(null - f.mean()) >= abs(f[m].mean() - f.mean()) - 1e-12).sum()) / (1 + len(null))
    assert s["p"] == pytest.approx(p) and s["up_rate"] == pytest.approx((f[m] > 0).mean())
    assert five._episodes(np.ones(100, bool), 20) == 5


def test_random_walk_rarely_flagged(monkeypatch):
    v = [_read(monkeypatch, _df(_walk(2000, s)))["backtest"].get("verdict") for s in range(60)]
    assert v.count("diff") <= 9          # 隨機資料：約 5% 會碰巧「有差」


def test_short_history(monkeypatch):
    r = _read(monkeypatch, _df(_walk(200)))
    assert not r["backtest"]["ok"]
    with pytest.raises(ValueError):
        _read(monkeypatch, _df(_walk(45)))


def test_ai_notes_are_checked(monkeypatch):
    r = _read(monkeypatch, _df(_walk(1500)))
    ans = {"summary": "五項指標看法不一，先看懂再說。", "rsi": f"RSI 是 {r['items'][0]['value']}，像體溫計。", "ema": "均線在 98765 元。",
           "macd": "現在建議買進。", "vwap": "接下來一定會上漲。", "boll": "通道像馬路的兩邊。", "remind": "碰到上緣不代表一定會跌，也不等於應該賣。"}
    monkeypatch.setattr(ollama, "ask", lambda *a, **k: "好的 " + json.dumps(ans, ensure_ascii=False))
    a = five.explain(r, {"model": "m"})
    assert set(a["notes"]) == {"summary", "rsi", "boll", "remind"} and a["dropped"] == 3 and a["key"] == five.facts_key(r)
    monkeypatch.setattr(ollama, "ask", lambda *a, **k: "不是 JSON")
    with pytest.raises(ValueError):
        five.explain(r, {})
