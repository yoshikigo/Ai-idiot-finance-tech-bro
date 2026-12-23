"""K 值：分區、和手算一致、等待測試、沒等到的代價。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from ft_common import kd, market, toolkit  # noqa: E402


def _set(monkeypatch, c, hl=.005):
    c = pd.Series(np.asarray(c, float), index=pd.bdate_range("2017-01-02", periods=len(c)))
    df = pd.DataFrame({"Open": c, "High": c * (1 + hl), "Low": c * (1 - hl), "Close": c, "Volume": 1.0})
    monkeypatch.setattr(market, "history", lambda *a, **k: df)
    return df


def test_zone_edges():
    assert [kd.zone(v) for v in (0, 19.9, 20, 40, 60, 63.654, 80, 100)] == [0, 0, 1, 2, 3, 3, 4, 4]


def test_k_matches_hand_calc(monkeypatch):
    df = _set(monkeypatch, 100 + 10 * np.sin(np.arange(300) / 9))
    k = 50.0
    for i in range(8, 300):
        lo, hi = df.Low.iloc[i - 8:i + 1].min(), df.High.iloc[i - 8:i + 1].max()
        k = k * 2 / 3 + (df.Close.iloc[i] - lo) / (hi - lo) * 100 / 3
    assert toolkit._kd(df)[0].iloc[-1] == pytest.approx(k, abs=.01) and kd.read("0050.TW")["k"] == pytest.approx(k, abs=.01)


def test_wait_brute_force():
    rng = np.random.default_rng(2)
    c, k = 100 * np.exp(np.cumsum(rng.normal(0, .01, 400))), rng.random(400) * 100
    k[380:] = 90                                                   # 最後一段等不到
    r = kd.wait_test(c, k, np.repeat([1, 2], 200), 20)
    g = []
    for i in range(400):
        j = next((q for q in range(i, 400) if k[q] < 20), 399)
        g.append((c[i] / c[j] - 1) * 100)
    assert r["gain"] == pytest.approx(np.mean(g)) and r["worst"] == pytest.approx(np.percentile(g, 5))


def test_waiting_verdicts(monkeypatch):
    t = np.arange(2400)
    _set(monkeypatch, 100 * 1.0012 ** t * (1 + .01 * np.sin(t / 40)))   # 一路漲、很少回檔：等待吃虧
    w = kd.read("AAPL")["waits"][1]
    assert w["verdict"] == "worse" and w["gain"] < 0
    _set(monkeypatch, 100 + 10 * np.sin(t / 8))                    # 規律波浪：K 剛跌破 40 時才跌到半路，還是吃虧
    assert kd.read("AAPL")["waits"][0]["verdict"] == "worse"
    _set(monkeypatch, np.where(t % 30 < 2, 92.0, 100.0))           # 平盤偶爾急跌兩天又回來：等待划算
    r = kd.read("AAPL")
    assert r["waits"][0]["verdict"] == "better" and r["waits"][0]["cheaper"] > .8
    assert sum(h["days"] for h in r["history"]) == 2400 - 60 - 20 and sum(h["now"] for h in r["history"]) == 1
    json.dumps(r, allow_nan=False)
    assert "K 值" in kd.facts(r)


def test_short_history(monkeypatch):
    _set(monkeypatch, np.linspace(100, 120, 150), .0005)
    r = kd.read("AAPL")
    assert r["history"] == [] and r["waits"] == [] and r["label"] == "高檔區" and "鈍化" in r["items"][2]["text"]
    kd.facts(r)
