"""分段分價量（FRVP）：把走勢自動切成一段漲、一段跌，看每一段成交最多的價位，和股價回到那裡以後怎樣。規則計算，不靠 AI。

轉折點要等股價反轉夠多才確認得了，所以檢查歷史時，一段的價位從「確認那天」才能用，不會偷看後來的走勢。
"""
from __future__ import annotations

import hashlib

import numpy as np
import pandas as pd

from . import five, market, toolkit, twmarket, vprofile

K, BINS, SHOW, NEAR, FAR = 5.0, 24, 8, .015, .04
WHAT = {
    "now": "從最近一個轉折點走到今天。還沒確認結束，所以最高量的價位每天都可能變。",
    "up": "前面幾段裡，成交最多的價位比現在高的。很多人在那裡買過，漲回去時想「回本就賣」的人可能變多，所以常被叫壓力。",
    "down": "前面幾段裡，成交最多的價位比現在低的。跌回去時可能有人想再買，所以常被叫支撐。",
}
_p = vprofile._p  # noqa: SLF001


def swing(df: pd.DataFrame) -> np.ndarray:
    """平常一天的震盪（ATR 占股價的比例），每天只用到當天為止的資料。"""
    h, lo, c = (df[k].to_numpy(float) for k in ("High", "Low", "Close"))
    p = np.r_[c[0], c[:-1]]
    tr = np.maximum(h, p) - np.minimum(lo, p)
    return pd.Series(tr / c).ewm(alpha=1 / 20, adjust=False).mean().to_numpy()


def legs(c: np.ndarray, th: np.ndarray) -> tuple[list[tuple[int, int, int, int]], tuple[int, int]]:
    """→ ([(起點, 終點, 確認那天, 1 漲／-1 跌)], (現在這段的起點, 方向))。從最高（低）收盤反轉超過 th，那一段才算結束。"""
    c, th = c.tolist(), th.tolist()
    out: list[tuple[int, int, int, int]] = []
    hi = lo = start = way = 0
    for t in range(1, len(c)):
        v = c[t]
        if v >= c[hi]:
            hi = t
        if v <= c[lo]:
            lo = t
        if way >= 0 and v <= c[hi] * (1 - th[t]) and hi < t:
            if hi > start:
                out.append((start, hi, t, 1))
            start, way, lo = hi, -1, t
            for q in range(hi + 1, t):
                if c[q] < c[lo]:
                    lo = q
        elif way <= 0 and v >= c[lo] * (1 + th[t]) and lo < t:
            if lo > start:
                out.append((start, lo, t, -1))
            start, way, hi = lo, 1, t
            for q in range(lo + 1, t):
                if c[q] > c[hi]:
                    hi = q
    return out, (start, way)


def poc(lo: np.ndarray, hi: np.ndarray, vol: np.ndarray, bins: int = BINS) -> float:
    """這幾天成交最多的價位。"""
    e, v = vprofile.profile(lo, hi, vol, bins) if hi.max() > lo.min() else (np.array([lo[0], lo[0]]), np.ones(1))
    k = int(v.argmax())
    return float(e[k] + e[k + 1]) / 2


def levels(df: pd.DataFrame, k: float) -> np.ndarray:
    """每天收盤時，最近一段「已經確認」的漲或跌，成交最多的價位；還沒有的是 NaN。"""
    h, lo, c, v = (df[x].to_numpy(float) for x in ("High", "Low", "Close", "Volume"))
    out = np.full(len(c), np.nan)
    for a, b, t, _ in legs(c, k * swing(df))[0]:
        s = slice(a, b + 1)
        out[t:] = poc(lo[s], h[s], v[s])
    return out


