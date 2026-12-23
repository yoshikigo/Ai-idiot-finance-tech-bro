"""EMA（指數移動平均）現象：排列、斜率、乖離、交叉、糾結，加上「以前同樣排列後來怎樣」。規則計算，不靠 AI。"""
from __future__ import annotations

import hashlib

import numpy as np
import pandas as pd

from . import five, market, toolkit

DEFAULT = (12, 26)
MAX_LINES = 5


def periods(v) -> list[int]:
    if isinstance(v, str):
        v = [t for t in v.replace("，", ",").split(",") if t.strip()]
    try:
        ns = sorted({int(t) for t in (v or DEFAULT)})
    except (TypeError, ValueError) as e:
        raise ValueError("EMA 天數要是整數，例如 5,20,60") from e
    if not 2 <= len(ns) <= MAX_LINES or ns[0] < 2 or ns[-1] > 400:
        raise ValueError(f"請選 2～{MAX_LINES} 條 EMA，天數 2～400")
    return ns


def seed(sym: str, interval: str, before: str, ns) -> dict[int, float]:
    """圖上第一根 K 棒「之前」的 EMA 值：讓只載入 1 年的圖也能畫出正確的 EMA200，而不是從圖的左邊重新起算。"""
    df = market.history(sym, "max" if interval != "1d" else "10y", interval)
    c = df["Close"].dropna()
    c.index = pd.DatetimeIndex(c.index).tz_localize(None).normalize()
    c = c[c.index < pd.Timestamp(before)]
    return {n: float(c.ewm(span=n, adjust=False).mean().iloc[-1]) for n in ns if len(c) >= n}


def _order(e: np.ndarray) -> np.ndarray:
    """每天的排列：1 短在上長在下（多頭排列）、-1 相反（空頭排列）、0 交錯。"""
    d = np.diff(e, axis=1)
    return np.where((d < 0).all(axis=1), 1, np.where((d > 0).all(axis=1), -1, 0))


WHAT = {
    "order": "把幾條平均線由短到長排排看。短的都在上面，代表越近的價格越高，叫多頭排列；反過來叫空頭排列。",
    "slope": "每條平均線最近 5 天是往上還是往下。長天期的線轉彎很慢，轉了通常代表方向真的變了一陣子。",
    "gap": "現在的股價離平均線多遠（乖離）。離太遠時，常會等平均線追上來或股價靠回去，但什麼時候發生不一定。",
    "cross": "最短的線穿過最長的線：往上穿叫黃金交叉，往下穿叫死亡交叉。",
    "spread": "幾條線彼此離多近。擠在一起叫糾結，代表短中長期買的人平均成本差不多，方向還沒出來。",
}


