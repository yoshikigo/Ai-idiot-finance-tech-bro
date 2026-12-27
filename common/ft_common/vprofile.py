"""分價量：這段期間，成交量集中在哪些價位。規則計算，不靠 AI。

日線沒有每一筆成交的價格，所以把每天的成交量平均分給當天最低到最高之間的價位（估計值，不是逐筆統計）。
"""
from __future__ import annotations

import hashlib

import numpy as np
import pandas as pd

from . import five, market, toolkit, twmarket

BINS, AREA, WINDOW = 40, .7, 252
RANGES = {"1mo": "近 1 個月", "3mo": "近 3 個月", "6mo": "近 6 個月", "ytd": "今年以來", "1y": "近 1 年", "2y": "近 2 年", "5y": "近 5 年", "10y": "近 10 年"}
STATES = [("above", "在密集區上面"), ("in", "在密集區裡面"), ("below", "在密集區下面")]
WHAT = {
    "poc": "這段期間成交最多的價位，也就是最多人換手的地方。英文叫 POC（Point of Control）。",
    "area": "從成交最多的價位往上下擴大，直到包進 70% 的成交量。多數買賣都發生在這個範圍。",
    "over": "成交價比現在高的比例。這些人如果還沒賣，現在是賠錢的，俗稱「套牢」。但很多人可能早就賣了，資料看不出來。",
    "up": "現在價格上面，成交特別多的地方。常聽到的說法是：漲回這裡時，想「回本就賣」的人會變多，所以叫壓力。",
    "down": "現在價格下面，成交特別多的地方。常聽到的說法是：跌回這裡時，會有人想再買，所以叫支撐。",
}


def _p(v: float) -> str:
    return five._p(v) if abs(v) >= 10 else f"{v:.3f}" if abs(v) >= 1 else f"{v:.4f}" if abs(v) >= .01 else f"{v:.8f}"  # noqa: SLF001


def profile(lo: np.ndarray, hi: np.ndarray, vol: np.ndarray, bins: int = BINS) -> tuple[np.ndarray, np.ndarray]:
    """→ (價位格線 bins+1, 每格成交量)。每天的量平均分給當天最低～最高；最高＝最低的那天全放進同一格。"""
    a, b = float(lo.min()), float(hi.max())
    if not b > a:
        raise ValueError("這段期間價格沒有變動，畫不出分價量")
    e = np.linspace(a, b, bins + 1)
    w = hi - lo
    flat = w <= 0
    part = np.clip(np.minimum(hi[:, None], e[1:]) - np.maximum(lo[:, None], e[:-1]), 0, None)
    out = (part * (vol / np.where(flat, 1, w))[:, None])[~flat].sum(0)
    if flat.any():
        np.add.at(out, np.clip(np.searchsorted(e, lo[flat], "right") - 1, 0, bins - 1), vol[flat])
    return e, out


def area(v: np.ndarray, share: float = AREA) -> tuple[int, int, int]:
    """→ (最大量那格, 密集區下緣, 上緣)：從最大量往兩邊，每次加比較大的那一格，直到滿 share。"""
    p = int(v.argmax())
    i = j = p
    got, need = v[p], v.sum() * share
    while got < need and (i > 0 or j < len(v) - 1):
        left, right = v[i - 1] if i > 0 else -1, v[j + 1] if j < len(v) - 1 else -1
        if right >= left:
            j += 1
            got += v[j]
        else:
            i -= 1
            got += v[i]
    return p, i, j


def _peaks(v: np.ndarray) -> list[int]:
    m = v.mean()
    return [k for k in range(len(v)) if v[k] >= 1.2 * m and v[k] == v[max(0, k - 2):k + 3].max()]


