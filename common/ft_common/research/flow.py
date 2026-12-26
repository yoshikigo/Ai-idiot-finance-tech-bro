"""法人買賣輪動：三大法人最近把錢放進哪些產業、從哪些產業抽走，附今日三句話與 30 天重播。

橫軸＝近 5 天法人買賣超占該產業成交金額幾 %；縱軸＝這個比例減掉近 20 天的比例（>0 代表最近更偏買）。
除以成交金額，大產業和小產業才能放在同一張圖比。金額＝買賣超張數 × 當天收盤價，是估計值。
「有人買就有人賣」：這裡看的是法人這一邊，不是整個市場多了多少錢。
用泡泡圖看法人資金的點子來自 tide-tw.app 等公開工具；資料、算法、名稱與程式都是自己的。
"""
from __future__ import annotations

import hashlib

import numpy as np
import pandas as pd

from .. import five, rotation
from . import collect, fields as F, store

FAST, SLOW, FRAMES = 5, 20, 30
BIG = 5                 # 億元：近 5 天買賣超至少這麼多，才會寫進今日三句話
QUAD = {"lead": ("買更多", "法人最近在買，而且買得比前陣子多"), "weak": ("買變少", "法人還在買，但力道比前陣子小"),
        "lag": ("賣更多", "法人最近在賣，而且賣得比前陣子多"), "impr": ("賣變少", "法人還在賣，但力道比前陣子小")}


def _panel() -> dict:
    def build():
        uni = collect.universe()
        close, value, adj = F._prices("close"), F._prices("value"), F._prices("adj")  # noqa: SLF001
        net = {k: F._daily("insti", c) for k, c in (("all", "all_net"), ("f", "f_net"), ("t", "t_net"))}  # noqa: SLF001
        cal = F.calendar()
        codes = [c for c in close.columns if (uni.get(c) or {}).get("kind") == "股票" and c in net["all"].columns]
        n = net["all"].reindex(index=cal, columns=codes).notna().sum(axis=1)
        ok = n >= .8 * n.where(n > 0).rolling(60, min_periods=1).median()          # 上市、上櫃都收到才算
        ok &= n > 0
        while len(ok) and not ok.iloc[-1]:                                        # 今天的法人資料傍晚才公布
            ok = ok.iloc[:-1]
        cal = ok.index
        px = close.reindex(index=cal, columns=codes).ffill(limit=5)
        amt = {k: (v.reindex(index=cal, columns=codes).fillna(0) * px / 1e5).where(ok, axis=0) for k, v in net.items()}      # 億元
        turn = (value.reindex(index=cal, columns=codes).fillna(0) / 100).where(ok, axis=0)
        a = adj.reindex(index=cal, columns=codes)
        ret = a.where(a > 0).ffill(limit=5).pct_change(fill_method=None)
        ret = ret.where(ret.abs() <= .6)
        ind: dict[str, list[str]] = {}
        for c in codes:
            if px[c].iloc[-20:].notna().any():
                ind.setdefault(uni[c].get("industry") or "其他", []).append(c)
        ind = {k: v for k, v in ind.items() if len(v) >= 5}

        def group(df):
            return pd.DataFrame({k: df[v].sum(axis=1, min_count=1) for k, v in ind.items()}, index=cal, dtype=float)
        return {"net": {k: group(v) for k, v in amt.items()}, "turn": group(turn), "ok": ok, "ind": ind,
                "ret": pd.DataFrame({k: ret[v].mean(axis=1) for k, v in ind.items()}, index=cal, dtype=float),
                "stock5": amt["all"].iloc[-FAST:].sum(), "names": {c: uni[c].get("name") or c for c in codes}, "sym": {c: uni[c].get("symbol") or c for c in codes}}
    return F._cache(("prices+insti", "flow1"), build)  # noqa: SLF001


