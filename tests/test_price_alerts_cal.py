"""自訂到價提醒：剛設好不亂響、碰到一次、離開再碰才再響、分割不誤報。行事曆：解析預告表、確定與未確定分開、一個來源壞掉不影響其他。"""
import datetime as dt
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common")]
from ft_common import alerts as A, divcal as C, market, twmarket  # noqa: E402


@pytest.fixture
def P(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    w = {"px": [100.0] * 300, "k": 1.0}
    monkeypatch.setattr(market, "history", lambda s, p: pd.DataFrame({"Close": np.array(w["px"]) * w["k"]}, index=pd.bdate_range("2025-01-01", periods=len(w["px"]))))
    monkeypatch.setattr(twmarket, "zh_name", lambda s: None)
    A.configure({k: False for k in A.RULES}, [])
    A.pull("d0")
    return w


def _go(w, day, *px):
    w["px"] += px
    return A.pull(day)


def test_below_fires_once_then_rearms(P):
    r = A.add_price("0050.TW", "below", 90)
    assert not r["already"] and _go(P, "d1", 95.0) == ""
    t = _go(P, "d2", 89.5)
    assert "跌到你設的 90" in t and "收盤 89.5" in t and "不是買賣建議" in t
    assert _go(P, "d3", 88.0) == "" and _go(P, "d4", 90.5) == "" and _go(P, "d5", 89.0) == ""   # 沒離開 1% 以上，不重複
    assert _go(P, "d6", 92.0) == "" and "跌到你設的 90" in _go(P, "d7", 90.0)


def test_already_true_is_silent_until_it_leaves(P):
    r = A.add_price("0050.TW", "above", 80)
    assert r["already"] and _go(P, "d1", 101.0) == "" and _go(P, "d2", 70.0) == "" and "漲到你設的 80" in _go(P, "d3", 81.0)


def test_first_pull_after_adding_can_fire(P):
    A.add_price("0050.TW", "above", 110)
    assert "漲到" in _go(P, "d1", 111.0)


def test_move_ma_high(P):
    for k, v in (("move", 5), ("ma_down", 60), ("high", None)):
        A.add_price("AAPL", k, v)
    t = _go(P, "d1", 106.0)
    assert "一天漲了 6.0%" in t and "創一年新高" in t and "均線" not in t
    t = _go(P, "d2", 99.0)
    assert "一天跌了 6.6%" in t and "跌破 60 日均線" in t and "新高" not in t
    assert A.pull("d3") == ""                                       # 假日：沒有新的收盤價，不重複


def test_split_stops_instead_of_false_alarm(P):
    A.add_price("0050.TW", "below", 90)
    assert _go(P, "d1", 100.0) == ""
    P["k"] = .25
    t = _go(P, "d2", 100.0)
    assert "分割" in t and "跌到你設的" not in t
    assert _go(P, "d3", 100.0) == "" and "停用" in A.status()["rows"][0]["now"]


def test_limits_and_delete(P):
    with pytest.raises(ValueError):
        A.add_price("0050.TW", "below", 0)
    with pytest.raises(ValueError):
        A.add_price("0050.TW", "ma_up", 500)
    with pytest.raises(ValueError):
        A.add_price("0050.TW", "rsi", 5)
    ids = [A.add_price("0050.TW", "below", 10 + i)["id"] for i in range(A.PRICE_MAX)]
    with pytest.raises(ValueError, match="最多"):
        A.add_price("0050.TW", "below", 99)
    assert A.del_price(ids[0]) and not A.del_price(ids[0])
    with pytest.raises(ValueError, match="已經設過"):
        A.add_price("0050.TW", "below", 11)
    A.configure({}, ["0050.TW"])                                    # 存其他設定不會洗掉到價提醒
    assert len(A._load()["config"]["price"]) == A.PRICE_MAX - 1


# ------------------------------------------------------------------ 行事曆
TSE = [{"Date": "1160107", "Code": "00940", "Name": "元大台灣價值高息", "Exdividend": "息", "StockDividendRatio": "", "CashDividend": ""},
       {"Date": "1160104", "Code": "0056", "Name": "元大高股息", "Exdividend": "息", "StockDividendRatio": "", "CashDividend": "0.866000"},
       {"Date": "1160301", "Code": "2330", "Name": "台積電", "Exdividend": "息", "StockDividendRatio": "", "CashDividend": "6.0"},
       {"Date": "", "Code": "9999", "Name": "壞掉"}]


def test_parse_ex_both_spellings():
    r = C.parse_ex(TSE)
    assert [(x["code"], x["date"], x["cash"]) for x in r] == [("00940", "2027-01-07", None), ("0056", "2027-01-04", .866), ("2330", "2027-03-01", 6.0)]
    r = C.parse_ex([{"除權息日期": "116/01/12", "股票代號": "6488", "名稱": "環球晶", "除權息": "除權息", "無償配股率": "0.05", "現金股利": "3.5"},
                    {"Date": "1151226", "ExRightsExDividendDate": "20270113", "SecuritiesCompanyCode": "5347", "CompanyName": "世界", "ExRightsExDividend": "除息", "CashDividend": "4"}])
    assert r[0] == {"code": "6488", "name": "環球晶", "date": "2027-01-12", "kind": "權息", "cash": 3.5, "stock": .05} and r[1]["code"] == "5347" and r[1]["kind"] == "息" and r[1]["cash"] == 4


@pytest.fixture
def K(monkeypatch):
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())
    monkeypatch.setattr(twmarket, "lookup", lambda s: {"kind": "ETF" if s.startswith("00") else "股票", "name": "", "symbol": s})
    monkeypatch.setattr(twmarket, "zh_name", lambda s: None)
    monkeypatch.setattr(twmarket, "dividends", lambda s: {"VOO": [{"date": "2026-09-28", "amount": 1.7}, {"date": "2026-01-20", "amount": 1.6}], "00940.TW": [{"date": "2026-12-08", "amount": .05}]}.get(s, []))

    def y(s):
        if s == "VOO":
            raise RuntimeError("404")
        return {"NVDA": {"ex": dt.date(2027, 1, 5), "earn": [dt.date(2027, 1, 20), dt.date(2027, 1, 22)], "eps": 1.234}, "2330.TW": {"ex": None, "earn": [dt.date(2027, 5, 1)] * 2, "eps": None}}[s]
    monkeypatch.setattr(C, "_yahoo", y)

    def table(k):
        if k == "otc":
            raise RuntimeError("HTTP 500")
        return C.parse_ex(TSE)
    monkeypatch.setattr(C, "_table", table)
    from ft_common import events
    monkeypatch.setattr(events, "list_events", lambda *a, **k: [{"date": "2027-01-28", "title_final": "Fed 利率決策"}])


