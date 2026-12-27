"""開倉線與停損線：手算一致、不看未來、跳空照開盤價賠、隨機股價不會說有用。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common")]
from ft_common import boxline as B, five, market, twmarket  # noqa: E402


@pytest.fixture(autouse=True)
def _off(monkeypatch):
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())
    monkeypatch.setattr(twmarket, "zh_name", lambda s: None)
    monkeypatch.setattr(B, "_rate", lambda s: ("USD", 31.0))


def _df(seed=1, n=2000, c=None):
    g = np.random.default_rng(seed)
    c = 100 * np.exp(np.cumsum(g.normal(.0002, .013, n))) if c is None else np.asarray(c, float)
    o = c * (1 + g.normal(0, .003, len(c)))
    return pd.DataFrame({"Open": o, "High": np.maximum(o, c) * 1.004, "Low": np.minimum(o, c) * .996, "Close": c, "Volume": 1.0}, index=pd.bdate_range("2017-01-02", periods=len(c)))


def test_levels_use_only_the_past():
    d = _df()
    up, dn = B.levels(d, 20)
    assert up[500] == pytest.approx(d["High"].iloc[480:500].max()) and dn[500] < d["Low"].iloc[480:500].min()
    z = d.copy()
    z.iloc[500:] *= 3
    a, b = B.levels(z, 20)
    assert a[500] == up[500] and b[500] == dn[500]


def test_gap_down_loses_more_than_the_stop():
    o, h, lo, c = (np.array(x, float) for x in ([100, 101, 80, 80], [102, 102, 82, 81], [99, 98, 78, 79], [101, 99, 81, 80]))
    assert B.outcome(o, h, lo, c, 0, 95) == (pytest.approx(-.2), True, 2)
    assert B.outcome(o, h, lo, c, 0, 98.5) == (pytest.approx(-.015), True, 1)
    assert B.outcome(o, h, lo, c, 0, 10)[1:] == (False, 3)


def test_trades_do_not_overlap_and_buy_next_day():
    t = B.trades(_df(), 20)
    assert len(t) >= B.MIN and all(x["t"] == x["i"] + 1 for x in t) and all(a["end"] < b["t"] for a, b in zip(t, t[1:], strict=False))


def test_inside_and_broke(monkeypatch):
    c = np.r_[np.linspace(90, 100, 200), 100 + 2 * np.sin(np.arange(100)), 100.]
    d = _df(c=c)
    monkeypatch.setattr(market, "history", lambda *a, **k: d)
    r = B.read("AAPL")
    assert r["state"] == "inside" and r["entry"] == pytest.approx(d["High"].iloc[-20:].max()) and r["stop"] < d["Low"].iloc[-20:].min() and r["record"] is None and r["gap"] > 0
    e = _df(c=np.r_[c, 110.])
    monkeypatch.setattr(market, "history", lambda *a, **k: e)
    r = B.read("AAPL")
    assert r["state"] == "broke" and r["entry"] == pytest.approx(e["High"].iloc[-21:-1].max()) and "剛站上" in r["text"]
    json.dumps(r, allow_nan=False)
    assert five.check(f"開倉線在 {B._p(r['entry'])}，停損線在 {B._p(r['stop'])}，跌到停損線就認錯離開。", five._numbers(B.facts(r)))


def test_random_walks_are_not_called_useful(monkeypatch):
    n = 0
    for s in range(20):
        monkeypatch.setattr(market, "history", lambda *a, s=s, **k: _df(seed=200 + s))
        r = B.read("AAPL")["record"]
        n += bool(r and r["ok"])
    assert n <= 3


def test_errors(monkeypatch):
    for bad in ("30", "x"):
        with pytest.raises(ValueError):
            B.read("AAPL", bad)
    with pytest.raises(ValueError):
        B.read("FUND:1")
    monkeypatch.setattr(market, "history", lambda *a, **k: _df(n=70))
    with pytest.raises(ValueError, match="太短"):
        B.read("AAPL")
