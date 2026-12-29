"""美債比較：債券價格公式、損益兩平、停發的年份、少一條資料時照樣能比。"""
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from ft_common import fred, market, ust  # noqa: E402


@pytest.fixture(autouse=True)
def _data(monkeypatch):
    idx = pd.bdate_range("2012-01-02", "2026-12-28")
    base = {"DGS5": 3.9, "DGS10": 4.2, "DGS20": 4.8, "DGS30": 4.7}
    monkeypatch.setattr(market, "cached", lambda k, t, f: f())
    monkeypatch.setattr(fred, "raw", lambda s: pd.Series(base[s] + np.linspace(-2, 0, len(idx)), index=idx))
    c = pd.Series(np.linspace(100, 120, len(idx)), index=idx)
    monkeypatch.setattr(market, "history", lambda *a, **k: pd.DataFrame({"Close": c}))
    return base


def test_bond_math():
    assert ust.price(4, 4, 10) == pytest.approx(100) and ust.price(5, 0, 2) == pytest.approx(110)
    cf = sum(2 / 1.025 ** k for k in range(1, 21)) + 100 / 1.025 ** 20
    assert ust.price(4, 5, 10) == pytest.approx(cf)
    b = ust.breakeven(4, 30)
    assert ust.after_year(4, b, 30) == pytest.approx(0, abs=1e-6) and 0 < b < ust.breakeven(4, 5)


def test_read():
    r = ust.read("5y")
    json.dumps(r, allow_nan=False)
    assert [x["y"] for x in r["rows"]] == [5, 10, 20, 30] and r["rows"][1]["value"] == pytest.approx(4.2)
    drops = [x["up1"] for x in r["rows"]]
    assert drops == sorted(drops, reverse=True) and all(d < 0 for d in drops) and all(x["moves"][ust.MOVES.index(0)] == pytest.approx(0) for x in r["rows"])
    assert r["shape"] == "正常往上" and "20 年期比 30 年期高" in r["curve"] and len(r["t"]) == len(r["series"]["5"]) <= 800
    assert len(r["etfs"]) == 4 and "etf｜TLT" in ust.facts(r)
    with pytest.raises(ValueError):
        ust.read("7y")


def test_inverted_and_missing(monkeypatch, _data):
    old = fred.raw

    def raw(s):
        if s == "DGS20":
            raise RuntimeError("HTTP 500")
        return old(s) - (1.5 if s == "DGS30" else 0)
    monkeypatch.setattr(fred, "raw", raw)
    r = ust.read("1y")
    assert r["shape"] == "倒掛" and len(r["rows"]) == 3 and "20 年期" in r["errors"][0]


def test_gap_years_are_not_filled():
    idx = pd.to_datetime(["2002-02-15", "2006-02-09"])
    s = pd.Series([5.4, 4.5], index=idx)
    assert ust._at(s, pd.Timestamp("2004-01-01")) is None and ust._at(s, pd.Timestamp("2006-02-12")) == 4.5