def record(df: pd.DataFrame) -> dict | None:
    """每一天都只用那天以前 252 天的分價量，看之後 20 個交易日。"""
    H = five.HORIZON
    lo, hi, c, vol = (df[k].to_numpy(float) for k in ("Low", "High", "Close", "Volume"))
    pos = np.arange(WINDOW - 1, len(c) - H)
    if len(pos) < 252 or (vol > 0).mean() < .9:
        return None
    state, poc = np.zeros(len(pos), int), np.zeros(len(pos))
    for q, t in enumerate(pos):
        s = slice(t - WINDOW + 1, t + 1)
        e, v = profile(lo[s], hi[s], vol[s])
        p, i, j = area(v)
        poc[q] = (e[p] + e[p + 1]) / 2
        state[q] = 0 if c[t] > e[j + 1] else 2 if c[t] < e[i] else 1
    fwd = (c[pos + H] / c[pos] - 1) * 100
    past = np.array([[c[t - 20:t].max(), c[t - 20:t].min()] for t in pos])
    near = np.abs(c[pos] / poc - 1) < .02
    tests = [(STATES[k][1], state == k, STATES[k][0]) for k in range(3)] + [
        ("跌回最大量價位", near & (past[:, 0] > poc * 1.05) & (past[:, 1] > poc * .98), "drop"),
        ("漲回最大量價位", near & (past[:, 1] < poc * .95) & (past[:, 0] < poc * 1.02), "rise")]
    rows = []
    for name, m, k in tests:
        r = {"key": k, "name": name, "days": int(m.sum()), "note": "沒發生過"}
        if m.any() and not m.all():
            st = five._stats(fwd, m)  # noqa: SLF001
            r |= {x: st[x] for x in ("episodes", "up_rate", "median", "p")}
            # 一次比 5 種情況，門檻要更嚴（0.05／5），不然很容易有一種碰巧「有差」
            r["note"] = "次數太少" if st["episodes"] < five.MIN_EPISODES else "可能只是碰巧" if st["p"] >= .01 else "比平常好" if st["mean"] > st["base_mean"] else "比平常差"
        rows.append(r)
    by = {r["key"]: r["note"] for r in rows}
    d, u = by["drop"], by["rise"]
    a = {"比平常好": "跌回最大量價位後，表現比平常好，過去看起來有支撐", "比平常差": "跌回最大量價位後，表現反而比平常差，過去沒有撐住"}.get(d, "跌回最大量價位後，看不出有比較容易撐住")
    b = {"比平常差": "漲回最大量價位後，表現比平常差，過去看起來有壓力", "比平常好": "漲回最大量價位後，表現反而比平常好，過去沒有被壓住"}.get(u, "漲回最大量價位後，也看不出比較容易被壓下來")
    return {"rows": rows, "since": str(df.index[pos[0]].date()), "horizon": H, "base": {"up_rate": float((fwd > 0).mean()), "median": float(np.median(fwd))},
            "text": f"這檔過去{a}；{b}。" + ("這是歷史紀錄，不保證以後也一樣。" if {d, u} & {"比平常好", "比平常差"} else "所以分價量比較適合用來了解大家在哪裡成交，不適合單獨拿來決定買賣。")}


def read(sym: str, n: str = "1y") -> dict:
    if n not in RANGES:
        raise ValueError("期間只能是 1 個月到 10 年")
    return dict(market.cached(f"vprofile:{sym}:{n}", 300, lambda: _read(sym, n)))


