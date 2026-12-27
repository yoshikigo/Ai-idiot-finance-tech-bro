"""選擇權牆：各來源的格式、牆的挑法、平常走到的比例、歷史檢查不偷看未來也不亂下結論。"""
import datetime as dt
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common")]
from ft_common import five, market  # noqa: E402
from ft_common import walls as W  # noqa: E402


@pytest.fixture(autouse=True)
def _env(monkeypatch, tmp_path):
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())
    monkeypatch.setenv("FT_DATA", str(tmp_path))


def _df(n=1500, seed=1, sd=.01):
    c = 100 * np.exp(np.cumsum(np.random.default_rng(seed).normal(0, sd, n)))
    s = pd.Series(c, index=pd.bdate_range("2020-01-01", periods=n))
    return pd.DataFrame({"Open": s, "High": s * 1.003, "Low": s * .997, "Close": s, "Volume": 1e6})


def test_tw_expiry():
    assert W.tw_expiry("202701") == dt.date(2027, 1, 20) and W.tw_expiry("202701W1") == dt.date(2027, 1, 6)
    assert W.tw_expiry("202701F2") == dt.date(2027, 1, 8) and W.tw_expiry("202613") is None and W.tw_expiry("x") is None


def test_parse_taifex():
    b = {"Date": "20261225", "Contract": "TXO", "ContractMonth(Week)": "202701", "StrikePrice": "30,000", "CallPut": "買權"}
    day, o = W.parse_taifex([{**b, "OpenInterest": "1,200", "TradingSession": "一般"}, {**b, "OpenInterest": "-", "TradingSession": "盤後"},
                             {**b, "CallPut": "賣權", "OpenInterest": "7"}, {**b, "Contract": "TEO", "OpenInterest": "99"}])
    assert day == "2026-12-25" and len(o) == 2 and o[o.side == "C"].oi.tolist() == [1200] and o.strike.iloc[0] == 30000
    with pytest.raises(ValueError, match="期交所"):
        W.parse_taifex([{"foo": 1}])


def test_parse_deribit():
    o = W.parse_deribit([{"instrument_name": "BTC-8JAN27-90000-C", "open_interest": 12.5}, {"instrument_name": "BTC-PERPETUAL", "open_interest": 9}])
    assert o.values.tolist() == [[dt.date(2027, 1, 8), 90000.0, "C", 12.5]]


def test_pick_expiries_keeps_monthly():
    day = dt.date(2026, 12, 28)
    e = W.pick_expiries([str(day + dt.timedelta(days=k)) for k in range(0, 90)], day)
    assert len(e) == W.MAX_EXP and "2027-01-15" in e and str(day) not in e and e == sorted(e)


def test_wall_sides_and_clear():
    e = dt.date(2027, 1, 15)
    o = pd.DataFrame([(e, k, s, v) for s, x in (("C", {90: 999, 101: 5, 105: 50, 110: 20, 150: 900}), ("P", {110: 999, 99: 5, 95: 30, 90: 25})) for k, v in x.items()], columns=["exp", "strike", "side", "oi"])
    c, p = W.wall(o, 100, "C", .2), W.wall(o, 100, "P", .2)
    assert c["strike"] == 105 and c["clear"] and c["second"] == 110 and p["strike"] == 95 and not p["clear"]
    assert W.wall(o, 200, "C", .2) is None


def test_reach_matches_simple_count():
    up, dn, sg = W.moves(_df())
    near, far = W.reach(up, sg[-1], .5), W.reach(up, sg[-1], 8)
    assert np.isnan(up[-W.H:]).all() and near > .6 > .1 > far and W.reach(dn, sg[-1], -.5) > .6 and W.reach(up[:100], sg[-1], 1) is None


def _arch(df, gap, a=600):
    c = df["Close"].to_numpy()
    return {str(df.index[i].date()): {"spot": float(c[i]), "call": float(c[i] * (1 + gap)), "put": float(c[i] * (1 - gap))} for i in range(a, len(c))}


def test_record_random_walls_do_nothing_and_no_early_verdict():
    notes = [r["note"] for d in map(lambda s: _df(seed=s), range(12)) for r in W.record(_arch(d, .03), d)["rows"]]
    assert len(notes) == 24 and sum(n != "看不出差別" for n in notes) <= 3
    d = _df()
    r = W.record(dict(list(_arch(d, .03).items())[-60:]), d)
    assert not r["ready"] and "還不能下結論" in r["text"] and all(x["n"] <= 6 for x in r["rows"])
    assert W.record({}, d)["days"] == 0


def test_record_detects_real_ceiling():
    d = _df(1600)
    d.loc[d.index[600:], ["High", "Low"]] = np.nan
    base = d["Close"].iloc[599]
    d.loc[d.index[600:], "Close"] = base * (1 + .012 * np.sin(np.arange(1000) * 2.1))
    d["High"], d["Low"] = d["High"].fillna(d["Close"] * 1.001), d["Low"].fillna(d["Close"] * .999)
    r = W.record({str(d.index[i].date()): {"spot": float(d["Close"].iloc[i]), "call": float(base * 1.016), "put": None} for i in range(640, 1600)}, d)
    assert r["rows"][0]["note"] == "比平常難突破" and r["rows"][1]["n"] == 0 and "確實" in r["text"]


def test_save_first_of_day_wins():
    assert W.save("SPY", "2026-12-24", 10., {"strike": 11}, None)["2026-12-24"]["call"] == 11
    assert W.save("SPY", "2026-12-24", 99., None, None)["2026-12-24"]["spot"] == 10


def test_read_and_ai(monkeypatch):
    monkeypatch.setattr(market, "FAKE", True)
    for s in ("SPY", "BTC-USD", "^TWII"):
        r = W.read(s)
        assert r["put"]["strike"] <= r["close"] <= r["call"]["strike"] and len(r["bars"]) <= 60
        json.dumps(r, allow_nan=False)
        assert five.check(f"上面的牆在 {W._p(r['call']['strike'])}", five._numbers(W.facts(r)))
    for s in ("2330.TW", "0050.TW", "TWD=X", "SOL-USD", "^GSPC"):
        with pytest.raises(ValueError, match="只支援"):
            W.read(s)
    assert all(five.check(t, set()) or five._numbers(t) for t in W.WHAT.values())


def test_all_zero_is_not_saved(monkeypatch):
    d = _df()
    o = pd.DataFrame([(d.index[-1].date() + dt.timedelta(days=9), 100., "C", 0.)], columns=["exp", "strike", "side", "oi"])
    monkeypatch.setattr(W, "fetch", lambda s: (o, d))
    with pytest.raises(ValueError, match="抓不到"):
        W.read("SPY")
    assert not W._load()
