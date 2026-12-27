"""動能輪動：和逐月手算一致、月底排名隔天才換、不偷看未來、隨便的股價不會被當成有用。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common")]
from ft_common import market, momo as M, twmarket  # noqa: E402

S = ["AAA", "BBB", "CCC", "DDD", "EEE"]


@pytest.fixture(autouse=True)
def _off(monkeypatch):
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())
    monkeypatch.setattr(twmarket, "zh_name", lambda s: None)


def _px(seed=1, n=2600, trend=0., k=5):
    g = np.random.default_rng(seed)
    idx = pd.bdate_range("2014-01-01", periods=n)
    blk = np.repeat(g.normal(0, trend, (n // 250 + 1, k)), 250, axis=0)[:n]
    c = 50 * np.exp(np.cumsum(g.normal(.0003, .015, (n, k)) + blk, axis=0))
    o = c * (1 + g.normal(0, .003, c.shape))
    return pd.DataFrame(o, idx, S[:k]), pd.DataFrame(c, idx, S[:k])


def _feed(monkeypatch, o, c):
    monkeypatch.setattr(market, "history", lambda s, *a, **k: pd.DataFrame({"Open": o[s], "Close": c[s]}))


@pytest.mark.parametrize("L,K", [(6, 1), (3, 2), (12, 3)])
def test_matches_slow_loop(L, K):
    o, c = _px()
    cb, cs = np.full(5, .001), np.full(5, .004)
    x = M.run(o, c, L, K, cb, cs)
    first = [i for i in range(1, len(c)) if c.index[i].month != c.index[i - 1].month]
    cash, sh, eq = 1.0, np.zeros(5), []
    for d in range(first[12], len(c)):
        if d in first:
            q = first.index(d)
            past = c.iloc[d - 1] / c.iloc[first[q - L] - 1] - 1
            top = past.sort_values(ascending=False).index[:K]
            px = o.iloc[d].to_numpy()
            v = cash + sh @ px
            tgt = np.array([v / K if s in top else 0. for s in S])
            diff = tgt - sh * px
            fee = (np.maximum(diff, 0) * .001 + np.maximum(-diff, 0) * .004).sum()
            sh, cash = tgt * (1 - fee / v) / px, 0.
        eq.append(cash + sh @ c.iloc[d].to_numpy())
    assert np.allclose(x["eq"], eq) and x["hold"][-1] == pytest.approx((c.iloc[-1] / o.iloc[first[12]]).mean() * .999)


def test_no_peeking():
    o, c = _px()
    a = M.run(o, c, 6, 1, np.zeros(5), np.zeros(5))
    t = a["first"][a["at"][20]]
    o2, c2 = o.copy(), c.copy()
    o2.iloc[t:] *= [1, 9, 1, 1, 1]
    c2.iloc[t:] *= [1, 9, 1, 1, 1]
    b = M.run(o2, c2, 6, 1, np.zeros(5), np.zeros(5))
    assert (a["pick"][:21] == b["pick"][:21]).all() and (a["pick"][21:] != b["pick"][21:]).any()


def test_random_rarely_passes_but_real_momentum_does(monkeypatch):
    n = 0
    for s in range(20):
        _feed(monkeypatch, *_px(seed=50 + s))
        r = M.read(S)
        n += r["ok"]
    assert n <= 2
    json.dumps(r, allow_nan=False)
    ok = 0
    for s in range(5):
        _feed(monkeypatch, *_px(seed=s, trend=.0025))
        ok += M.read(S, "3-1")["ok"]
    assert ok >= 3


def test_errors_and_notes(monkeypatch):
    o, c = _px()
    _feed(monkeypatch, o, c)
    for bad in ("0-1", "6-4", "x"):
        with pytest.raises(ValueError):
            M.read(S, bad)
    with pytest.raises(ValueError, match="3～12"):
        M.read(S[:2])
    with pytest.raises(ValueError, match="要比名單少"):
        M.read(S[:3], "6-3")
    r = M.read(S)
    assert len(r["gates"]) == 4 and "拿掉" in M.facts(r) and len(r["look"]) == 12 and len(r["held"]) == 12
    c.loc[c.index[:2200], "EEE"] = np.nan
    _feed(monkeypatch, o, c)
    with pytest.raises(ValueError, match="EEE"):
        M.read(S)
