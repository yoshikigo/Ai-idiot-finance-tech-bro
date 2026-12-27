"""ETF 比較：同一天起算、總報酬與殖利率分開、資料異常要標出來。加密市場溫度：單位、方向、來源壞掉一個不影響其他。"""
import datetime as dt
import importlib
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "common"))
from ft_common import cryptomood as M  # noqa: E402
from ft_common import etfcmp as C  # noqa: E402
from ft_common import market, twmarket  # noqa: E402

TODAY = dt.date.today()


def _px(adj0, adj1, raw0=None, raw1=None, days=700):
    ix = pd.bdate_range(end=pd.Timestamp(TODAY), periods=days)
    f = lambda a, b: np.linspace(a, b, days)  # noqa: E731
    return pd.DataFrame({"Close": f(raw0 or adj0, raw1 or adj1), "Adj": f(adj0, adj1)}, index=ix)


@pytest.fixture
def set_px(monkeypatch):
    def go(px, div=None):
        market._cache.clear()
        monkeypatch.setattr(market, "FAKE", False)
        monkeypatch.setattr(market, "raw_history", lambda s, start: px[s][px[s].index >= pd.Timestamp(start)])
        monkeypatch.setattr(twmarket, "dividends", lambda s, years=5: (div or {}).get(s, []))
        monkeypatch.setattr(twmarket, "zh_name", lambda s: None)
    yield go
    market._cache.clear()


def test_same_start_and_late_listing(set_px):
    old, new = _px(100, 200), _px(10, 11, days=60)
    set_px({"A.TW": old, "B.TW": new})
    r = C.read(["A.TW", "B.TW"], "1y")
    assert r["from"] == str(new.index[0].date()) and [x["symbol"] for x in r["limit"]] == ["B.TW"]
    a = next(x for x in r["rows"] if x["symbol"] == "A.TW")
    assert a["total"] == pytest.approx((200 / old["Adj"].iloc[-60] - 1) * 100)     # 老的也從新的上市那天算
    assert r["ret"]["A.TW"][0] == r["ret"]["B.TW"][0] == 0
    json.dumps(r, allow_nan=False)


def test_yield_is_not_return(set_px):
    d = [{"date": (TODAY - dt.timedelta(days=30 * k + 5)).isoformat(), "amount": 1.0} for k in range(12)]
    set_px({"HI.TW": _px(80, 90, 110, 80), "LO.TW": _px(50, 90)}, {"HI.TW": d})
    r = C.read(["HI.TW", "LO.TW"], "1y")
    hi = next(x for x in r["rows"] if x["symbol"] == "HI.TW")
    assert hi["yield"] == pytest.approx(15) and hi["price"] < 0 < hi["total"] and "股價本身是跌的" in hi["note"]
    assert r["rows"][0]["symbol"] == "LO.TW" and "總報酬排第 2" in r["points"][1]


def test_missing_dividends_are_not_zero_and_jumps_flagged(set_px):
    bad = _px(100, 110)
    bad.iloc[-5:] /= 4                                                              # 分割沒調整
    set_px({"P.TW": _px(80, 100, 100, 100), "Z.TW": _px(80, 100), "BAD.TW": bad})
    r = C.read(["P.TW", "Z.TW", "BAD.TW"], "1y")
    by = {x["symbol"]: x for x in r["rows"]}
    assert by["P.TW"]["yield"] is None and by["Z.TW"]["yield"] == 0
    assert by["BAD.TW"]["jump"] and "先不要相信" in by["BAD.TW"]["note"] and not any("BAD" in p for p in r["points"])


def test_drawdown_and_limits(set_px):
    p = _px(100, 100)
    p.iloc[-100:-50] = 150
    p.iloc[-50:] = 120
    set_px({"A.TW": p, "B.TW": _px(1, 2)})
    a = next(x for x in C.read(["A.TW", "B.TW"], "1y")["rows"] if x["symbol"] == "A.TW")
    assert a["mdd"] == pytest.approx(-20) and a["now_dd"] == pytest.approx(-20)
    for syms, rng in ((["A.TW"], "1y"), (["A.TW", "A.TW"], "1y"), (["A.TW", "B.TW"], "9y"), ([f"{i}" for i in range(13)], "1y")):
        with pytest.raises(ValueError):
            C.read(syms, rng)


