"""部位大小計算機要用的公開數字：現在股價、來回成本、以前隨便一天買進多常碰到認賠點。

「最多願意賠多少錢」「總資金」只留在瀏覽器裡計算，不會送到這裡。
"""
from __future__ import annotations

import datetime as dt

import numpy as np

from . import dca, market, twmarket

DAYS = 60           # 買進後看幾個交易日
BACK = 120          # 碰到認賠點之後，再看幾個交易日有沒有漲回買進價


def cost_pct(sym: str) -> float | None:
    """台股來回一趟的成本（%）：買賣手續費各 0.1425%（沒算折扣）＋賣出證交稅。其他市場各家差很多，不猜。"""
    if not twmarket.is_tw(sym) or sym.startswith("^"):
        return None
    return 0.1425 * 2 + (0.1 if sym.startswith("00") else 0.3)


def stop_test(close, pct: float) -> dict | None:
    c = np.asarray(close, float)
    n = len(c) - DAYS
    if n < 250:
        return None
    hits, loss, back, seen = 0, [], 0, 0
    for i in range(n):
        w = c[i + 1:i + 1 + DAYS]
        k = np.flatnonzero(w <= c[i] * (1 - pct / 100))
        if not len(k):
            continue
        hits += 1
        j = i + 1 + int(k[0])
        loss.append((1 - c[j] / c[i]) * 100)
        if j + BACK < len(c):
            seen += 1
            back += bool((c[j + 1:j + 1 + BACK] >= c[i]).any())
    r = np.diff(c) / c[:-1]
    return {"n": n, "hit": hits / n * 100, "loss": float(np.mean(loss)) if loss else None, "back": back / seen * 100 if seen >= 20 else None, "worst_day": abs(float(r.min())) * 100}


def read(sym: str, pct: float) -> dict:
    if not 1 <= pct <= 60:
        raise ValueError("認賠點請填 1～60 %")
    if sym.startswith(("FUND:", "^")):
        raise ValueError("這裡只能算股票、ETF 和加密貨幣")
    s = market.history(sym, start=(dt.date.today() - dt.timedelta(days=3653)).isoformat())["Close"].astype(float).dropna()
    if len(s) < 2:
        raise ValueError("抓不到這檔的價格")
    cur = dca.currency_of(sym)
    q = next(iter(market.quotes([sym])), None) or {}
    price = float(q.get("last") or s.iloc[-1])
    rate = 1.0 if cur == "TWD" else float(dca.twd_rate(cur, dt.date.today() - dt.timedelta(days=30)).dropna().iloc[-1])
    odd = float(s.pct_change().abs().max()) > (.8 if sym.endswith("-USD") else .45)
    return {"symbol": sym, "name": twmarket.zh_name(sym) if twmarket.is_tw(sym) else None, "price": price, "currency": cur, "rate": rate, "cost": cost_pct(sym), "pct": pct,
            "unit": 1e-6 if "-USD" in sym or "-TWD" in sym else 1, "test": None if odd else stop_test(s.to_numpy(), pct), "since": str(s.index[0].date()), "days": DAYS, "back_days": BACK}
