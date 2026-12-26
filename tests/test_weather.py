"""市場天氣：只用過去的資料、分得出四種、碰巧不說成有用；策略的賺賠算在前一天的天氣上。"""
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common"), str(ROOT / "terminal")]
from ft_common import market, pattern, weather as W  # noqa: E402


def px(r):
    return pd.Series(100 * np.cumprod(1 + np.asarray(r)), index=pd.bdate_range(end="2026-12-24", periods=len(r)))


def mix(seed=1):
    g = np.random.default_rng(seed)
    return np.r_[g.normal(0, .008, 700), g.normal(.004, .008, 150), g.normal(0, .008, 200), g.normal(-.004, .008, 150), g.normal(0, .008, 200), g.normal(0, .035, 60), g.normal(0, .008, 300)]


def test_four_kinds_are_recognised():
    s = W.classify(px(mix())).to_numpy()
    top = lambda a, b: pd.Series(s[a:b]).value_counts().idxmax()  # noqa: E731
    assert top(780, 850) == "up" and top(1130, 1200) == "down" and top(1425, 1455) == "wild"
    assert s[0] is None and set(s[400:]) == set(W.STATES)


def test_never_uses_the_future():
    c = px(mix())
    full = W.classify(c)
    for n in (600, 900, 1210, 1440, 1700):
        assert W.classify(c.iloc[:n]).iloc[-1] == full.iloc[n - 1]


def test_new_weather_needs_three_days():
    assert min(n for _, n in W._spells(W.classify(px(mix(3))).dropna())[:-1]) >= 3  # noqa: SLF001


def test_stop_rule_trades_after_it_is_seen():
    r = np.zeros(300)
    st = np.array(["up"] * 300, dtype=object)
    r[100], st[100:110] = -.5, "wild"                                  # 大跌當天才變天：這一跌躲不掉
    r[101], r[102] = -.1, -.1
    t = W._stop_test(r, st, 2, 0)  # noqa: SLF001
    assert t["stop"] == pytest.approx(45) and t["hold"] == pytest.approx(40.5) and t["switches"] == 2


def test_random_market_stop_is_not_called_useful():
    hit = 0
    for k in range(30):
        g = np.random.default_rng(k)
        c = px(g.normal(.0004, .01, 2600))
        s = W.classify(c)
        ok = s.notna()
        hit += W._stop_test(c.pct_change().fillna(0)[ok].to_numpy(), s[ok].to_numpy(), 2, .002)["p"] < .05  # noqa: SLF001
    assert hit <= 5


def test_page(monkeypatch):
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())
    monkeypatch.setattr(pattern, "_close", lambda s, p: px(mix()))
    r = W.read("tw")
    assert len(r["rows"]) == 4 and sum(x["share"] for x in r["rows"]) == pytest.approx(1)
    assert r["label"] in W.facts(r) and len(W.key(r)) == 16 and W.read("zzz")["market"] == "tw"
    monkeypatch.setattr(pattern, "_close", lambda s, p: px(np.zeros(400) + .001))
    with pytest.raises(ValueError):
        W.read("us")


def test_strategy_is_scored_on_yesterdays_weather():
    c = px(mix())
    st = W.classify(c).shift(1)
    r = np.where(st == "flat", -.002, np.where(st == "up", .003, .0005)) + np.random.default_rng(0).normal(0, .001, len(c))
    d = W.of_strategy((1 + pd.Series(r, index=c.index)).cumprod().iloc[300:], c, c)
    by = {x["key"]: x for x in d["rows"]}
    assert by["flat"]["ret"] == pytest.approx(-4, abs=.3) and "最怕「盤整」" in d["text"]
    assert sum(x["days"] for x in d["rows"]) == len(c) - 300
    assert W.of_strategy(c.iloc[:100], c, c) is None and W.of_strategy(c, c, None) is None


def test_strategy_noise_is_called_luck():
    warn = 0
    for k in range(20):
        c = px(mix(k))
        e = (1 + pd.Series(np.random.default_rng(100 + k).normal(.0003, .01, len(c)), index=c.index)).cumprod()
        d = W.of_strategy(e, c, c)
        warn += bool(d and d["warn"])
    assert warn <= 4


def test_wording_when_it_never_loses():
    c = px(mix())
    d = W.of_strategy((1 + pd.Series(np.random.default_rng(1).normal(.002, .002, len(c)), index=c.index)).cumprod(), c, c)
    assert "最怕" not in d["text"] and "最弱的是" in d["text"] and d["warn"] is None
