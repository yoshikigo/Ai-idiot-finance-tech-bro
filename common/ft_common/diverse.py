"""真的有分散嗎：看起來好幾檔，其實像幾檔？

- 用每週漲跌（不是每天），因為台股和美股收盤時間不同，用每天會低估它們一起動的程度。外幣換成台幣。
- 「像幾檔」＝分散比率的平方（Choueifaty）：n 檔各走各的、大小和震盪一樣時剛好是 n；完全同步時是 1。
- 持股版只在本機計算，呼叫端不可以把結果交給任何 AI。
"""
from __future__ import annotations

import datetime as dt
import hashlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd

from . import dca, five, market, twmarket

MIN_N, MAX_N, WEEKS, MIN_W = 2, 15, 156, 60


def _nm(s: str) -> str:
    return (twmarket.zh_name(s) if twmarket.is_tw(s) else None) or s


def weekly(syms: list[str]) -> tuple[pd.DataFrame, list[str]]:
    """→ (每週對數報酬，台幣計價；只留大家都有的週, 沒有換成台幣的)"""
    since = dt.date.today() - dt.timedelta(days=1200)
    plain = []

    def one(s):
        df = market.history(s, "5y", "1d")
        if df is None or not len(df):
            raise ValueError(f"抓不到 {_nm(s)} 的歷史價格")
        c = df["Close"].astype(float).dropna()
        c.index = pd.DatetimeIndex(c.index).tz_localize(None).normalize()
        return c[(c > 0) & ~c.index.duplicated(keep="last")]
    with ThreadPoolExecutor(4) as ex:
        got = dict(zip(syms, ex.map(one, syms), strict=True))
    rate = {}
    for s, c in got.items():
        cur = dca.currency_of(s)
        if cur != "TWD":
            try:
                if cur not in rate:
                    r = dca.twd_rate(cur, since)
                    r.index = pd.DatetimeIndex(r.index).tz_localize(None).normalize()
                    rate[cur] = r[~r.index.duplicated(keep="last")]
                got[s] = (c * rate[cur].reindex(c.index.union(rate[cur].index)).ffill().reindex(c.index)).dropna()
            except Exception:  # noqa: BLE001 — 沒有匯率就用原幣，會註明
                plain.append(s)
    w = pd.DataFrame({s: c.resample("W-FRI").last() for s, c in got.items()})
    last = min(c.index[-1] for c in got.values())
    w = w[w.index <= last + pd.Timedelta(days=2)]                       # 還沒走完的那一週不算
    return np.log(w).diff().dropna().iloc[-WEEKS:], plain


def compute(R: pd.DataFrame, w: np.ndarray) -> dict:
    n = R.shape[1]
    w = np.asarray(w, float) / np.sum(w)
    S = np.cov(R.to_numpy(), rowvar=False)
    sd = np.sqrt(np.diag(S))
    if (sd <= 0).any():
        raise ValueError("有一檔的價格完全沒有動，算不出來")
    C = S / np.outer(sd, sd)
    var = float(w @ S @ w)
    like = float((w @ sd) ** 2 / var)
    P = np.exp(R.to_numpy()) @ w - 1
    bad = P <= np.quantile(P, .1)
    pairs = sorted(((float(C[i, j]), i, j) for i in range(n) for j in range(i + 1, n)), reverse=True)
    return {"like": min(like, float(n)), "size": float(1 / (w ** 2).sum()), "pc1": float(np.linalg.eigvalsh(C)[-1] / n) * 100, "risk": (w * (S @ w) / var * 100).tolist(), "w": (w * 100).tolist(), "corr": C.round(3).tolist(), "pairs": pairs,
            "vol": float(np.sqrt(var * 52)) * 100, "alone": float(w @ sd * np.sqrt(52)) * 100, "bad_n": int(bad.sum()), "bad_all": float((R.to_numpy()[bad] < 0).mean()) * 100, "bad_mean": float(P[bad].mean()) * 100}


def _say(x: float) -> str:
    return f"{x:.1f}".rstrip("0").rstrip(".")


