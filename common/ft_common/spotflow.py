"""加密貨幣現貨淨流入流出，和各幣的恐懼貪婪（自己算）。都用幣安現貨的公開 K 線，不用金鑰。

- 淨流入＝主動買進金額－主動賣出金額。每一筆成交都有買方和賣方，所以不是真的有錢跑進跑出，是看哪一邊比較急著成交。
- 各幣恐懼貪婪：四項和自己過去一年比的百分位，平均起來。0 最恐懼、100 最貪婪。
"""
from __future__ import annotations

import datetime as dt
import hashlib
import logging
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd

from . import five, market

log = logging.getLogger("ft.spotflow")
API = "https://data-api.binance.vision/api/v3/klines"
COINS = ("BTC", "ETH", "BNB", "XRP", "SOL", "TRX", "HYPE", "ZEC", "DOGE", "ADA", "LINK", "AVAX", "SUI", "LTC")
MULTI = {"BTC", "ETH", "SOL", "BNB", "XRP"}          # 這幾個連 USDC、FDUSD 計價的一起加
WIN = {"1h": 1, "4h": 4, "24h": 24, "7d": 168, "30d": 720}
HOUR = 3_600_000
FEAR = ((25, "極度恐懼"), (45, "恐懼"), (55, "中性"), (75, "貪婪"), (101, "極度貪婪"))


def _raw(sym: str, interval: str, limit: int) -> list:
    import httpx
    r = httpx.get(API, params={"symbol": sym, "interval": interval, "limit": limit}, timeout=15, headers={"User-Agent": "fin-terminal"})
    r.raise_for_status()
    return r.json()


def _fake(coin: str, interval: str, limit: int) -> pd.DataFrame:
    step = HOUR if interval == "1h" else 24 * HOUR
    if coin == "HYPE" and interval == "1d":
        limit = 95
    g = np.random.default_rng(sum(map(ord, coin)) + len(interval))
    t1 = int(dt.datetime.now().timestamp() * 1000) // step * step
    x = g.normal(0, .06, limit)
    c = 100 * np.exp(np.cumsum(x * .3 + g.normal(0, .02, limit)))
    q = np.exp(g.normal(17, .4, limit)) * (1 if step == HOUR else 20)
    return pd.DataFrame({"close": c, "vol": q, "net": q * np.clip(x, -.3, .3)}, index=pd.to_datetime(t1 - np.arange(limit)[::-1] * step, unit="ms"))


def bars(coin: str, interval: str, limit: int) -> pd.DataFrame:
    """index＝開始時間（UTC）；close、vol（成交金額 美元）、net（主動買－主動賣）。最後一根還沒走完。"""
    def load():
        if market.FAKE:
            return _fake(coin, interval, limit)
        out = None
        for q in ("USDT", "USDC", "FDUSD") if coin in MULTI else ("USDT",):
            try:
                r = _raw(coin + q, interval, limit)
                d = pd.DataFrame([(x[0], float(x[4]), float(x[7]), 2 * float(x[10]) - float(x[7])) for x in r], columns=["t", "close", "vol", "net"]).set_index("t")
            except Exception:  # noqa: BLE001 — 主要的 USDT 一定要有，其他沒有就算了
                if q == "USDT":
                    raise
                continue
            if out is None:
                out = d
            else:
                for k in ("vol", "net"):
                    out[k] = out[k].add(d[k].reindex(out.index), fill_value=0)
        out.index = pd.to_datetime(out.index, unit="ms")
        return out
    return market.cached(f"bnk:{coin}:{interval}:{limit}", 300 if interval == "1h" else 1800, load)


def _row(coin: str) -> dict:
    b = bars(coin, "1h", 745)
    now = b.index[-1]
    r = {"coin": coin, "px": float(b["close"].iloc[-1]), "net": {}, "share": {}}
    for k, n in WIN.items():
        w = b[b.index > now - pd.Timedelta(hours=n)]
        full = len(b) >= n
        r["net"][k] = float(w["net"].sum()) if full else None
        r["share"][k] = float(w["net"].sum() / w["vol"].sum() * 100) if full and w["vol"].sum() else None
    r["chg"] = float(b["close"].iloc[-1] / b["close"].iloc[-25] - 1) * 100 if len(b) > 25 else None
    r["vol"] = float(b["vol"].tail(24).sum())
    return r


