"""買賣時機測試：快速格子和逐日手算一致、隔天才成交、挑數字不看最後一段、亂數不會被當成有用。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common")]
from ft_common import market, timing as T, twmarket  # noqa: E402


@pytest.fixture(autouse=True)
def _off(monkeypatch):
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())
    monkeypatch.setattr(twmarket, "zh_name", lambda s: None)


def _df(seed=1, n=1500, mu=.0003, sd=.012, c=None):
    g = np.random.default_rng(seed)
    c = 50 * np.exp(np.cumsum(g.normal(mu, sd, n))) if c is None else np.asarray(c, float)
    o = c * (1 + g.normal(0, .003, len(c)))
    return pd.DataFrame({"Open": o, "High": np.maximum(o, c) * 1.004, "Low": np.minimum(o, c) * .996, "Close": c, "Volume": g.lognormal(0, .5, len(c))}, index=pd.bdate_range("2015-01-01", periods=len(c)))


@pytest.mark.parametrize("rule", list(T.RULES))
def test_grid_matches_slow_loop(rule):
    df, R = _df(), T.RULES[rule]
    df["VR"] = (df["Volume"] / df["Volume"].rolling(20).mean().shift(1)).fillna(0)
    cb, cs, end = .001, .003, 1200
    g, r = T.grid(rule, df, end, cb, cs), T.fwd(df)
    ok = np.argwhere(np.isfinite(g))
    assert len(ok) > 50
    for i, j in ok[:: max(1, len(ok) // 6)]:
        ((a, cols, m),) = list(T.positions(rule, df, (int(i), int(j))))
        assert a == i and list(cols) == [j]
        pos, prev, x, sells = m[:, 0], False, [], 0
        for t in range(end):
            v = (r[t] if pos[t] else 0) - (cb if pos[t] and not prev else 0) - (cs if prev and not pos[t] else 0)
            sells += prev and not pos[t]
            prev = pos[t]
            x.append(v)
        assert sells >= T.TRADES and g[i, j] == pytest.approx(np.mean(x) / np.std(x) * np.sqrt(252), abs=2e-3), R["name"]


def test_trades_the_next_open_not_the_signal_close():
    df = _df(c=np.r_[np.full(50, 100.), 200., np.full(50, 200.)])
    df["Open"] = np.r_[np.full(50, 100.), 100., np.full(50, 200.)]
    assert T.fwd(df)[50] == 0 and T.fwd(df)[49] == pytest.approx(1)     # 第 50 天收盤才看到跳漲，隔天開盤已經是 200，賺不到
    ((_, _, m),) = list(T.positions("ma", df, (0, 0)))
    assert m[50, 0] and not m[49, 0]


def test_event_rules_hold_until_exit():
    e = np.array([[0], [-1], [1], [0], [1], [0], [-1], [0]], np.int8)
    assert T._hold(e)[:, 0].tolist() == [False, False, True, True, True, True, False, False]


def test_choice_ignores_the_last_part(monkeypatch):
    df = _df()
    cut = int(len(df) * .8)
    z = df.copy()
    k = np.r_[np.ones(cut + 2), np.linspace(1, 6, len(df) - cut - 2)]
    for col in ("Open", "High", "Low", "Close"):
        z[col] = df[col] * k
    out = []
    for x in (df, z):
        monkeypatch.setattr(market, "history", lambda *a, x=x, **kw: x)
        out.append(T._read("AAPL", "ma", 9))
    assert out[0]["pick"] == out[1]["pick"] and out[0]["best"] == out[1]["best"] and out[0]["p"] == out[1]["p"] and out[0]["old"] == out[1]["old"]
    assert out[0]["new"]["hold"]["cagr"] != out[1]["new"]["hold"]["cagr"]
    json.dumps(out[0], allow_nan=False)
    assert "沒看過" in T.facts(out[0])


def test_shuffle_keeps_everything_but_the_order():
    df = _df()
    s = T.shuffled(df, np.random.default_rng(0))
    a, b = (np.sort(np.diff(np.log(x["Close"].to_numpy()))) for x in (df, s))
    assert np.allclose(a, b) and s["Close"].iloc[-1] == pytest.approx(df["Close"].iloc[-1]) and (s["High"] >= s[["Open", "Close"]].max(axis=1) - 1e-9).all()


def test_random_prices_rarely_pass_but_real_trends_do(monkeypatch):
    n = 0
    for s in range(12):
        monkeypatch.setattr(market, "history", lambda *a, s=s, **k: _df(seed=100 + s, n=1200))
        n += T._read("AAPL", "ma", 149)["ok"]
    assert n <= 1
    g = np.random.default_rng(2)
    mu = np.repeat(np.where(np.arange(30) % 2, -.004, .005), 100)       # 真的有一段一段的趨勢
    monkeypatch.setattr(market, "history", lambda *a, **k: _df(c=50 * np.exp(np.cumsum(mu + g.normal(0, .008, 3000)))))
    r = T._read("AAPL", "ma", 149)
    assert r["ok"] and r["p"] <= T.LUCK and r["new"]["me"]["cagr"] > r["new"]["hold"]["cagr"]


def test_costs_and_errors(monkeypatch):
    assert T.costs("0050.TW")[1] < T.costs("2330.TW")[1] and "假設" in T.costs("AAPL")[2] and "假設" in T.costs("^TWII")[2]
    monkeypatch.setattr(market, "history", lambda *a, **k: _df(n=500))
    with pytest.raises(ValueError, match="至少要"):
        T.read("AAPL", "ma")
    with pytest.raises(ValueError):
        T.read("AAPL", "x")


def test_macd_matches_textbook_and_volume_rule():
    df = _df()
    c = df["Close"]
    dif = c.ewm(span=12, adjust=False).mean() - c.ewm(span=26, adjust=False).mean()
    want = (dif > dif.ewm(span=9, adjust=False).mean()).to_numpy()
    R = T.RULES["macd"]
    ((_, _, m),) = list(T.positions("macd", df, (list(R["A"]).index(12), list(R["B"]).index(26))))
    assert (m[60:, 0] == want[60:]).all() and not m[:60].any()
    df["VR"] = 1.0
    B = list(T.RULES["vol"]["B"])
    ((_, _, lo),), ((_, _, hi),) = (list(T.positions("vol", df, (3, B.index(q)))) for q in (1.0, 1.5))
    assert lo.any() and not hi.any()


def test_shuffle_moves_volume_with_its_day():
    df = _df()
    df["VR"] = (df["Close"] / df["Close"].shift(1)).fillna(1)
    s = T.shuffled(df, np.random.default_rng(0))
    assert np.allclose(s["VR"][1:], (s["Close"] / s["Close"].shift(1))[1:])


def test_volume_rule_needs_volume(monkeypatch):
    monkeypatch.setattr(market, "history", lambda *a, **k: _df().assign(Volume=0))
    with pytest.raises(ValueError, match="成交量"):
        T._read("TWD=X", "vol", 9)


def test_workers_give_the_same_answer_and_failures_fall_back(monkeypatch):
    df = _df()
    base, g = df[["Open", "High", "Low", "Close"]].iloc[:1200], np.random.default_rng(3)
    orders = [g.permutation(1199) for _ in range(60)]
    want = T.tops("ma", base, orders, .001, .003)
    monkeypatch.setenv("FT_TIMING_WORKERS", "3")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "x")
    real, calls = T.subprocess.run, []

    def spy(*a, **k):
        x = real(*a, **k)
        calls.append(x.returncode)
        assert not any("KEY" in q or "TOKEN" in q for q in k["env"])
        return x
    monkeypatch.setattr(T.subprocess, "run", spy)
    assert T._tops("ma", base, orders, .001, .003) == want and calls == [0, 0, 0]
    monkeypatch.setattr(T.sys, "executable", "/nonexistent")
    assert T._tops("ma", base, orders, .001, .003) == want
    monkeypatch.setenv("FT_TIMING_WORKERS", "x")
    assert 1 <= T.workers() <= 8
