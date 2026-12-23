"""產業輪動圖：每個產業相對大盤的強弱（橫軸）和最近有沒有變強（縱軸），加上最近四週的移動軌跡。

橫軸＝近 3 個月相對大盤多漲幾 %；縱軸＝近 1 個月的相對表現，減掉近 3 個月平均每個月的表現（>0 代表最近在加速）。
美股用 11 檔 SPDR 類股 ETF 對 SPY；台股用各產業市值前 5 大個股，依目前市值加權，對加權指數。
"""
from __future__ import annotations

import datetime as dt
import hashlib

import numpy as np
import pandas as pd

from . import five, market, sectors, toolkit

LONG, SHORT, FWD = 63, 21, 20
QUAD = {"lead": ("轉強", "比大盤強，而且最近還在變強"), "weak": ("轉弱", "這 3 個月比大盤強，但最近慢下來"),
        "lag": ("落後", "比大盤弱，最近也沒有起色"), "impr": ("改善", "這 3 個月比大盤弱，但最近開始追上來")}


def _quad(x, y):
    return np.where(x >= 0, np.where(y >= 0, "lead", "weak"), np.where(y >= 0, "impr", "lag"))


def _groups(mkt: str) -> tuple[dict[str, dict], str, str]:
    """→ {產業: {symbol: 權重}}、大盤代號、大盤名稱"""
    if mkt == "us":
        return {f"{zh}": {s: 1.0} for s, zh in toolkit.SPDR.items()}, "SPY", "S&P 500（SPY）"
    out = {}
    for g in sectors.breakdown("tw", 5)["sectors"]:
        st = {x["symbol"]: float(x["cap"]) for x in g["stocks"] if x["symbol"]}
        if st and not g["name"].startswith("其他"):
            out[g["name"]] = st
        if len(out) >= 16:
            break
    return out, "^TWII", "加權指數"


def _panel(mkt: str):
    groups, bench, bname = _groups(mkt)
    syms = sorted({s for g in groups.values() for s in g})
    start = (dt.date.today() - dt.timedelta(days=5 * 366)).isoformat()
    data = market.download([*syms, bench], start)
    if bench not in data:
        raise ValueError("抓不到大盤的歷史價格")

    def col(name):
        d = {s: v[name].astype(float) for s, v in data.items()}
        for s in d:
            d[s].index = pd.DatetimeIndex(d[s].index).tz_localize(None).normalize()
            d[s] = d[s][~d[s].index.duplicated(keep="last")]
        return pd.DataFrame(d).sort_index()
    c, v = col("Close"), col("Volume")
    c = c[c[bench].notna()]
    v = v.reindex(c.index)
    ret = c.ffill(limit=5).pct_change(fill_method=None)
    b = (1 + ret[bench].fillna(0)).cumprod()
    rel, turn, used = {}, {}, {}
    for g, w in groups.items():
        have = [s for s in w if s in ret and ret[s].notna().sum() > LONG + 30]
        if not have:
            continue
        ww = pd.Series({s: w[s] for s in have})
        r = ret[have]
        m = r.notna().mul(ww, axis=1)                              # 還沒上市的那天不算，權重重新分配
        gr = (r * ww).sum(axis=1) / m.sum(axis=1).where(m.sum(axis=1) > 0)
        lv = (1 + gr.fillna(0)).cumprod().where(gr.notna().cumsum() > 0)
        rel[g] = lv / b
        turn[g] = (c[have] * v[have]).sum(axis=1)
        used[g] = have
    return pd.DataFrame(rel), pd.DataFrame(turn), used, bench, bname


def _axes(rel: pd.DataFrame):
    x = (rel / rel.shift(LONG) - 1) * 100
    return x, (rel / rel.shift(SHORT) - 1) * 100 - x * SHORT / LONG


def track(rel: pd.DataFrame, x: pd.DataFrame, y: pd.DataFrame) -> dict | None:
    """以前在各象限的產業，之後 20 個交易日比「同一天所有產業的平均」多漲多少。每 20 天取一次，互不重疊。"""
    f = (rel.shift(-FWD) / rel - 1) * 100
    ds = list(range(len(rel) - 1 - FWD, LONG, -FWD))
    if len(ds) < 20:
        return None
    acc: dict[str, list[float]] = {q: [] for q in QUAD}
    for k in ds:
        ok = x.iloc[k].notna() & y.iloc[k].notna() & f.iloc[k].notna()
        if ok.sum() < 5:
            continue
        ex = f.iloc[k][ok] - f.iloc[k][ok].mean()
        q = _quad(x.iloc[k][ok], y.iloc[k][ok])
        for name in QUAD:
            if (q == name).any():
                acc[name].append(float(ex[q == name].mean()))
    rows = {}
    for name, v in acc.items():
        a = np.array(v)
        t = a.mean() / (a.std(ddof=1) / np.sqrt(len(a))) if len(a) >= 10 and a.std(ddof=1) > 0 else 0.0
        # 一次比四個象限，門檻放嚴（|t| > 2.5），避免碰巧
        rows[name] = {"n": len(a), "mean": float(a.mean()) if len(a) else None, "t": float(t),
                      "note": "次數太少" if len(a) < 10 else ("之後通常比較強" if t > 0 else "之後通常比較弱") if abs(t) > 2.5 else "看不出差別"}
    sig = [QUAD[k][0] for k, r in rows.items() if r["note"].startswith("之後")]
    return {"rows": rows, "n": len(ds), "since": str(rel.index[ds[-1]].date()),
            "text": (f"過去只有「{'、'.join(sig)}」後來真的和其他產業不一樣；其他象限看不出差別。" if sig else
                     "過去四個象限後來都看不出明顯差別。也就是說，這張圖適合看現在誰強誰弱，不能用來猜下個月誰會漲。")}


