"""歷史規律：日期對齊不偷看、碰巧不說成規律、真的有就抓得到。"""
import datetime as dt
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common"), str(ROOT / "terminal")]
from ft_common import market, pattern as P, twmarket  # noqa: E402


def px(ret, end="2026-12-24"):
    return pd.Series(100 * np.cumprod(1 + np.asarray(ret)), index=pd.bdate_range(end=end, periods=len(ret)))


@pytest.fixture
def feed(monkeypatch):
    def put(s):
        monkeypatch.setattr(market, "history", lambda *a, **k: pd.DataFrame({"Close": s}))
        monkeypatch.setattr(market, "cached", lambda k, t, f: f())
        monkeypatch.setattr(twmarket, "zh_name", lambda s: None)
    return put


def test_dates_are_clean():
    for k in ("fomc", "cpi", "nfp"):
        d = P.dates(k, "2026-12-24")
        assert d == sorted(set(d)) and all(dt.date.fromisoformat(x).weekday() < 5 for x in d)
        assert all(6 <= n <= 12 for n in pd.Series(d).str[:4].value_counts()), k
    assert len(P.dates("fomc", "2026-12-24")) == 87 and P.dates("cpi", "2020-01-01")[-1] == "2019-12-11"
    assert "2026-12-16" in P.dates("settle", "2026-12-24")


def test_asia_reacts_the_next_day():
    idx = pd.bdate_range("2026-09-14", periods=5)
    assert P.locate(idx, ["2026-09-16"], False) == [2] and P.locate(idx, ["2026-09-16"], True) == [3]
    assert P.locate(idx, ["2026-09-18"], True) == []                      # 還沒有下一個交易日
    assert P.locate(idx, ["2026-08-01"], False) == []


def test_noise_is_not_a_pattern(feed):
    miss = 0
    for seed in range(12):
        feed(px(np.random.default_rng(seed).normal(.0004, .01, 2800)))
        r = P.read_events("SPY")
        miss += sum(x["diff"] for x in r["rows"])
        assert [x["key"] for x in r["rows"]] == ["fomc", "cpi", "nfp", "drop"]
    assert miss <= 5                                                      # 12 次 × 4 種，門檻 1% × 3～4 欄


def test_real_event_effect_is_found(feed):
    s = px(np.random.default_rng(1).normal(0, .008, 2800))
    r = s.pct_change().fillna(0).to_numpy().copy()
    k = P.locate(s.index, P.dates("cpi", "2026-12-24"), False)
    r[k] = np.random.default_rng(2).normal(.012, .02, len(k))
    feed(px(r))
    row = next(x for x in P.read_events("SPY")["rows"] if x["key"] == "cpi")
    assert row["diff"] and row["w"]["day"]["p"] < .01 and "震盪比平常大" in row["text"]
    assert row["w"]["h1"]["p"] > .01                                      # 之後的報酬不含當天


def test_forward_window_starts_after_the_reaction(feed):
    r = np.random.default_rng(3).normal(0, .001, 2800)
    r[500::100] = -.05
    r[501::100] = .02
    feed(px(r))
    d = next(x for x in P.read_events("SPY")["rows"] if x["key"] == "drop")
    assert d["n"] == 23 and d["w"]["day"] is None and abs(d["w"]["h1"]["mean"] - 2) < .1


def _monthly(m_ret, years=20):
    idx = pd.bdate_range(f"{2026 - years}-12-01", "2026-12-24")
    rng = np.random.default_rng(5)
    return pd.Series(100 * np.cumprod(1 + rng.normal(0, .008, len(idx)) + np.array([m_ret.get(t.month, 0) / 21 for t in idx])), index=idx)


def test_months(feed, monkeypatch):
    feed(_monthly({}))
    r = P.read_season("SPY")
    assert len(r["rows"]) == 12 and not r["any_real"] and "靠運氣也做得到" in r["summary"]
    feed(_monthly({5: -.08}))
    r = P.read_season("SPY")
    assert [x["m"] for x in r["rows"] if x["real"]] == [5] and r["skip"]["skip"] > r["skip"]["hold"]


def test_month_false_alarm_rate():
    rng = np.random.default_rng(0)
    hit = sum((P.month_test(rng.normal(.8, 5, (20, 12)), 400, s) < .05).any() for s in range(120))
    assert hit <= 14                                                      # 12 個月一起看，誤報仍約 5%


def test_unfinished_month_is_left_out():
    s = pd.Series(1.0, index=pd.bdate_range("2024-01-01", "2026-12-24"))
    t = P.month_returns(s, dt.date(2026, 12, 26))
    assert np.isnan(t.loc[2026, 12]) and np.isnan(t.loc[2024, 1]) and t.loc[2026, 11] == 0


def test_missing_months_shuffle_keeps_shape():
    a = np.random.default_rng(1).normal(0, 5, (8, 12))
    a[0, :5] = np.nan
    a[-1, 11] = np.nan
    p = P.month_test(a, 200)
    assert p.shape == (12,) and np.isfinite(p).all()


def test_too_short(feed):
    feed(px(np.zeros(300) + .001))
    for f in (P.read_events, P.read_season):
        with pytest.raises(ValueError):
            f("NEW")


def test_api_and_ai(monkeypatch, tmp_path):
    src = (ROOT / "terminal/app.py").read_text()
    for k in ("evstudy", "season"):
        assert f'"/api/{k}"' in src and f'"/api/{k}/ai"' in src
    assert set(P.evstudy.keys) == {"summary", "shake", "drop", "remind"} and set(P.season.keys) == {"summary", "luck", "skip", "remind"}


@pytest.mark.parametrize("t,ok", [("建議你在開會前先賣出", False), ("最好等跌完再進場", False), ("趕快在月底前買進", False), ("不建議只看月份就賣出", True),
                                  ("不應該因為開會就賣出", True), ("可以看到大跌之後有漲有跌", True), ("應該說，這只是碰巧", True)])
def test_advice_with_words_in_between_is_blocked(t, ok):
    from ft_common import five
    assert five.check(t, set()) is ok