def _corr(x: np.ndarray, y: np.ndarray) -> tuple[float, float]:
    """等級相關，和「把時間錯開」的每一種結果比，看是不是碰巧。"""
    a, b = (pd.Series(v).rank().to_numpy() for v in (x, y))
    a, b = (a - a.mean()) / a.std(), (b - b.mean()) / b.std()
    c = float((a * b).mean())
    z = np.array([(np.roll(a, k) * b).mean() for k in range(3, len(a) - 3)])
    return c, float((1 + (np.abs(z) >= abs(c)).sum()) / (1 + len(z)))


def record(b: pd.DataFrame) -> dict | None:
    """一週的淨流入（佔成交比例）和同一週、下一週漲跌的關係。b：日線，不含今天。"""
    b = b.iloc[len(b) % 7:]
    if len(b) < 7 * 60:
        return None
    g = np.arange(len(b)) // 7
    s = (b["net"].groupby(g).sum() / b["vol"].groupby(g).sum()).to_numpy()
    p = b["close"].groupby(g).last().to_numpy()
    r = p[1:] / p[:-1] - 1
    same, ps = _corr(s[1:], r)
    nxt, pn = _corr(s[1:-1], r[1:])
    q = np.quantile(s[1:-1], [1 / 3, 2 / 3])
    k = np.searchsorted(q, s[1:-1])
    f = r[1:] * 100
    rows = [{"name": n, "n": int((k == i).sum()), "up": float((f[k == i] > 0).mean()), "mean": float(f[k == i].mean())} for i, n in enumerate(("流出最多的週", "中間", "流入最多的週"))]
    ok = pn < .01                                                 # 有 14 個幣可以點，門檻放嚴，避免碰巧
    return {"since": str(b.index[0].date()), "n": len(f), "same": same, "same_p": ps, "next": nxt, "next_p": pn, "rows": rows, "base": {"up": float((f > 0).mean()), "mean": float(f.mean())},
            "text": ("流入和漲跌通常發生在同一週，" if ps < .05 and same > 0 else "連同一週的漲跌都看不出關係，" if ps >= .05 else "同一週裡流入和漲跌方向相反，")
            + (f"但之後那一週{'跟著漲' if nxt > 0 else '方向相反'}的情況比碰巧多一點；以前這樣不代表以後也會。" if ok else "拿它來猜下一週，看不出有用。")}


def read(s: str = "BTC") -> dict:
    s = (s or "BTC").upper()
    if s not in COINS:
        raise ValueError(f"目前只有這幾個幣：{'、'.join(COINS)}")
    rows, errs = [], []
    with ThreadPoolExecutor(6) as ex:
        for c, f in [(c, ex.submit(_row, c)) for c in COINS]:
            try:
                rows.append(f.result())
            except Exception as e:  # noqa: BLE001
                errs.append(f"{c}（{type(e).__name__}）")
    if not rows:
        raise ValueError("幣安的資料現在連不上，稍後再試")
    r = {"symbol": s, "as_of": dt.datetime.now(dt.timezone.utc).date().isoformat(), "windows": list(WIN), "rows": rows, "errors": errs, "coins": list(COINS), "series": [], "record": None}
    try:
        d = bars(s, "1d", 1000)
        r["series"] = [{"t": str(t.date()), "net": float(x.net), "px": float(x.close)} for t, x in d.tail(180).iterrows()]
        r["record"] = record(d.iloc[:-1])
    except Exception as e:  # noqa: BLE001
        errs.append(f"{s} 日線（{type(e).__name__}）")
    pos = [x for x in rows if (x["net"]["24h"] or 0) > 0]
    r["n_in"], r["n_out"] = len(pos), len(rows) - len(pos)
    r["me"] = next((x for x in rows if x["coin"] == s), None)
    return five._clean(r)  # noqa: SLF001


