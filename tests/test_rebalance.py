"""目標配置與再平衡：偏離、整股建議、現金、每日淨值（純計算＋API 與帳號隔離）。"""
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "common"))

from ft_common import rebalance as R  # noqa: E402


def _row(sym, shares, last, ccy="TWD", fx=1.0):
    return {"symbol": sym, "name": sym, "shares": shares, "last": last, "currency": ccy, "fx": fx,
            "value_twd": shares * last * fx, "basis": shares * last}


def test_plan_whole_shares_units_and_cash():
    rows = [_row("2330.TW", 100, 1000.0),            # 100,000 TWD
            _row("NVDA", 10, 100.0, "USD", 30.0),    # 30,000 TWD
            _row("7203.T", 100, 2000.0, "JPY", 0.2)]  # 40,000 TWD
    out = R.plan(rows, {"TWD": 30000}, {"2330.TW": 40, "NVDA": 30, "7203.T": 20}, {"USD": 30.0, "JPY": 0.2}, gap_pp=5)
    it = {x["key"]: x for x in out["items"]}
    assert out["total"] == 200000 and out["cash_target"] == 10 and out["cash_target_auto"]
    # 2330: 50% vs 40% → sell 20,000 TWD = 20 shares (零股)
    assert it["2330.TW"]["action"] == "sell" and it["2330.TW"]["units"] == 20 and it["2330.TW"]["drift"] == pytest.approx(10)
    # NVDA: 15% vs 30% → buy 30,000 TWD = 1,000 USD = 10 shares
    assert it["NVDA"]["action"] == "buy" and it["NVDA"]["units"] == 10 and it["NVDA"]["amount_twd"] == pytest.approx(30000)
    # 7203.T: 20% vs 20% → nothing
    assert it["7203.T"]["action"] == "none"
    assert it["CASH"]["after_twd"] == pytest.approx(30000 + 20000 - 30000)
    # 整張: 20,000 TWD isn't one 1,000-share lot of a 1,000 TWD stock
    out = R.plan(rows, {"TWD": 30000}, {"2330.TW": 40, "NVDA": 30, "7203.T": 20}, {"USD": 30.0, "JPY": 0.2}, lot_tw=1000)
    assert {x["key"]: x for x in out["items"]}["2330.TW"]["action"] == "too_small"
    # Tokyo trades in 100s: 23.5% → 30% is ~11,000 TWD ≈ 28 shares, not one 100-share unit
    out = R.plan(rows, {}, {"7203.T": 30}, {"JPY": 0.2}, gap_pp=5)
    t = {x["key"]: x for x in out["items"]}["7203.T"]
    assert t["lot"] == 100 and t["action"] == "too_small"


def test_plan_notes_and_untargeted():
    rows = [_row("2330.TW", 10, 1000.0), _row("0050.TW", 100, 100.0)]
    out = R.plan(rows, {}, {"2330.TW": 80, "CASH": 30, "2454.TW": 5}, {}, gap_pp=5)
    it = {x["key"]: x for x in out["items"]}
    assert it["0050.TW"]["action"] == "no_target"
    assert any("超過 100%" in n for n in out["notes"]) and any("2454.TW" in n for n in out["notes"])
    assert any("現金會不夠" in n for n in out["notes"])  # buying 2330 with no cash
    assert R.lot_size("FUND:ABC") == 0 and R.lot_size("BTC-USD") == 0 and R.lot_size("AAPL") == 1


def test_snapshot_needs_every_price():
    rows = [_row("2330.TW", 10, 1000.0)]
    s = R.snapshot(rows, 5000)
    assert s["total_twd"] == 15000 and s["alloc"] == {"2330.TW": 66.67, "CASH": 33.33}
    assert R.snapshot(rows + [{"symbol": "X", "value_twd": None}], 0) is None


def test_rebalance_api_and_isolation(tmp_path, monkeypatch):
    import importlib
    import os
    from ft_common import market, twmarket
    monkeypatch.setattr(market, "FAKE", True)
    monkeypatch.setattr(twmarket, "FAKE", True)
    monkeypatch.setenv("FT_FAKE_DATA", "1")
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    monkeypatch.setenv("FT_WORLD", "0")
    sys.path.insert(0, str(ROOT / "terminal"))
    import auth
    importlib.reload(auth)
    auth.DB = tmp_path / "users.sqlite"
    if "app" in sys.modules:
        importlib.reload(sys.modules["app"])
    import app as appmod
    from fastapi.testclient import TestClient
    c = TestClient(appmod.app)
    H = {"x-ft": "1"}
    assert c.get("/api/me/rebalance").status_code == 401
    c.post("/api/auth/register", json={"username": "dora", "password": "dora-secret-1"}, headers=H)
    c.post("/api/me/holdings", json={"symbol": "2330.TW", "shares": 100, "cost": 500}, headers=H)
    c.post("/api/me/holdings", json={"symbol": "0050.TW", "shares": 100, "cost": 100}, headers=H)
    assert c.put("/api/me/rebalance", json={"targets": {"2330.TW": 150}}, headers=H).status_code == 400
    assert c.put("/api/me/rebalance", json={"targets": {"2330.TW": 50, "0050.TW": 40}, "cash": {"TWD": 10000},
                                           "gap_pp": 5, "lot_tw": 1}).status_code == 403  # no X-FT
    assert c.put("/api/me/rebalance", json={"targets": {"2330.TW": 50, "0050.TW": 40}, "cash": {"TWD": 10000},
                                           "gap_pp": 5, "lot_tw": 1}, headers=H).status_code == 200
    d = c.get("/api/me/rebalance").json()
    assert d["settings"]["targets"] == {"2330.TW": 50, "0050.TW": 40} and d["cash_twd"] == 10000
    assert {x["key"] for x in d["items"]} == {"2330.TW", "0050.TW", "CASH"} and d["cash_target"] == 10
    c.get("/api/me/holdings")  # records today's snapshot
    nav = c.get("/api/me/nav").json()["rows"]
    assert len(nav) == 1 and nav[0]["cash"] == 10000 and "CASH" in nav[0]["alloc"]
    assert auth.record_nav_all() == 1
    # another user sees none of it
    c.cookies.clear()
    c.post("/api/auth/register", json={"username": "eve", "password": "eve-secret-12"}, headers=H)
    e = c.get("/api/me/rebalance").json()
    assert e["settings"]["targets"] == {} and e["items"] == [] and c.get("/api/me/nav").json()["rows"] == []
    os.environ.pop("FT_FAKE_DATA", None)
