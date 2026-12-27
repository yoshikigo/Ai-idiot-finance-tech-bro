"""動能輪動測試：每個月把錢換到一籃子裡最近漲最多的 1～3 檔，和「平均買、一直抱著」比。

- 月底收盤排名，下個月第一個交易日開盤才換，扣交易成本；空窗的錢不算利息，也沒算稅。
- 名單是使用者現在挑的，這本身就偷看了答案，所以一定附上「拿掉漲最多的那檔」再測一次。
- 「不像碰巧」：每個月隨便挑同樣檔數，重複 2,000 次（兩邊都先不算成本，不然隨便挑的換得比較勤，會吃虧）。
不靠 AI 計算。
"""
from __future__ import annotations

import hashlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd

from . import five, market, twmarket
from .timing import costs

MIN_N, MAX_N, YEARS, MAX_L, MIN_MONTHS, SIMS = 3, 12, 20, 12, 36, 2000
LUCK = .05


def _pair(n: str) -> tuple[int, int]:
    try:
        a, b = (int(x) for x in str(n).split("-"))
    except ValueError:
        a = b = 0
    if not (1 <= a <= MAX_L and 1 <= b <= 3):
        raise ValueError("月數只能是 1～12，檔數只能是 1～3")
    return a, b


def _load(syms: list[str]) -> tuple[pd.DataFrame, pd.DataFrame, dict]:
    """→ (開盤, 收盤)，只留每一檔都有交易的日子；和每檔最早的日期。"""
    def one(s):
        df = market.history(s, "max", "1d")
        if df is None or not len(df):
            raise ValueError(f"抓不到 {s} 的歷史價格")
        df = df[["Open", "Close"]].astype(float).dropna()
        df = df[(df > 0).all(axis=1)]
        df.index = pd.DatetimeIndex(df.index).tz_localize(None).normalize()
        return df[~df.index.duplicated(keep="last")]
    with ThreadPoolExecutor(4) as ex:
        got = dict(zip(syms, ex.map(one, syms), strict=True))
    o, c = (pd.concat({s: x[k] for s, x in got.items()}, axis=1, join="inner").sort_index() for k in ("Open", "Close"))
    if len(c):
        k = c.index >= c.index[-1] - pd.DateOffset(years=YEARS)
        o, c = o[k], c[k]
    return o, c, {s: str(x.index[0].date()) for s, x in got.items()}