def record(df: pd.DataFrame) -> dict | None:
    """一段確認以後，股價離開過、又第一次回到那段的最大量價位，之後 20 個交易日怎樣。"""
    H = five.HORIZON
    h, lo, c, v = (df[x].to_numpy(float) for x in ("High", "Low", "Close", "Volume"))
    if len(c) < 60 + 252 + H or (v > 0).mean() < .9:
        return None
    ls = [x for x in legs(c, K * swing(df))[0] if x[2] >= 60]
    drop, rise = np.zeros(len(c), bool), np.zeros(len(c), bool)
    for q, (a, b, t, _) in enumerate(ls):
        s, end = slice(a, b + 1), ls[q + 1][2] if q + 1 < len(ls) else len(c)
        lv, side = poc(lo[s], h[s], v[s]), 0
        for i in range(t, end):
            g = c[i] / lv - 1
            if abs(g) >= FAR:
                side = 1 if g > 0 else -1
            elif side and abs(g) <= NEAR:
                (drop if side > 0 else rise)[i] = True
                break
    pos = np.arange(60, len(c) - H)
    fwd = (c[pos + H] / c[pos] - 1) * 100
    rows = []
    for key, name, e in (("drop", "跌回最大量價位", drop), ("rise", "漲回最大量價位", rise)):
        m = e[pos]
        r = {"key": key, "name": name, "n": int(m.sum()), "note": "沒發生過"}
        if m.any():
            st = five._stats(fwd, m)  # noqa: SLF001
            r |= {x: st[x] for x in ("up_rate", "median", "p")}
            r["note"] = "次數太少" if st["episodes"] < five.MIN_EPISODES else "可能只是碰巧" if st["p"] >= .025 else "比平常好" if st["mean"] > st["base_mean"] else "比平常差"
        rows.append(r)
    d, u = rows[0]["note"], rows[1]["note"]
    text = {"比平常好": "跌回去後表現比平常好，過去看起來有支撐", "比平常差": "跌回去後表現反而比平常差，過去沒有撐住"}.get(d, "跌回去後看不出和平常有差") + "；" + \
        {"比平常差": "漲回去後表現比平常差，過去看起來有壓力", "比平常好": "漲回去後表現反而比平常好，過去沒有被壓住"}.get(u, "漲回去後也看不出和平常有差") + "。"
    return {"rows": rows, "n": len(ls), "since": str(pd.Timestamp(df.index[60]).date()), "horizon": H, "text": text,
            "base": {"up_rate": float((fwd > 0).mean()), "median": float(np.median(fwd))}}


def read(sym: str, n: str = "1y") -> dict:
    if n not in vprofile.RANGES:
        raise ValueError("期間只能是 1 個月到 10 年")
    return dict(market.cached(f"segvol:{sym}:{n}", 300, lambda: _read(sym, n)))


