"""美債比較：5、10、20、30 年期殖利率（FRED，每日），曲線形狀、利率變動時債券價格差多少、對應的 ETF 實際表現。規則計算，不靠 AI。"""
from __future__ import annotations

import hashlib

import numpy as np
import pandas as pd

from . import five, fred, market

TENORS = {5: "DGS5", 10: "DGS10", 20: "DGS20", 30: "DGS30"}
ETFS = {5: ("IEI", "3～7 年"), 10: ("IEF", "7～10 年"), 20: ("TLH", "10～20 年"), 30: ("TLT", "20 年以上")}
RANGES = {"1y": ("近 1 年", 1), "3y": ("近 3 年", 3), "5y": ("近 5 年", 5), "10y": ("近 10 年", 10), "max": ("1990 年以來", 99)}
AGO = {"1 週": 7, "1 個月": 30, "1 年": 365}
MOVES = [round(-2 + .25 * k, 2) for k in range(17)]


def price(coupon: float, y: float, years: float) -> float:
    """面額 100、每半年付息的債券價格。coupon、y 是 %。"""
    n, r, c = int(round(years * 2)), y / 200, coupon / 2
    if abs(r) < 1e-9:
        return 100 + c * n
    v = (1 + r) ** -n
    return c * (1 - v) / r + 100 * v


def after_year(y: float, dy: float, years: int) -> float:
    """今天用票面價買，一年後殖利率變成 y+dy：利息加價差一共賺賠幾 %。"""
    return y + price(y, y + dy, years - 1) - 100


def breakeven(y: float, years: int) -> float:
    """一年內殖利率升多少，利息剛好被價格下跌吃掉（百分點）。"""
    lo, hi = 0.0, 20.0
    for _ in range(60):
        m = (lo + hi) / 2
        lo, hi = (m, hi) if after_year(y, m, years) > 0 else (lo, m)
    return (lo + hi) / 2


def _at(s: pd.Series, day) -> float | None:
    """那天或之前最近一筆；差超過 10 天就當作沒有（30 年期 2002～2006 停發過）。"""
    p = s[s.index <= day]
    return float(p.iloc[-1]) if len(p) and (day - p.index[-1]).days <= 10 else None


def _etf(years: int) -> dict | None:
    sym, span = ETFS[years]
    h = market.history(sym, "10y")
    c = None if h is None else h["Close"].astype(float).dropna()
    if c is None or len(c) < 260:
        return None
    c.index = pd.DatetimeIndex([pd.Timestamp(str(t)[:10]) for t in c.index])
    end = c.index[-1]

    def ret(y):
        p = c[c.index <= end - pd.DateOffset(years=y)]
        return float(c.iloc[-1] / p.iloc[-1] - 1) * 100 if len(p) else None
    return {"symbol": sym, "span": span, "r1": ret(1), "r3": ret(3), "r5": ret(5), "mdd": float((c / c.cummax() - 1).min()) * 100, "from": str(c.index[0].date())}


def read(n: str = "5y") -> dict:
    if n not in RANGES:
        raise ValueError("期間只能是 1y、3y、5y、10y、max")
    return dict(market.cached(f"ust:{n}", 1800, lambda: _read(n)))