def test_calendar(K):
    r = C.read(["^TWII", "0056.TW", "00940.TW", "2330.TW", "NVDA", "VOO", "BTC-USD"], dt.date(2026, 12, 27))
    by = {(x["symbol"], x["kind"]): x for x in r["rows"]}
    assert by["0056.TW", "ex"]["date"] == "2027-01-04" and "0.866" in by["0056.TW", "ex"]["detail"] and by["0056.TW", "ex"]["in"] == 8 and by["0056.TW", "ex"]["wd"] == "一"
    assert "還沒公布" in by["00940.TW", "ex"]["detail"] and "0.05" in by["00940.TW", "ex"]["detail"] and not by["00940.TW", "ex"]["est"]
    assert by["NVDA", "earn"]["est"] and "01/20～01/22" in by["NVDA", "earn"]["detail"] and not by["NVDA", "ex"]["est"]
    assert by["VOO", "ex"]["est"] and "2026-01-20" in by["VOO", "ex"]["detail"]   # 還沒公布，只說去年同一段時間有
    assert r["quiet"] == ["2330"] and r["fails"] == ["上櫃除息預告表"] and r["symbol"].startswith("0056.TW")
    rule = [x for x in r["rows"] if x["kind"] == "rule"]
    assert len(rule) == 2 and "12 月" in rule[0]["detail"] and "1 月" in rule[1]["detail"] and r["count"]["macro"] == 1
    assert [x["code"] for x in r["all"]] == ["0056", "00940"] and all(x["mine"] for x in r["all"])
    json.dumps(r, allow_nan=False)
    assert "0.866" in C.facts(r)
    with pytest.raises(ValueError):
        C.read(["^TWII", "BTC-USD"])


def test_calendar_never_touches_private_data():
    src = (ROOT / "common/ft_common/divcal.py").read_text()
    assert not any(x in src for x in ("holdings", "dca_plans", "trades", "import auth", "ledger"))


def test_api(tmp_path, monkeypatch):
    import importlib
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    monkeypatch.setenv("FT_PUBLIC_HOSTS", "fin.example.com")
    monkeypatch.setattr(market, "FAKE", True)
    monkeypatch.setattr(twmarket, "FAKE", True)
    sys.path.insert(0, str(ROOT / "terminal"))
    import auth
    importlib.reload(auth)
    import app as T
    importlib.reload(T)
    from fastapi.testclient import TestClient
    H, c, pub = {"X-FT": "1"}, TestClient(T.app), TestClient(T.app, base_url="https://fin.example.com")
    j = {"s": "0050", "kind": "below", "v": "10"}
    r = c.post("/api/alerts/price", json=j, headers=H)
    assert r.status_code == 200 and c.post("/api/alerts/price", json=j).status_code == 403
    for bad in ({**j, "v": "abc"}, {**j, "v": "nan"}, {**j, "s": ""}, {**j, "kind": "x"}):
        assert c.post("/api/alerts/price", json=bad, headers=H).status_code == 400
    auth.create_user("alice", "correct-horse-1")
    pub.post("/api/auth/login", json={"username": "alice", "password": "correct-horse-1"}, headers=H)
    assert pub.post("/api/alerts/price", json=j, headers=H).status_code == 403 and pub.delete(f"/api/alerts/price/{r.json()['id']}", headers=H).status_code == 403
    assert any(x["rule"] == "price" for x in c.get("/api/alerts").json()["rows"])
    assert c.delete(f"/api/alerts/price/{r.json()['id']}", headers=H).status_code == 200 and c.delete("/api/alerts/price/zzz", headers=H).status_code == 404
    d = c.get("/api/divcal").json()                                # 空白＝自選清單
    assert d["rows"] and "2330.TW" in d["q"]["s"] and "^TWII" not in d["q"]["s"]
    assert c.get("/api/divcal", params={"s": "2330,NVDA"}).json()["q"]["s"] == "2330.TW,NVDA"