# ------------------------------------------------------------------ 加密市場溫度
def test_okx_paging_and_units(monkeypatch):
    market._cache.clear()
    monkeypatch.setattr(market, "FAKE", False)
    now = int(dt.datetime.now().timestamp() * 1000) // M.DAY * M.DAY
    rows = [{"fundingTime": str(now - k * M.DAY // 3), "fundingRate": "9", "realizedRate": "-0.0001"} for k in range(270)]

    def get(url, params):
        if "funding" in url:
            a = int(params.get("after") or 9e15)
            return {"code": "0", "data": [x for x in rows if int(x["fundingTime"]) < a][:100]}
        return {"code": "0", "data": [[str(now - k * M.DAY), str(2e9 if k < 30 else 1e9), "1"] for k in range(60)]}
    monkeypatch.setattr(M, "_get", get)
    assert len(M._funding_rows("BTC")) == 270
    f = M._funding("BTC")
    assert f["day"] == pytest.approx(-0.03) and f["side"] == "short"                # 一天收三次，每次 0.01%
    o = M._oi("BTC")
    assert o["usd"] == 2e9 and o["chg"] == pytest.approx(100)
    market._cache.clear()


def test_one_source_down(monkeypatch):
    market._cache.clear()
    monkeypatch.setattr(market, "FAKE", True)
    monkeypatch.setattr(M, "_fng_rows", lambda: (_ for _ in ()).throw(TimeoutError()))
    r = M.read()
    assert r["fng"] is None and r["coins"]["BTC"]["funding"] and "恐懼與貪婪指數" in r["errors"][0] and "恐懼與貪婪指數" not in M.facts(r)
    monkeypatch.setattr(M, "_funding", lambda c: 1 / 0)
    monkeypatch.setattr(M, "_oi", lambda c: 1 / 0)
    assert M.read()["own"]["rows"]                                                  # 還有各幣自己的分數可看
    monkeypatch.setattr(M.spotflow, "fear", lambda f: 1 / 0)
    with pytest.raises(ValueError):
        M.read()
    market._cache.clear()


def test_record_detects_only_real_difference():
    ix = pd.date_range("2018-02-01", periods=3000)
    rng = np.random.default_rng(1)
    names = list(M.ZONES)
    rows = [(str(d.date()), 50, names[int(k)]) for d, k in zip(ix, np.repeat(rng.integers(0, 5, 100), 30))]
    flat = pd.Series(100 * np.exp(np.cumsum(rng.normal(0, .02, 3000))), index=ix)
    r = M._record(rows, flat)
    assert "看不出明顯差別" in r["text"] and sum(x["n"] for x in r["rows"]) == r["n"]


def test_api(tmp_path, monkeypatch):
    market._cache.clear()
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    monkeypatch.setattr(market, "FAKE", True)
    monkeypatch.setattr(twmarket, "FAKE", True)
    sys.path.insert(0, str(ROOT / "terminal"))
    import app as appmod
    importlib.reload(appmod)
    from fastapi.testclient import TestClient
    from ft_common import ollama
    c = TestClient(appmod.app)
    d = c.get("/api/etfcmp", params={"s": "0050,0056", "n": "1y"}).json()
    assert d["q"] == {"s": "0050.TW,0056.TW", "n": "1y"} and len(d["rows"]) == 2
    assert c.get("/api/etfcmp", params={"s": "0050"}).status_code == 400
    assert c.get("/api/etfcmp", params={"s": ",".join(["0050"] * 13)}).status_code == 400
    monkeypatch.setattr(ollama, "ask", lambda *a, **k: json.dumps({"summary": "大家一起出發。", "yield": "建議買進。", "remind": "漲了 987.6%"}))
    a = c.post("/api/etfcmp/ai", json=d["q"], headers={"X-FT": "1"}).json()
    assert a["notes"] == {"summary": "大家一起出發。"} and a["dropped"] == 2
    assert c.get("/api/etfcmp", params=d["q"]).json()["ai"]["notes"] and "ai" not in c.get("/api/etfcmp", params={**d["q"], "n": "ytd"}).json()
    assert c.get("/api/cryptomood").json()["fng"]["zone"]
    market._cache.clear()


def test_pain_index_and_time_under_water():
    i = pd.to_datetime(["2026-01-01", "2026-01-11", "2026-01-21", "2026-03-01", "2026-03-11", "2026-04-20"])
    r = C.pain(pd.Series([100., 90, 80, 100, 110, 99], index=i))
    assert r["ulcer"] == pytest.approx(((0 + 100 + 400 + 0 + 0 + 100) / 6) ** .5)
    assert (r["under_days"], r["under_from"], r["under_to"], r["under_open"]) == (59, "2026-01-01", "2026-03-01", False)
    r = C.pain(pd.Series([100., 90, 80], index=i[:3]))
    assert r["under_open"] and r["under_days"] == 20
    assert C.pain(pd.Series([1., 2, 3], index=i[:3]))["ulcer"] == 0


def _walk(seed, n=260, sd=.01):
    return np.random.default_rng(seed).normal(0, sd, n)


def _s(r, name="x"):
    return pd.Series(100 * np.cumprod(1 + np.asarray(r)), index=pd.bdate_range(end="2026-12-24", periods=len(r)), name=name)


def test_pair_sync_and_bad_days():
    m = _walk(1)
    d = C.pair(_s(m), _s(m * 2 + _walk(2, sd=.001)), _s(m), False)
    assert d["corr"] > .98 and d["label"] == "幾乎是同一籃" and d["ratio"] == pytest.approx(2, abs=.05) and d["wild"] == 1
    assert d["bad"]["n"] == 25 and d["bad"]["both"] == 25 and d["unit"] == "天"
    d = C.pair(_s(m), _s(_walk(3)), _s(m), False)
    assert abs(d["corr"]) < .2 and d["label"] == "有分散到" and d["bad"]["both"] < 20
    assert C.pair(_s(m), _s(-m), None, False)["label"] == "常常相反"
    assert C.pair(_s(m[:40]), _s(m[:40]), None, False) is None


def test_time_zones_do_not_fake_diversification():
    """美股的漲跌隔天才反映在台股：用每天比會以為有分散，用每週比才看得出來。"""
    m = _walk(4, 520)
    us, tw = _s(m), _s(np.r_[0, m[:-1]])
    assert abs(C.pair(us, tw, None, False)["corr"]) < .2
    w = C.pair(us, tw, None, True)
    assert w["corr"] > .6 and w["unit"] == "週"


def test_baskets_need_every_pair_in_sync():
    k = lambda a, b: frozenset((a, b))  # noqa: E731
    assert C.baskets(list("abc"), {k("a", "b"): .95, k("b", "c"): .95, k("a", "c"): .8}) == [["a", "b"], ["c"]]
    assert C.baskets(list("ab"), {k("a", "b"): .5}) == [["a"], ["b"]]


def test_overlap_text(set_px):
    m = _walk(5)
    f = lambda r: pd.DataFrame({"Adj": _s(r), "Close": _s(r)})  # noqa: E731
    px = {"0050.TW": f(m), "006208.TW": f(m + _walk(6, sd=.0005)), "00679B.TW": f(_walk(7))}
    rows = [{"symbol": s, "name": None} for s in px]
    o = C.overlap(px, rows, pd.Timestamp("2025-01-01"), lambda s: pd.DataFrame())
    assert "0050、006208 幾乎一起漲跌" in o["text"] and "3 檔合起來，大約只有 2 籃" in o["text"] and len(o["pairs"]) == 3
    assert "0050 最差的 25 天裡，有 25 天兩檔一起跌" in o["pairs"][0]["text"]
    assert C.overlap(px, rows[:1], pd.Timestamp("2025-01-01"), None) is None