def _read(n: str) -> dict:
    got, errors = {}, []
    for y, sid in TENORS.items():
        try:
            s = fred.raw(sid).dropna().astype(float)
            if len(s) < 60:
                raise ValueError("資料太少")
            got[y] = s
        except Exception as e:  # noqa: BLE001 — 少一條還是可以比另外三條
            errors.append(f"{y} 年期（{str(e)[:80] or type(e).__name__}）")
    if len(got) < 2:
        raise ValueError("美國聯準會的資料（FRED）現在連不上，稍後再試" + (f"：{errors[0]}" if errors else ""))
    day = min(s.index[-1] for s in got.values())
    rows = []
    for y, s in got.items():
        s = s[s.index <= day]
        v, ten = float(s.iloc[-1]), s[s.index > day - pd.DateOffset(years=10)]
        ago = {k: _at(s, day - pd.Timedelta(days=d)) for k, d in AGO.items()}
        rows.append({"y": y, "name": f"{y} 年期", "value": v, "prev": float(s.iloc[-2]), "chg": {k: None if a is None else v - a for k, a in ago.items()}, "ago": ago,
                     "lo": float(ten.min()), "hi": float(ten.max()), "pos": float((ten < v).mean()) * 100, "moves": [price(v, max(v + d, 0), y) - 100 for d in MOVES],
                     "up1": price(v, v + 1, y) - 100, "down1": price(v, max(v - 1, 0), y) - 100, "even": breakeven(v, y)})
    a, b = rows[0], rows[-1]
    gap = b["value"] - a["value"]
    shape = "倒掛" if gap <= -.1 else "差不多平的" if gap < .1 else "正常往上"
    curve = f"{b['name']}比 {a['name']}{'高' if gap >= 0 else '低'} {abs(gap):.2f} 個百分點，曲線{shape}。" + \
        {"倒掛": "借短的利息反而比較高，通常代表市場覺得以後會降息。", "差不多平的": "借長借短利息差不多，等比較久沒有多拿多少利息。", "正常往上": "借越久利息越高，是比較常見的樣子。"}[shape]
    v20, v30 = next((r["value"] for r in rows if r["y"] == 20), None), next((r["value"] for r in rows if r["y"] == 30), None)
    if v20 is not None and v30 is not None and v20 > v30:
        curve += "20 年期比 30 年期高並不奇怪：20 年期買的人比較少，常常要給高一點的利息。"
    df = pd.DataFrame({y: s for y, s in got.items()})
    df = df[(df.index <= day) & (df.index > day - pd.DateOffset(years=RANGES[n][1]))]
    step = -(-len(df) // 700)
    df = df.iloc[sorted({*range(0, len(df), step), len(df) - 1})]
    etfs = []
    for y in got:
        try:
            e = _etf(y)
            if e:
                etfs.append({"y": y, **e})
        except Exception:  # noqa: BLE001
            pass
    risk = f"殖利率如果馬上升 1 個百分點，{a['name']}的債券大約跌 {abs(a['up1']):.1f}%，{b['name']}大約跌 {abs(b['up1']):.1f}%；反過來降 1 個百分點，大約漲 {a['down1']:.1f}% 和 {b['down1']:.1f}%。年期越長，價格晃得越大。"
    even = f"買{b['name']}放一年，殖利率只要升 {b['even']:.2f} 個百分點，一年的利息就賠光；{a['name']}要升 {a['even']:.2f} 個百分點才會。"
    return five._clean({"symbol": "US-TREASURY", "q": {"n": n}, "range_name": RANGES[n][0], "as_of": str(day.date()), "rows": rows, "gap": gap, "shape": shape, "curve": curve, "risk": risk, "even": even,  # noqa: SLF001
                        "moves": MOVES, "etfs": etfs, "errors": errors, "t": [str(t.date()) for t in df.index], "series": {str(y): df[y].round(3).tolist() for y in df.columns}})


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「美債比較」：美國政府借 5、10、20、30 年的錢，各要付多少利息（殖利率），還有利率變動時債券價格會怎麼動。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣哪一種，不可以預測利率會升還是降。\n3. 一定要講清楚：殖利率上升，債券價格會下跌，方向相反。\n"
    "4. 不要編造利率變動的原因，資料裡沒有。\n5. 放到到期可以拿回本金和利息，但債券 ETF 沒有到期日，不能這樣想；台灣人買還有匯率風險。\n"
    '只輸出 JSON：{"summary":"2～3 句，現在各年期大概怎樣","curve":"1～2 句，長短期差多少代表什麼","change":"1～2 句，和一個月前、一年前比","risk":"1～2 句，年期長短的價格風險","etf":"1～2 句，對應 ETF 以前實際的樣子","remind":"1 句，新手最容易誤會什麼"}，沒有資料的那項就不要寫')


def facts(r: dict) -> str:
    L = [f"資料到 {r['as_of']}"]
    for x in r["rows"]:
        L.append(f"{x['name']}：殖利率 {x['value']:.2f}%，" + "、".join(f"比 {k}前{'高' if v >= 0 else '低'} {abs(v):.2f} 個百分點" for k, v in x["chg"].items() if v is not None)
                 + f"；近 10 年最低 {x['lo']:.2f}%、最高 {x['hi']:.2f}%，現在比 {x['pos']:.0f}% 的日子高")
    L += [f"curve｜{r['curve']}", f"risk｜{r['risk']}{r['even']}"]
    p = lambda v: "沒資料" if v is None else f"{v:+.1f}%"  # noqa: E731
    L += [f"etf｜{e['symbol']}（{e['span']}公債 ETF，含配息、美元計價）：近 1 年 {p(e['r1'])}、3 年 {p(e['r3'])}、5 年 {p(e['r5'])}，{e['from']} 以來最深跌 {p(e['mdd'])}" for e in r["etfs"]]
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    ks = ["summary", "curve", "change", "risk", *(["etf"] if r["etfs"] else []), "remind"]
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ks, "5 10 20 30"), "key": key(r), "as_of": r["as_of"]}
