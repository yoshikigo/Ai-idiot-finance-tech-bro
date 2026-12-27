"""櫃買指數、含息指數、2009 年開高低為 0 的 ETF：用 FinMind 補；抓不到時不能變空白或變成 0。"""
import types

import pandas as pd
import pytest

from ft_common import context, market, twhttp, twindex, twmarket

D = ["2009-08-11", "2009-08-12", "2009-08-13", "2009-08-14", "2009-08-17"]
PX = [(100, 102, 99, 101), (101, 103, 100, 102), (102, 104, 98, 100), (100, 101, 97, 98), (98, 100, 96, 99)]


def fake(monkeypatch, fail=False, seen=None):
    def go(url, params=None, ttl=0, **kw):
        (seen if seen is not None else []).append((params["dataset"], params["data_id"], ttl))
        if fail:
            raise RuntimeError("offline")
        if params["dataset"] == "TaiwanStockTotalReturnIndex":
            return {"status": 200, "data": [{"date": d, "price": p[3] * 2} for d, p in zip(D, PX)]}
        rows = [{"date": d, "open": o, "max": h, "min": lo, "close": c, "Trading_Volume": 10} for d, (o, h, lo, c) in zip(D, PX)]
        return {"status": 200, "data": rows + [{"date": "2009-08-18", "open": 0, "max": 0, "min": 0, "close": 0, "Trading_Volume": 0}]}
    monkeypatch.setattr(twhttp, "fetch_json", go)
    monkeypatch.setattr(market, "FAKE", False)
    monkeypatch.setattr(market, "_cache", {})
    monkeypatch.setattr(twmarket, "realtime", lambda s: {})


def test_otc_index_history(monkeypatch):
    fake(monkeypatch)
    d = market.history("^TWOII", "max", "1d")
    assert len(d) == 5 and list(d.iloc[0]) == [100, 102, 99, 101, 10] and str(d.index.tz) == "Asia/Taipei"
    w = market.history("^TWOII", "max", "1wk")
    assert len(w) == 2 and list(w.iloc[0])[:4] == [100, 104, 97, 98] and w.index[0].weekday() == 0
    assert market.history("^TWOII", "1d", "5m").empty
    assert len(market.raw_history("^TWOII", "2009-08-13")) == 3 and len(market.download(["^TWOII"], "2009-08-13")["^TWOII"]) == 3


def test_otc_today_bar_is_added_once(monkeypatch):
    fake(monkeypatch)
    q = {"time": "20090818 10:00:00", "open": 99., "high": 105., "low": 98., "last": 104.}
    monkeypatch.setattr(twmarket, "realtime", lambda s: {"^TWOII": q})
    d = twindex.history("^TWOII", "max")
    assert len(d) == 6 and list(d.iloc[-1])[:4] == [99, 105, 98, 104]
    q["time"] = "20090817 13:33:00"                                       # 已經有那天的正式資料
    assert len(twindex.history("^TWOII", "max")) == 5
    q.update(time="20090818 09:00:00", indicative=True)
    assert len(twindex.history("^TWOII", "max")) == 5


def test_total_return_index_keeps_official_close(monkeypatch):
    fake(monkeypatch)
    for s in ("^TWII-TR", "^TWOII-TR"):
        d = market.history(s, "max")
        assert list(d["Close"]) == [p[3] * 2 for p in PX] and d["High"].iloc[0] == 204 and d["Low"].iloc[0] == 198
        assert (d["High"] >= d[["Open", "Close"]].max(axis=1)).all()
    q = market.quotes(["^TWII-TR"])[0]
    assert q["last"] == 198 and q["prev"] == 196 and "含息" in q["name"]


def test_falls_back_to_old_disk_copy(monkeypatch):
    seen = []
    fake(monkeypatch, fail=True, seen=seen)
    with pytest.raises(RuntimeError):
        twindex.daily("^TWII-TR")
    assert seen[0][2] == 3600 and seen[1][2] > 30 * 86400


def zero_days():
    c = [50.5, 51., 50., 49., 49.5]                                        # 還原價剛好是當天收盤的一半
    i = pd.DatetimeIndex(D).tz_localize("Asia/Taipei")
    d = pd.DataFrame({"Open": c, "High": c, "Low": c, "Close": c, "Volume": 1.}, index=i)
    d.loc[i[2], ["Open", "Low"]] = 0
    return d


def test_zero_open_low_is_filled_with_real_prices(monkeypatch):
    fake(monkeypatch)
    yf = types.SimpleNamespace(Ticker=lambda s: types.SimpleNamespace(history=lambda **k: zero_days()))
    monkeypatch.setattr(market, "_yf", lambda: yf)
    d = market.history("0057.TW", "max", "1d")
    assert d["Open"].iloc[2] == pytest.approx(51) and d["Low"].iloc[2] == pytest.approx(49) and d["Close"].iloc[2] == 50
    assert d["Open"].iloc[1] == 51 and d["Low"].iloc[1] == 51                # 沒壞的那幾天不動


def test_zero_open_low_never_reaches_the_chart(monkeypatch):
    fake(monkeypatch, fail=True)
    yf = types.SimpleNamespace(Ticker=lambda s: types.SimpleNamespace(history=lambda **k: zero_days()))
    monkeypatch.setattr(market, "_yf", lambda: yf)
    d = market.history("0057.TW", "max", "1d")
    assert (d[["Open", "High", "Low", "Close"]] > 0).all().all() and d["Low"].iloc[2] == 50


def test_negative_prices_are_real_elsewhere():
    i = pd.bdate_range("2020-04-17", periods=3)
    d = pd.DataFrame({"Open": [18., 17., -14.], "High": [19., 17., 13.], "Low": [17., -40., -16.], "Close": [18., -37., 10.], "Volume": 1.}, index=i)
    assert market.clean_ohlcv(d)["Low"].tolist() == [17., -40., -16.]      # 2020 年 4 月的原油真的跌到負的


def test_names(monkeypatch):
    for q, s in (("櫃買指數", "^TWOII"), ("OTC", "^TWOII"), ("加權指數", "^TWII"), ("含息大盤", "^TWII-TR"), ("^twoii-tr", "^TWOII-TR")):
        assert context.resolve(q) == s
    assert {x["symbol"] for x in twindex.search("櫃買")} == {"^TWOII", "^TWOII-TR"} and twindex.search("A") == []
