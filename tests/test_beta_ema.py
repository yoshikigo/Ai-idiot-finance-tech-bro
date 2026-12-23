"""Beta 估計（對照 pybeta 的公式與已知答案）與 EMA 現象。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from ft_common import beta, ema, five, market, ollama  # noqa: E402


def _xy(n=1500, b=1.4, seed=0, noise=.01):
    r = np.random.default_rng(seed)
    x = r.normal(0, .01, n)
    return x, b * x + r.normal(0, noise, n)


def _ref(x, y, w=None):
    """pybeta 的矩陣寫法。"""
    X = np.column_stack([np.ones(len(x)), x])
    W = np.diag(np.ones(len(x)) if w is None else w)
    return (np.linalg.inv(X.T @ W @ X) @ X.T @ W @ y)[1]


def test_estimators_match_pybeta_formulas():
    x, y = _xy(252)
    e = beta.estimate(x, y)
    n, b = 252, _ref(x, y)
    assert e["ols"] == pytest.approx(b) and e["blume"] == pytest.approx(.67 * b + .33)
    h = np.log(2) / (n * .33)
    assert e["ewma"] == pytest.approx(_ref(x, y, np.exp(-np.abs(n - np.arange(1, n + 1)) * h)))
    yw = np.clip(y, np.minimum(-2 * x, 4 * x), np.maximum(-2 * x, 4 * x))
    assert e["welch"] == pytest.approx(_ref(x, yw)) and e["welch_aged"] == pytest.approx(_ref(x, yw, np.exp(-2 / 256 * np.arange(n)[::-1])))
    res = y - np.column_stack([np.ones(n), x]) @ [y.mean() - b * x.mean(), b]
    s2 = (res @ res) / (n - 2) / ((x - x.mean()) ** 2).sum()
    assert e["vasicek"] == pytest.approx((1 / .25 + b / s2) / (1 / .25 + 1 / s2))
    ac = np.corrcoef(x[1:], x[:-1])[0, 1]
    assert e["scholes_williams"] == pytest.approx((_ref(x[1:], y[:-1]) + b + _ref(x[:-1], y[1:])) / (1 + 2 * ac))


def test_outlier_and_lag():
    x, y = _xy(252, 1.0, 3, .004)
    y[100] = .6                                       # 單日爆漲
    e = beta.estimate(x, y)
    assert abs(e["welch"] - 1) < .15
    x, _ = _xy(252, seed=4)
    lagged = np.r_[0, x[:-1]] * .5 + x * .5           # 一半的反應晚一天
    e = beta.estimate(x, lagged)
    assert e["ols"] < .6 and e["dimson"] == pytest.approx(1, abs=.02)


def _hist(monkeypatch, y, x):
    idx = pd.bdate_range("2018-01-01", periods=len(x) + 1)

    def h(sym, *a, **k):
        r = x if sym.startswith("^") else y
        c = pd.Series(100 * np.cumprod(np.r_[1, 1 + r]), index=idx)
        return pd.DataFrame({"Open": c, "High": c, "Low": c, "Close": c, "Volume": 1.0})
    monkeypatch.setattr(market, "history", h)


def test_read_phenomena(monkeypatch):
    x, _ = _xy(1500, seed=7)
    y = np.where(x < 0, 1.8, .8) * x + np.random.default_rng(8).normal(0, .004, 1500)
    _hist(monkeypatch, y, x)
    r = beta.read("2330.TW")
    it = {i["key"]: i for i in r["items"]}
    assert r["bench"] == "^TWII" and 1.1 < r["beta"] < 1.5 and "下跌時跟得比上漲時更緊" in it["updown"]["text"]
    assert it["crash"]["value"].startswith("-") and r["record"]["n"] > 20 and len(r["curve"]) > 100
    json.dumps(r, allow_nan=False)
    x, y = _xy(1500, 1.6, 9, .004)
    _hist(monkeypatch, y, x)
    r = beta.read("NVDA")
    assert r["bench"] == "^GSPC" and "看不出明顯差別" in {i["key"]: i for i in r["items"]}["updown"]["text"]
    assert r["record"]["err"]["welch_aged"] < .2 < r["record"]["err"]["one"] and "有參考價值" in r["record"]["text"]
    x, _ = _xy(1500, seed=11)
    y = np.random.default_rng(12).normal(0, .01, 1500)               # 和大盤無關：不能標成反向
    _hist(monkeypatch, y, x)
    assert beta.read("NVDA")["label"] == "幾乎不跟大盤"
    _hist(monkeypatch, -x, x)
    assert beta.read("NVDA")["label"] == "反向"
    for bad in ("^TWII", "FUND:A", "TWD=X", "USDT-TWD"):
        with pytest.raises(ValueError):
            beta.read(bad)


def _px(monkeypatch, c):
    idx = pd.bdate_range("2017-01-02", periods=len(c))
    c = pd.Series(np.asarray(c, float), index=idx)
    df = pd.DataFrame({"Open": c, "High": c, "Low": c, "Close": c, "Volume": 1.0})
    monkeypatch.setattr(market, "history", lambda *a, **k: df)
    return df


def test_ema(monkeypatch):
    df = _px(monkeypatch, np.r_[np.linspace(200, 100, 400), np.linspace(100, 180, 200)])
    r = ema.read("AAPL", "5，20,60")
    it = {i["key"]: i for i in r["items"]}
    assert r["periods"] == [5, 20, 60] and r["label"] == "多頭排列" and it["slope"]["dir"] == 1 and "黃金交叉" in it["cross"]["text"]
    assert r["lines"][2]["value"] == pytest.approx(df.Close.ewm(span=60, adjust=False).mean().iloc[-1])
    json.dumps(r, allow_nan=False)
    # 用前面的歷史接續：圖上從第 500 根開始算，結果和整段一起算一樣
    s = ema.seed("AAPL", "1d", str(df.index[500].date()), [200])[200]
    for v in df.Close.iloc[500:]:
        s += (v - s) * 2 / 201
    assert s == pytest.approx(df.Close.ewm(span=200, adjust=False).mean().iloc[-1])
    for bad in ("5", "a,b", "1,5", "5,10,20,60,120,240", "20,500"):
        with pytest.raises(ValueError):
            ema.periods(bad)
    with pytest.raises(ValueError, match="不夠長"):
        _px(monkeypatch, np.linspace(1, 2, 100))
        ema.read("AAPL", "5,200")


def test_ai_notes(monkeypatch):
    x, y = _xy(1500, 1.6, 9, .004)
    _hist(monkeypatch, y, x)
    r = beta.read("NVDA")
    b = f"{r['beta']:.1f}"
    ans = {"summary": f"大盤動 1%，它平均動大約 {b}%，像坐在車子最後一排，晃得比較大。", "market": "關聯是 12345%。", "trend": "建議現在買進。", "remind": "beta 高不代表一定會漲。"}
    monkeypatch.setattr(ollama, "ask", lambda *a, **k: json.dumps(ans, ensure_ascii=False))
    a = beta.explain(r, {"model": "m"})
    assert set(a["notes"]) == {"summary", "remind"} and a["dropped"] == 2 and a["key"] == beta.key(r)
    assert five.check("大約 13.2", {13.21}) and not five.check("大約 13.4", {13.21})
