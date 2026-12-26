"""法人買賣輪動：小資料庫逐一驗算、今天沒公布不能用、大小產業可比、不偷看未來。"""
import importlib

import numpy as np
import pandas as pd
import pytest
from test_research import R  # noqa: F401

IND = ["甲業", "乙業", "丙業", "丁業", "戊業", "己業"]


@pytest.fixture
def M(R, monkeypatch):  # noqa: F811
    store, F, expr, collect, bt = R
    from ft_common.research import flow
    flow = importlib.reload(flow)
    days = pd.bdate_range("2024-01-02", periods=700)
    rng = np.random.default_rng(3)
    uni, px, net = {}, {}, {}
    for k in range(36):
        c = f"9{k + 1:03d}"
        uni[c] = {"code": c, "name": f"測{k}", "market": "上市", "industry": IND[k % 6], "kind": "股票", "symbol": c + ".TW"}
        px[c] = 50 * np.exp(np.cumsum(rng.normal(0, .012, len(days))))
        net[c] = rng.normal(0, 300, len(days))
    for c in [c for c in uni if uni[c]["industry"] == "甲業"]:
        net[c][-12:] = abs(net[c][-12:]) + 50
        net[c][-1] = 5000
    uni["0050"] = {"code": "0050", "name": "ETF", "market": "上市", "industry": "ETF", "kind": "ETF", "symbol": "0050.TW"}
    px["0050"], net["0050"] = np.full(len(days), 100.), np.full(len(days), 9e5)
    ds = [d.date().isoformat() for d in days]

    def put(c, n=len(ds)):
        store.upsert("insti", [(c, ds[i], net[c][i] * .6, net[c][i] * .3, net[c][i] * .1, net[c][i]) for i in range(n)])
    store.upsert("prices", [(c, d, v, v, v, v, v, 5e6) for c, p in px.items() for d, v in zip(ds, map(float, p))])
    for c in uni:
        put(c)
    store.bump_version()
    monkeypatch.setattr(collect, "universe", lambda: uni)
    return store, F, flow, uni, pd.DataFrame(px, index=days), pd.DataFrame(net, index=days)


def test_numbers(M):
    _, _, flow, uni, px, net = M
    r = flow.read()
    assert {x["name"] for x in r["rows"]} == set(IND)                       # ETF 不算
    a = next(x for x in r["rows"] if x["name"] == "甲業")
    cs = [c for c in uni if uni[c]["industry"] == "甲業"]
    amt, tv = (net[cs] * px[cs] * 1000 / 1e8).sum(axis=1), (px[cs] * 5e6 / 1e8).sum(axis=1)
    assert a["net5"] == pytest.approx(amt[-5:].sum(), rel=1e-4) and a["net1"] == pytest.approx(amt.iloc[-1], rel=1e-4)
    x5, x20 = amt[-5:].sum() / tv[-5:].sum() * 100, amt[-20:].sum() / tv[-20:].sum() * 100
    assert a["x"] == pytest.approx(x5, rel=1e-3) and a["y"] == pytest.approx(x5 - x20, rel=1e-3)
    assert a["quad"] == "lead" and a["streak"] >= 12 and a["f5"] == pytest.approx(a["net5"] * .6, rel=1e-3)
    assert a["times"] == pytest.approx(amt.iloc[-1] / amt[-21:-1].abs().mean(), rel=1e-3)
    assert len(a["top"]) == 3 and a["top"][0]["net"] >= a["top"][1]["net"] > 0
    assert len(r["frames"]) == 30 and r["frames"][-1]["x"][[x["name"] for x in r["rows"]].index("甲業")] == pytest.approx(a["x"], abs=.006)
    assert "甲業" in r["brief"][0]["text"] and "倍" in r["brief"][1]["text"] and "買最多的是甲業" in r["brief"][2]["text"]
    assert len(flow.key(r)) == 16 and "今日三句話" in flow.facts(r)


