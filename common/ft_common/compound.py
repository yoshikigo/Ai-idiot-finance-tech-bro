"""定期定額複利預測：固定報酬率的複利曲線，加上用過去真實波動模擬出的一般／運氣差／運氣好範圍。

年報酬是使用者的「假設」，不是預測；歷史只用來決定波動有多大。模擬把過去的月報酬切成 3 個月一段重新抽樣
（保留短期連漲連跌；段太長時抽樣雜訊大，範圍會失準），再把平均調成假設的年報酬，所以不會因為過去特別好就跟著樂觀。
每月月初投入；金額都是台幣；不含手續費與稅。
"""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd

from . import dca, five

SIMS = 4000
BLOCK = 3
MIN_MONTHS = 36


def monthly_returns(mix: list[dict]) -> pd.Series:
    """各標的依比重組合（每月再平衡）的台幣月報酬，用大家都有資料的期間。"""
    start = dt.date.today() - dt.timedelta(days=int(365.25 * 25))
    cols, w, skipped = {}, {}, []
    for m in mix:
        s = str(m["symbol"])
        px = dca.prices(s, start)
        rate = dca.twd_rate(dca.currency_of(s), px.index[0].date())
        if rate is not None:                                       # 匯率沒有那麼久的歷史時，只用有匯率的期間
            px = px[px.index >= rate.index[0]]
            px = px * rate.reindex(rate.index.union(px.index)).ffill().reindex(px.index)
        px = px.resample("ME").last()
        if len(px) < MIN_MONTHS + 2:                               # 剛上市的標的：估不出波動，也會拖短大家的共同期間
            skipped.append(s)
            continue
        cols[s] = px
        w[s] = w.get(s, 0.0) + max(0.0, float(m.get("weight") or 0))
    if not cols:
        raise ValueError(f"{'、'.join(skipped)} 的歷史不到 {MIN_MONTHS} 個月，估不出波動")
    df = pd.DataFrame(cols).dropna()
    df = df.iloc[:-1] if len(df) and df.index[-1].date() > dt.date.today() else df      # 這個月還沒過完
    tot = sum(w.values())
    if tot <= 0:
        raise ValueError("比重要大於 0")
    r = (df.pct_change().dropna() * pd.Series({k: v / tot for k, v in w.items()})).sum(axis=1)
    if len(r) < MIN_MONTHS:
        raise ValueError(f"共同的歷史只有 {len(r)} 個月，至少要 {MIN_MONTHS} 個月才能估波動")
    r.attrs["skipped"] = skipped
    return r


def history(r: pd.Series) -> dict:
    g = (1 + r).cumprod()
    y12 = (g / g.shift(12) - 1).dropna()
    idx = pd.concat([pd.Series([1.0]), g.reset_index(drop=True)])
    return {"months": len(r), "since": str(r.index[0].date())[:7], "cagr": float(g.iloc[-1] ** (12 / len(r)) - 1) * 100,
            "vol": float(r.std() * np.sqrt(12)) * 100, "worst12": float(y12.min()) * 100, "mdd": float((idx / idx.cummax() - 1).min()) * 100}


