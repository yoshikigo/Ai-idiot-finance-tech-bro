"""今天（一頁看完）：一格壞掉不影響其他格、規則挑出要注意的事、持股和到價提醒不會進 AI。"""
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common")]
from ft_common import home as H, market, twmarket  # noqa: E402

CAL = {"rows": [{"date": "2026-12-28", "wd": "一", "in": 1, "kind": "ex", "symbol": "0056.TW", "name": "0056", "title": "除息", "est": False, "detail": ""},
                {"date": "2027-01-10", "wd": "日", "in": 14, "kind": "rule", "symbol": None, "name": None, "title": "月營收", "est": False, "detail": ""},
                {"date": "2027-01-20", "wd": "三", "in": 24, "kind": "earn", "symbol": "NVDA", "name": "NVDA", "title": "財報", "est": True, "detail": ""}], "fails": []}


@pytest.fixture
def W(monkeypatch):
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())
    monkeypatch.setattr(twmarket, "zh_name", lambda s: None)
    px = {"^TWII": -2.6, "^GSPC": .3, "BTC-USD": 3.0, "2330.TW": 1.0, "NVDA": -4.0}
    monkeypatch.setattr(market, "quotes", lambda ss: [{"symbol": s, "last": 100.0, "pct": px.get(s)} for s in ss])
    monkeypatch.setattr(H.weather, "read", lambda m: {"state": "wild" if m == "tw" else "up", "label": "混亂" if m == "tw" else "趨勢往上", "what": "上下都很大。", "days": 7})
    monkeypatch.setattr(H.econtemp, "read", lambda m: {"head": {"zone": "綠燈", "date": "2026-11"}})
    monkeypatch.setattr(H.digest, "read", lambda: {"date": "2026-12-27", "ai": {"headline": "沒有大事", "points": [{"text": "甲"}]}})
    monkeypatch.setattr(H.alerts, "status", lambda: {"rows": [{"rule": "price", "name": "0050 跌到 180 以下", "now": "收盤 179", "on": True}, {"rule": "price", "name": "x", "error": "e", "on": False}, {"rule": "light", "name": "燈"}], "log": [], "pulled": None, "stale": False})
    monkeypatch.setattr(H.divcal, "read", lambda s: CAL)


def test_picks_what_matters(W):
    r = H.read(["^TWII", "2330.TW", "NVDA", "FUND:1"])
    t = " ".join(x["text"] for x in r["watch"])
    assert "加權指數最近一天跌 2.6%" in t and "混亂" in t and "0050 跌到 180 以下" in t and "明天：0056 除息" in t
    assert "S&P" not in t and "比特幣" not in t and "NVDA" not in t and "趨勢往上" not in t
    assert [x["symbol"] for x in r["quotes"]["up"]] == ["2330.TW"] and [x["symbol"] for x in r["quotes"]["down"]] == ["NVDA"]
    assert r["alerts"]["n"] == 2 and len(r["calendar"]["rows"]) == 2 and r["fails"] == []
    json.dumps(r, allow_nan=False)


def test_ai_never_sees_private_things(W):
    f = H.facts(H.read(["2330.TW"]))
    assert "加權指數 -2.6%" in f and "0056 除息" in f and "180" not in f and "提醒" not in f
    src = (ROOT / "common/ft_common/home.py").read_text()
    assert not any(x in src for x in ("holdings", "dca_plans", "trades", "import auth", "ledger"))


def test_one_box_down_keeps_the_rest(W, monkeypatch):
    boom = lambda *a, **k: 1 / 0  # noqa: E731
    for m, n in ((H.weather, "read"), (H.divcal, "read"), (H.alerts, "status")):
        monkeypatch.setattr(m, n, boom)
    r = H.read(["2330.TW"])
    assert sorted(r["fails"]) == sorted(["市場天氣", "行事曆", "提醒"]) and r["quotes"] and r["digest"] and r["watch"]
    H.facts(r)
    monkeypatch.setattr(market, "quotes", boom)
    H.facts(H.read(["2330.TW"]))


def test_empty_watchlist(W):
    r = H.read([])
    assert r["calendar"] is None and r["quotes"]["n"] == 0 and "行事曆" not in r["fails"]