def test_today_without_institutions_is_not_used(M):
    store, F, flow, uni, px, net = M
    d = (px.index[-1] + pd.offsets.BDay()).date().isoformat()
    store.upsert("prices", [(c, d, 50., 50., 50., 50., 50., 5e6) for c in uni])
    store.upsert("insti", [(c, d, 1., 1., 1., 9e6) for c in list(uni)[:10]])     # 只有一部分公布
    store.bump_version()
    assert flow.read()["as_of"] == px.index[-1].date().isoformat()


def test_size_does_not_matter(M):
    _, _, flow, *_ = M
    i = pd.bdate_range("2026-01-01", periods=30)
    n = pd.DataFrame({"小": np.arange(30.) - 10, "大": (np.arange(30.) - 10) * 100}, index=i)
    x, y = flow.axes(n, pd.DataFrame({"小": 50., "大": 5000.}, index=i))
    assert np.allclose(x["小"].dropna(), x["大"].dropna()) and np.allclose(y["小"].dropna(), y["大"].dropna())


def test_streak(M):
    f = M[2].streak
    assert f(np.array([1, -1, 2, 3.])) == 2 and f(np.array([1, -1, np.nan, -2.])) == -2 and f(np.array([0.])) == 0 and f(np.array([np.nan])) == 0


def test_brief_when_everything_is_sold(M):
    b = M[2].brief([{"name": n, "streak": -1, "net1": -2., "net5": -v, "times": 1.1} for n, v in (("甲", 3.), ("乙", 30.))])
    assert [x["key"] for x in b] == ["times", "where"] and "沒有產業是買超" in b[-1]["text"] and "乙（30 億）" in b[-1]["text"] and "差不多" in b[0]["text"]


def test_record_does_not_peek(M):
    """只有「公布當天」漲：隔天才能買的人賺不到，檢查不可以說有效。"""
    _, _, flow, *_ = M
    rng = np.random.default_rng(0)
    i = pd.bdate_range("2016-01-01", periods=2600)
    x = pd.DataFrame(rng.normal(0, 1, (2600, 12)), index=i, columns=[f"產{k}" for k in range(12)])
    y = pd.DataFrame(rng.normal(0, 1, (2600, 12)), index=i, columns=x.columns)
    r = flow.record({"ret": x * .01}, x, y)
    assert all(v["note"] == "看不出差別" for v in r["rows"].values()) and "不能拿來猜" in r["text"]
    r = flow.record({"ret": x.shift(2) * .02}, x, y)                             # 真的有領先效果就要抓得到
    assert r["rows"]["lead"]["mean"] > 0 and any(v["note"].startswith("之後") for v in r["rows"].values())


def test_missing_data_says_so(M):
    store, F, flow, uni, px, _ = M
    with store.conn() as c:
        c.execute("DELETE FROM insti WHERE date > ?", (px.index[-15].date().isoformat(),))
        c.execute("DELETE FROM insti WHERE date > ? AND date < ?", (px.index[-35].date().isoformat(), px.index[-18].date().isoformat()))
        c.commit()
    store._dirty.add("insti")  # noqa: SLF001
    store.bump_version()
    with pytest.raises(ValueError, match="還沒收齊"):
        flow.read()


def test_tiny_industry_does_not_make_the_headline(M):
    big, tiny = {"name": "大業", "streak": 6, "net1": 20., "net5": 90., "times": 1.5}, {"name": "小業", "streak": -12, "net1": -1.2, "net5": -.7, "times": 9.}
    b = M[2].brief([big, tiny])
    assert b[0]["name"] == "大業" and b[1]["name"] == "大業"


def test_static_files_are_revalidated():
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "terminal"))
    from fastapi.testclient import TestClient
    import app
    c = TestClient(app.app)
    r = c.get("/static/app.js")
    assert r.headers["cache-control"] == "no-cache"
    assert c.get("/static/app.js", headers={"If-None-Match": r.headers["etag"]}).status_code == 304
