"""經濟溫度：分區門檻、不偷看還沒公布的分數、薩姆法則、一項壞掉不影響其他、AI 拿得到近一年高低點。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from ft_common import cryptomood, econtemp as E, fred, market, twmacro  # noqa: E402


@pytest.fixture(autouse=True)
def fake(monkeypatch):
    market._cache.clear()
    monkeypatch.setattr(market, "FAKE", True)
    yield
    market._cache.clear()


def test_zones_match_official_bands():
    name = lambda m, v: E.CONF[m]["zones"][E._zone(m, v)][1]  # noqa: E731
    for v in range(9, 46):
        assert name("tw", v) == twmacro.light(v)["name"]
    assert [name("us", v) for v in (-7, -.71, -.7, -.01, 0, .69, .7)] == ["衰退警戒", "衰退警戒", "比平常慢", "比平常慢", "比平常快", "比平常快", "可能過熱"]


def test_record_uses_only_published_scores():
    ms = pd.date_range("2000-01-01", periods=240, freq="MS")
    s = pd.Series(np.where(np.arange(240) // 3 % 2, 40.0, 20.0), index=ms)
    days = pd.bdate_range("2000-01-01", "2020-12-31")
    hot = {(m + pd.DateOffset(months=2 + k)).to_period("M") for m in ms[2::3] if s[m] == 40 for k in range(3)}   # 分數隔月底公布，隔兩個月的月初起算三個月
    # 公布之後那幾個月才漲：有對到公布時間才看得出差別
    px = pd.Series(np.cumprod([1.002 if d.to_period("M") in hot else .999 for d in days]), index=days)
    r = E.record("tw", s, px)
    by = {x["name"]: x for x in r["rows"]}
    assert by["紅燈"]["note"] == "之後通常比較好" and by["黃藍燈"]["note"] == "之後通常比較差" and by["綠燈"]["note"] == "次數太少"
    assert by["紅燈"]["up"] == 1 and by["黃藍燈"]["up"] == 0 and by["紅燈"]["n"] + by["黃藍燈"]["n"] == r["n"]


def test_sahm():
    ix = pd.date_range("2024-01-01", periods=20, freq="MS")
    assert E.sahm(pd.Series(4.0, index=ix)) == pytest.approx(0)
    assert E.sahm(pd.Series([4.0] * 17 + [4.6] * 3, index=ix)) == pytest.approx(.6)


@pytest.mark.parametrize("m", ["us", "tw"])
def test_read_and_one_source_down(m, monkeypatch):
    r = E.read(m)
    assert r["head"]["zone"] and len(r["items"]) == 5 and not r["errors"] and 0 <= r["head"]["pos"] <= 100
    assert sum(z["w"] for z in r["head"]["zones"]) == pytest.approx(100)
    assert "近一年最低" in E.facts(r) and "nan" not in E.facts(r)
    json.dumps(r, allow_nan=False)
    mod = fred if m == "us" else twmacro
    ok, bad = mod.raw, "UNRATE" if m == "us" else "UNEMP"
    monkeypatch.setattr(mod, "raw", lambda sid: (_ for _ in ()).throw(RuntimeError("HTTP 500")) if sid == bad else ok(sid))
    r = E.read(m)
    assert len(r["items"]) == 4 and "就業（HTTP 500）" in r["errors"] and "jobs" not in E.facts(r)
    monkeypatch.setattr(mod, "raw", lambda sid: (_ for _ in ()).throw(RuntimeError("x")))
    with pytest.raises(ValueError):
        E.read(m)


def test_crypto_facts_carry_the_year_range():
    r = cryptomood.read()
    assert "近一年最低" in cryptomood.facts(r) and r["fng"]["min"]["value"] < r["fng"]["max"]["value"]
