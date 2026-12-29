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


def test_crossings_and_seed_match_full_history(monkeypatch):
    up, dn = kd.crossings(np.array([1, 2, 3, 2, 2, 1, 2, 3.]), np.array([2, 2, 2, 2, 2, 2, 2, 2.]))
    assert np.flatnonzero(up).tolist() == [2, 7] and np.flatnonzero(dn).tolist() == [5]           # 碰一下又回去不算
    rng = np.random.default_rng(3)
    df = _set(monkeypatch, 100 * np.exp(np.cumsum(rng.normal(0, .012, 600))))
    k, d = toolkit._kd(df)
    cut = 560
    s = kd.seed("X", "1d", str(df.index[cut].date()))
    assert s["k"] == pytest.approx(k.iloc[cut - 1]) and s["d"] == pytest.approx(d.iloc[cut - 1]) and s["hi"] == df["High"].iloc[cut - 8:cut].tolist()
    assert kd.seed("X", "1d", "2017-01-05") is None


def test_js_marks_equal_python(monkeypatch, tmp_path):
    import re
    import shutil
    import subprocess
    if not shutil.which("node"):
        pytest.skip("沒有 node")
    src = (Path(__file__).resolve().parents[1] / "terminal/static/kchart.js").read_text()
    fn = re.search(r"^function kcKd\(.*?^}", src, re.S | re.M)[0]
    rng = np.random.default_rng(5)
    df = _set(monkeypatch, 100 * np.exp(np.cumsum(rng.normal(0, .012, 500))))
    up, dn = kd.crossings(*(x.to_numpy() for x in toolkit._kd(df)))
    cut = 470
    bars = [{"high": h, "low": lo, "close": c} for h, lo, c in zip(df.High, df.Low, df.Close, strict=True)][cut:]
    js = tmp_path / "a.js"
    js.write_text(f"{fn}\nconsole.log(JSON.stringify(kcKd({json.dumps(bars)},9,{json.dumps(kd.seed('X', '1d', str(df.index[cut].date())))})))")
    out = json.loads(subprocess.run(["node", str(js)], capture_output=True, text=True, check=True).stdout)
    assert [x["cross"] for x in out] == (up.astype(int) - dn.astype(int))[cut:].tolist() and any(x["cross"] for x in out)
    assert out[-1]["k"] == pytest.approx(toolkit._kd(df)[0].iloc[-1])


def test_follow_rule_by_hand(monkeypatch):
    monkeypatch.setattr(kd.timing, "costs", lambda s: (.01, .02, "x"))
    o, c = np.array([10, 10, 11, 9, 8, 12.]), np.array([10, 11, 10, 9, 9, 12.])
    k, d = np.array([2, 2, 1, 1, 2, 2.]), np.full(6, 1.5)                                        # 第 2 天死亡交叉、第 4 天黃金交叉
    r = kd.follow("X", o, c, k, d, 365.25)
    v = .99 * 11 / 10 * 10 / 11 * 9 / 10 * .98 * .99 * 12 / 12
    assert r["me"]["cagr"] == pytest.approx((v - 1) * 100) and r["hold"]["cagr"] == pytest.approx((.99 * 1.2 - 1) * 100) and r["per_year"] == 2


def test_random_prices_crosses_rarely_differ(monkeypatch):
    bad = 0
    for s in range(20):
        rng = np.random.default_rng(100 + s)
        _set(monkeypatch, 100 * np.exp(np.cumsum(rng.normal(.0003, .012, 2000))))
        r = kd.read("0050.TW")
        bad += any(x.get("note") in ("比平常好", "比平常差") for x in r["crosses"])
    assert bad <= 4 and len(r["crosses"]) == 4 and "cross｜照" in kd.facts(r)
