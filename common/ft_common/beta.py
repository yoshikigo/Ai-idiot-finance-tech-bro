"""Beta 估計：這檔跟著大盤動多少。

估計式移植自 pybeta（https://github.com/oronimbus/pybeta，MIT License，Copyright (c) 2023 oronimbus），改成加總式的
加權最小平方法（原本用 n×n 對角矩陣）。沒有收 Robeco（需要全市場的平均當收縮目標）和兩個組合預測法。
另外加上：漲市／跌市 beta、滾動 beta、大跌日表現，以及用這檔自己的歷史檢查每種方法以前估得準不準。
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from . import five, toolkit

YEAR = 252
AHEAD = 126                     # 檢查準度：和之後半年實際的 beta 比
RHO = 2 / 256                   # Welch（2022）：越舊的資料權重越低
METHODS = {
    "welch_aged": ("Welch（近期加重）", "先把單日暴漲暴跌修剪掉，越近的資料算越重。主要看這個。"),
    "welch": ("Welch", "先把單日暴漲暴跌修剪掉，再算平均關係。"),
    "ols": ("一般算法 OLS", "最常見的算法：直接看過去一年的平均關係，容易被單日暴漲暴跌帶偏。"),
    "blume": ("Blume 調整", "把一般算法往 1 拉三分之一，因為 beta 長期常會往 1 靠近。看盤網站常用。"),
    "vasicek": ("Vasicek", "資料越不可靠，就往 1 拉得越多。"),
    "ewma": ("EWMA", "越近的資料算越重。"),
    "dimson": ("Dimson", "把大盤前一天的影響也算進去，適合成交少、反應慢的股票。"),
    "scholes_williams": ("Scholes–Williams", "把大盤前後一天的影響都算進去，處理交易時間不同步。"),
}
MAIN = "welch_aged"
INDEX = {"^TWII": "加權指數", "^GSPC": "S&P 500", "^N225": "日經 225", "^HSI": "恆生指數", "^KS11": "KOSPI"}


def benchmark(sym: str) -> str:
    if sym.startswith("^"):
        raise ValueError("這是指數本身，沒有 beta 可以算")
    if sym.startswith("FUND:") or sym.endswith(("=X", "=F")):
        raise ValueError("基金、匯率、期貨不適用這裡的 beta（沒有合適的大盤可以比）")
    for suf, ix in (((".TW", ".TWO"), "^TWII"), ((".T",), "^N225"), ((".HK",), "^HSI"), ((".KS", ".KQ"), "^KS11")):
        if sym.endswith(suf):
            return ix
    if sym.endswith(("-TWD", "-TWD.BITO")):
        raise ValueError("台幣計價的加密貨幣請改看美元計價的代號，例如 BTC-USD")
    return "^GSPC"


# ------------------------------------------------------------------ 估計式（x＝大盤日報酬，y＝標的日報酬）
def _slope(x, y, w=None) -> float:
    w = np.ones(len(x)) if w is None else w
    w = w / w.sum()
    dx = x - (w * x).sum()
    return float((w * dx * (y - (w * y).sum())).sum() / (w * dx * dx).sum())


def _se(x, y, b: float) -> float:
    e = y - y.mean() - b * (x - x.mean())
    return float(np.sqrt((e @ e) / (len(x) - 2) / ((x - x.mean()) ** 2).sum()))


def _clip(x, y, delta: float = 3.0):
    a, b = (1 - delta) * x, (1 + delta) * x
    return np.clip(y, np.minimum(a, b), np.maximum(a, b))


def estimate(x: np.ndarray, y: np.ndarray) -> dict[str, float]:
    """x、y 可以比一年長：近期加重的 Welch 用全部，其他只用最後一年。"""
    aged = _slope(x, _clip(x, y), np.exp(-RHO * np.arange(len(x))[::-1]))
    x, y = x[-YEAR:], y[-YEAR:]
    n = len(x)
    b = _slope(x, y)
    s2 = _se(x, y, b) ** 2
    X = np.column_stack([np.ones(n - 1), x[1:], x[:-1]])
    dim = np.linalg.lstsq(X, y[1:], rcond=None)[0]
    lead, lag = _slope(x[1:], y[:-1]), _slope(x[:-1], y[1:])
    ac = np.corrcoef(x[1:], x[:-1])[0, 1]
    return {"welch_aged": aged, "welch": _slope(x, _clip(x, y)), "ols": b, "blume": 0.67 * b + 0.33,
            "vasicek": (1 / 0.25 + b / s2) / (1 / 0.25 + 1 / s2) if s2 > 0 else b,
            "ewma": _slope(x, y, np.exp(-np.log(2) / (n * 0.33) * np.arange(n)[::-1])),
            "dimson": float(dim[1] + dim[2]), "scholes_williams": float((lead + b + lag) / (1 + 2 * ac))}


def track_record(x: np.ndarray, y: np.ndarray) -> dict | None:
    """每個月用當時看得到的資料估一次，和之後半年實際的 beta 比，算平均差多少。「一律猜 1」當基準。"""
    ks = range(YEAR, len(x) - AHEAD + 1, 21)
    if len(ks) < 12:
        return None
    err: dict[str, list[float]] = {k: [] for k in (*METHODS, "one")}
    for k in ks:
        real = _slope(x[k:k + AHEAD], y[k:k + AHEAD])
        for m, v in {**estimate(x[max(0, k - 3 * YEAR):k], y[max(0, k - 3 * YEAR):k]), "one": 1.0}.items():
            err[m].append(abs(v - real))
    return {"n": len(ks), "err": {m: float(np.mean(v)) for m, v in err.items()}}


def _level(b: float, se: float) -> tuple[str, str]:
    if abs(b) < max(0.1, 2 * se) and b < 0.5:                    # 和 0 分不開：不能說反向，也不能說同向
        return "幾乎不跟大盤", "大盤漲跌和它沒有明顯關係。"
    if b < 0:
        return "反向", "大盤漲時它傾向跌，大盤跌時它傾向漲。"
    if b < 0.5:
        return "很不跟大盤", "大盤漲跌時，它平均只動一點點。"
    if b < 0.8:
        return "比大盤溫和", "大盤漲跌時，它平均動得比大盤小。"
    if b <= 1.2:
        return "和大盤差不多", "大盤漲跌多少，它平均也差不多。"
    if b <= 1.6:
        return "比大盤激烈", "大盤漲的時候它平均漲更多，跌的時候也跌更多。"
    return "放大很多", "大盤小小的漲跌，它平均會放大好幾成以上。"


WHAT = {
    "market": "大盤和這檔的漲跌有多少是一起動的（R²），0% 是各走各的，100% 是完全同步。",
    "updown": "把大盤上漲的日子和下跌的日子分開算 beta，看它是不是「跟跌不跟漲」。",
    "trend": "用每一段一年的資料各算一次，看 beta 最近變大還是變小。",
    "crash": "大盤單日跌 2% 以上的日子，這檔平均跌多少。",
    "methods": "同一份資料用不同公式估，差很多就表示這檔的 beta 本來就不穩。",
}


def read(sym: str) -> dict:
    ix = benchmark(sym)
    a, m = toolkit._hist(sym, "10y")["Close"], toolkit._hist(ix, "10y")["Close"]  # noqa: SLF001
    j = pd.concat([a.rename("y"), m.rename("x")], axis=1, join="inner").dropna()
    j = j[(j > 0).all(axis=1)]
    r = j.pct_change().dropna()
    if len(r) < YEAR // 2:
        raise ValueError(f"{sym} 和大盤共同的交易日不到半年，beta 還算不準")
    x, y = r.x.to_numpy(), r.y.to_numpy()
    est = estimate(x[-3 * YEAR:], y[-3 * YEAR:])
    b = est[MAIN]
    x1, y1 = x[-YEAR:], y[-YEAR:]
    se = _se(x1, y1, est["ols"])
    r2 = float(np.corrcoef(x1, y1)[0, 1] ** 2)
    label, text = _level(b, se)
    items = [{"key": "market", "name": "跟大盤的關聯", "value": f"{r2 * 100:.0f}%",
              "text": ("漲跌大多跟著大盤走。" if r2 >= 0.5 else "一部分跟大盤，一部分看自己的消息。" if r2 >= 0.2 else
                       "大多看自己的消息，和大盤關聯很低；這時 beta 低不代表風險低。")}]
    # 漲市／跌市：用最近兩年，交互作用項的 t 值夠大才說有差
    x2, y2 = x[-2 * YEAR:], y[-2 * YEAR:]
    up = x2 > 0
    if up.sum() >= 60 and (~up).sum() >= 60:
        bu, bd = _slope(x2[up], y2[up]), _slope(x2[~up], y2[~up])
        t = (bd - bu) / np.hypot(_se(x2[up], y2[up], bu), _se(x2[~up], y2[~up], bd))
        items.append({"key": "updown", "name": "漲市／跌市", "value": f"{bu:.2f}／{bd:.2f}",
                      "text": "大盤下跌時跟得比上漲時更緊。" if t > 2 else "大盤上漲時跟得比下跌時更緊。" if t < -2 else "漲市和跌市看不出明顯差別。"})
    X, Y = pd.Series(x, index=r.index), pd.Series(y, index=r.index)
    roll = (X.rolling(YEAR).cov(Y) / X.rolling(YEAR).var()).dropna()
    if len(roll) > YEAR:
        now, old = float(roll.iloc[-1]), float(roll.iloc[-1 - YEAR])
        s_old = _se(x[-2 * YEAR:-YEAR], y[-2 * YEAR:-YEAR], old)
        d = (now - old) / np.hypot(se, s_old)
        items.append({"key": "trend", "name": "和一年前比", "value": f"{old:.2f} → {now:.2f}",
                      "text": "比一年前更容易被大盤帶著走。" if d > 2 else "比一年前更不受大盤影響。" if d < -2 else "和一年前比沒有明顯改變。"})
    crash = x <= -0.02
    if crash.sum() >= 5:
        items.append({"key": "crash", "name": "大盤大跌日", "value": f"{y[crash].mean() * 100:.1f}%",
                      "text": f"{r.index[0].year} 年以來大盤單日跌 2% 以上有 {int(crash.sum())} 天，當天大盤平均 {x[crash].mean() * 100:.1f}%，"
                              f"這檔平均 {y[crash].mean() * 100:.1f}%。"})
    lo, hi = min(est.values()), max(est.values())
    items.append({"key": "methods", "name": "各種算法", "value": f"{lo:.2f}～{hi:.2f}",
                  "text": "不同算法的結果很接近。" if hi - lo < 0.25 else "不同算法差蠻多，數字只能看個大概。"})
    for i in items:
        i["what"] = WHAT[i["key"]]
    tr = track_record(x, y)
    if tr:
        e, e1 = tr["err"][MAIN], tr["err"]["one"]
        tr["text"] = (f"過去 {tr['n']} 次用當時的資料估，和之後半年實際的 beta 平均差 {e:.2f}；如果一律猜 1，平均差 {e1:.2f}。"
                      + ("估計有參考價值。" if e < e1 * 0.9 else "估計沒有比猜 1 好多少，別太相信小數點。"))
    step = max(1, len(roll) // 300)
    curve = roll.iloc[::-step][::-1]
    return five._clean({  # noqa: SLF001
        "symbol": sym, "bench": ix, "bench_name": INDEX[ix], "as_of": str(r.index[-1].date()), "beta": b, "se": se, "label": label, "text": text,
        "example": [{"m": k, "s": b * k} for k in (1, -10)] if label != "幾乎不跟大盤" else [], "items": items,
        "methods": [{"key": k, "name": n, "note": t, "beta": est[k], "err": tr["err"][k] if tr else None} for k, (n, t) in METHODS.items()],
        "record": tr, "curve": [{"time": t.strftime("%Y-%m-%d"), "value": round(float(v), 3)} for t, v in curve.items()]})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "market", "updown", "trend", "crash", "methods", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂 beta（這檔跟著大盤動多少）。使用者會給你一檔標的「已經算好」的 beta 和幾個現象。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋這些現象在說什麼，可以用生活化的比喻；出現專有名詞要馬上解釋。\n"
    "規則：\n1. 結論照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測漲跌。\n"
    "4. 不要猜測原因是哪一則新聞或公司的哪件事，資料裡沒有。\n5. beta 是過去的平均關係，不是每天都這樣；準度不好時要老實講。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","market":"1～2 句","updown":"1～2 句","trend":"1～2 句","crash":"1～2 句",'
    '"methods":"1～2 句","remind":"1 句，新手最容易誤會什麼"}，資料沒有給的項目就不要寫')


def facts(r: dict) -> str:
    L = [f"標的：{r['symbol']}，比較的大盤：{r['bench_name']}，資料到 {r['as_of']}", f"beta 估計：{r['beta']:.2f}（{r['label']}）。{r['text']}",
         *[f"換算：大盤{'漲' if e['m'] > 0 else '跌'} {abs(e['m'])}% 時，這檔平均{'漲' if e['s'] > 0 else '跌'}約 {abs(e['s']):.1f}%" for e in r["example"]]]
    L += [f"{i['key']}｜{i['name']}｜{i['value']}｜{i['text']}｜這是什麼：{i['what']}" for i in r["items"]]
    if r.get("record"):
        L.append("以前估得準不準：" + r["record"]["text"])
    return "\n".join(L)


def explain(r: dict, llm: dict) -> dict:
    have = {i["key"] for i in r["items"]} | {"summary", "remind"}
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), [k for k in KEYS if k in have]), "key": key(r), "as_of": r["as_of"]}


def key(r: dict) -> str:
    import hashlib
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]
