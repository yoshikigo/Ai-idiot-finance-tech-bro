"""市場健康度、Minervini 趨勢樣板：用小資料庫逐一驗算。"""
import importlib
import json

import numpy as np
import pandas as pd
import pytest
from test_research import R  # noqa: F401


@pytest.fixture
def M(R, monkeypatch):  # noqa: F811
    store, F, expr, collect, bt = R
    from ft_common.research import breadth, presets, trend
    breadth, trend = importlib.reload(breadth), importlib.reload(trend)
    n = 700
    days = pd.bdate_range("2023-01-02", periods=n)
    rng = np.random.default_rng(5)
    uni, rows, px = {}, [], {}
    for k in range(60):
        c = f"9{k + 1:03d}"
        uni[c] = {"code": c, "name": f"測{k}", "market": "上市" if k % 2 else "上櫃", "industry": ["甲", "乙", "丙"][k % 3], "kind": "股票", "symbol": c + ".TW"}
        px[c] = 50 * np.exp(np.cumsum(rng.normal((k - 25) * 0.00006, 0.012, n)))
    uni["0050"] = {"code": "0050", "name": "ETF", "market": "上市", "industry": "ETF", "kind": "ETF", "symbol": "0050.TW"}
    px["0050"] = 100 * np.exp(np.cumsum(rng.normal(0.0004, 0.01, n)))
    for c, p in px.items():
        st = 500 if c == "9060" else 0                             # 新上市
        rows += [(c, d.date().isoformat(), float(x), float(x), float(x), float(x), float(x), 5e6) for d, x in list(zip(days, p))[st:]]
    store.upsert("prices", rows)
    store.bump_version()
    monkeypatch.setattr(collect, "universe", lambda: uni)
    return store, F, bt, breadth, trend, presets, pd.DataFrame(px, index=days).assign(**{"9060": lambda d: d["9060"].where(np.arange(n) >= 500)}), uni