def months(o: pd.DataFrame, c: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    """→ (每個月第一個交易日的位置, 每個月底收盤)。最前面不完整的那個月不要。"""
    m = c.index.to_period("M")
    first = np.flatnonzero(np.r_[True, m[1:] != m[:-1]])[1:]
    return first, c.to_numpy()[first - 1]


def choose(me: np.ndarray, L: int, K: int, at: np.ndarray) -> np.ndarray:
    """me[i]＝第 i 個月初「前一天」（上個月底）的收盤。at＝要換股的月份 → bool[月, 檔]，過去 L 個月漲最多的 K 檔。"""
    r = me[at] / me[at - L] - 1
    out = np.zeros(r.shape, bool)
    np.put_along_axis(out, np.argsort(-r, axis=1, kind="stable")[:, :K], True, 1)
    return out


def walk(pick: np.ndarray, R: np.ndarray, cb: np.ndarray, cs: np.ndarray) -> np.ndarray:
    """pick[..., 月, 檔] → 每月淨報酬[..., 月]。每月初平均分配，只有要買賣的部分才算成本。"""
    w = np.zeros((*pick.shape[:-2], pick.shape[-1]))
    out = np.empty(pick.shape[:-1])
    for m in range(R.shape[0]):
        t = pick[..., m, :] / pick[..., m, :].sum(-1, keepdims=True)
        d = t - w
        fee = (np.maximum(d, 0) * cb + np.maximum(-d, 0) * cs).sum(-1)
        g = t * (1 + R[m])
        tot = g.sum(-1)
        out[..., m] = (1 - fee) * tot - 1
        w = g / tot[..., None]
    return out


def _curve(pick: np.ndarray | None, net: np.ndarray, first: np.ndarray, at: np.ndarray, o: np.ndarray, c: np.ndarray, fee0: float = 0.) -> np.ndarray:
    """每天收盤的淨值。pick=None＝第一天平均買，之後不動。"""
    s = first[at[0]]
    if pick is None:
        return (c[s:] / o[s]).mean(1) * (1 - fee0)
    v, out = 1.0, []
    for k, a in enumerate(at):
        b0, b1 = first[a], first[a + 1] if a + 1 < len(first) else len(c)
        w = pick[k] / pick[k].sum()
        gross = (o[b1] / o[b0] if b1 < len(o) else c[-1] / o[b0]) @ w
        out.append(v * (1 + net[k]) / gross * (c[b0:b1] / o[b0]) @ w)           # 成本已經算在 net 裡
        v *= 1 + net[k]
    return np.concatenate(out)


def _stats(eq: np.ndarray, idx: pd.DatetimeIndex) -> dict:
    y = max((idx[-1] - idx[0]).days / 365.25, .1)
    return {"total": float(eq[-1] - 1) * 100, "cagr": float(eq[-1] ** (1 / y) - 1) * 100, "mdd": float((eq / np.maximum.accumulate(np.r_[1.0, eq])[1:] - 1).min()) * 100, "x": float(eq[-1])}


def run(o: pd.DataFrame, c: pd.DataFrame, L: int, K: int, cb: np.ndarray, cs: np.ndarray) -> dict:
    first, me = months(o, c)
    at = np.arange(MAX_L, len(first))                       # 每種月數都從同一個月開始，才能互相比
    O, C = o.to_numpy(), c.to_numpy()
    ends = np.r_[O[first[1:]], C[-1:]]                       # 每個月的結束＝下個月第一天開盤；最後一個月用最新收盤
    R = (ends / O[first] - 1)[at]
    pick = choose(me, L, K, at)
    net = walk(pick, R, cb, cs)
    s, idx = first[at[0]], c.index[first[at[0]]:]
    eq, hold = _curve(pick, net, first, at, O, C), _curve(None, net, first, at, O, C, float(cb.mean()))
    return {"first": first, "at": at, "R": R, "pick": pick, "net": net, "eq": eq, "hold": hold, "idx": idx, "me": me, "each": C[-1] / O[s] - 1}


def read(syms: list[str], n: str = "6-1") -> dict:
    syms = list(dict.fromkeys(syms))
    _pair(n)
    if not MIN_N <= len(syms) <= MAX_N:
        raise ValueError(f"要放 {MIN_N}～{MAX_N} 檔才能輪流換")
    return dict(market.cached(f"momo:{','.join(syms)}:{n}:{pd.Timestamp.now().date()}", 6 * 3600, lambda: _read(syms, n)))


def _nm(s: str) -> str:
    return (twmarket.zh_name(s) if twmarket.is_tw(s) else None) or s


def _read(syms: list[str], n: str) -> dict:
    L, K = _pair(n)
    if K >= len(syms):
        raise ValueError("每月抱的檔數要比名單少，不然就是全部都買")
    o, c, born = _load(syms)
    late = max(born, key=born.get)
    if len(c) < 300 or len(months(o, c)[0]) < MAX_L + MIN_MONTHS:
        raise ValueError(f"大家都有價格的時間太短，至少要 {(MAX_L + MIN_MONTHS) // 12} 年。最晚開始的是 {_nm(late)}（{born[late]}），拿掉它再試")
    fee = [costs(s) for s in syms]
    cb, cs = np.array([f[0] for f in fee]), np.array([f[1] for f in fee])
    x = run(o, c, L, K, cb, cs)
    N, M = len(syms), len(x["at"])
    me, hold = _stats(x["eq"], x["idx"]), _stats(x["hold"], x["idx"])
    # 每個月隨便挑
    rng = np.random.default_rng(int(hashlib.sha1(f"{syms}{n}".encode()).hexdigest()[:8], 16))
    rnd = np.argsort(rng.random((SIMS, M, N)), axis=2) < K
    z = np.zeros(N)
    luck = np.log1p(walk(rnd, x["R"], z, z)).sum(1)
    mine = float(np.log1p(walk(x["pick"], x["R"], z, z)).sum())
    p = float((1 + (luck >= mine - 1e-12).sum()) / (SIMS + 1))
    yrs = (x["idx"][-1] - x["idx"][0]).days / 365.25
    # 其他月數
    look = []
    for q in range(1, MAX_L + 1):
        s = me if q == L else _stats(run(o, c, q, K, cb, cs)["eq"], x["idx"])
        look.append({"n": q, "cagr": s["cagr"], "mdd": s["mdd"], "ok": s["cagr"] > hold["cagr"]})
    near = [q for q in look if abs(q["n"] - L) <= 3 and q["n"] != L]
    # 拿掉漲最多的那檔
    top = int(np.argmax(x["each"]))
    left = [s for s in syms if s != syms[top]]
    k2 = np.arange(N) != top
    y = run(o[left], c[left], L, min(K, len(left) - 1), cb[k2], cs[k2])
    wo, wh = _stats(y["eq"], y["idx"]), _stats(y["hold"], y["idx"])
    # 前後半
    h = len(x["eq"]) // 2
    half = []
    for a, b in ((0, h), (h, len(x["eq"]))):
        e, g = (_stats(v[a:b] / (v[a - 1] if a else 1.0), x["idx"][a:b]) for v in (x["eq"], x["hold"]))
        half.append({"from": str(x["idx"][a].date()), "to": str(x["idx"][b - 1].date()), "me": e["cagr"], "hold": g["cagr"]})
    f = lambda v: f"{v:+.1f}%"  # noqa: E731
    okn = sum(q["ok"] for q in near)
    gates = [{"name": "比隨便挑好", "ok": p <= LUCK, "text": f"每個月隨便挑 {K} 檔，重複 {SIMS:,} 次，有 {p * 100:.1f}% 的機會跟這個方法一樣好（要 5% 以下才算過；兩邊都先不算成本）"},
             {"name": "換個月數也有用", "ok": okn >= .8 * len(near), "text": f"把 {L} 個月改成差不多的月數，{len(near)} 種裡有 {okn} 種賺得比平均抱著多（八成以上才算過）"},
             {"name": f"拿掉 {_nm(syms[top])} 還是有用", "ok": wo["cagr"] > wh["cagr"], "text": f"它是這籃子裡漲最多的，但當年不會知道。拿掉後每年 {f(wo['cagr'])}，平均抱著 {f(wh['cagr'])}"},
             {"name": "前半、後半都贏", "ok": all(q["me"] > q["hold"] for q in half), "text": "；".join(f"{nm}每年 {f(q['me'])}，平均抱著 {f(q['hold'])}" for nm, q in zip(("前半", "後半"), half, strict=True))}]
    bad = sum(not q["ok"] for q in gates)
    good = bad == 0 and me["cagr"] > hold["cagr"]
    more = me["cagr"] > hold["cagr"]
    text = f"每年 {f(me['cagr'])}，平均買、一直抱著是 {f(hold['cagr'])}，" + ("賺得比較多" if more else "沒有比較多") + f"；中途最多跌 {abs(me['mdd']):.0f}%，抱著是 {abs(hold['mdd']):.0f}%。" + (
        "四關都過，過去看起來有用，但名單是現在挑的，實際上不會這麼好。" if good else "四關都沒過，不能當成有用的方法。" if bad == 4 else f"四關裡有 {bad} 關沒過，不能當成有用的方法。" if bad else "")
    sw = np.r_[True, (x["pick"][1:] != x["pick"][:-1]).any(1)]
    held = [{"m": str(c.index[x["first"][a]].date())[:7], "s": [_nm(syms[j]) for j in np.flatnonzero(x["pick"][q])], "r": float(x["net"][q]) * 100} for q, a in enumerate(x["at"])][-12:]
    keep = sorted({*range(0, len(x["eq"]), max(1, len(x["eq"]) // 700)), len(x["eq"]) - 1})
    cur = {("台幣" if twmarket.is_tw(s) or s.startswith("^TW") else "美元") for s in syms}
    return five._clean({"symbol": ",".join(syms), "q": {"s": ",".join(syms), "n": n}, "names": [_nm(s) for s in syms], "L": L, "K": K, "as_of": str(c.index[-1].date()), "from": str(x["idx"][0].date()), "years": yrs,  # noqa: SLF001
                        "me": me, "hold": hold, "luck_mid": float(np.expm1(np.median(luck) / yrs)) * 100, "p": p, "gates": gates, "ok": bool(good), "text": text, "look": look, "without": {"name": _nm(syms[top]), "me": wo, "hold": wh},
                        "each": sorted(({"name": _nm(s), "x": float(1 + x["each"][k]), "months": int(x["pick"][:, k].sum())} for k, s in enumerate(syms)), key=lambda r: -r["x"]),
                        "switches": float(sw[1:].sum() / yrs), "worst": float(x["net"].min()) * 100, "held": held, "late": {"name": _nm(late), "from": born[late]}, "mixed": len(cur) > 1, "cost": sorted({q[2] for q in fee}),
                        "curve": [{"t": str(x["idx"][i].date()), "a": round(float(x["eq"][i]), 4), "b": round(float(x["hold"][i]), 4)} for i in keep]})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "luck", "peek", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「動能輪動測試」：每個月把錢換到一籃子裡最近漲最多的幾檔，和平均買、一直抱著比。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 過或沒過照給的寫，不可以改，也不可以說「其實還不錯」。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測，也不可以推薦哪一檔。\n"
    "4. 名單是現在才挑的，等於先看過答案，一定要講清楚。\n"
    '只輸出 JSON：{"summary":"2～3 句，這個方法有沒有比平均抱著好，付出什麼代價","luck":"1～2 句，和隨便挑比怎麼樣","peek":"1～2 句，為什麼名單偷看了答案，拿掉最強的那檔後如何","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"名單：{'、'.join(r['names'])}；每月抱過去 {r['L']} 個月漲最多的 {r['K']} 檔；{r['from']} 到 {r['as_of']}", f"結論：{r['text']}"]
    L += [f"{g['name']}：{'過' if g['ok'] else '沒過'}，{g['text']}" for g in r["gates"]]
    L.append(f"平均一年換 {r['switches']:.1f} 次；最差的一個月 {r['worst']:+.1f}%；每個月隨便挑，中間的成績是每年 {r['luck_mid']:+.1f}%")
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), list(KEYS)), "key": key(r), "as_of": r["as_of"]}