def read(mkt: str) -> dict:
    mkt = "tw" if mkt.lower() in ("tw", "台股") else "us"

    def load():
        rel, turn, used, bench, bname = _panel(mkt)
        x, y = _axes(rel)
        share = turn.div(turn.sum(axis=1).replace(0, np.nan), axis=0) * 100
        heat = share.iloc[-5:].mean() / share.iloc[-65:-5].mean() * 100 - 100
        rows = []
        last = len(rel) - 1
        for g in rel:
            tr = [[float(x[g].iloc[k]), float(y[g].iloc[k])] for k in range(last - 20, last + 1, 5) if k >= 0 and pd.notna(x[g].iloc[k]) and pd.notna(y[g].iloc[k])]
            if not tr or pd.isna(x[g].iloc[-1]):
                continue
            q, q0 = str(_quad(*tr[-1])), str(_quad(*tr[0]))
            rows.append({"name": g, "symbol": used[g][0] if mkt == "us" else None, "x": tr[-1][0], "y": tr[-1][1], "trail": tr, "quad": q, "label": QUAD[q][0],
                         "from": QUAD[q0][0] if q0 != q else None, "m1": float(rel[g].iloc[-1] / rel[g].iloc[-1 - SHORT] - 1) * 100,
                         "heat": float(heat[g]) if pd.notna(heat[g]) else None, "members": len(used[g])})
        if len(rows) < 3:
            raise ValueError("抓到的產業太少，稍後再試")
        order = {"lead": 0, "impr": 1, "weak": 2, "lag": 3}
        rows.sort(key=lambda r: (order[r["quad"]], -(r["x"] + r["y"])))
        return five._clean({"symbol": mkt.upper(), "market": mkt, "bench": bname, "as_of": str(rel.index[-1].date()), "rows": rows,  # noqa: SLF001
                            "quads": {k: {"name": a, "note": b} for k, (a, b) in QUAD.items()}, "record": track(rel, x, y)})
    return dict(market.cached(f"rot:{mkt}", 1800, load))


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「產業輪動圖」：橫軸是近 3 個月比大盤強多少，縱軸是最近有沒有在加速。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋現在圖上的現象，可以用生活化的比喻；出現專有名詞要馬上解釋。\n"
    "規則：\n1. 產業在哪一區照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測哪個產業會漲。\n"
    "4. 不要編造漲跌的原因，資料裡沒有。\n5. 成交熱度變高代表交易變多，可能是搶買也可能是急賣，不能說成資金流入。\n6. 回測說看不出差別，就要老實講這張圖不能拿來猜未來。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","lead":"1～2 句，轉強的產業","impr":"1～2 句，改善的產業","weak":"1～2 句，轉弱的產業","lag":"1～2 句，落後的產業",'
    '"remind":"1 句，新手最容易誤會什麼"}，沒有產業的象限就不要寫')


def facts(r: dict) -> str:
    L = [f"{'台股' if r['market'] == 'tw' else '美股'}產業，和{r['bench']}比，資料到 {r['as_of']}"]
    for k, (n, note) in QUAD.items():
        rs = [x for x in r["rows"] if x["quad"] == k]
        L.append(f"{k}｜{n}（{note}）：" + ("；".join(f"{x['name']} 近 3 個月相對大盤 {x['x']:+.1f}%、近 1 個月 {x['m1']:+.1f}%" + (f"、4 週前在「{x['from']}」" if x["from"] else "")
                                               + (f"、成交熱度 {x['heat']:+.0f}%" if x["heat"] is not None else "") for x in rs) or "沒有產業"))
    if r["record"]:
        L.append("以前準不準：" + r["record"]["text"])
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    have = [q for q in QUAD if any(x["quad"] == q for x in r["rows"])]
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ["summary", *have, "remind"], "3 1 4 20"), "key": key(r), "as_of": r["as_of"]}
