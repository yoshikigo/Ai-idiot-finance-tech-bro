"""分段分價量：分段正確、不偷看後來的走勢、最大量價位正確、亂數不會被說成有用。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from ft_common import market, segvol as S, timing as T, twmarket  # noqa: E402


@pytest.fixture(autouse=True)
def _off(monkeypatch):
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())
    monkeypatch.setattr(twmarket, "zh_name", lambda s: None)


def _df(seed=1, n=1500, c=None):
    g = np.random.default_rng(seed)
    c = 50 * np.exp(np.cumsum(g.normal(.0003, .012, n))) if c is None else np.asarray(c, float)
    return pd.DataFrame({"Open": c, "High": c * 1.005, "Low": c * .995, "Close": c, "Volume": g.lognormal(12, .5, len(c))}, index=pd.bdate_range(end="2026-12-28", periods=len(c)))


def test_legs_on_a_clear_zigzag():
    c = np.r_[np.linspace(100, 150, 51), np.linspace(149, 120, 30), np.linspace(121, 160, 40)]
    done, live = S.legs(c, np.full(len(c), .1))
    assert [(a, b, w) for a, b, _, w in done] == [(0, 50, 1), (50, 80, -1)] and live == (80, 1)
    assert c[done[0][2]] <= 135 < c[done[0][2] - 1]                    # 跌滿 10% 那天才確認


def test_never_uses_the_future():
    df = _df()
    full = S.levels(df, 5)
    for cut in (400, 777, 1200):
        assert np.array_equal(full[:cut], S.levels(df.iloc[:cut], 5), equal_nan=True)
    c = df["Close"].to_numpy()
    done, _ = S.legs(c, 5 * S.swing(df))
    assert len(done) > 10 and all(a < b < t for a, b, t, _ in done) and all(x[1] == y[0] and x[3] == -y[3] for x, y in zip(done, done[1:], strict=False))
    for a, b, _, w in done[1:]:
        assert c[b] == (c[a:b + 1].max() if w > 0 else c[a:b + 1].min())


def test_poc_is_where_the_volume_is():
    lo, hi = np.array([10., 12, 14, 16]), np.array([11., 13, 15, 17])
    assert 14 <= S.poc(lo, hi, np.array([1., 1, 50, 1])) <= 15
    assert S.poc(np.full(3, 5.), np.full(3, 5.), np.ones(3)) == 5


def test_read_and_facts(monkeypatch):
    monkeypatch.setattr(market, "history", lambda *a, **k: _df())
    r = S.read("0050.TW", "1y")
    json.dumps(r, allow_nan=False)
    assert 1 <= len(r["legs"]) <= S.SHOW and r["legs"][-1]["live"] and max(r["legs"][0]["bins"]) == 1
    px = r["close"]
    old = [x["poc"] for x in r["legs"] if not x["live"]]
    up = next(i for i in r["items"] if i["key"] == "up")
    assert up["value"] == (S._p(min(x for x in old if x > px)) if any(x > px for x in old) else "沒有")
    assert "record｜" in S.facts(r) and len(S.read("0050.TW", "10y")["legs"]) == S.SHOW
    monkeypatch.setattr(market, "history", lambda *a, **k: _df().assign(Volume=0.0))
    with pytest.raises(ValueError, match="成交量"):
        S.read("TWD=X", "1y")


def test_random_prices_rarely_called_useful(monkeypatch):
    bad = sum(any(x["note"] in ("比平常好", "比平常差") for x in S.record(_df(seed=s, n=2400))["rows"]) for s in range(20))
    assert bad <= 3


def test_timing_rule_waits_for_confirmation():
    df = _df(c=np.r_[np.linspace(100, 150, 51), np.linspace(149, 100, 50), np.linspace(101, 170, 70)])
    A, B = list(T.RULES["frvp"]["A"]), list(T.RULES["frvp"]["B"])
    ((_, _, m),) = list(T.positions("frvp", df, (A.index(5.0), B.index(1.0))))
    lv = S.levels(df, 5)
    first = int(np.flatnonzero(np.isfinite(lv))[0])
    assert not m[:first, 0].any() and m[-1, 0] and df["Close"].iloc[int(np.flatnonzero(m[:, 0])[-1])] > lv[-1] * 1.01


def test_timing_frvp_on_noise(monkeypatch):
    import time
    n, t = 0, time.time()
    for s in range(3):
        monkeypatch.setattr(market, "history", lambda *a, s=s, **k: _df(seed=50 + s, n=1200))
        n += T._read("AAPL", "frvp", 39)["ok"]
    assert n <= 1
    print("sec", time.time() - t)


def test_pullback_rule_by_hand():
    df = _df()
    A, B = list(T.RULES["pull"]["A"]), list(T.RULES["pull"]["B"])
    ((_, _, m),) = list(T.positions("pull", df, (A.index(4.0), B.index(2.0))))
    lv, c = S.levels(df, 4), df["Close"].to_numpy()
    seen, on, want = [], False, []
    for t in range(len(c)):
        if np.isfinite(lv[t]) and (not seen or lv[t] != seen[-1]):
            seen.append(lv[t])
        up = len(seen) > 1 and seen[-1] > seen[-2]
        if seen:
            g = (c[t] / lv[t] - 1) * 100
            on = False if not up or g < -2 else True if abs(g) <= 2 else on
        want.append(on)
    assert m[:, 0].tolist() == want and 0 < sum(want) < len(want)
