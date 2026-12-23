"""市場健康度（市場廣度）：不看指數，看「有多少檔股票」在漲、站上均線、創新高。

用研究資料庫裡全部上市櫃股票（不含 ETF）的還原收盤價。指數會被少數大公司拉著走，廣度看的是其他股票有沒有跟上。
點子來自 xang1234/stock-screener（Apache-2.0）的 Market Breadth 頁，算法與程式自己寫。
"""
from __future__ import annotations

import hashlib

import numpy as np
import pandas as pd

from . import backtest as B, collect, fields as F

FWD = 20
YEAR = 250
ZONES = [("很弱", 0, 20), ("偏弱", 20, 40), ("普通", 40, 60), ("健康", 60, 80), ("很熱", 80, 100)]
BENCH = "0050"


def _panel() -> dict:
    """每天的廣度數字（只在股價資料更新後重算一次，之後讀快取）。"""
    def build():
        uni = collect.universe()
        A = F._prices("adj")  # noqa: SLF001
        cal = F.calendar()
        codes = [c for c in A.columns if (uni.get(c) or {}).get("kind") == "股票"]
        traded = A[codes].reindex(cal)
        A = traded.ffill(limit=5)
        A = A.where(A > 0)
        ret = A.pct_change(fill_method=None).where(traded.notna())
        ret = ret.where(ret.abs() <= 0.6)                          # 沒調整到的分割、壞資料
        n = ret.notna().sum(axis=1)
        out = {"n": n, "up": (ret > 0.00005).sum(axis=1), "down": (ret < -0.00005).sum(axis=1),
               "up5": (ret >= 0.05).sum(axis=1), "down5": (ret <= -0.05).sum(axis=1)}

        def share(cond, ok):
            k = ok.sum(axis=1)
            return (cond & ok).sum(axis=1) / k.where(k >= 20) * 100
        last = {}
        for w in (20, 60, 200):
            ma = A.rolling(w, min_periods=w).mean()
            ok = ma.notna() & A.notna()
            out[f"a{w}"] = share(A > ma, ok)
            last[w] = (A > ma).where(ok)
        hi, lo = A.rolling(YEAR, min_periods=YEAR).max(), A.rolling(YEAR, min_periods=YEAR).min()
        out["nh"] = ((A >= hi) & hi.notna() & traded.notna()).sum(axis=1)
        out["nl"] = ((A <= lo) & lo.notna() & traded.notna()).sum(axis=1)
        r20 = (A / A.shift(FWD) - 1) * 100
        out["up20"] = share(r20 > 0, r20.notna())
        out["med20"] = r20.median(axis=1)
        d = pd.DataFrame(out)
        # 最後一天如果還沒收齊（大多數股票還沒更新），先不要用
        while len(d) > 30 and d["n"].iloc[-1] < 0.8 * d["n"].iloc[-21:-1].median():
            d = d.iloc[:-1]
        day = d.index[-1]
        inds = {}
        for c in codes:
            inds.setdefault(uni[c].get("industry") or "其他", []).append(c)
        t60 = last[60].loc[day]
        ind = [{"name": k, "n": int(t60[v].notna().sum()), "a60": float(t60[v].dropna().astype(bool).mean() * 100)} for k, v in inds.items() if t60[v].notna().sum() >= 5]
        mk = [{"name": m, "n": int(t60[v].notna().sum()), "a60": float(t60[v].dropna().astype(bool).mean() * 100)}
              for m in ("上市", "上櫃") for v in [[c for c in codes if uni[c].get("market") == m]] if t60[v].notna().sum() >= 5]
        return {"d": d, "ind": sorted(ind, key=lambda x: -x["a60"]), "markets": mk}
    return F._cache(("prices", "breadth1"), build)  # noqa: SLF001


