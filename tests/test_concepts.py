"""分散、大跌、去年冠軍、時機分天氣：公式對得上已知答案，沒有規律時不會說有。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common")]
from ft_common import champ, crash, dca, diverse, five, market, timing, twmarket  # noqa: E402


@pytest.fixture(autouse=True)
def _off(monkeypatch):
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())
    monkeypatch.setattr(twmarket, "zh_name", lambda s: None)
    monkeypatch.setattr(dca, "currency_of", lambda s: "TWD")


def _s(r, start="2005-01-03"):
    c = 100 * np.cumprod(1 + np.asarray(r))
    return pd.DataFrame({"Open": c, "High": c, "Low": c, "Close": c, "Volume": 1.0}, index=pd.bdate_range(start, periods=len(c)))


# ---- 分散
def test_like_count_known_answers():
    g = np.random.default_rng(0)
    ind = pd.DataFrame(g.normal(0, .02, (4000, 5)))
    assert diverse.compute(ind, [1] * 5)["like"] == pytest.approx(5, abs=.2)
    one = pd.DataFrame(np.repeat(g.normal(0, .02, (400, 1)), 4, 1))
    x = diverse.compute(one, [1] * 4)
    assert x["like"] == pytest.approx(1) and x["pc1"] == pytest.approx(100) and x["bad_all"] == pytest.approx(100)
    y = diverse.compute(ind, [96, 1, 1, 1, 1])
    assert y["size"] < 1.1 and y["like"] < 1.2 and sum(y["risk"]) == pytest.approx(100) and y["risk"][0] > 95


def test_diverse_read_and_holdings_never_reach_ai(monkeypatch):
    g = np.random.default_rng(1)
    m = g.normal(0, .01, 1300)
    px = {s: _s(m + g.normal(0, .005, 1300), "2021-12-01") for s in ("AAA", "BBB", "CCC")}
    monkeypatch.setattr(market, "history", lambda s, *a, **k: px[s])
    r = diverse.read(["AAA", "BBB", "CCC"])
    assert 1 <= r["like"] < 1.6 and r["weeks"] >= 60 and "只像" in r["text"]
    json.dumps(r, allow_nan=False)
    h = diverse.holdings([{"symbol": "AAA", "value_twd": 900.}, {"symbol": "BBB", "value_twd": 100.}, {"symbol": "FUND:1", "value_twd": 5., "name": "某基金"}, {"symbol": "CCC", "value_twd": None}])
    assert h["mine"] and h["n"] == 2 and "某基金" in h["skipped"] and h["rows"][0]["w"] == pytest.approx(90)
    for f in (diverse.facts, diverse.key):
        with pytest.raises(ValueError, match="AI"):
            f(h)
    with pytest.raises(ValueError):
        diverse.holdings([{"symbol": "AAA", "value_twd": 1.}])


# ---- 大跌
def test_gpd_recovers_shape():
    g = np.random.default_rng(2)
    for xi in (.0, .25):
        u = g.random(60000)
        y = -2 * np.log(u) if xi == 0 else 2 * (u ** -xi - 1) / xi
        a, b = crash.gpd(y)
        assert a == pytest.approx(xi, abs=.04) and b == pytest.approx(2, rel=.05)


def test_crash_fat_tail_beats_bell_and_normal_agrees(monkeypatch):
    g = np.random.default_rng(3)
    monkeypatch.setattr(market, "history", lambda *a, **k: _s(np.clip(g.standard_t(3, 5000) * .008, -.4, .4)))
    r = crash.read("AAPL")
    q = r["rows"][-1]
    assert q["year"] > 5 * q["bell"] and all(x["lo"] <= x["year"] * 1.001 and x["year"] <= x["hi"] * 1.4 for x in r["rows"]) and [x["year"] for x in r["rows"]] == sorted((x["year"] for x in r["rows"]), reverse=True)
    json.dumps(r, allow_nan=False)
    monkeypatch.setattr(market, "history", lambda *a, **k: _s(g.normal(0, .015, 5000)))
    r = crash.read("AAPL")
    a = r["rows"][0]
    assert a["year"] == pytest.approx(a["bell"], rel=.35)


def test_crash_limits(monkeypatch):
    g = np.random.default_rng(4)
    monkeypatch.setattr(market, "history", lambda *a, **k: _s(np.clip(g.standard_t(3, 5000) * .01, -.1, .1)))
    assert crash.read("2330.TW")["rows"][-1]["loss"] <= 9 and crash.read("2330.TW")["limit"] and not crash.read("2330.TW", "5")["limit"]
    monkeypatch.setattr(market, "history", lambda *a, **k: _s(g.normal(0, .01, 800)))
    with pytest.raises(ValueError, match="5 年"):
        crash.read("AAPL")
    assert crash.often(4) == "一年約 4 次" and crash.often(.1) == "約 10 年一次" and crash.often(0) == "幾乎不會"


# ---- 去年冠軍
def _years(v, start=2008):
    t = pd.DataFrame(v, columns=[f"S{k}" for k in range(v.shape[1])], index=range(start, start + len(v)))
    return lambda syms: (t, "2026-12-24")


def test_champ_luck_vs_real_skill(monkeypatch):
    n = 0
    for s in range(30):
        monkeypatch.setattr(champ, "yearly", _years(np.random.default_rng(s).normal(8, 20, (18, 8))))
        n += champ.read([f"S{k}" for k in range(8)])["p"] <= .05
    assert n <= 5
    g = np.random.default_rng(1)
    monkeypatch.setattr(champ, "yearly", _years(g.normal(8, 5, (18, 8)) + np.linspace(-20, 20, 8)))
    r = champ.read([f"S{k}" for k in range(8)])
    assert r["p"] <= .05 and r["edge"] > 0 and r["rho"] > .7 and "仍然明顯" in r["text"]
    json.dumps(r, allow_nan=False)


def test_champ_uses_full_years_only(monkeypatch):
    monkeypatch.setattr(market, "history", lambda *a, **k: _s(np.full(3000, .0005), "2014-06-02"))
    t, _ = champ.yearly(["A"])
    assert np.isnan(t["A"].loc[2014]) and t["A"].loc[2015] > 0 and max(t.index) < pd.Timestamp.now().year


# ---- 時機分天氣
def test_weather_split_adds_up():
    g = np.random.default_rng(5)
    d = _s(g.normal(.0003, .012, 2500))
    r = d["Close"].pct_change().shift(-1).fillna(0).to_numpy()
    w = timing.by_weather(d["Close"], r * .5, r)
    assert w and sum(q["share"] for q in w["rows"]) == pytest.approx(100, abs=8) and w["text"]
    same = timing.by_weather(d["Close"], r, r)
    assert "沒有比較好" in same["text"] and all(q["me"] == q["hold"] for q in same["rows"])
    from ft_common import weather
    st = weather.classify(d["Close"]).to_numpy()
    only = np.where(st == "flat", r + .002, r - .0002)
    assert "主要靠「盤整」" in timing.by_weather(d["Close"], only, r)["text"]
    early = r.copy()
    early[:200] = r[:200] - .01                                        # 有天氣以前就輸掉很多：不可以說整體比較好
    assert "全部加起來沒有比較好" in timing.by_weather(d["Close"], np.where(st == "flat", early + .0001, early), r)["text"]
    assert timing.by_weather(d["Close"].iloc[:400], r[:400], r[:400]) is None


def test_ai_text_passes_check():
    for m in (diverse, crash, champ):
        assert "不可以叫人買或賣" in m.AI_SYSTEM and m.KEYS[-1] == "remind"
    assert five.check("（模擬）很久才一次，不代表明天不會來。", set())