def _read(sym: str, n: str) -> dict:
    df = market.history(sym, n, "1d")
    if df is None or len(df) < 10:
        raise ValueError("這段期間的交易日太少，換長一點的期間再看")
    x = df[df["Volume"] > 0]
    if len(x) < max(10, len(df) * .5):
        raise ValueError("這檔沒有成交量資料（匯率和部分指數沒有），看不了分價量")
    lo, hi, vol = (x[k].to_numpy(float) for k in ("Low", "High", "Volume"))
    c = float(df["Close"].iloc[-1])
    e, v = profile(lo, hi, vol)
    p, i, j = area(v)
    tot, mid = v.sum(), (e[:-1] + e[1:]) / 2
    poc, a, b = float(mid[p]), float(e[i]), float(e[j + 1])
    st = 0 if c > b else 2 if c < a else 1
    frac = np.clip((e[1:] - c) / (e[1:] - e[:-1]), 0, 1)               # 每一格有多少在現價以上
    over = float((v * frac).sum() / tot) * 100
    step = e[1] - e[0]
    pk = _peaks(v)
    up, down = next((k for k in pk if e[k] > c), None), next((k for k in reversed(pk) if e[k + 1] < c), None)
    P = _p
    gap = (c / poc - 1) * 100
    items = [{"key": "poc", "name": "成交最多的價位", "value": P(poc), "text": f"約 {P(e[p])}～{P(e[p + 1])}，佔全部成交量 {v[p] / tot * 100:.1f}%。" + ("現在就在這裡。" if e[p] <= c <= e[p + 1] else f"現在的價格比它{'高' if gap > 0 else '低'} {abs(gap):.1f}%。")},
             {"key": "area", "name": "成交密集區", "value": f"{P(a)}～{P(b)}", "text": f"七成的成交量在這個範圍，現在的價格{STATES[st][1]}。"},
             {"key": "over", "name": "比現在貴的成交", "value": f"{over:.0f}%", "text": f"大約 {over:.0f}% 的成交量，價格比現在高；{100 - over:.0f}% 比現在低。"}]
    for k, z, nm, w in (("up", up, "上面的大量區", "上面"), ("down", down, "下面的大量區", "下面")):
        items.append({"key": k, "name": nm, "value": P(mid[z]) if z is not None else "沒有",
                      "text": f"約 {P(e[z])}～{P(e[z + 1])}，離現在 {abs(mid[z] / c - 1) * 100:.1f}%。" if z is not None else f"這段期間，現在價格的{w}沒有成交特別多的地方。"})
    for it in items:
        it["what"] = WHAT[it["key"]]
    try:
        rec = market.cached(f"vprofile-rec:{sym}", 6 * 3600, lambda: record(toolkit._hist(sym, "10y")))  # noqa: SLF001
    except Exception:  # noqa: BLE001 — 歷史檢查算不出來，不影響上面的分價量
        rec = None
    return five._clean({"symbol": sym, "name": twmarket.zh_name(sym) if twmarket.is_tw(sym) else None, "q": {"s": sym, "n": n}, "range_name": RANGES[n], "days": len(x),  # noqa: SLF001
                        "from": str(pd.Timestamp(x.index[0]).date()), "as_of": str(pd.Timestamp(df.index[-1]).date()), "close": c, "state": STATES[st][0], "label": STATES[st][1],
                        "bins": [{"lo": float(e[k]), "hi": float(e[k + 1]), "share": float(v[k] / tot * 100), "area": i <= k <= j} for k in range(len(v))],
                        "poc": poc, "poc_i": p, "area": [a, b], "over": over, "step": float(step), "items": items, "record": rec})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "poc", "area", "over", "up", "down", "record", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「分價量」：把一段期間的成交量按照價位分開，看大家在哪些價位買賣最多。使用者會給你「已經算好」的結果。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以預測漲跌或目標價。\n3. 支撐和壓力只是常見的說法，不可以說成一定會撐住或一定漲不過去。\n"
    "4. 歷史檢查的結論照給的寫，看不出差別就說看不出差別。\n5. 不知道這些人賣掉了沒有，不可以說有多少人正在賠錢。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","poc":"1～2 句","area":"1～2 句","over":"1～2 句","up":"1～2 句","down":"1～2 句","record":"1～2 句，歷史檢查說了什麼","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"標的：{r['symbol']} {r['name'] or ''}，{r['range_name']}（{r['from']} 到 {r['as_of']}），收盤 {_p(r['close'])}，{r['label']}"]
    L += [f"{i['key']}｜{i['name']}｜{i['value']}｜{i['text']}｜這是什麼：{i['what']}" for i in r["items"]]
    if r["record"]:
        h = r["record"]
        L.append(f"record｜歷史檢查：{h['since']} 以來，之後 {h['horizon']} 個交易日，平常上漲比例 {h['base']['up_rate'] * 100:.0f}%。{h['text']}")
        L += [f"{x['name']}：上漲比例 {x['up_rate'] * 100:.0f}%，中位數 {x['median']:+.1f}%，{x['note']}" for x in h["rows"] if "p" in x]
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), [k for k in KEYS if k != "record" or r["record"]]), "key": key(r), "as_of": r["as_of"]}
