"""趨勢選股名單的事後核對：每個交易日把符合八條件的名單凍結存檔，之後看它們後來漲跌，和「全部成交量夠的股票」「0050」比。

- 名單寫下去就不再改（之後資料修正也不會回頭改），也不回補過去的日子，所以沒有事後諸葛。
- 假設隔天開盤買進，每一檔買一樣多，抱 5／20／60 個交易日，收盤賣出。
- 每天的名單大多是同一批股票，連續幾天其實算同一次；判斷準不準只用互不重疊的次數。
"""
from __future__ import annotations

import datetime as dt
import json
import re

import numpy as np
import pandas as pd

from . import backtest as B, collect, fields as F, store, trend

ROOT = store.ROOT / "trend_log"
HORIZONS = (5, 20, 60)
MIN_IND = 10          # 互不重疊至少幾次才下結論
TOP = 10
COST = 0.585          # 來回手續費＋證交稅（%），只用來提醒


def freeze() -> str | None:
    """存今天的名單；已經存過、或當天股價還沒到齊就不做。→ 新存的日期"""
    cal = F.calendar()
    if len(cal) < 260:
        return None
    n = F._prices("close").reindex(cal[-2:]).notna().sum(axis=1)  # noqa: SLF001
    if n.iloc[-1] < .9 * n.iloc[-2]:
        return None
    r = trend._calc()  # noqa: SLF001
    f = ROOT / f"{r['day']}.json"
    if f.exists():
        return None
    C = r["C"][r["mask"].reindex(r["C"].index, fill_value=False)]
    hit = sorted(C.index[C.all(axis=1)], key=lambda c: -r["rs"][c])
    ROOT.mkdir(parents=True, exist_ok=True)
    t = f.with_suffix(".tmp")
    t.write_text(json.dumps({"day": r["day"], "at": dt.datetime.now().isoformat(timespec="seconds"), "hits": hit, "rs": [round(float(r["rs"][c]) * 100, 1) for c in hit], "pool": sorted(C.index)}))
    t.replace(f)
    return r["day"]


def _load() -> list[dict]:
    out = []
    for f in sorted(ROOT.glob("????-??-??.json")) if ROOT.exists() else []:
        try:
            out.append(json.loads(f.read_text()))
        except (OSError, ValueError):
            continue
    return out


def _panel():
    cal = F.calendar()
    return cal, F._prices("adj_open").reindex(cal), F._prices("adj").reindex(cal).ffill()  # noqa: SLF001


def _ret(P, codes: list[str], i: int, j: int) -> pd.Series:
    """第 i 天的名單，隔天開盤買、第 j 天收盤的報酬（%）。隔天沒成交的買不到，不算；之後停牌或下市用最後價格。"""
    cal, op, cl = P
    codes = [c for c in codes if c in op.columns]
    return ((cl.iloc[j][codes] / op.iloc[i + 1][codes] - 1) * 100).replace([np.inf, -np.inf], np.nan).dropna().astype(float)


def _one(P, x: dict, i: int, j: int) -> dict | None:
    a, pool, b = _ret(P, x["hits"], i, j), _ret(P, x["pool"], i, j), _ret(P, ["0050"], i, j)
    if not len(a) or not len(pool):
        return None
    top = _ret(P, x["hits"][:TOP], i, j)
    return {"ret": float(a.mean()), "top": float(top.mean()) if len(top) else None, "pool": float(pool.mean()), "bench": float(b.iloc[0]) if len(b) else None,
            "up": float((a > 0).mean() * 100), "beat": float((a > pool.median()).mean() * 100)}


def _verdict(h: int, xs: list[tuple[int, dict]]) -> dict:
    """xs：(交易日序號, 結果)。只拿互不重疊的來檢定。"""
    ind, last = [], -10 ** 9
    for i, o in xs:
        if i - last >= h:
            ind.append(o["ret"] - o["pool"])
            last = i
    m = lambda k: float(np.mean([o[k] for _, o in xs if o[k] is not None])) if any(o[k] is not None for _, o in xs) else None  # noqa: E731
    out = {"h": h, "days": len(xs), "ind": len(ind), "need": MIN_IND, **{k: m(k) if xs else None for k in ("ret", "top", "pool", "bench", "up", "beat")}}
    if len(ind) < MIN_IND:
        return {**out, "state": "wait", "text": f"還不能下結論：互不重疊的只有 {len(ind)} 次，至少要 {MIN_IND} 次。"}
    v = np.array(ind)
    t = v.mean() / (v.std(ddof=1) / np.sqrt(len(v))) if v.std(ddof=1) > 0 else 0.0
    if abs(t) < 2.3:
        return {**out, "state": "same", "text": "和隨便買成交量夠的股票比，看不出差別。"}
    return {**out, "state": "good" if t > 0 else "bad", "text": f"到目前為止，比隨便買{'好' if t > 0 else '差'}，不太像碰巧。之後不一定會一樣。"}


def read(day: str = "") -> dict:
    logs = _load()
    out = {"n": len(logs), "since": logs[0]["day"] if logs else None, "cost": COST, "top": TOP, "horizons": [], "rows": []}
    if not logs:
        return out
    P = _panel()
    cal = P[0]
    pos = {str(d.date()): i for i, d in enumerate(cal)}
    last = len(cal) - 1
    logs = [x for x in logs if x["day"] in pos]
    if day:
        if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", day):
            raise ValueError("日期格式不對")
        x = next((x for x in logs if x["day"] == day), None)
        if not x:
            raise ValueError(f"{day} 沒有存名單")
        i, uni, close = pos[day], collect.universe(), F._prices("close").loc[day]  # noqa: SLF001
        now = _ret(P, x["hits"], i, last) if last > i else pd.Series(dtype=float)
        return B.py({"day": day, "as_of": str(cal[-1].date()), "held": last - i, "sum": _one(P, x, i, last) if last > i else None,
                     "rows": [{"code": c, "symbol": (uni.get(c) or {}).get("symbol") or c, "name": (uni.get(c) or {}).get("name") or c, "rs": s,
                               "close": float(close.get(c, np.nan)), "ret": float(now[c]) if c in now.index else None} for c, s in zip(x["hits"], x["rs"])]})
    done: dict[int, list] = {h: [] for h in HORIZONS}
    for x in logs:
        i = pos[x["day"]]
        for h in HORIZONS:
            if i + h <= last and (o := _one(P, x, i, i + h)):
                done[h].append((i, o))
    out["horizons"] = [_verdict(h, done[h]) for h in HORIZONS]
    for x in logs[-60:][::-1]:
        i = pos[x["day"]]
        o = _one(P, x, i, last) if last > i else None
        out["rows"].append({"day": x["day"], "hits": len(x["hits"]), "held": last - i, **({k: o[k] for k in ("ret", "pool", "bench")} if o else {"ret": None, "pool": None, "bench": None})})
    out["as_of"] = str(cal[-1].date())
    return B.py(out)