def test_breadth_numbers(M):
    store, F, bt, breadth, trend, presets, px, uni = M
    r = breadth.read()
    S = px.drop(columns="0050")
    ret = S.pct_change(fill_method=None).iloc[-1]
    d = r["days"][0]
    assert r["n"] == 60 and d["up"] == (ret > 0).sum() and d["down"] == (ret < 0).sum()                # ETF 不算
    for w, k in ((60, r["value"]), (200, r["series"][-1]["a200"])):
        ok = S.iloc[-w:].notna().all()
        assert k == pytest.approx(((S.iloc[-1] > S.iloc[-w:].mean()) & ok).sum() / ok.sum() * 100, abs=.06)
    full = S.iloc[-250:].notna().all()
    assert d["nh"] == ((S.iloc[-1] >= S.iloc[-250:].max() * (1 - 1e-7)) & full).sum() and d["nl"] == ((S.iloc[-1] <= S.iloc[-250:].min() * (1 + 1e-7)) & full).sum()
    assert r["med20"] == pytest.approx(((S.iloc[-1] / S.iloc[-21] - 1) * 100).median(), abs=1e-3)
    assert r["b20"] == pytest.approx((px["0050"].iloc[-1] / px["0050"].iloc[-21] - 1) * 100, abs=1e-3)
    assert r["zone"] == min(4, int(r["value"] // 20)) and sum(x["n"] for x in r["industries"]) == 60
    json.dumps(r, allow_nan=False)


def test_breadth_ignores_half_loaded_day(M):
    store, F, bt, breadth, *_ , px, uni = M
    day = (px.index[-1] + pd.offsets.BDay(1)).date().isoformat()
    store.upsert("prices", [(c, day, 1.0, 1.0, 1.0, 1.0, 1.0, 1e6) for c in list(px)[:25]])
    store.bump_version()
    assert breadth.read()["as_of"] == px.index[-1].date().isoformat()


def test_record_is_non_overlapping_and_finds_a_planted_effect(M):
    breadth = M[3]
    idx = pd.bdate_range("2010-01-01", periods=4000)
    k = np.arange(4000)
    weak = (k // 20) % 4 == 0                                      # 每 4 段有 1 段很弱，之後那段大漲
    lead = np.roll(weak, 20)
    rng = np.random.default_rng(1)
    b = pd.Series(100 * np.exp(np.cumsum(np.where(lead, .004, 0) + rng.normal(0, .004, 4000))), index=idx)
    d = pd.DataFrame({"a60": np.where(weak, 10.0, 50.0), "up20": 60.0}, index=idx)
    r = breadth.record(d, b)
    assert 190 <= r["n"] <= 200 and sum(x["n"] for x in r["rows"]) == r["n"]
    assert r["rows"][0]["note"] == "之後通常比較好" and "很弱" in r["text"] and r["rows"][4]["note"] == "次數太少"
    flat = breadth.record(d, pd.Series(100 * np.exp(np.cumsum(rng.normal(0, .01, 4000))), index=idx))
    assert "看不出" in flat["text"]


def test_trend_matches_the_backtested_preset(M):
    store, F, bt, breadth, trend, presets, px, uni = M
    r = trend.read()
    s = bt.normalize(presets.BY_ID["minervini"])
    _, cond, score = bt.select(s, F.calendar(), F._prices("close").columns)
    want = cond.iloc[-1]
    assert 0 < r["hits"] < 40 and {x["code"] for x in r["rows"]} == set(want.index[want])
    assert [x["code"] for x in r["rows"]][:10] == [x["code"] for x in bt.screen(presets.BY_ID["minervini"])["picks"]["rows"]]
    assert r["rules"][-1]["left"] == r["hits"] and r["n"] == 60 and all(x["left"] <= x["alone"] for x in r["rules"])
    c = r["rows"][0]["code"]
    p = px[c]
    assert all(r["rows"][0]["checks"]) and p.iloc[-1] > p.iloc[-150:].mean() > p.iloc[-200:].mean() and p.iloc[-1] >= .75 * p.iloc[-250:].max()
    one = trend.read("9060.TW")["one"]
    assert one["young"] and not all(one["checks"])
    with pytest.raises(ValueError, match="沒有"):
        trend.read("0000")
    json.dumps(r, allow_nan=False)


def test_ai_gets_no_stock_list(M, monkeypatch):
    breadth, trend = M[3], M[4]
    from ft_common import ollama
    seen = {}
    monkeypatch.setattr(ollama, "ask", lambda llm, system, text, **k: seen.update(t=text) or json.dumps({"summary": "很多股票一起往上。", "remind": "建議買進。"}, ensure_ascii=False))
    r = trend.read("9001")
    a = trend.explain(r, {"model": "m"})
    assert set(a["notes"]) == {"summary"} and a["key"] == trend.key(trend.read())      # 查過哪一檔不影響
    assert not any(x["code"] in seen["t"] or x["name"] in seen["t"] for x in r["rows"]) and "9001" not in seen["t"]
    assert breadth.explain(breadth.read(), {"model": "m"})["notes"]["summary"]


def test_and_or_bind_looser_than_comparisons(M):
    F = M[1]
    from ft_common.research import expr
    cal, codes = F.calendar(), F._prices("close").columns
    ev = lambda t: expr.to_daily_bool(expr.evaluate(t, cal, codes), cal)  # noqa: E731
    a, b = ev("收盤價 > ma(收盤價, 20)"), ev("收盤價 > ma(收盤價, 60)")
    assert (a & b).any().any()
    for t in ("收盤價 > ma(收盤價, 20) & 收盤價 > ma(收盤價, 60)", "(收盤價 > ma(收盤價, 20)) & (收盤價 > ma(收盤價, 60))", "收盤價 > ma(收盤價, 20) 且 收盤價 > ma(收盤價, 60)",
              "收盤價 > ma(收盤價, 20) and 收盤價 > ma(收盤價, 60)"):
        assert ev(t).equals(a & b), t
    assert ev("收盤價 > ma(收盤價, 20) | 收盤價 > ma(收盤價, 60)").equals(a | b)