def _cmp(a: np.ndarray, rest: np.ndarray) -> tuple[float, str]:
    """這一組和其他時候比（Welch t）。同時比好幾組，門檻放嚴。"""
    if len(a) < 10 or len(rest) < 10:
        return 0.0, "次數太少"
    se = np.sqrt(a.var(ddof=1) / len(a) + rest.var(ddof=1) / len(rest))
    t = float((a.mean() - rest.mean()) / se) if se > 0 else 0.0
    return t, ("之後通常比較好" if t > 0 else "之後通常比較差") if abs(t) > 2.5 else "看不出差別"


def record(d: pd.DataFrame, bench: pd.Series) -> dict | None:
    """以前在每一區、以及「指數漲但多數股票沒漲」的時候，0050 之後 20 個交易日怎樣。每 20 天取一次，互不重疊。"""
    b = bench.reindex(d.index).ffill()
    x = pd.DataFrame({"a60": d["a60"], "up20": d["up20"], "b20": (b / b.shift(FWD) - 1) * 100, "f": (b.shift(-FWD) / b - 1) * 100})
    x = x.iloc[list(range(len(x) - 1 - FWD, -1, -FWD))].dropna()
    if len(x) < 20:
        return None
    f = x["f"].to_numpy()

    def row(name, m, **k):
        a, r = f[m], f[~m]
        t, note = _cmp(a, r)
        return {"name": name, "n": int(m.sum()), "up_rate": float((a > 0).mean()) if len(a) else None, "mean": float(a.mean()) if len(a) else None, "t": t, "note": note, **k}
    v = x["a60"].to_numpy()
    rows = [row(nm, (v >= lo) & ((v < hi) | (hi == 100)), lo=lo, hi=hi) for nm, lo, hi in ZONES]
    div = row("指數漲、多數股票沒漲", ((x["b20"] > 0) & (x["up20"] < 50)).to_numpy())
    sig = [r["name"] for r in [*rows, div] if r["note"].startswith("之後")]
    return {"since": str(x.index[-1].date()), "n": len(x), "rows": rows, "div": div, "base": {"up_rate": float((f > 0).mean()), "mean": float(f.mean())},
            "text": (f"過去只有「{'、'.join(sig)}」之後真的和其他時候不一樣，其他看不出差別。" if sig else
                     "過去每一區之後都看不出明顯差別。這張圖適合看現在市場的體質，不能用來猜下個月漲跌。")}


