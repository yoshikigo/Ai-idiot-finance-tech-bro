"""去年冠軍，今年呢：每一年漲最多的那檔，隔年還強嗎？（回歸平均）

每年只比「前一年和當年都有完整價格」的那幾檔。隨機基準：把每一年的隔年成績打亂重新配對。不靠 AI 計算。
"""
from __future__ import annotations

import datetime as dt
import hashlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd

from . import five, market, twmarket

MIN_N, MAX_N, YEARS, NEED, SIMS = 4, 15, 20, 5, 4000


def _nm(s: str) -> str:
    return (twmarket.zh_name(s) if twmarket.is_tw(s) else None) or s


def yearly(syms: list[str]) -> tuple[pd.DataFrame, str]:
    """→ (年 × 檔 的報酬 %，沒有完整一年的是空的, 最新資料日)"""
    def one(s):
        df = market.history(s, "max", "1d")
        if df is None or not len(df):
            raise ValueError(f"抓不到 {_nm(s)} 的歷史價格")
        c = df["Close"].astype(float).dropna()
        c.index = pd.DatetimeIndex(c.index).tz_localize(None).normalize()
        return c[c > 0]
    with ThreadPoolExecutor(4) as ex:
        got = dict(zip(syms, ex.map(one, syms), strict=True))
    out = {}
    for s, c in got.items():
        e = c.groupby(c.index.year).last()
        e = e[e.index < dt.date.today().year]                          # 今年還沒過完
        out[s] = (e / e.shift(1) - 1) * 100
        gap = pd.Series(e.index, index=e.index).diff() != 1
        out[s][gap] = np.nan
    t = pd.DataFrame(out).sort_index()
    return t[t.index >= dt.date.today().year - YEARS], str(max(c.index[-1] for c in got.values()).date())


def read(syms: list[str]) -> dict:
    syms = list(dict.fromkeys(syms))
    if not MIN_N <= len(syms) <= MAX_N:
        raise ValueError(f"要放 {MIN_N}～{MAX_N} 檔才比得出名次")
    return dict(market.cached(f"champ:{','.join(syms)}:{dt.date.today()}", 12 * 3600, lambda: _read(syms)))


def pairs(t: pd.DataFrame) -> list[tuple]:
    out = []
    for y in t.index[:-1]:
        if y + 1 not in t.index:
            continue
        a, b = t.loc[y], t.loc[y + 1]
        k = a.notna() & b.notna()
        if k.sum() >= MIN_N:
            out.append((int(y), a[k], b[k]))
    return out


def _read(syms: list[str]) -> dict:
    t, as_of = yearly(syms)
    P = pairs(t)
    if len(P) < NEED:
        raise ValueError(f"只有 {len(P)} 組「今年和隔年」可以比，至少要 {NEED} 組。拿掉比較晚上市的再試")
    rows, zs = [], []
    for y, a, b in P:
        n, w = len(a), a.idxmax()
        l = a.idxmin()  # noqa: E741
        rk = b.rank(ascending=False, method="min")
        rows.append({"year": y, "name": _nm(w), "r": float(a[w]), "next": float(b[w]), "rank": int(rk[w]), "n": n, "avg": float(b.mean()), "last": _nm(l), "last_r": float(a[l]), "last_next": float(b[l]), "last_rank": int(rk[l])})
        if a.std() > 0 and b.std() > 0:
            zs += [{"x": float(u), "y": float(v), "top": s == w} for s, u, v in zip(a.index, (a - a.mean()) / a.std(ddof=0), (b - b.mean()) / b.std(ddof=0), strict=True)]
    rng = np.random.default_rng(int(hashlib.sha1(",".join(syms).encode()).hexdigest()[:8], 16))
    edge = np.array([q["next"] - q["avg"] for q in rows])
    draw = np.array([(b.to_numpy() - b.mean())[rng.integers(0, len(b), SIMS)] for _, _, b in P]).mean(0)
    m = float(edge.mean())
    p = float(2 * min((1 + (draw >= m).sum()) / (SIMS + 1), (1 + (draw <= m).sum()) / (SIMS + 1), .5))
    X, Y = np.array([q["x"] for q in zs]), np.array([q["y"] for q in zs])
    rho = float((X * Y).mean()) if len(X) else 0.0
    again = sum(q["rank"] == 1 for q in rows)
    half = sum(q["next"] > q["avg"] for q in rows)
    luck = sum(1 / q["n"] for q in rows)
    note = "去年冠軍隔年仍然明顯比較強" if p <= .05 and m > 0 else "去年冠軍隔年反而明顯比較弱" if p <= .05 else "和隨便挑一檔看不出差別"
    text = f"{len(rows)} 次裡，去年冠軍隔年又拿第一有 {again} 次（隨便挑大約會中 {luck:.1f} 次），贏過平均 {half} 次。平均比大家{'多' if m >= 0 else '少'} {abs(m):.1f} 個百分點，{note}。"
    return five._clean({"symbol": ",".join(syms), "q": {"s": ",".join(syms)}, "names": [_nm(s) for s in syms], "as_of": as_of, "rows": rows[::-1], "text": text, "note": note, "edge": m, "p": p, "again": again, "half": half, "luck": luck, "rho": rho,  # noqa: SLF001
                        "win_mean": float(np.mean([q["r"] for q in rows])), "next_mean": float(np.mean([q["next"] for q in rows])), "avg_mean": float(np.mean([q["avg"] for q in rows])), "last_edge": float(np.mean([q["last_next"] - q["avg"] for q in rows])), "dots": zs})


KEYS = ("summary", "luck", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「去年冠軍，今年呢」：每年漲最多的那檔，隔年還強不強。使用者會給你「已經算好」的結果。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以預測今年誰會贏。\n3. 結論照給的寫，看不出差別就說看不出差別。\n4. 退步不代表變差，也可能只是之前運氣好。\n"
    '只輸出 JSON：{"summary":"2～3 句","luck":"1～2 句，運氣在裡面扮演什麼角色","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"名單：{'、'.join(r['names'])}。{r['text']}", f"冠軍當年平均 {r['win_mean']:+.1f}%，隔年平均 {r['next_mean']:+.1f}%，同一年大家平均 {r['avg_mean']:+.1f}%"]
    L += [f"{q['year']} 年冠軍 {q['name']} {q['r']:+.1f}%，隔年 {q['next']:+.1f}%，{q['n']} 檔裡第 {q['rank']} 名" for q in r["rows"][:6]]
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), list(KEYS)), "key": key(r), "as_of": r["as_of"]}
