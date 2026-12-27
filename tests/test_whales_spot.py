"""巨鯨監控、現貨淨流入、各幣恐懼貪婪、CoinMarketCap 指數。"""
import datetime as dt
import json

import numpy as np
import pandas as pd
import pytest

from ft_common import cryptomood as M
from ft_common import market
from ft_common import spotflow as S
from ft_common import whales as W


def addr(i):
    return f"0x{i:040x}"


def board(n=150):
    rows = ",".join('{"ethAddress":"%s","accountValue":"%d.5","windowPerformances":[["day",{"pnl":"1","roi":"0","vlm":"9e9"}],["week",{"pnl":"1","roi":"0","vlm":"0"}],["month",{"pnl":"-1","roi":"0","vlm":"%d"}],["allTime",{"pnl":"1","roi":"0","vlm":"5"}]],"prize":0,"displayName":null}'
                    % (addr(i), n - i, i) for i in range(n))
    return ('{"leaderboardRows":[' + rows + "]}").encode()


def test_board_picks_rich_and_active():
    a = W.parse_board(board(), 3)
    assert a == [addr(0), addr(1), addr(2), addr(149), addr(148), addr(147)]
    with pytest.raises(ValueError):
        W.parse_board(b'{"leaderboardRows":[]}', 3)


def test_diff_ignores_price_moves():
    old = {"BTC": [100., 5e6, 5, 0, None, 0], "ETH": [-1000., 2e6, 5, 0, None, 0], "SOL": [1e4, 1.5e6, 5, 0, None, 0]}
    f, ev = W.diff(old, {k: [v[0], v[1] * 1.3, *v[2:]] for k, v in old.items()}, {})
    assert f == 0 and ev == []                                             # 只有價格變
    f, ev = W.diff(old, {"BTC": [150., 7.5e6, 5, 0, None, 0], "ETH": [1000., 2e6, 5, 0, None, 0]}, {"SOL": 150.})
    k = {e[0]: e[1:] for e in ev}
    assert k == {"BTC": ["add", 2.5e6, "long"], "ETH": ["flip", 4e6, "long"], "SOL": ["close", 1.5e6, "long"]}
    assert f == pytest.approx(2.5e6 + 4e6 - 1.5e6)


class Client:
    """假的 Hyperliquid。pos：{地址: [(幣, 數量, 強平價)]}；bad：抓不到的地址。"""
    def __init__(self, pos, bad=(), px=50_000.):
        self.pos, self.bad, self.px, self.asked = pos, set(bad), px, []

    def _r(self, body=None, content=b"", code=200):
        class R:
            status_code = code

            def raise_for_status(s):
                if code >= 400:
                    raise RuntimeError(code)

            def json(s):
                return body
        R.content = content
        return R()

    def get(self, url):
        return self._r(content=board())

    def post(self, url, json):
        if json["type"] == "metaAndAssetCtxs":
            return self._r([{"universe": [{"name": "BTC"}]}, [{"markPx": str(self.px), "openInterest": "2000", "funding": "0.00001", "prevDayPx": "49000"}]])
        self.asked.append(json["user"])
        if json["user"] in self.bad:
            return self._r(code=500)
        return self._r({"assetPositions": [{"position": {"coin": c, "szi": str(n), "positionValue": str(abs(n) * self.px), "leverage": {"value": 10}, "entryPx": "48000", "liquidationPx": q, "unrealizedPnl": "10"}} for c, n, q in self.pos.get(json["user"], [])]})


@pytest.fixture
def wh(monkeypatch, tmp_path):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    monkeypatch.setattr(W, "GAP", 0)
    monkeypatch.setattr(market, "FAKE", False)


def test_sweep_events_and_read(wh):
    import time
    t = time.time()
    with pytest.raises(ValueError, match="第一次"):
        W.read()
    A, B, C = addr(0), addr(1), addr(2)
    c = Client({A: [("BTC", 100, "48500")], B: [("BTC", -60, None)], C: [("BTC", 1, None)]})
    W.sweep(t - 86400, c)
    assert len(c.asked) == 150 and set(W._load()["pos"]) == {A, B}                 # 5 萬美元的不算巨鯨
    c2 = Client({A: [("BTC", 100, "48500")], B: []})
    W.sweep(t - 86400 + 600, c2)
    assert sorted(c2.asked) == [A, B]                                               # 平常只看巨鯨，不重抓整份名單
    r = W.read()
    assert r["n"] == 1 and r["events"][0]["kind"] == "平倉" and r["events"][0]["side"] == "short" and r["events"][0]["usd"] == 3e6
    W.sweep(t, Client({A: [("BTC", 100, "48500")], B: [("BTC", -60, None)]}))
    r = W.read()
    assert r["pl"] == pytest.approx(5e6 / 8e6 * 100) and r["pl_ago"] is not None and r["near_n"] == 1 and r["near"][0]["dist"] == pytest.approx(3)
    assert r["cover_long"] == pytest.approx(5) and "做多佔 62%" in W.facts(r)
    json.dumps(r, allow_nan=False)
    assert "display" not in W._file().read_text()


def test_failed_round_is_not_a_mass_close(wh):
    import time
    A, B = addr(0), addr(1)
    t = time.time()
    W.sweep(t - 600, Client({A: [("BTC", 100, None)], B: [("BTC", 100, None)]}))
    with pytest.raises(ValueError):
        W.sweep(t, Client({}, bad=[A]))
    assert set(W._load()["pos"]) == {A, B} and W._load()["events"] == []


