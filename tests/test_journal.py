"""交易日誌：拆解加總、分割、賣出、隨機基準、匯入、帳號隔離。"""
import datetime as dt
import importlib
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "common"))
from ft_common import journal as J  # noqa: E402

H = {"x-ft": "1"}


def _px(c, start="2024-01-01", split=1.0, adj=None):
    c = np.asarray(c, float)
    return pd.DataFrame({"adj": c if adj is None else adj, "low": c * .99, "high": c * 1.01, "close": c, "split": split},
                        index=pd.bdate_range(start, periods=len(c)))


def _t(px, k, sh=10, side="buy", fee=0.0):
    return {"side": side, "date": px.index[k].date().isoformat(), "shares": sh, "price": float(px.close.iloc[k]), "fee": fee}


def test_effects_add_up():
    px = _px(100 + 20 * np.sin(np.arange(300) / 15) + np.arange(300) * .1)
    ts = [_t(px, 10, fee=5), _t(px, 80, 20), _t(px, 150, 5), _t(px, 200, 12, "sell", fee=7)]
    r = J.analyse_symbol(ts, px, None)
    now = px.close.iloc[-1]
    money = sum((-1 if t["side"] == "buy" else 1) * t["shares"] * t["price"] - t["fee"] for t in ts) + 23 * now
    assert r["pnl"] == pytest.approx(money)                                       # 沒有配息時＝實際損益
    assert r["pnl"] == pytest.approx(r["timing"]["dca_pnl"] + r["timing"]["effect"] + r["sell_effect"])
    assert r["sell_effect"] == pytest.approx(12 * (ts[3]["price"] - now) - 7)


def test_luck_benchmark():
    c = 100 + 20 * np.sin(np.arange(300) / 10)
    px = _px(c)
    lows = [int(np.argmin(c[a:a + 63])) + a for a in (0, 63, 126, 189)]
    highs = [int(np.argmax(c[a:a + 63])) + a for a in (0, 63, 126, 189)]
    g, b = (J.analyse_symbol([_t(px, k) for k in ks], px, None)["timing"] for ks in (lows, highs))
    assert g["verdict"] == "good" and g["effect"] > 0 and g["avg"] < g["dca_avg"]
    assert b["verdict"] == "bad" and b["effect"] < 0
    rng = np.random.default_rng(1)                                                # 亂買：大約 10% 會落在兩端
    v = []
    for s in range(200):
        px = _px(100 * np.exp(np.cumsum(rng.normal(0, .02, 260))))
        ks = np.sort(rng.integers(0, 260, 6))
        t = J.analyse_symbol([_t(px, int(k)) for k in ks], px, None, sims=500)["timing"]
        if t:
            v.append(t["verdict"])
    assert v.count("same") / len(v) > .8
    few = J.analyse_symbol([_t(px, 5), _t(px, 200)], px, None)
    assert few["timing"] is None and "至少要 3 次" in few["timing_note"]


def test_split_and_dividend(monkeypatch):
    """第 100 天 1 拆 4：填當時的價格，或填券商調整後的價格，結果要一樣。"""
    idx = pd.bdate_range("2024-01-01", periods=200)
    raw = pd.DataFrame({"Close": 50.0, "Low": 49.5, "High": 50.5, "Adj": 48.0, "Split": 0.0}, index=idx)
    raw.iloc[100, raw.columns.get_loc("Split")] = 4.0
    raw.iloc[150:, raw.columns.get_loc("Adj")] = 50.0
    monkeypatch.setattr(J.market, "raw_history", lambda *a: raw)
    px = J.frame("0050.TW", idx[0].date())
    assert px.split.iloc[99] == 4 and px.split.iloc[100] == 1 and px.close.iloc[0] == 200
    d = idx[10].date().isoformat()
    e = idx[199].date().isoformat()
    a = J.analyse_symbol([{"side": "buy", "date": d, "shares": 10, "price": 200, "fee": 0}, {"side": "sell", "date": e, "shares": 40, "price": 50, "fee": 0}], px, None)
    b = J.analyse_symbol([{"side": "buy", "date": d, "shares": 40, "price": 50, "fee": 0}], px, None)
    assert a["value"] == pytest.approx(0) and a["pnl"] == pytest.approx(b["pnl"]) == pytest.approx(2000 * (50 / 48 - 1))
    with pytest.raises(ValueError, match="差太多"):
        J.analyse_symbol([{"side": "buy", "date": d, "shares": 1, "price": 120, "fee": 0}], px, None)
    with pytest.raises(ValueError, match="比手上的多"):
        J.analyse_symbol([{"side": "sell", "date": e, "shares": 1, "price": 50, "fee": 0}], px, None)


