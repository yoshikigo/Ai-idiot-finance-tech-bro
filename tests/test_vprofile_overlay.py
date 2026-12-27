"""分價量：總量不變、和手算一致、檢查不偷看未來。走勢疊圖：同一天起算、晚上市的要延後、和主角的差。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common")]
from ft_common import market  # noqa: E402
from ft_common import overlay as O  # noqa: E402
from ft_common import vprofile as V  # noqa: E402


@pytest.fixture(autouse=True)
def _nocache(monkeypatch):
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())


def _df(c, vol=1e6, hl=.01, start="2017-01-02"):
    c = pd.Series(np.asarray(c, float), index=pd.bdate_range(start, periods=len(c)))
    return pd.DataFrame({"Open": c, "High": c * (1 + hl), "Low": c * (1 - hl), "Close": c, "Volume": np.broadcast_to(vol, len(c)).astype(float)})


def test_profile_hand_calc():
    e, v = V.profile(np.array([0., 5., 10.]), np.array([10., 5., 10.]), np.array([100., 30., 7.]), 10)
    assert v.sum() == pytest.approx(137) and v[0] == pytest.approx(10)
    assert v[5] == pytest.approx(40) and v[9] == pytest.approx(17)       # 當天最高＝最低：全放同一格，最高價放最後一格
    with pytest.raises(ValueError):
        V.profile(np.array([5.]), np.array([5.]), np.array([1.]))


def test_area_expands_to_bigger_side():
    v = np.array([1., 2., 10., 6., 1.])
    assert V.area(v, .7) == (2, 2, 3) and V.area(v, 1.) == (2, 0, 4)


def test_read_states_and_over(monkeypatch):
    c = np.r_[np.full(200, 100.) + np.sin(np.arange(200)), np.linspace(101, 150, 20)]
    monkeypatch.setattr(market, "history", lambda *a, **k: _df(c))
    r = V.read("AAPL", "1y")
    assert r["state"] == "above" and abs(r["poc"] - 100) < 2.5 and r["over"] < 2
    assert sum(b["share"] for b in r["bins"]) == pytest.approx(100) and sum(b["share"] for b in r["bins"] if b["area"]) >= 70
    assert r["items"][3]["value"] == "沒有" and r["items"][4]["value"] != "沒有" and r["record"] is None
    json.dumps(r, allow_nan=False)
    V.facts(r)
    monkeypatch.setattr(market, "history", lambda *a, **k: _df(c[::-1]))
    assert V.read("AAPL", "1y")["state"] == "in"


def test_no_volume(monkeypatch):
    monkeypatch.setattr(market, "history", lambda *a, **k: _df(np.linspace(30, 32, 200), 0))
    with pytest.raises(ValueError, match="沒有成交量"):
        V.read("TWD=X", "1y")
    with pytest.raises(ValueError):
        V.read("TWD=X", "7y")


def test_record_no_lookahead():
    """只改最後 20 天以後的價格，之前每一天的分類（天數）不能變；純隨機的走勢不該常常說「有差」。"""
    rng = np.random.default_rng(3)
    c = 100 * np.exp(np.cumsum(rng.normal(0, .015, 1200)))
    a = V.record(_df(c))
    d = c.copy()
    d[-20:] *= 3
    assert [r["days"] for r in a["rows"]] == [r["days"] for r in V.record(_df(d))["rows"]]
    assert sum(r["days"] for r in a["rows"][:3]) == 1200 - V.WINDOW - 20 + 1
    bad = 0
    for s in range(12):
        c = 100 * np.exp(np.cumsum(np.random.default_rng(s).normal(0, .015, 1200)))
        bad += any(r["note"].startswith("比平常") for r in V.record(_df(c))["rows"])
    assert bad <= 3


def _px(monkeypatch, d):
    monkeypatch.setattr(market, "history", lambda s, *a, **k: d[s])


def test_overlay_same_start(monkeypatch):
    n = 300
    _px(monkeypatch, {"AAPL": _df(np.linspace(100, 150, n)), "SPY": _df(np.linspace(50, 60, n)), "NEW": _df(np.linspace(10, 11, 100), start=pd.bdate_range("2017-01-02", periods=n)[200])})
    r = O.read(["AAPL", "SPY"], "1y")
    assert r["rows"][0]["ret"] == pytest.approx(50) and r["rows"][1]["ret"] == pytest.approx(20) and r["rows"][1]["gap"] == pytest.approx(30)
    assert r["rows"][1]["ahead"] == 100 and r["base"] == 100 and not r["late"] and r["ret"]["SPY"][0] == 0
    r = O.read(["AAPL", "SPY", "NEW"], "1y")                          # 晚上市：大家都從它有價格那天開始
    assert r["from"] == r["late"][0]["from"] and r["late"][0]["name"] == "NEW" and all(v[0] == 0 for v in r["ret"].values())
    assert r["base"] == pytest.approx(np.linspace(100, 150, n)[200])
    json.dumps(r, allow_nan=False)


def test_overlay_missing_and_limits(monkeypatch):
    d = {"AAPL": _df(np.linspace(100, 150, 300)), "SPY": _df(np.linspace(50, 60, 300)), "X": _df([])}
    _px(monkeypatch, d)
    assert O.read(["AAPL", "SPY", "X"], "1y")["missing"] == ["X"]
    for bad in (["AAPL"], ["AAPL", "X"], list("ABCDEF")):
        with pytest.raises(ValueError):
            O.read(bad, "1y")


def test_overlay_index_hint(monkeypatch):
    _px(monkeypatch, {s: _df(np.linspace(100, 150 + k, 300)) for k, s in enumerate(["2330.TW", "^TWII", "^TWII-TR", "AAPL"])})
    assert "含息大盤" in O.read(["2330.TW", "^TWII"], "1y")["hint"][0]
    assert O.read(["2330.TW", "^TWII-TR"], "1y")["hint"] == []
    assert "匯率" in O.read(["2330.TW", "AAPL"], "1y")["hint"][0]


def test_lead_record_is_not_fooled_by_luck():
    k = 0
    for s in range(20):
        g = np.random.default_rng(s)
        a, b = (pd.Series(100 * np.exp(np.cumsum(g.normal(0, .01, 1500))), index=pd.bdate_range("2017-01-02", periods=1500)) for _ in range(2))
        k += O.record(a, b)["diff"]
    assert k <= 4


def test_api(monkeypatch, tmp_path):
    monkeypatch.setenv("FT_FAKE_DATA", "1")
    monkeypatch.setattr(market, "FAKE", True)
    sys.path.insert(0, str(ROOT / "terminal"))
    import app as T
    from fastapi.testclient import TestClient
    monkeypatch.setattr(T, "CARD_DIR", tmp_path)
    monkeypatch.setattr(T.overlay.five, "ask_notes", lambda llm, sy, f, keys, extra="": {"notes": {"summary": "好"}, "dropped": 0, "model": "m"})
    c = TestClient(T.app)
    for path, q in (("vprofile", {"s": "2330", "n": "6mo"}), ("overlay", {"s": "2330,0050", "n": "1y"})):
        d = c.get(f"/api/{path}", params=q).json()
        assert d["q"]["s"].startswith("2330.TW") and "ai" not in d
        assert c.post(f"/api/{path}/ai", json=d["q"], headers={"X-FT": "1"}).status_code == 200
        assert c.get(f"/api/{path}", params=d["q"]).json()["ai"]["stale"] is False
        assert "ai" not in c.get(f"/api/{path}", params={**d["q"], "n": "2y"}).json()
    assert c.get("/api/overlay", params={"s": "2330"}).status_code == 400
    assert c.get("/api/overlay", params={"s": "1101,1102,1216,1301,1303,2002"}).status_code == 400