def fixed(monthly: float, lump: float, years: int, rate: float, step: float, delay: int = 0) -> tuple[list[float], list[float]]:
    """固定報酬率：每年底的（累積投入, 價值）。delay＝每月投入晚幾年才開始（已有的錢照樣放著，結束時間不變）。"""
    q = (1 + rate / 100) ** (1 / 12)
    v = put = 0.0
    P, V = [lump], [lump]
    for t in range(years * 12):
        k = t - delay * 12
        c = (monthly * (1 + step / 100) ** (k // 12) if k >= 0 else 0.0) + (lump if t == 0 else 0.0)
        v, put = (v + c) * q, put + c
        if t % 12 == 11:
            P.append(put)
            V.append(v)
    return P, V


def paths(r: np.ndarray, years: int, rate: float, step: float, sims: int = SIMS):
    """→ 每年底：G（一開始放 1 元的價值）、A（每月放 1 元的價值），以及每條路徑途中最大的跌幅。"""
    lr = np.log1p(np.clip(r, -0.95, None))
    lr = lr - lr.mean() + np.log1p(rate / 100) / 12
    T, n = years * 12, len(lr)
    rng = np.random.default_rng(20261223)
    st = rng.integers(0, n, size=(sims, -(-T // BLOCK)))
    x = lr[(st[:, :, None] + np.arange(BLOCK)) % n].reshape(sims, -1)[:, :T]
    f = np.exp(x)
    g, a, peak, dd = np.ones(sims), np.zeros(sims), np.ones(sims), np.zeros(sims)
    G, A = [g.copy()], [a.copy()]
    for t in range(T):
        a = (a + (1 + step / 100) ** (t // 12)) * f[:, t]
        g = g * f[:, t]
        peak = np.maximum(peak, g)
        dd = np.minimum(dd, g / peak - 1)
        if t % 12 == 11:
            G.append(g.copy())
            A.append(a.copy())
    return np.array(G), np.array(A), dd


def _f(b, k, lo, hi, d, name):
    try:
        v = float(b.get(k) if b.get(k) not in (None, "") else d)
    except (TypeError, ValueError) as e:
        raise ValueError(f"{name}要是數字") from e
    if not lo <= v <= hi:                                          # NaN 也會被擋下
        raise ValueError(f"{name}要在 {lo:,g}～{hi:,g} 之間")
    return v


def run(b: dict, resolve=lambda s: s) -> dict:
    monthly = _f(b, "monthly", 0, 1e7, 5000, "每月金額")
    lump = _f(b, "lump", 0, 1e10, 0, "目前已有")
    years = int(_f(b, "years", 1, 50, 20, "年數"))
    rate = _f(b, "rate", 0, 15, 6, "年報酬")
    step = _f(b, "step", 0, 20, 0, "每年加碼")
    infl = _f(b, "infl", 0, 10, 2, "通膨")
    goal = _f(b, "goal", 0, 1e11, 0, "目標")
    if monthly + lump <= 0:
        raise ValueError("每月金額和目前已有，至少要填一個")
    mix = [{"symbol": resolve(str(m.get("symbol") or "").strip()), "weight": 1 if m.get("weight") is None else m["weight"]} for m in (b.get("mix") or [])[:12] if m.get("symbol")] \
        or [{"symbol": "0050.TW", "weight": 1}]
    if any(not m["symbol"] for m in mix):
        raise ValueError("找不到其中一個標的")
    r = monthly_returns(mix)
    G, A, dd = paths(r.to_numpy(), years, rate, step)
    V = lump * G + monthly * A
    P, F = fixed(monthly, lump, years, rate, step)
    q = np.percentile(V, [10, 50, 90], axis=1)
    rows = [{"y": y, "put": P[y], "fixed": F[y], "p10": float(q[0][y]), "p50": float(q[1][y]), "p90": float(q[2][y]),
             "real": float(q[1][y]) / (1 + infl / 100) ** y, "loss": float((V[y] < P[y]).mean()) if y else 0.0} for y in range(years + 1)]
    end = rows[-1]
    out = {"in": {"monthly": monthly, "lump": lump, "years": years, "rate": rate, "step": step, "infl": infl, "goal": goal}, "mix": mix,
           "hist": history(r), "skipped": r.attrs.get("skipped", []), "rows": rows, "end": {**end, "mult": {k: end[k] / end["put"] for k in ("fixed", "p10", "p50", "p90", "real")}},
           # 獲利第一次超過投入的本金，是在第幾年（固定報酬率）
           "cross": next((x["y"] for x in rows if x["y"] and x["fixed"] - x["put"] >= x["put"]), None),
           "dd": {"typical": float(np.median(dd)) * 100, "bad": float(np.percentile(dd, 10)) * 100}}
    if years > 5 and monthly:
        P5, F5 = fixed(monthly, lump, years, rate, step, delay=5)
        out["late"] = {"put": P[-1] - P5[-1], "value": F[-1] - F5[-1], "pct": (1 - F5[-1] / F[-1]) * 100}
    lo, hi = max(0.0, rate - 2), min(15.0, rate + 2)
    out["sens"] = [{"rate": x, "value": fixed(monthly, lump, years, x, step)[1][-1]} for x in (lo, rate, hi)]
    if goal:
        need = np.maximum(0, (goal - lump * G[-1]) / A[-1])
        out["goal"] = {"prob": float((V[-1] >= goal).mean()), "need50": float(np.percentile(need, 50)), "need80": float(np.percentile(need, 80)),
                       "year": next((x["y"] for x in rows if x["fixed"] >= goal), None)}
    return five._clean(out)  # noqa: SLF001


# ------------------------------------------------------------------ 本機 AI 白話註解（不含任何金額、標的）
KEYS = ("summary", "compound", "range", "drop", "late", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「定期定額複利試算」。使用者會給你一份「已經算好」的結果，只有百分比和倍數，沒有金額。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；出現專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字，也不要自己舉金額的例子。\n2. 年報酬是使用者的假設，不是預測，要講清楚。\n"
    "3. 不可以保證結果，不可以叫人買或賣，不可以推薦標的。\n4. 途中的大跌要誠實講，不要輕描淡寫。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","compound":"1～2 句，複利為什麼越後面越快","range":"1～2 句，運氣好壞差多少","drop":"1～2 句，途中會遇到的下跌",'
    '"late":"1～2 句，晚開始的差別","remind":"1 句，新手最容易誤會什麼"}，資料沒有給的項目就不要寫')


def facts(r: dict) -> str:
    """只有假設和倍數；金額、標的、歷史報酬（可能來自使用者自己的計畫組合）都不放。"""
    i, m = r["in"], r["end"]["mult"]
    L = [f"假設每年平均報酬 {i['rate']:g}%，投入 {i['years']} 年" + (f"，每年把金額提高 {i['step']:g}%" if i["step"] else ""),
         f"最後的錢是投入本金的幾倍：固定報酬率試算 {m['fixed']:.1f} 倍；模擬的一般情況 {m['p50']:.1f} 倍，運氣差（最差的 10%）{m['p10']:.1f} 倍，運氣好（最好的 10%）{m['p90']:.1f} 倍",
         f"扣掉每年 {i['infl']:g}% 通膨後，一般情況的購買力是本金的 {m['real']:.1f} 倍", f"最後還是賠錢的機率 {r['end']['loss'] * 100:.0f}%",
         f"獲利超過本金：第 {r['cross']} 年" if r["cross"] else "這段時間內，獲利還沒有超過本金",
         f"途中從高點跌下來的最大幅度：一般 {abs(r['dd']['typical']):.0f}%，運氣差時 {abs(r['dd']['bad']):.0f}%"]
    if r.get("late"):
        L.append(f"如果每月投入晚 5 年才開始，最後會少 {r['late']['pct']:.0f}%")
    return "\n".join(L)


def explain(r: dict, llm: dict) -> dict:
    return five.ask_notes(llm, AI_SYSTEM, facts(r), [k for k in KEYS if k != "late" or r.get("late")])