# ------------------------------------------------------------------ 各幣恐懼貪婪
def zone(v: float) -> str:
    return next(n for k, n in FEAR if v < k)


def fear_series(b: pd.DataFrame) -> pd.DataFrame:
    """每天的四項分數（0～100，和自己過去一年比）。b：日線，不含今天。"""
    c = b["close"]
    raw = pd.DataFrame({"mom": c / c.rolling(90).mean() - 1, "vol": -c.pct_change().rolling(30).std(), "high": c / c.rolling(365, min_periods=180).max() - 1,
                        "flow": b["net"].rolling(7).sum() / b["vol"].rolling(7).sum()})
    # 同分算高的：一直創新高時，離高點那項才會是滿分
    return (raw.rolling(365, min_periods=365).rank(method="max", pct=True) * 100).dropna()


def fear(fng: list | None = None) -> dict:
    """{rows, few（資料不夠的幣）, corr（比特幣分數和 Alternative.me 的相關）}"""
    def one(c):
        s = fear_series(bars(c, "1d", 1000).iloc[:-1])
        return c, s
    rows, few, errs, btc = [], [], [], None
    with ThreadPoolExecutor(6) as ex:
        for c, f in [(c, ex.submit(one, c)) for c in COINS]:
            try:
                _, s = f.result()
            except Exception as e:  # noqa: BLE001
                errs.append(f"{c}（{type(e).__name__}）")
                continue
            if len(s) < 31:
                few.append(c)
                continue
            m = s.mean(axis=1)
            if c == "BTC":
                btc = m
            v = float(m.iloc[-1])
            rows.append({"coin": c, "value": v, "zone": zone(v), "w": float(m.iloc[-8]), "m": float(m.iloc[-31]), "parts": {k: float(s[k].iloc[-1]) for k in s}, "date": str(s.index[-1].date())})
    corr = None
    if fng and btc is not None:
        a = pd.Series({pd.Timestamp(d): float(v) for d, v, _ in fng})
        j = pd.concat([btc, a], axis=1, join="inner").dropna()
        if len(j) >= 120:
            corr = {"r": float(j.corr().iloc[0, 1]), "n": len(j)}
    return {"rows": rows, "few": few, "errors": errs, "corr": corr}


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「現貨淨流入」：在幣安現貨市場，主動買進的金額減掉主動賣出的金額。正的代表急著買的人比較多。每一筆成交都有人買、有人賣，所以不是真的有錢跑進來。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 流入或流出照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測漲跌。\n4. 不要編造原因，資料裡沒有。\n5. 歷史檢查說看不出有用，就要老實講。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體情況","coin":"1～2 句，主角這個幣短期和長期有沒有不一樣","record":"1～2 句，歷史檢查的意思","remind":"1 句，新手最容易誤會什麼"}，沒有資料的那項就不要寫')


def _yi(v: float) -> str:
    return f"{v / 1e8:.1f} 億" if abs(v) >= 1e8 else f"{v / 1e4:,.0f} 萬"


ZH = {"1h": "1 小時", "4h": "4 小時", "24h": "24 小時", "7d": "7 天", "30d": "30 天"}


def facts(r: dict) -> str:
    L = [f"{len(r['rows'])} 個幣裡，近 24 小時 {r['n_in']} 個淨流入、{r['n_out']} 個淨流出"]
    if r["me"]:
        L.append(f"主角 {r['symbol']}：" + "、".join(f"近 {ZH[k]}淨{'流入' if v >= 0 else '流出'} {_yi(abs(v))}美元" for k, v in r["me"]["net"].items() if v is not None))
    if r["record"]:
        L.append(f"歷史檢查（{r['record']['n']} 週）：{r['record']['text']}")
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ["summary", *(["coin"] if r["me"] else []), *(["record"] if r["record"] else []), "remind"], "1 4 7 24 30"), "key": key(r), "as_of": r["as_of"]}