def test_fx():
    px = _px([10.0] * 200)
    fx = pd.Series(np.linspace(30, 33, 200), index=px.index)
    r = J.analyse_symbol([_t(px, 0, 10)], px, fx)
    assert r["cost"] == pytest.approx(3000) and r["pnl"] == pytest.approx(300)


def test_parse():
    res = {"2330": "2330.TW", "台積電": "2330.TW", "VOO": "VOO"}.get
    ts, er = J.parse('成交日期,股票代號,買賣別,成交股數,成交價,手續費,交易稅\n115/03/05,2330,現股買進,"1,000",950.5,20,0\n20260401,台積電,賣,500,"1,000",20,1500\n2026/4/2,9999,買,1,1,0,0\n2026/13/2,2330,買,1,1,0,0', res)
    assert ts[0] | {"note": ""} == {"symbol": "2330.TW", "side": "buy", "date": "2026-03-05", "shares": 1000, "price": 950.5, "fee": 20, "note": ""}
    assert ts[1]["side"] == "sell" and ts[1]["fee"] == 1520 and len(er) == 2 and "第 4 列" in er[0]
    ts, er = J.parse("2026-03-05\tVOO\tbuy\t2\t500", res)
    assert len(ts) == 1 and not er and ts[0]["fee"] == 0
    assert J.parse("日期,代號\n2026-01-01,2330", res)[1][0].startswith("標題列找不到")
    assert len(J.new_only(ts + ts, ts)) == 1
    for bad in ({"shares": float("nan")}, {"date": (dt.date.today() + dt.timedelta(days=2)).isoformat()}, {"price": 0}):
        with pytest.raises(ValueError):
            J.clean(**({"sym": "VOO", "side": "buy", "date": "2026-01-05", "shares": 1, "price": 1, "fee": 0} | bad))


def test_api_private(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    from ft_common import market, twmarket
    monkeypatch.setattr(market, "FAKE", True)
    monkeypatch.setattr(twmarket, "FAKE", True)
    sys.path.insert(0, str(ROOT / "terminal"))
    import auth
    importlib.reload(auth)
    import app as appmod
    importlib.reload(appmod)
    from fastapi.testclient import TestClient
    a, b = TestClient(appmod.app), TestClient(appmod.app)
    assert a.get("/api/me/trades").status_code == 401
    for c, n in ((a, "alice"), (b, "bobby")):
        auth.create_user(n, "correct-horse-1")
        c.post("/api/auth/login", json={"username": n, "password": "correct-horse-1"}, headers=H)
    h = market.raw_history("VOO", "2025-01-01")
    txt = "\n".join(f"{h.index[k].date()},VOO,買,2,{h.Close.iloc[k]:.2f},1" for k in (5, 60, 120, 200))
    assert a.post("/api/me/trades/import", json={"text": txt}).status_code == 403
    assert a.post("/api/me/trades/import", json={"text": txt}, headers=H).json()["added"] == 4
    assert a.post("/api/me/trades/import", json={"text": txt}, headers=H).json() == {"added": 0, "skipped": 4, "errors": [], "n_errors": 0}
    assert a.post("/api/me/trades", json={"symbol": "VOO", "side": "hold", "date": "2025-02-03", "shares": 1, "price": 1}, headers=H).status_code == 400
    d = a.get("/api/me/trades").json()
    assert d["total"]["n_buy"] == 4 and d["rows"][0]["timing"] and not d["errors"]
    assert b.get("/api/me/trades").json()["trades"] == []
    tid = d["trades"][0]["id"]
    assert b.delete(f"/api/me/trades/{tid}", headers=H).status_code == 404
    assert a.delete(f"/api/me/trades/{tid}", headers=H).status_code == 200