def _read(sym: str, n: str) -> dict:
    df = toolkit._hist(sym, "10y")  # noqa: SLF001
    df = df[["Open", "High", "Low", "Close", "Volume"]].astype(float)
    if len(df) < 40:
        raise ValueError("歷史太短，還分不出一段一段的漲跌")
    if (df["Volume"] > 0).mean() < .5:
        raise ValueError("這檔沒有成交量資料（匯率和部分指數沒有），看不了分價量")
    h, lo, c, v = (df[x].to_numpy(float) for x in ("High", "Low", "Close", "Volume"))
    sw = swing(df)
    done, (s0, way) = legs(c, K * sw)
    day = [str(pd.Timestamp(t).date()) for t in df.index]
    t0 = pd.Timestamp(df.index[-1])
    back = {"1mo": 1, "3mo": 3, "6mo": 6, "ytd": t0.month - 1 + t0.day / 31, "1y": 12, "2y": 24, "5y": 60, "10y": 120}[n]
    since = str((t0 - pd.Timedelta(days=int(back * 30.44) + 1)).date())
    out = []
    for a, b, live, w in [(a, b, False, w) for a, b, _, w in done] + ([(s0, len(c) - 1, True, way)] if way and s0 < len(c) - 1 else []):
        if day[b] < since:
            continue
        s = slice(a, b + 1)
        e, vol = vprofile.profile(lo[s], h[s], v[s], BINS)
        m = int(vol.argmax())
        out.append({"from": day[a], "to": day[b], "days": b - a, "dir": w, "live": live, "ret": float(c[b] / c[a] - 1) * 100, "lo": float(e[0]), "hi": float(e[-1]),
                    "poc": float(e[m] + e[m + 1]) / 2, "bins": [round(float(x / max(vol[m], 1e-12)), 3) for x in vol]})
    if not out:
        raise ValueError("這段期間還分不出一段一段的漲跌，換長一點的期間再看")
    total, out = len(out), out[-SHOW:]
    px, cur = float(c[-1]), out[-1] if out[-1]["live"] else None
    old = [x for x in out if not x["live"]]
    up = min((x for x in old if x["poc"] > px), key=lambda x: x["poc"], default=None)
    dn = max((x for x in old if x["poc"] <= px), key=lambda x: x["poc"], default=None)
    nm = lambda x: "漲" if x["dir"] > 0 else "跌"  # noqa: E731
    items = []
    if cur:
        items.append({"key": "now", "name": f"現在這段：{nm(cur)}", "value": f"{cur['ret']:+.1f}%", "text": f"從 {cur['from']} 走了 {cur['days']} 個交易日，成交最多在 {_p(cur['poc'])} 附近。股價從這段的最{'高' if cur['dir'] > 0 else '低'}收盤反轉約 {K * sw[-1] * 100:.1f}%，才算換方向。"})
    for k, x, t, w in (("up", up, "上面最近的大量價位", "上面"), ("down", dn, "下面最近的大量價位", "下面")):
        items.append({"key": k, "name": t, "value": _p(x["poc"]) if x else "沒有",
                      "text": f"來自 {x['from']} 到 {x['to']} 那段{nm(x)}勢（{x['ret']:+.1f}%），離現在 {abs(x['poc'] / px - 1) * 100:.1f}%。" if x else f"圖上這幾段裡，現在價格的{w}沒有。"})
    for it in items:
        it["what"] = WHAT[it["key"]]
    try:
        rec = market.cached(f"segvol-rec:{sym}", 6 * 3600, lambda: record(df))
    except Exception:  # noqa: BLE001 — 歷史檢查算不出來，不影響上面
        rec = None
    return five._clean({"symbol": sym, "name": twmarket.zh_name(sym) if twmarket.is_tw(sym) else None, "q": {"s": sym, "n": n}, "range_name": vprofile.RANGES[n], "as_of": day[-1],  # noqa: SLF001
                        "close": px, "label": f"現在這段：{nm(cur)}" if cur else "方向未定", "legs": out, "total": total, "items": items, "record": rec})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "now", "up", "down", "record", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「分段分價量」：把走勢切成一段漲、一段跌，看每一段大家在哪個價位買賣最多。使用者會給你「已經算好」的結果。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以預測漲跌或目標價。\n3. 支撐和壓力只是常見的說法，不可以說成一定會撐住或一定漲不過去。\n"
    "4. 歷史檢查的結論照給的寫，看不出差別就說看不出差別。\n5. 現在這一段還沒走完，要講清楚轉折點都是事後才確認的。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","now":"1～2 句","up":"1～2 句","down":"1～2 句","record":"1～2 句，歷史檢查說了什麼","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"標的：{r['symbol']} {r['name'] or ''}，{r['range_name']}，資料到 {r['as_of']}，收盤 {_p(r['close'])}，{r['label']}"]
    L += [f"{i['key']}｜{i['name']}｜{i['value']}｜{i['text']}｜這是什麼：{i['what']}" for i in r["items"]]
    h = r["record"]
    if h:
        L.append(f"record｜歷史檢查：{h['since']} 以來共 {h['n']} 段，之後 {h['horizon']} 個交易日，平常上漲比例 {h['base']['up_rate'] * 100:.0f}%。{h['text']}")
        L += [f"{x['name']}：{x['n']} 次，上漲比例 {x['up_rate'] * 100:.0f}%，中位數 {x['median']:+.1f}%，{x['note']}" for x in h["rows"] if "p" in x]
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    have = {i["key"] for i in r["items"]} | {"summary", "remind"} | ({"record"} if r["record"] else set())
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), [k for k in KEYS if k in have]), "key": key(r), "as_of": r["as_of"]}
