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

H1 = "日期,商品名稱,身份別,多方交易口數,多空未平倉口數淨額,多空未平倉契約金額淨額(千元),\r\n"
H2 = "日期,賣權成交量,買權成交量,買賣權成交量比率%,賣權未平倉量,買權未平倉量,買賣權未平倉量比率%\r\n"


@pytest.fixture(autouse=True)
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    monkeypatch.setattr(C, "PACE", 0)
    market._cache.clear()
    yield
    market._cache.clear()


def test_taifex_parsing(monkeypatch):
    rows = "2026/12/24,臺股期貨,自營商,1,120,5\r\n2026/12/24,臺股期貨,投信,1,30000,5\r\n2026/12/24,臺股期貨,外資及陸資,1,-41234,5\r\n2026/12/24,電子期貨,外資及陸資,1,9,5\r\n"
    monkeypatch.setattr(C, "_post", lambda p, a, b, **f: ((H1 + rows) if "fut" in p else H2 + "2026/12/24,1,2,50,3,4,75.00,\r\n").encode("cp950"))
    d = dt.date(2026, 12, 24)
    assert C._inst(d, d) == {"2026-12-24": {"自營商": 120, "投信": 30000, "外資": -41234}} and C._pcr(d, d) == {"2026-12-24": 75.0}
    for bad in (b"<!DOCTYPE HTML><script>alert('x')</script>", "日期,別的\r\n1,2\r\n".encode("cp950")):
        with pytest.raises(ValueError):
            C.parse_csv(bad, ("日期", "身份別"))


def test_backfill_asks_each_window_once(monkeypatch):
    monkeypatch.setattr(market, "FAKE", False)
    calls = []

    def post(p, a, b, **f):
        calls.append((p, a, b))
        assert (b - a).days < (90 if "fut" in p else 30)                                 # 期交所一次能問的長度
        days = [x for x in pd.bdate_range(a, b)]
        if "fut" in p:
            return (H1 + "".join(f"{x:%Y/%m/%d},臺股期貨,外資及陸資,1,-5,5\r\n" for x in days)).encode("cp950")
        return (H2 + "".join(f"{x:%Y/%m/%d},1,1,1,1,1,90.0,\r\n" for x in days)).encode("cp950")
    monkeypatch.setattr(C, "_post", post)
    C.fill_tw(True)
    d, n = C._load(), len(calls)
    assert len(d["inst"]) > 740 and len(d["pcr"]) > 740 and min(a for _, a, _ in calls) >= dt.date.today() - dt.timedelta(days=3 * 365 - 7)
    C.fill_tw(True)
    assert len(calls) == n + 2                                                            # 第二次只更新最近一段
    monkeypatch.setattr(C, "_post", lambda *a, **k: (_ for _ in ()).throw(ValueError("x")))
    with pytest.raises(ValueError):
        C.fill_tw()
    assert len(C._load()["inst"]) == len(d["inst"])                                       # 失敗不會弄丟已存的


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
