"""Minervini「趨勢樣板」：八個條件，找長期趨勢往上、接近一年高點、又比多數股票強的股票。

條件取自 Mark Minervini 公開講過的 Trend Template（書中與訪談），門檻照原版；程式自己寫。
選股名單和回測用同一份內建策略（presets.BY_ID["minervini"]），這裡只多算「每一檔過了哪幾條」。
"""
from __future__ import annotations

import hashlib

import numpy as np
import pandas as pd

from . import backtest as B, collect, fields as F, presets

TAIL = 330
RULES = [
    ("above_long", "股價在中長期均線上", "收盤價高於 150 日和 200 日平均價：長期買的人多半賺錢。"),
    ("mid_long", "150 日線在 200 日線上", "近期的平均價比更長期的高，方向往上。"),
    ("rising", "200 日線往上走", "200 日平均價比一個月前高：長期趨勢還在上升。"),
    ("short", "50 日線在兩條長均線上", "短、中、長期的平均價依序排好。"),
    ("above50", "股價在 50 日線上", "最近沒有跌破短期平均價。"),
    ("low", "比一年低點高 30% 以上", "已經離開底部，不是還在猜底。"),
    ("high", "離一年高點 25% 以內", "接近高點，上面套牢的人比較少。"),
    ("rs", "強度贏過七成股票", "近一年漲幅（最近一季加重）排名在前 30%。"),
]


def _calc() -> dict:
    """最後一天每檔股票的八個條件，和內建策略的算式完全一樣，但只算尾端，比較快。"""
    def build():
        cal = F.calendar()[-TAIL:]
        A = F._prices("adj").reindex(cal)  # noqa: SLF001
        s = B.normalize(presets.BY_ID["minervini"])
        mask = B.universe_mask(s, cal[-40:], F._prices("close").columns).iloc[-1]  # noqa: SLF001
        ma = {w: A.rolling(w, min_periods=w).mean() for w in (50, 150, 200)}
        a = A.iloc[-1]
        m50, m150, m200 = (ma[w].iloc[-1] for w in (50, 150, 200))
        g = lambda n: (a / A.iloc[-1 - n] - 1) * 100  # noqa: E731
        rs = (0.4 * g(63) + 0.2 * g(126) + 0.2 * g(189) + 0.2 * g(250)).rank(pct=True)
        lo, hi = A.iloc[-250:].min(), A.iloc[-250:].max()
        C = pd.DataFrame({"above_long": (a > m150) & (a > m200), "mid_long": m150 > m200, "rising": m200 > ma[200].iloc[-23], "short": (m50 > m150) & (m50 > m200),
                          "above50": a > m50, "low": a >= 1.3 * lo, "high": a >= 0.75 * hi, "rs": rs > 0.7})
        return {"day": str(cal[-1].date()), "C": C, "rs": rs, "lo": (a / lo - 1) * 100, "hi": (a / hi - 1) * 100, "m3": g(63), "mask": mask, "old": A.iloc[-251].notna()}
    return F._cache(("prices+disposal", "trend1"), build)  # noqa: SLF001


def _row(c: str, r: dict, uni: dict, close: pd.Series) -> dict:
    u = uni.get(c) or {}
    f = lambda s: float(s.get(c, np.nan))  # noqa: E731
    return {"code": c, "symbol": u.get("symbol") or c, "name": u.get("name") or c, "industry": u.get("industry"), "close": f(close), "rs": f(r["rs"]) * 100, "hi": f(r["hi"]), "lo": f(r["lo"]),
            "m3": f(r["m3"]), "checks": [bool(x) for x in r["C"].loc[c]]}


def read(code: str = "") -> dict:
    if len(F.calendar()) < 260:
        raise ValueError("股價資料還沒準備好（至少要一年），進度在「資料庫」頁")
    r = _calc()
    uni = collect.universe()
    close = F._prices("close").loc[r["day"]]  # noqa: SLF001
    C = r["C"][r["mask"].reindex(r["C"].index, fill_value=False)]
    k = C.sum(axis=1)
    left = pd.Series(True, index=C.index)
    funnel = []
    for i, (key_, name, what) in enumerate(RULES):
        left &= C.iloc[:, i]
        funnel.append({"key": key_, "name": name, "what": what, "alone": int(C.iloc[:, i].sum()), "left": int(left.sum())})
    hit = sorted(C.index[k == len(RULES)], key=lambda c: -r["rs"][c])
    out = {"symbol": "TW", "q": {"s": "tw"}, "as_of": r["day"], "n": len(C), "hits": len(hit), "near": int((k == len(RULES) - 1).sum()), "rules": funnel,
           "share": len(hit) / len(C) * 100 if len(C) else 0.0, "rows": [_row(c, r, uni, close) for c in hit[:100]]}
    code = str(code or "").strip().upper().removesuffix(".TWO").removesuffix(".TW")
    if code:
        u = uni.get(code)
        if not u or code not in r["C"].index or not np.isfinite(float(close.get(code, np.nan))):
            raise ValueError(f"資料庫裡沒有「{code}」最近的股價")
        out["one"] = {**_row(code, r, uni, close), "in_pool": bool(r["mask"].get(code, False)), "young": not bool(r["old"].get(code, False))}
    return B.py(out)


# ------------------------------------------------------------------ 本機 AI 白話註解（不送個股名單）
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「趨勢樣板選股」：美國交易員 Minervini 用八個條件，找長期往上走、又比多數股票強的股票。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；出現專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以推薦或猜測個股。\n3. 符合條件只代表過去一段時間走勢強，不代表之後會漲，要講清楚。\n"
    "4. 不要說這個方法一定有效，要請讀者自己看頁面下方的回測。\n"
    '只輸出 JSON：{"summary":"2～3 句，這個方法在找什麼、現在符合的多不多","rules":"2～3 句，八個條件合起來的意思","risk":"1～2 句，這種選法什麼時候會吃虧","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    return "\n".join([f"台股，資料到 {r['as_of']}。成交量夠的股票有 {r['n']} 檔，八個條件全部符合的有 {r['hits']} 檔（{r['share']:.0f}%），只差一個條件的有 {r['near']} 檔",
                      *[f"條件 {i + 1}：{x['name']}（{x['what']}）單看這一條有 {x['alone']} 檔符合" for i, x in enumerate(r["rules"])]])


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    from .. import five
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ("summary", "rules", "risk", "remind"), "8 1"), "key": key(r), "as_of": r["as_of"]}