def _zone(v: float) -> int:
    return min(4, max(0, int(v // 20)))


def read() -> dict:
    if len(F.calendar()) < 260:
        raise ValueError("股價資料還沒準備好（至少要一年），進度在「資料庫」頁")
    p = _panel()
    d = p["d"]
    t = d.iloc[-1]
    if not np.isfinite(t["a60"]) or not np.isfinite(t["a200"]):
        raise ValueError("股價資料還沒收齊，進度在「資料庫」頁")
    bench = B.benchmark(BENCH, d.index)
    b20 = float((bench.iloc[-1] / bench.iloc[-1 - FWD] - 1) * 100) if bench is not None and len(bench) > FWD and bench.index[-1] == d.index[-1] else None
    z = _zone(t["a60"])
    div = None
    if b20 is not None:
        div = "up" if b20 > 0 and t["up20"] < 50 else "down" if b20 < 0 and t["up20"] > 50 else ""
    ago = d.iloc[-1 - FWD]
    chg = float(t["a60"] - ago["a60"])
    net5 = int((d["nh"] - d["nl"]).iloc[-5:].sum())
    items = [
        {"key": "today", "name": "今天漲跌", "text": f"{int(t['up'])} 檔上漲、{int(t['down'])} 檔下跌", "value": f"上漲佔 {t['up'] / max(1, t['n']) * 100:.0f}%",
         "what": "當天上漲和下跌的股票各有幾檔。", "pitfall": "一天的數字跳動很大，要看好幾天。"},
        {"key": "ma", "name": "站上均線", "text": f"站上季線 {t['a60']:.0f}%、200 日線 {t['a200']:.0f}%", "value": f"月線 {t['a20']:.0f}%",
         "what": "均線是最近一段時間的平均價格：月線約 20 天、季線約 60 天，200 日線看的是將近一年。站上代表比這段時間的平均貴，比例越高，參與上漲的股票越多。",
         "pitfall": "比例很高不代表要跌，很低也不代表會反彈。"},
        {"key": "high", "name": "新高新低", "text": f"創一年新高 {int(t['nh'])} 檔、新低 {int(t['nl'])} 檔", "value": f"近 5 天相減 {net5:+d}",
         "what": "今天收盤是最近一年最高或最低的股票數。新高多代表有一群股票帶頭往上。", "pitfall": "空頭快結束時，新低往往最多，要看是在增加還是減少。"}]
    if b20 is not None:
        items.append({"key": "div", "name": "和指數比", "text": {"up": "指數漲，但多數股票沒漲", "down": "指數跌，但多數股票在漲", "": "指數和多數股票同方向"}[div],
                      "value": f"0050 {b20:+.1f}%、一般股票 {t['med20']:+.1f}%",
                      "what": f"近 20 個交易日，0050 的漲跌和「排在正中間的那檔股票」比。這段時間有 {t['up20']:.0f}% 的股票上漲。",
                      "pitfall": "指數漲、你的股票沒漲，常常是少數大公司（像台積電）拉的，不一定是你選錯。"})
    s = d.iloc[-500:]
    out = {"symbol": "TW", "q": {"s": "tw"}, "as_of": str(d.index[-1].date()), "n": int(t["n"]), "value": float(t["a60"]), "zone": z, "label": ZONES[z][0],
           "zones": [{"name": a, "lo": lo, "hi": hi} for a, lo, hi in ZONES], "chg": chg, "div": div, "b20": b20, "med20": float(t["med20"]), "up20": float(t["up20"]),
           "items": items, "markets": p["markets"], "industries": p["ind"],
           "series": [{"t": str(i.date()), "a60": round(float(r.a60), 1) if np.isfinite(r.a60) else None, "a200": round(float(r.a200), 1) if np.isfinite(r.a200) else None,
                       "net": int(r.nh - r.nl)} for i, r in zip(s.index, s.itertuples())],
           "days": [{"t": str(i.date()), "up": int(r.up), "down": int(r.down), "up5": int(r.up5), "down5": int(r.down5), "nh": int(r.nh), "nl": int(r.nl), "a60": float(r.a60)}
                    for i, r in list(zip(d.index, d.itertuples()))[-10:][::-1]],
           "record": record(d, bench) if bench is not None else None}
    return B.py(out)


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「市場健康度」：不看指數，看全部股票裡有多少在漲、站上均線、創新高。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋現在的現象，可以用生活化的比喻；出現專有名詞要馬上解釋。\n"
    "規則：\n1. 現在在哪一區照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測漲跌。\n"
    "4. 不要編造漲跌的原因，資料裡沒有。\n5. 回測說看不出差別，就要老實講不能拿來猜未來。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","today":"1～2 句，今天漲跌家數","ma":"1～2 句，站上均線的比例","high":"1～2 句，新高新低",'
    '"div":"1～2 句，和指數比","remind":"1 句，新手最容易誤會什麼"}，資料沒有給的項目就不要寫')


def facts(r: dict) -> str:
    L = [f"台股全部上市櫃股票，資料到 {r['as_of']}", f"站上季線的比例 {r['value']:.0f}%，在「{r['label']}」區，和 20 個交易日前比 {r['chg']:+.0f} 個百分點"]
    L += [f"{i['key']}｜{i['name']}：{i['text']}；{i['value']}" for i in r["items"]]
    if r["industries"]:
        L.append("站上季線比例最高的產業：" + "、".join(f"{x['name']} {x['a60']:.0f}%" for x in r["industries"][:3]) + "；最低的：" + "、".join(f"{x['name']} {x['a60']:.0f}%" for x in r["industries"][-3:]))
    if r["record"]:
        L.append("以前準不準：" + r["record"]["text"])
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    from .. import five
    ks = ["summary", *[i["key"] for i in r["items"]], "remind"]
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ks, "0050 20 60 200 5 1 " + " ".join(i["what"] for i in r["items"])), "key": key(r), "as_of": r["as_of"]}
