"""Yahoo 沒有或有缺的台股歷史資料，用 FinMind 整理的證交所／櫃買中心資料補上。

- ^TWOII 櫃買指數：Yahoo 沒有歷史，這裡從 2005-01-03 開始；今天盤中那一根用證交所 MIS 即時報價。
- ^TWII-TR、^TWOII-TR 加權／櫃買「含息」報酬指數：把配息算進去，拿來和還原價的 ETF 比才公平（2003、2006 年起）。
  官方每天只公布收盤，開高低用同一天不含息指數的比例換算。
- rebuild：Yahoo 的台股在 2013 年以前常漏調整配息、混進錯價、或少了上市頭幾年；用官方原始價加除權息參考價重建。
- fill_ohl：Yahoo 有些台股 ETF 在 2009～2010 年的開盤價、最低價是 0（0050、0051、0052、0057），用當天真正的開高低補回。
"""
from __future__ import annotations

import datetime as dt
import logging

import pandas as pd

from . import twhttp

log = logging.getLogger("ft.twindex")
FINMIND = "https://api.finmindtrade.com/api/v4/data"
COLS = ["Open", "High", "Low", "Close", "Volume"]
# 代號 → (名稱, FinMind 代號, 含息, 從哪天開始)
INDEX = {"^TWOII": ("櫃買指數", "TPEx", False, "2005-01-01"),
         "^TWII-TR": ("加權報酬指數（含息）", "TAIEX", True, "2003-01-01"),
         "^TWOII-TR": ("櫃買報酬指數（含息）", "TPEx", True, "2006-01-01")}
NAMES = {k: v[0] for k, v in INDEX.items()}
ALIAS = {"加權指數": "^TWII", "加權": "^TWII", "大盤": "^TWII", "台股大盤": "^TWII", "TWSE": "^TWII", "TAIEX": "^TWII",
         "櫃買指數": "^TWOII", "櫃買": "^TWOII", "上櫃指數": "^TWOII", "OTC": "^TWOII", "TPEX": "^TWOII",
         "加權報酬指數": "^TWII-TR", "加權含息": "^TWII-TR", "含息大盤": "^TWII-TR", "大盤含息": "^TWII-TR",
         "櫃買報酬指數": "^TWOII-TR", "櫃買含息": "^TWOII-TR"}
DAYS = {"1d": 1, "5d": 5, "1mo": 31, "3mo": 92, "6mo": 183, "1y": 366, "2y": 731, "5y": 1827, "10y": 3653}


def search(q: str) -> list[dict]:
    q = q.strip().upper()
    if len(q) < 2:
        return []
    names = {**NAMES, "^TWII": "加權指數"}
    hit = dict.fromkeys([s for a, s in ALIAS.items() if q in a.upper()] + [s for s, n in names.items() if q in s or q in n.upper()])
    return [{"symbol": s, "name": names[s], "exchange": "台股指數", "type": "INDEX"} for s in hit]


def _get(dataset: str, code: str, start: str, end: str | None = None, ttl: float = 3600) -> list[dict]:
    p = {"dataset": dataset, "data_id": code, "start_date": start, **({"end_date": end} if end else {})}

    def load(age):
        d = twhttp.fetch_json(FINMIND, params=p, ttl=age, disk=True, timeout=40)
        if d.get("status") not in (None, 200):
            raise ValueError(f"FinMind：{str(d.get('msg'))[:60]}")
        return d.get("data") or []
    try:
        return load(ttl)
    except Exception:  # noqa: BLE001 — 抓不到就先用磁碟上最近一次的
        return load(60 * 86400)


def _ohlc(code: str, start: str, end: str | None = None, ttl: float = 3600) -> pd.DataFrame:
    """FinMind 的日線（未還原）。任何一個價格不是正數的那天整列不要。"""
    r = _get("TaiwanStockPrice", code, start, end, ttl)
    if not r:
        return pd.DataFrame(columns=COLS)
    d = pd.DataFrame(r).rename(columns={"open": "Open", "max": "High", "min": "Low", "close": "Close", "Trading_Volume": "Volume"})
    d.index = pd.DatetimeIndex(pd.to_datetime(d["date"]))
    d = d[COLS].astype(float)
    return d[(d[COLS[:4]] > 0).all(axis=1)].sort_index()[lambda x: ~x.index.duplicated(keep="last")]