def test_rate_limit_waits(monkeypatch):
    naps, codes = [], [429, 429, 200]
    monkeypatch.setattr(W.time, "sleep", naps.append)

    class C:
        def post(self, *a, **k):
            code = codes.pop(0)
            return type("R", (), {"status_code": code, "raise_for_status": lambda s: None, "json": lambda s: "ok"})()
    assert W._post(C(), {}) == "ok" and naps == [5, 20]


# ------------------------------------------------------------------ 現貨
def test_net_is_taker_buy_minus_sell(monkeypatch):
    monkeypatch.setattr(market, "FAKE", False)
    monkeypatch.setattr(market, "_cache", {})

    def raw(sym, iv, n):
        if sym.endswith("FDUSD"):
            raise RuntimeError("下架")
        return [[i * S.HOUR, "1", "1", "1", str(100 + i), "9", 0, "1000", 5, "0", "700", "0"] for i in range(n)]
    monkeypatch.setattr(S, "_raw", raw)
    b = S.bars("BTC", "1h", 745)
    assert (b["net"] == 800).all() and (b["vol"] == 2000).all()                      # 700－300，USDT 和 USDC 兩個加起來
    r = S._row("BTC")
    assert r["net"] == {"1h": 800, "4h": 3200, "24h": 19200, "7d": 134400, "30d": 576000} and r["share"]["24h"] == pytest.approx(40)
    monkeypatch.setattr(market, "_cache", {})
    monkeypatch.setattr(S, "_raw", lambda s, iv, n: raw(s, iv, 50))
    assert S._row("HYPE")["net"]["7d"] is None                                       # 剛上市，不拿短的冒充


def daily(net, ret):
    i = pd.date_range("2024-01-01", periods=len(net))
    return pd.DataFrame({"close": 100 * np.cumprod(1 + ret), "vol": 1000., "net": net}, index=i)


def test_record_noise_and_real():
    g = np.random.default_rng(1)
    x = g.normal(0, 100, 980)
    r = S.record(daily(x, x / 1e4 + g.normal(0, .005, 980)))
    assert r["same"] > .5 and r["same_p"] < .05 and r["next_p"] > .05 and "看不出有用" in r["text"]
    lag = np.r_[np.zeros(7), x[:-7]]
    r = S.record(daily(x, lag / 1e4 + g.normal(0, .003, 980)))
    assert r["next_p"] < .05 and "跟著漲" in r["text"]
    assert S.record(daily(x[:200], x[:200] / 1e4)) is None


def test_fear_scores():
    n = 900
    up = daily(np.linspace(-100, 300, n), np.linspace(-.002, .006, n))
    a = S.fear_series(up)
    assert (a.iloc[-1][["mom", "high", "flow"]] > 60).all() and a.iloc[-1]["flow"] == 100   # 一路漲、買得越來越急
    dn = S.fear_series(daily(np.linspace(300, -100, n), np.linspace(.006, -.006, n)))
    assert dn.mean(axis=1).iloc[-1] < 30
    b = S.fear_series(up.iloc[:-40])
    pd.testing.assert_frame_equal(a.loc[b.index], b)                                 # 不偷看未來
    assert [S.zone(v) for v in (0, 24.9, 25, 50, 60, 100)] == ["極度恐懼", "極度恐懼", "恐懼", "中性", "貪婪", "極度貪婪"]


# ------------------------------------------------------------------ CoinMarketCap
def test_cmc_asks_rarely_and_keeps_history(monkeypatch, tmp_path):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    monkeypatch.setattr(market, "FAKE", False)
    monkeypatch.setattr(M, "_cmc_try", [0.0])
    calls, t = [], dt.datetime(2026, 12, 26, 12, tzinfo=dt.timezone.utc).timestamp()

    def get(url, p):
        calls.append(url)
        if len(calls) == 2:
            raise RuntimeError("1022")
        return {"data": {"value": 13 + len(calls), "update_time": f"2026-12-{25 + len(calls)}T09:00:00Z", "value_classification": "Extreme fear"}}
    monkeypatch.setattr(M, "_get", get)
    assert M._cmc(t)["value"] == 14 and M._cmc(t + 3600)["zone"] == "極度恐懼" and len(calls) == 1
    assert M._cmc(t + 7 * 3600)["value"] == 14 and len(calls) == 2                   # 問不到就用上次的
    assert M._cmc(t + 7 * 3600 + 60)["value"] == 14 and len(calls) == 2              # 失敗後不會一直重問
    r = M._cmc(t + 48 * 3600)
    assert r["value"] == 16 and r["date"] == "2026-12-28" and r["ago"] == {}


def test_cards_via_api(monkeypatch):
    monkeypatch.setattr(market, "FAKE", True)
    monkeypatch.setattr(market, "_cache", {})
    r = S.read("ETH")
    assert r["me"]["coin"] == "ETH" and len(r["rows"]) == len(S.COINS) and r["n_in"] + r["n_out"] == len(S.COINS)
    with pytest.raises(ValueError):
        S.read("../x")
    m = M.read()
    assert m["cmc"]["value"] and m["own"]["few"] == ["HYPE"] and "CoinMarketCap" in M.facts(m)
    json.dumps([r, m, W.read()], allow_nan=False)