def build(syms: list[str], w: list[float], mine: bool = False) -> dict:
    R, plain = weekly(syms)
    if len(R) < MIN_W:
        raise ValueError(f"大家都有價格的時間只有 {len(R)} 週，至少要 {MIN_W} 週。拿掉最晚上市的那檔再試")
    x = compute(R, w)
    n, nm = len(syms), [_nm(s) for s in syms]
    lk = x["like"]
    word = "幾乎沒有分散" if lk < 1.3 else "分散有限" if lk < 2 else "有一些分散" if lk < 3.5 else "分散得不錯"
    top = int(np.argmax(x["risk"]))
    c, i, j = x["pairs"][0]
    lo = x["pairs"][-1]
    text = f"看起來有 {n} 檔，" + (f"照它們一起漲跌的程度，大約就像 {_say(lk)} 檔互不相干的東西。{word}。" if lk >= .8 * n else f"但照它們一起漲跌的程度，大約只像 {_say(lk)} 檔互不相干的東西。{word}。")
    items = [{"key": "count", "name": "先看比重", "value": f"像 {_say(x['size'])} 檔", "text": f"{n} 檔放得一樣多，所以就是 {n} 檔。" if x["size"] > n - .05 else f"有 {n} 檔，但大小不同。只看比重，大約等於平均放在 {_say(x['size'])} 檔。", "what": "一檔佔 90%、另外九檔各佔一點點，跟只買一檔差不多。", "pitfall": "檔數多不等於分散，要看錢放在哪裡。"},
             {"key": "like", "name": "再看會不會一起動", "value": f"像 {_say(lk)} 檔", "text": f"把一起漲跌的程度算進去，大約像 {_say(lk)} 檔。", "what": "如果每一檔都各走各的，這個數字會接近檔數；如果全部同步，就只有 1。", "pitfall": "買了很多檔科技股，看起來分散，其實常常是同一個賭注。"},
             {"key": "common", "name": "共同的力量", "value": f"{x['pc1']:.0f}%", "text": f"這幾檔的漲跌，大約有 {x['pc1']:.0f}% 來自同一股力量，通常就是整個市場。", "what": "統計上叫第一主成分：找出最能同時解釋所有股票漲跌的那一股力量。", "pitfall": "這股力量躲不掉，加再多同一個市場的股票也沒用。"},
             {"key": "risk", "name": "誰決定大部分震盪", "value": nm[top], "text": f"{nm[top]} 佔錢的 {x['w'][top]:.0f}%，卻佔整體震盪的 {x['risk'][top]:.0f}%。" if x["risk"][top] > x["w"][top] + 3 else f"{nm[top]} 佔錢的 {x['w'][top]:.0f}%，佔整體震盪的 {x['risk'][top]:.0f}%。", "what": "錢放得多、又特別會跳的那檔，會決定你每天的心情。", "pitfall": "只看金額的比重，會低估震盪大的那檔。"},
             {"key": "bad", "name": "最差的時候", "value": f"{x['bad_all']:.0f}% 一起跌", "text": f"整體最差的 {x['bad_n']} 週裡，平均有 {x['bad_all']:.0f}% 的檔數同時下跌，整體平均跌 {abs(x['bad_mean']):.1f}%。", "what": "分散最重要的是大跌的時候有沒有用，不是平常。", "pitfall": "平常不太一起動的東西，大跌時常常突然一起跌。"}]
    return five._clean({"symbol": ",".join(syms), "q": {"s": ",".join(syms)}, "names": nm, "n": n, "mine": mine, "as_of": str(R.index[-1].date()), "from": str(R.index[0].date()), "weeks": len(R), "label": word, "text": text, **{k: x[k] for k in ("like", "size", "pc1", "corr", "vol", "alone")},  # noqa: SLF001
                        "items": items, "rows": [{"name": nm[k], "w": x["w"][k], "risk": x["risk"][k]} for k in range(n)],
                        "most": {"a": nm[i], "b": nm[j], "c": c}, "least": {"a": nm[lo[1]], "b": nm[lo[2]], "c": lo[0]}, "plain": [_nm(s) for s in plain]})


def read(syms: list[str]) -> dict:
    """使用者自己打的名單，平均分配。"""
    syms = list(dict.fromkeys(syms))
    if not MIN_N <= len(syms) <= MAX_N:
        raise ValueError(f"要放 {MIN_N}～{MAX_N} 檔")
    return dict(market.cached(f"diverse:{','.join(syms)}:{dt.date.today()}", 6 * 3600, lambda: build(syms, [1.0] * len(syms))))


def holdings(rows: list[dict]) -> dict:
    """真實持股：只在本機計算，不快取、不存檔、不進 AI。"""
    sums: dict[str, float] = {}
    skip = []
    for r in rows:
        v = r.get("value_twd")
        if r["symbol"].startswith("FUND:") or not v:
            skip.append(r.get("name") or r["symbol"])
        else:
            sums[r["symbol"]] = sums.get(r["symbol"], 0) + v
    best = sorted(sums, key=lambda s: -sums[s])
    skip += [_nm(s) for s in best[MAX_N:]]
    best = best[:MAX_N]
    if len(best) < MIN_N:
        raise ValueError("至少要有兩檔有市價的股票或 ETF，才看得出有沒有分散")
    return {**build(best, [sums[s] for s in best], True), "skipped": skip}


KEYS = ("summary", "count", "like", "common", "risk", "bad", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「真的有分散嗎」：好幾檔股票其實像幾檔互不相干的東西。使用者會給你「已經算好」的結果。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以推薦加哪一檔，不可以預測。\n3. 不可以說分散就不會賠錢。\n"
    '只輸出 JSON：{"summary":"2～3 句","count":"1～2 句","like":"1～2 句","common":"1～2 句","risk":"1～2 句","bad":"1～2 句","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    if r.get("mine"):
        raise ValueError("持股不可以交給 AI")
    L = [f"名單：{'、'.join(r['names'])}，平均分配，{r['from']} 到 {r['as_of']}。{r['text']}"]
    L += [f"{i['key']}｜{i['name']}｜{i['value']}｜{i['text']}｜這是什麼：{i['what']}" for i in r["items"]]
    L.append(f"最常一起動：{r['most']['a']} 和 {r['most']['b']}；最不常一起動：{r['least']['a']} 和 {r['least']['b']}")
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), list(KEYS)), "key": key(r), "as_of": r["as_of"]}
