"""台股漏調整的分割要補回來；真的大跌、剛掛牌、美股不能動。"""
import numpy as np
import pandas as pd
import pytest
from test_research import R  # noqa: F401

from ft_common import market


def df(px):
    i = pd.bdate_range("2013-06-03", periods=len(px))
    p = np.asarray(px, float)
    return pd.DataFrame({"Open": p, "High": p, "Low": p, "Close": p, "Volume": 1000.}, index=i)


def test_missing_split_is_repaired():
    d = market.fix_splits(df([37.2] * 50 + [9.27] * 50))              # 1 拆 4
    assert d["Close"].iloc[0] == pytest.approx(9.3) and d["Close"].iloc[-1] == 9.27 and d["Volume"].iloc[0] == 4000
    d = market.fix_splits(df([80.] * 30 + [40.5] * 30 + [10.] * 30))  # 兩次：先 1 拆 2，再 1 拆 4
    assert d["Close"].iloc[0] == pytest.approx(10.) and d["Close"].iloc[35] == pytest.approx(10.125)


def test_other_moves_are_left_alone():
    for px in ([100.] * 30 + [90.] * 30, [100.] * 30 + [58.] * 30, [100.] * 5 + [50.] * 40, [10.] * 30 + [20.] * 30, [100.] * 30 + [43.] * 30):
        x = df(px)
        assert market.fix_splits(x) is x


def test_research_panel_is_repaired(R):  # noqa: F811
    store, F, *_ = R
    i = pd.bdate_range("2013-06-03", periods=60)
    store.upsert("prices", [("0050", d.date().isoformat(), *([37.2 if k < 30 else 9.27] * 5), 1e6) for k, d in enumerate(i)])
    store.upsert("prices", [("2330", d.date().isoformat(), *([100.] * 5), 1e6) for d in i])
    store.bump_version()
    a = F._prices("adj")  # noqa: SLF001
    assert a["0050"].iloc[0] == pytest.approx(9.3) and (a["2330"] == 100).all()
    assert F._prices("value")["0050"].iloc[0] == pytest.approx(37.2)  # noqa: SLF001
