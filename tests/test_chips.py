"""籌碼溫度：期交所 CSV、CFTC、Deribit 的解析；不偷看未公布的資料；補歷史不重複問；一個來源壞掉不影響其他。"""
import datetime as dt
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "common"))
from ft_common import chips as C, market  # noqa: E402

@pytest.fixture(autouse=True)
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    market._cache.clear()
    yield
    market._cache.clear()


def _fm(day, who, lo, sh):
    return {"futures_id": "TX", "date": day, "institutional_investors": who, "long_open_interest_balance_volume": lo, "short_open_interest_balance_volume": sh}


def test_put_call_json_and_csv():
    j = [{"Date": "20261224", "PutOI": "3", "CallOI": "4", "PutCallOIRatio%": "75.00"}, {"Date": "2026/12/23", "PutCallOIRatio%": "-"}]
    assert C.parse_pcr(json.dumps(j).encode("utf-8-sig")) == {"2026-12-24": 75.0}
    c = "日期,賣權成交量,買權成交量,買賣權成交量比率%,賣權未平倉量,買權未平倉量,買賣權未平倉量比率%\r\n2026/11/6,1,2,75.85,3,4,39.73\r\n"
    assert C.parse_pcr(c.encode("cp950")) == C.parse_pcr(c.encode("utf-8-sig")) == {"2026-11-06": 39.73}
    for bad in (b"<!DOCTYPE html>Just a moment", b'[{"x": 1}]', b"[]"):
        with pytest.raises(ValueError):
            C.parse_pcr(bad)


def test_tw_fill_full_then_incremental(monkeypatch):
    monkeypatch.setattr(market, "FAKE", False)
    asked, days = [], [str(d.date()) for d in pd.bdate_range("2018-06-05", "2026-12-24")]

    def get(u, p):
        asked.append(p["start_date"])
        return {"status": 200, "data": [x for d in days if d >= p["start_date"] for x in (_fm(d, "外資", 6071, 105555), _fm(d, "投信", 102353, 3736), _fm(d, "自營商", 1749, 4420))]}
    monkeypatch.setattr(C, "_get", get)
    monkeypatch.setattr(C, "_pcr_now", lambda: {"2026-12-24": 75.0})
    assert C.fill_tw() == [] and C._load()["inst"]["2026-12-24"] == {"外資": -99484, "投信": 98617, "自營商": -2671}
    C.fill_tw()
    assert asked == ["2018-06-01", "2026-12-14"]
    n = len(C._load()["inst"])
    monkeypatch.setattr(C, "_get", lambda u, p: {"status": 402, "msg": "Requests reach the upper limit"})
    monkeypatch.setattr(C, "_pcr_now", lambda: C.parse_pcr(b"<html>"))
    e = C.fill_tw()
    assert "upper limit" in e[0] and "網頁" in e[1] and len(C._load()["inst"]) == n          # 失敗不會弄丟已存的


def test_nothing_reachable_says_why(monkeypatch):
    monkeypatch.setattr(market, "FAKE", False)
    monkeypatch.setattr(C, "_close", lambda c: 1 / 0)
    monkeypatch.setattr(C, "_get", lambda u, p: (_ for _ in ()).throw(TimeoutError()))
    monkeypatch.setattr(C, "_pcr_now", lambda: (_ for _ in ()).throw(TimeoutError()))
    with pytest.raises(ValueError, match="三大法人（TimeoutError"):
        C.read("tw")


def test_cot_and_deribit(monkeypatch):
    monkeypatch.setattr(market, "FAKE", False)
    ts = pd.date_range("2024-01-02", periods=80, freq="7D")
    rows = [{"report_date_as_yyyy_mm_dd": f"{t:%Y-%m-%d}T00:00:00.000", "asset_mgr_positions_long": "100", "asset_mgr_positions_short": "40", "lev_money_positions_long": "10", "lev_money_positions_short": "70"} for t in ts]
    monkeypatch.setattr(C, "_get", lambda u, p: rows + [{"report_date_as_yyyy_mm_dd": "2026-01-01"}])
    t = C.cot("13874A")
    assert len(t) == 80 and list(t.iloc[-1]) == [60, -60]
    o = lambda n, v: {"instrument_name": n, "open_interest": v}  # noqa: E731
    assert C.deribit_ratio([o("BTC-29JAN27-60000-P", 30), o("BTC-29JAN27-57000-C", 60), o("BTC-PERPETUAL", 999)]) == 50
    with pytest.raises(ValueError):
        C.deribit_ratio([o("BTC-1-1-C", 5)])


def test_record_waits_until_published():
    c = {**C.CONF["us"], "step": 1, "fwd": 1}
    tue = pd.date_range("2020-01-07", periods=60, freq="7D")
    days = pd.bdate_range("2020-01-01", "2021-04-01")
    rank = pd.Series(np.where(np.arange(60) % 2, 90.0, 10.0), index=tue)
    px, p = [], 100.0
    for d in days:                                                                        # 只有「公布後下週二」這一天，跟著部位方向走
        w = (d - pd.Timestamp("2020-01-07")).days // 7 - 1
        if d.weekday() == 1 and 0 <= w < 60:
            p *= 1.02 if w % 2 else .98
        px.append(p)
    r = C.record(rank, pd.Series(px, index=days), c)
    by = {x["name"]: x for x in r["rows"]}
    assert by["比平常偏多"]["up"] == 1 and by["比平常偏空"]["up"] == 0 and by["比平常偏多"]["note"] == "之後通常比較好"


def test_rank_uses_only_the_past():
    s = pd.Series(np.random.default_rng(0).normal(size=300))
    assert C._rank(s, 120).iloc[:200].equals(C._rank(s.iloc[:200], 120))


@pytest.mark.parametrize("m", ["tw", "us", "crypto"])
def test_read(m, monkeypatch):
    monkeypatch.setattr(market, "FAKE", True)
    r = C.read(m)
    assert r["main"]["zone"] in C.ZN and r["main"]["record"] and r["ratios"] and not r["errors"]
    assert "以前準不準" in C.facts(r) and "nan" not in C.facts(r)
    json.dumps(r, allow_nan=False)


def test_one_source_down(monkeypatch):
    monkeypatch.setattr(market, "FAKE", False)
    monkeypatch.setattr(C, "_close", lambda c: pd.Series(100.0, index=pd.bdate_range("2020-01-01", periods=1500)))
    monkeypatch.setattr(C, "cot", lambda code: (_ for _ in ()).throw(TimeoutError()))
    monkeypatch.setattr(C, "_get", lambda u, p: {"result": [{"instrument_name": "BTC-1-1-P", "open_interest": 1}, {"instrument_name": "BTC-1-1-C", "open_interest": 2}]})
    r = C.read("crypto")
    assert r["main"] is None and r["ratios"][0]["value"] == 50 and "滿 60 天" in r["ratios"][0]["text"] and "CFTC" in r["errors"][0]
    monkeypatch.setattr(C, "_get", lambda u, p: 1 / 0)
    market._cache.clear()
    assert C.read("crypto")["ratios"][0]["value"] == 50                                    # 今天記過就不再問
    monkeypatch.setattr(C, "spy_ratio", lambda: 1 / 0)
    with pytest.raises(ValueError):
        C.read("us")