def _today() -> pd.DataFrame | None:
    """櫃買指數今天（或最近一個交易日）的即時 K 棒。"""
    from . import twmarket
    try:
        q = twmarket.realtime(["^TWOII"]).get("^TWOII") or {}
        d = pd.Timestamp(str(q.get("time", ""))[:8])
        o, c = q.get("open"), q.get("last")
        if not (o and c) or d is pd.NaT or q.get("indicative"):
            return None
        hi, lo = max(q.get("high") or c, o, c), min(q.get("low") or c, o, c)
        return pd.DataFrame([[o, hi, lo, c, 0.0]], columns=COLS, index=pd.DatetimeIndex([d]))
    except Exception as e:  # noqa: BLE001 — 沒有即時報價就只給到昨天
        log.info("TWOII realtime bar: %s", e)
        return None


def daily(sym: str) -> pd.DataFrame:
    _, code, tr, since = INDEX[sym]
    px = _ohlc(code, since)
    if not tr:
        t = _today() if len(px) else None
        return pd.concat([px, t]) if t is not None and t.index[0] > px.index[-1] else px
    r = _get("TaiwanStockTotalReturnIndex", code, since)
    s = pd.Series({pd.Timestamp(x["date"]): float(x["price"]) for x in r if float(x["price"] or 0) > 0}, dtype=float).sort_index()
    f = (s / px["Close"]).reindex(s.index)
    out = pd.DataFrame({c: (px[c].reindex(s.index) * f).fillna(s) for c in COLS[:4]}, index=s.index)
    out["Close"] = s
    out["Volume"] = px["Volume"].reindex(s.index).fillna(0)
    return out


def history(sym: str, period: str = "1y", interval: str = "1d", start: str | None = None, end: str | None = None) -> pd.DataFrame:
    if interval.endswith(("m", "h")):  # 沒有盤中歷史
        return pd.DataFrame(columns=COLS)
    df = daily(sym)
    if start:
        df = df[df.index >= pd.Timestamp(start)]
    elif period == "ytd":
        df = df[df.index >= pd.Timestamp(dt.date.today().year, 1, 1)]
    elif period in ("1d", "5d"):
        df = df.tail(DAYS[period])
    elif period in DAYS:
        df = df[df.index >= pd.Timestamp(dt.date.today() - dt.timedelta(days=DAYS[period]))]
    if end:
        df = df[df.index < pd.Timestamp(end)]
    if interval in ("1wk", "1mo", "3mo") and len(df):
        df = resample(df, interval)
    df = df.copy()
    df.index = pd.DatetimeIndex(df.index).tz_localize("Asia/Taipei")
    return df


def fill_ohl(code: str, df: pd.DataFrame) -> pd.DataFrame:
    """開高低缺（NaN 或 0）的那幾天，用當天真正的開高低乘上「還原收盤 ÷ 當天收盤」補上。最近 5 天不補（可能只是還沒收盤）。"""
    bad = (~(df[["Open", "High", "Low"]] > 0)).any(axis=1) & (df["Close"] > 0)
    days = pd.DatetimeIndex(df.index).tz_localize(None).normalize()
    bad &= days < pd.Timestamp(dt.date.today() - dt.timedelta(days=5))
    if not bad.any():
        return df
    miss = days[bad.to_numpy()]
    try:
        raw = _ohlc(code, miss[0].date().isoformat(), miss[-1].date().isoformat(), ttl=30 * 86400)
    except Exception as e:  # noqa: BLE001 — 補不到就由呼叫端用收盤價代替
        log.info("fill_ohl %s: %s", code, e)
        return df
    raw = raw.reindex(days)
    raw.index = df.index
    f = df["Close"] / raw["Close"]
    df = df.copy()
    for c in ("Open", "High", "Low"):
        df[c] = df[c].where(~bad | raw[c].isna(), raw[c] * f)
    return df


CUT = "2013-01-01"      # 這天以前的 Yahoo 台股日線不可靠；和官方原始價逐日比對，之後幾乎一致
OLDEST = "1994-01-01"


