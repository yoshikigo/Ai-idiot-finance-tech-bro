"""時光機（不偷看未來、模擬出場）與產業輪動（座標、回測）。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from ft_common import events, five, market, ollama, rotation, timemachine as tm  # noqa: E402


def _df(n=900, seed=1):
    r = np.random.default_rng(seed)
    c = 100 * np.exp(np.cumsum(r.normal(.0003, .015, n)))
    o = np.r_[c[0], c[:-1]] * np.exp(r.normal(0, .004, n))
    return pd.DataFrame({"Open": o, "High": np.maximum(o, c) * 1.004, "Low": np.minimum(o, c) * .996, "Close": c, "Volume": r.integers(1, 99, n) * 1e3},
                        index=pd.bdate_range("2022-01-03", periods=n))


@pytest.fixture
def df(monkeypatch):
    d = _df()
    monkeypatch.setattr(market, "history", lambda *a, **k: d)
    monkeypatch.setattr(market, "raw_history", lambda s, st: pd.DataFrame({"Close": d.Close * 2, "Low": d.Low * 2, "High": d.High * 2, "Adj": d.Close, "Split": 0.0}))
    monkeypatch.setattr(events, "markers", lambda a, b, s: [{"date": b, "title": "x"}])
    return d


def test_before_never_leaks(df, monkeypatch):
    day = str(df.index[400].date())
    a = tm.before("AAPL", day)
    cut = df.copy()
    cut.iloc[401:, :4] *= 7                                          # 改掉未來：看到的東西必須一模一樣
    monkeypatch.setattr(market, "history", lambda *x, **k: cut)
    b = tm.before("AAPL", day)
    assert a == b and a["bars"][-1]["time"] == a["date"] == day
    assert a["price"] == pytest.approx(df.Close.iloc[400] * 2)       # 當時的實際價格
    assert all(e["date"] < day for e in a["events"])
    json.dumps(a, allow_nan=False)
    wk = (df.index[400] + pd.offsets.Week(weekday=5)).date().isoformat()
    assert tm.before("AAPL", wk)["date"] <= wk                       # 週末往前找
    for bad in ("2022-01-05", str(df.index[-3].date()), "abc"):
        with pytest.raises(ValueError):
            tm.before("AAPL", bad)
    for _ in range(30):
        assert tm.before("AAPL")["horizons"] == [20, 60, 120]


def test_news_filtered(monkeypatch):
    rows = [{"title": t, "time": t + "T01:00:00+00:00"} for t in ("2024-05-03", "2024-05-04", "2024-05-01")] + [{"title": "?", "time": None}]
    monkeypatch.setattr(tm.twmarket, "news_between", lambda *a: rows)
    monkeypatch.setattr(tm.twmarket, "news_query_for", lambda s: s)
    assert [r["title"] for r in tm.news("AAPL", "2024-05-03")] == ["2024-05-03", "2024-05-01"]


def test_simulate_brute_force():
    d = _df(500, 4)
    o, c = d.Open.to_numpy(), d.Close.to_numpy()
    ma = d.Close.rolling(20).mean().to_numpy()
    st, h, pct = np.arange(119, 440), 60, 5
    got = tm.simulate(o, c, st, h, pct)
    for n, s in enumerate(st):
        e, peak = o[s + 1], o[s + 1]
        want = dict.fromkeys(("stop", "trail", "ma20"))
        for q in range(s + 1, s + h):                                # 最後一天觸發等於抱到最後
            peak = max(peak, c[q])
            for r, hit in (("stop", c[q] <= e * .95), ("trail", c[q] <= peak * .95), ("ma20", c[q] < ma[q])):
                if hit and want[r] is None:
                    want[r] = o[q + 1]
        for r, v in {**want, "hold": None}.items():
            assert got[r]["ret"][n] == pytest.approx(((c[s + h] if v is None else v) / e - 1) * 100)
    assert (got["hold"]["worst"] <= 0).all() and not got["hold"]["early"].any()


def test_after(df, monkeypatch):
    day = str(df.index[400].date())
    r = tm.read("AAPL", f"{day},60,8")
    assert len(r["bars"]) == 60 and r["bars"][0]["time"] > day and r["move"] == pytest.approx((df.Close.iloc[460] / df.Close.iloc[400] - 1) * 100)
    assert r["bars"][0]["close"] == pytest.approx(df.Close.iloc[401] * 2)
    json.dumps(r, allow_nan=False)
    h, m = r["rules"][0], max(r["rules"][1:], key=lambda q: q["all_p5"])   # 說停損少賠時，也要說代價
    if "運氣最差" in r["lesson"] and m["all_mean"] < h["all_mean"] - .3:
        assert "少賺換來的" in r["lesson"]
    monkeypatch.setattr(ollama, "ask", lambda *a, **k: json.dumps({"summary": f"後來 60 天動了 {abs(r['move']):.1f}%。", "all": "應該買進。"}, ensure_ascii=False))
    a = tm.explain(r, {"model": "m"})
    assert set(a["notes"]) == {"summary"} and a["dropped"] == 1
    for bad in (f"{day},61,8", f"{day},60,7", day):
        with pytest.raises(ValueError):
            tm.read("AAPL", bad)


def _market(monkeypatch, drift, n=1200, noise=.004):
    r = np.random.default_rng(3)
    idx = pd.bdate_range("2021-01-04", periods=n)
    m = r.normal(.0003, .01, n)

    def dl(syms, start, end=None):
        out = {}
        for k, s in enumerate(syms):
            q = m if s == "SPY" else m + drift(k, n) + r.normal(0, noise, n)
            c = 100 * np.cumprod(1 + q)
            out[s] = pd.DataFrame({"Open": c, "High": c, "Low": c, "Close": c, "Volume": 1e6}, index=idx)
        return out
    monkeypatch.setattr(market, "download", dl)
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())


def test_rotation_quadrants(monkeypatch):
    def drift(k, n):
        d = np.zeros(n)
        d[-63:] = {0: .004, 1: -.004}.get(k, 0)
        d[-21:] = {0: .008, 1: -.008, 2: .004}.get(k, 0)
        if k == 3:
            d[-63:-21], d[-21:] = .006, 0
        return d
    _market(monkeypatch, drift, noise=.0002)
    r = rotation.read("us")
    q = {x["symbol"]: x["label"] for x in r["rows"]}
    s = sorted(rotation.toolkit.SPDR)
    assert (q[s[0]], q[s[1]], q[s[3]]) == ("轉強", "落後", "轉弱") and len(r["rows"]) == 11 and len(r["rows"][0]["trail"]) == 5
    json.dumps(r, allow_nan=False)
    assert "看懂" in rotation.AI_SYSTEM and "轉強" in rotation.facts(r)


def test_rotation_record(monkeypatch):
    _market(monkeypatch, lambda k, n: np.zeros(n))                   # 沒有輪動：看不出差別
    rec = rotation.read("us")["record"]
    assert sum(v["note"].startswith("之後") for v in rec["rows"].values()) <= 1
    _market(monkeypatch, lambda k, n: np.full(n, (k - 5) * .0006))   # 強者恆強：轉強區之後真的比較強
    rec = rotation.read("us")["record"]
    assert rec["rows"]["lead"]["note"] == "之後通常比較強" and rec["rows"]["lag"]["note"] == "之後通常比較弱" and "真的" in rec["text"]


def test_rotation_tw_groups(monkeypatch):
    monkeypatch.setattr(market, "FAKE", True)
    monkeypatch.setattr(tm.twmarket, "FAKE", True)
    g, b, _ = rotation._groups("tw")
    assert b == "^TWII" and g and len(g) >= 5 and all(1 <= len(v) <= 5 for v in g.values())
    assert five._clean(rotation.read("tw"))["rows"]