def axes(net: pd.DataFrame, turn: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    def ratio(w, m):
        t = turn.rolling(w, min_periods=m).sum()
        return net.rolling(w, min_periods=m).sum() / t.where(t > 0) * 100
    x = ratio(FAST, FAST - 1)
    return x, x - ratio(SLOW, SLOW - 4)


def streak(v: np.ndarray) -> int:
    """最近連續買超（正）或賣超（負）幾天。沒資料的日子跳過。"""
    v = v[np.isfinite(v)]
    if not len(v) or v[-1] == 0:
        return 0
    s, k = np.sign(v[-1]), 0
    while k < len(v) and np.sign(v[-1 - k]) == s:
        k += 1
    return int(k * s)


def _yi(v: float) -> str:
    a = abs(v)
    return f"{a:,.0f} 億" if a >= 10 else f"{a:.1f} 億"


def brief(rows: list[dict]) -> list[dict]:
    """今日三句話。數字全部由程式算。"""
    out = []
    main = [r for r in rows if abs(r["net5"]) >= BIG] or rows                  # 金額太小的產業連買幾天也沒什麼意義
    long = max(main, key=lambda r: (abs(r["streak"]), abs(r["net5"])))
    if abs(long["streak"]) >= 3:
        side = "買" if long["streak"] > 0 else "賣"
        out.append({"key": "streak", "title": f"最久的連續{side}超", "name": long["name"], "text": f"{long['name']}連續 {abs(long['streak'])} 天{side}超，近 5 天合計{'買' if long['net5'] > 0 else '賣'}超 {_yi(long['net5'])}。"})
    big = [r for r in main if r["times"] and abs(r["net1"]) >= 1]
    if big:
        b = max(big, key=lambda r: r["times"])
        t = b["times"]
        out.append({"key": "times", "title": "和平常比", "name": b["name"], "text": f"{b['name']}最近一天{'買' if b['net1'] > 0 else '賣'}超 {_yi(b['net1'])}，" + (
            f"大約是平常一天的 {t:.1f} 倍，是當天最不尋常的產業。" if t >= 2 else "各產業當天的金額都和平常差不多。")})
    hi, lo = max(rows, key=lambda r: r["net5"]), min(rows, key=lambda r: r["net5"])
    parts = ([f"近 5 天法人買最多的是{hi['name']}（{_yi(hi['net5'])}）"] if hi["net5"] > 0 else ["近 5 天沒有產業是買超"]) + (
        [f"賣最多的是{lo['name']}（{_yi(lo['net5'])}）"] if lo["net5"] < 0 else ["沒有產業是賣超"])
    out.append({"key": "where", "title": "買去哪、賣掉哪", "name": hi["name"], "text": "，".join(parts) + "。"})
    return out


def record(p: dict, x: pd.DataFrame, y: pd.DataFrame) -> dict | None:
    """以前在每一區的產業，之後 20 個交易日有沒有比其他產業好。法人資料傍晚才公布，所以從隔天收盤算起。"""
    first = x.notna().sum(axis=1).ge(5)
    if not first.any():
        return None
    rel = (1 + p["ret"].fillna(0)).cumprod().loc[first.idxmax():]
    r = rotation.track(rel, x.shift(1).reindex(rel.index), y.shift(1).reindex(rel.index))
    if not r:
        return None
    sig = [QUAD[k][0] for k, v in r["rows"].items() if v["note"].startswith("之後")]
    r["text"] = (f"過去只有「{'、'.join(sig)}」後來真的和其他產業不一樣；其他區看不出差別。" if sig else
                 "過去四區後來都看不出明顯差別。也就是說，知道法人現在在買什麼，不能拿來猜下個月誰會漲。")
    return r


def read() -> dict:
    if len(F.calendar()) < 60:
        raise ValueError("股價資料還沒準備好，進度在「資料庫」頁")
    if store.fetch_state("insti") == {} and F._daily("insti", "all_net").empty:  # noqa: SLF001
        raise ValueError("三大法人資料還沒開始收，進度在「資料庫」頁")
    p = _panel()
    if len(p["ok"]) < 25 or p["ok"].iloc[-25:].sum() < 22 or len(p["ind"]) < 5:
        raise ValueError("最近 25 天的三大法人資料還沒收齊，進度在「資料庫」頁")
    N, T = p["net"]["all"], p["turn"]
    x, y = axes(N, T)
    q = pd.DataFrame(rotation._quad(x, y), index=x.index, columns=x.columns)  # noqa: SLF001
    t20 = T.iloc[-SLOW:].sum()
    rows = []
    for g, codes in p["ind"].items():
        if pd.isna(x[g].iloc[-1]) or pd.isna(y[g].iloc[-1]):
            continue
        n, n5 = N[g], float(N[g].iloc[-FAST:].sum())
        usual = n.iloc[-1 - SLOW:-1].abs().mean()
        s5 = p["stock5"][codes].sort_values(ascending=n5 < 0)
        s5 = s5[(s5 > 0) if n5 >= 0 else (s5 < 0)].head(3)
        k0 = str(q[g].iloc[-1 - FAST])
        k1 = str(q[g].iloc[-1])
        rows.append({"name": g, "members": len(codes), "x": float(x[g].iloc[-1]), "y": float(y[g].iloc[-1]), "quad": k1, "label": QUAD[k1][0],
                     "from": QUAD[k0][0] if k0 != k1 and pd.notna(y[g].iloc[-1 - FAST]) else None,
                     "net1": float(n.iloc[-1]), "net5": n5, "net20": float(n.iloc[-SLOW:].sum()),
                     "f5": float(p["net"]["f"][g].iloc[-FAST:].sum()), "t5": float(p["net"]["t"][g].iloc[-FAST:].sum()),
                     "share": float(t20[g] / t20.sum() * 100), "streak": streak(n.to_numpy()[-250:]), "times": float(abs(n.iloc[-1]) / usual) if usual > 0 else None,
                     "top": [{"code": c, "symbol": p["sym"][c], "name": p["names"][c], "net": float(v)} for c, v in s5.items()]})
    if len(rows) < 5:
        raise ValueError("最近的三大法人資料還沒收齊，進度在「資料庫」頁")
    rows.sort(key=lambda r: -r["net5"])
    names = [r["name"] for r in rows]
    fr = [d for d in x.index[-FRAMES:] if p["ok"].loc[d]]
    pt = lambda df, d: [None if pd.isna(v) else round(float(v), 2) for v in df.loc[d, names]]  # noqa: E731
    return five._clean({"symbol": "TW", "as_of": str(x.index[-1].date()), "rows": rows, "brief": brief(rows), "total1": float(N.iloc[-1].sum()), "total5": float(N.iloc[-FAST:].sum().sum()),  # noqa: SLF001
                        "quads": {k: {"name": a, "note": b} for k, (a, b) in QUAD.items()}, "record": record(p, x, y),
                        "frames": [{"d": str(d.date()), "x": pt(x, d), "y": pt(y, d)} for d in fr]})


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「法人買賣輪動」：三大法人（外資、投信、自營商，也就是大型機構）最近在買哪些產業、賣哪些產業。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 產業在哪一區照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測哪個產業會漲。\n"
    "4. 不要編造法人買賣的原因，資料裡沒有。\n5. 有人買就有人賣，不可以說成整個市場的錢變多。\n6. 歷史檢查說看不出差別，就要老實講不能拿來猜未來。\n"
    '只輸出 JSON：{"three":"2～3 句，用白話解釋今日三句話","summary":"1～2 句，整張圖在說什麼","lead":"1 句，買更多的產業","weak":"1 句，買變少的產業",'
    '"lag":"1 句，賣更多的產業","impr":"1 句，賣變少的產業","remind":"1 句，新手最容易誤會什麼"}，沒有產業的區就不要寫')


def facts(r: dict) -> str:
    L = [f"台股各產業的三大法人買賣超，資料到 {r['as_of']}", "今日三句話：" + " ".join(b["text"] for b in r["brief"])]
    for k, (n, note) in QUAD.items():
        rs = sorted((x for x in r["rows"] if x["quad"] == k), key=lambda x: -abs(x["net5"]))[:6]
        L.append(f"{k}｜{n}（{note}）：" + ("；".join(f"{x['name']}近 5 天{'買' if x['net5'] >= 0 else '賣'}超 {_yi(x['net5'])}，占成交金額 {abs(x['x']):.1f}%" for x in rs) or "沒有產業"))
    if r["record"]:
        L.append("以前準不準：" + r["record"]["text"])
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    have = [q for q in QUAD if any(x["quad"] == q for x in r["rows"])]
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ["three", "summary", *have, "remind"], "3 5 20"), "key": key(r), "as_of": r["as_of"]}