def read(sym: str, ns=None) -> dict:
    ns = periods(ns)
    df = toolkit._hist(sym, "10y")  # noqa: SLF001
    c = df["Close"].astype(float)
    warm = max(60, ns[-1])
    if len(c) <= warm + 5:
        raise ValueError(f"{sym} 的歷史不夠長，算不出 EMA{ns[-1]}；請改選較短的天數")
    e = pd.DataFrame({n: c.ewm(span=n, adjust=False).mean() for n in ns})
    o = _order(e.to_numpy())
    now, r = int(o[-1]), e.iloc[-1]
    S, G = ns[0], ns[-1]
    label = {1: "多頭排列", -1: "空頭排列", 0: "排列交錯"}[now]
    run = int(len(o) - 1 - np.flatnonzero(o != now)[-1]) if (o != now).any() else len(o)
    last = float(c.iloc[-1])
    items = [{"key": "order", "name": "排列", "dir": now, "value": f"已 {run} 天",
              "text": {1: "短天期都在長天期上面，近期價格一段比一段高。", -1: "短天期都在長天期下面，近期價格一段比一段低。",
                       0: "幾條線交錯在一起，短期和長期的方向不一致。"}[now]}]
    up = [n for n in ns if e[n].iloc[-1] > e[n].iloc[-6]]
    items.append({"key": "slope", "name": "線的方向", "dir": 1 if len(up) == len(ns) else -1 if not up else 0, "value": f"{len(up)}/{len(ns)} 往上",
                  "text": "每條線都往上。" if len(up) == len(ns) else "每條線都往下。" if not up else
                  f"EMA{'、'.join(map(str, up))} 往上，EMA{'、'.join(str(n) for n in ns if n not in up)} 往下。"})
    dev = (c / e[G] - 1) * 100
    dv, d1 = float(dev.iloc[-1]), dev.iloc[-252:]
    rank = float((d1 <= dv).mean())
    above = [n for n in ns if last > r[n]]
    items.append({"key": "gap", "name": "股價離線多遠", "dir": 1 if len(above) == len(ns) else -1 if not above else 0, "value": f"{dv:+.1f}%",
                  "text": ("股價在每條線上面" if len(above) == len(ns) else "股價在每條線下面" if not above else "股價夾在幾條線中間")
                  + f"，比 EMA{G} {'高' if dv >= 0 else '低'} {abs(dv):.1f}%"
                  + ("，是過去一年偏高的位置，短線漲得急。" if rank >= 0.9 and dv > 0 else "，是過去一年偏低的位置，短線跌得急。" if rank <= 0.1 and dv < 0 else "，在過去一年算平常。")})
    sg = np.sign((e[S] - e[G]).to_numpy())
    k = np.flatnonzero(sg[1:] * sg[:-1] < 0) + 1
    k = k[k >= warm]
    if len(k):
        kk = int(k[-1])
        n1 = int((k >= len(c) - 252).sum())
        items.append({"key": "cross", "name": "最近交叉", "dir": int(sg[kk]), "value": str(c.index[kk].date()),
                      "text": f"{len(c) - 1 - kk} 個交易日前出現{'黃金交叉（短線往上穿過長線）' if sg[kk] > 0 else '死亡交叉（短線往下穿過長線）'}，"
                              f"之後股價{'漲' if last >= c.iloc[kk] else '跌'} {abs(last / c.iloc[kk] - 1) * 100:.1f}%。過去一年交叉 {n1} 次"
                              + ("，次數多代表常常是假訊號。" if n1 >= 5 else "。")})
    sp = (e.max(axis=1) - e.min(axis=1)) / c * 100
    s1, sv = sp.iloc[-252:], float(sp.iloc[-1])
    q = float((s1 <= sv).mean())
    items.append({"key": "spread", "name": "線的間距", "dir": 0, "value": f"{sv:.1f}%",
                  "text": "幾條線擠在一起（糾結），方向還沒出來。" if q <= 0.15 else "幾條線拉得很開，這段走勢走得比較遠了。" if q >= 0.85 else "間距在過去一年算平常。"})
    for i in items:
        i["what"], i["label"] = WHAT[i["key"]], None
    # 以前同樣排列，之後 20 個交易日（和同一檔所有日子比；只用當天為止的資料）
    H, cv = five.HORIZON, c.to_numpy()
    bt = {"ok": False, "horizon": H, "text": "歷史資料不夠長，沒辦法回測。"}
    pos = np.arange(warm, len(cv) - H)
    if len(pos) >= 252:
        fwd, mask = (cv[pos + H] / cv[pos] - 1) * 100, o[pos] == now
        if mask.any() and not mask.all():
            st = five._stats(fwd, mask)  # noqa: SLF001
            v, t = five.verdict(st, "光看 EMA 排列，")
            bt = {"ok": True, "horizon": H, "since": str(c.index[pos[0]].date()), "what": f"同樣是{label}", **st, "verdict": v, "text": t}
    return five._clean({"symbol": sym, "periods": ns, "as_of": str(c.index[-1].date()), "close": last, "dir": now, "label": label,  # noqa: SLF001
                        "lines": [{"n": n, "value": float(r[n])} for n in ns], "items": items, "backtest": bt})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "order", "slope", "gap", "cross", "spread", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂 EMA（指數移動平均線：越近的價格算得越重的平均價格線）。使用者會給你一檔標的「已經算好」的 EMA 現象。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋這些現象在說什麼，可以用生活化的比喻；出現專有名詞要馬上解釋。\n"
    "規則：\n1. 結論照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測漲跌或目標價。\n"
    "4. 現象互相矛盾時要直接說。\n5. 回測說可能只是碰巧或次數太少，就要老實講 EMA 幫助有限。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","order":"1～2 句","slope":"1～2 句","gap":"1～2 句","cross":"1～2 句","spread":"1～2 句",'
    '"remind":"1 句，新手最容易誤會什麼"}，資料沒有給的項目就不要寫')


def facts(r: dict) -> str:
    b = r["backtest"]
    L = [f"標的：{r['symbol']}，日期 {r['as_of']}，收盤 {five._p(r['close'])}",  # noqa: SLF001
         "EMA：" + "、".join(f"{x['n']} 日 {five._p(x['value'])}" for x in r["lines"]), f"整體：{r['label']}"]  # noqa: SLF001
    L += [f"{i['key']}｜{i['name']}｜{i['value']}｜{i['text']}｜這是什麼：{i['what']}" for i in r["items"]]
    if b["ok"]:
        L.append(f"歷史回測（{b['what']}，之後 {b['horizon']} 個交易日，出現 {b['episodes']} 次）：上漲比例 {b['up_rate'] * 100:.0f}%，平常 {b['base_up_rate'] * 100:.0f}%；"
                 f"漲跌中位數 {b['median']:+.1f}%，平常 {b['base_median']:+.1f}%。{b['text']}")
    else:
        L.append("歷史回測：" + b["text"])
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    have = {i["key"] for i in r["items"]} | {"summary", "remind"}
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), [k for k in KEYS if k in have]), "key": key(r), "as_of": r["as_of"]}