def _chain(raw: pd.DataFrame, div: dict) -> pd.Series:
    """每天的還原倍數（最後一天＝1）。raw 要有 Close、Spread（官方漲跌價差）。
    除權息日用官方參考價；沒有參考價、官方漲跌印 0 但價格跳了一截（2003 年以前的除權息、減資後恢復交易）就把那天的漲跌當 0；
    其他日子若漲跌價差和前一天收盤對不起來，用「收盤－漲跌」當參考價。"""
    prev = raw["Close"].shift(1)
    r = raw["Close"] / prev
    ref = (raw["Close"] - raw["Spread"]) / prev
    k = pd.Series(1.0, index=raw.index)
    k = k.mask((ref - 1).abs() > .004, ref)
    k = k.mask((raw["Spread"] == 0) & ((r - 1).abs() > .004), r)
    for d, v in div.items():
        if d in k.index:
            k[d] = v
    k.iloc[0] = 1.0
    f = k[::-1].cumprod()[::-1]             # 含當天的連乘；當天本身不用乘自己的倍數
    return (f / k).astype(float)


def rebuild(code: str, df: pd.DataFrame, since: str | None = None) -> pd.DataFrame:
    """df：Yahoo 還原日線。把 2013 年以前（或 Yahoo 開始之前）的部分換成重建的；之後一個字都不動。接不起來就原樣還回去。"""
    if not len(df):
        return df
    days = pd.DatetimeIndex(df.index).tz_localize(None).normalize()
    cut = max(pd.Timestamp(CUT), days[0])
    if days[-1] < cut + pd.Timedelta(days=45) or (since and pd.Timestamp(since) >= cut):
        return df
    end = (cut + pd.Timedelta(days=60)).date().isoformat()
    try:
        rows = _get("TaiwanStockPrice", code, OLDEST, end, ttl=30 * 86400)
        if not rows:
            return df
        raw = pd.DataFrame(rows).rename(columns={"open": "Open", "max": "High", "min": "Low", "close": "Close", "Trading_Volume": "Volume", "spread": "Spread"})
        raw.index = pd.DatetimeIndex(pd.to_datetime(raw["date"]))
        raw = raw[COLS + ["Spread"]].astype(float)
        raw = raw[(raw[COLS[:4]] > 0).all(axis=1)].sort_index()
        raw = raw[~raw.index.duplicated(keep="last")]
        if not len(raw) or raw.index[0] >= cut:
            return df
        div = {pd.Timestamp(x["date"]): float(x["after_price"]) / float(x["before_price"])
               for x in _get("TaiwanStockDividendResult", code, OLDEST, end, ttl=30 * 86400)
               if float(x.get("before_price") or 0) > 0 and float(x.get("after_price") or 0) > 0}
    except Exception as e:  # noqa: BLE001 — 補不到就先用 Yahoo 的
        log.info("rebuild %s: %s", code, e)
        return df
    f = _chain(raw, div)
    y = pd.Series(df["Close"].to_numpy(), index=days)
    a = (y / (raw["Close"] * f)).dropna()
    a = a[a.index >= cut].head(20)
    if len(a) < 10 or a.quantile(.9) / a.quantile(.1) - 1 > .02:
        return df
    f = f * float(a.median())
    old = raw[raw.index < cut]
    if since:
        old = old[old.index >= pd.Timestamp(since)]
    out = old[COLS[:4]].mul(f.reindex(old.index), axis=0)
    out["Volume"] = old["Volume"]
    out.index = pd.DatetimeIndex(out.index).tz_localize(getattr(df.index, "tz", None))
    out = pd.concat([out, df[days >= cut][COLS]])
    out.index.name = df.index.name
    return out


def resample(df: pd.DataFrame, interval: str) -> pd.DataFrame:
    rule = {"1wk": "W-MON", "1mo": "MS", "3mo": "QS"}[interval]
    k = {"label": "left", "closed": "left"} if interval == "1wk" else {}
    return df.resample(rule, **k).agg({"Open": "first", "High": "max", "Low": "min", "Close": "last", "Volume": "sum"}).dropna()
