"""走勢疊圖：把其他標的疊在同一張走勢圖上，從同一天、同一個起點開始比漲跌幅。規則計算，不靠 AI。"""
from __future__ import annotations

import hashlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import pandas as pd

from . import context, etfcmp, five, market, twmarket
from .vprofile import RANGES

MAX_N = 5                                                               # 主角＋最多 4 檔
IV = {"5y": "1wk", "10y": "1mo"}                                        # 和走勢圖按鈕用的 K 棒一樣
UNIT = {"1d": "天", "1wk": "週", "1mo": "月"}
LOOK, H = 60, 20
TW_PRICE = {"^TWII": "^TWII-TR", "^TWOII": "^TWOII-TR"}


def _close(sym: str, period: str, iv: str) -> pd.Series:
    df = market.history(sym, period, iv)
    if df is None or not len(df):
        return pd.Series(dtype=float)
    c = df["Close"].astype(float).dropna()
    c.index = pd.DatetimeIndex(c.index).tz_localize(None).normalize()
    c = c[c > 0]
    return c[~c.index.duplicated(keep="last")].sort_index()


def _name(s: str) -> str:
    nm = context.INDEX_NAMES.get(s) or (twmarket.zh_name(s) if twmarket.is_tw(s) else None)
    code = s.removesuffix(".TW").removesuffix(".TWO")
    return nm if nm and s.startswith("^") else f"{code} {nm}" if nm else code


def record(a: pd.Series, b: pd.Series) -> dict | None:
    """最近 60 天贏過對方，接下來 20 天還會贏嗎。"""
    x = pd.concat([a, b], axis=1, join="inner").dropna().to_numpy()
    pos = np.arange(LOOK, len(x) - H)
    if len(pos) < 252:
        return None
    past = x[pos] / x[pos - LOOK] - 1
    nxt = x[pos + H] / x[pos] - 1
    win, fwd = past[:, 0] > past[:, 1], (nxt[:, 0] - nxt[:, 1]) * 100
    if win.all() or not win.any() or fwd.std() == 0:
        return None
    st = five._stats(fwd, win)  # noqa: SLF001
    diff = st["p"] < .05 and st["episodes"] >= five.MIN_EPISODES
    better = st["mean"] > st["base_mean"]
    return {"win": st["up_rate"], "base": st["base_up_rate"], "p": st["p"], "episodes": st["episodes"], "diff": bool(diff), "years": round(len(x) / 252, 1),
            "verdict": ("過去領先之後，比較容易繼續領先，但不保證以後也是。" if better else "過去領先之後，反而比較容易落後，但不保證以後也是。") if diff else "差距可能只是碰巧，看不出「現在領先，接下來就會繼續領先」。"}


def read(symbols: list[str], n: str = "1y") -> dict:
    symbols = list(dict.fromkeys(symbols))
    if n not in RANGES:
        raise ValueError("期間只能是 1 個月到 10 年")
    if not 2 <= len(symbols) <= MAX_N:
        raise ValueError(f"疊圖要 1 檔主角，加上 1～{MAX_N - 1} 檔來比")
    return dict(market.cached(f"overlay:{','.join(symbols)}:{n}", 300, lambda: _read(symbols, n)))


def _read(symbols: list[str], n: str) -> dict:
    iv = IV.get(n, "1d")

    def get(job):
        try:
            return _close(*job)
        except Exception:  # noqa: BLE001 — 一檔抓不到不影響其他檔
            return pd.Series(dtype=float)
    main = symbols[0]
    with ThreadPoolExecutor(4) as ex:
        px = dict(zip(symbols, ex.map(get, [(s, n, iv) for s in symbols])))
        day = dict(zip(symbols, ex.map(get, [(s, "10y" if s in symbols[:2] else "2y", "1d") for s in symbols])))
    if len(px[main]) < 5:
        raise ValueError(f"{_name(main)} 這段期間的價格太少，換長一點的期間再看")
    missing = [s for s in symbols[1:] if len(px[s]) < 5]
    idx = px[main].index
    tab = pd.DataFrame({s: px[s].reindex(px[s].index.union(idx)).ffill().reindex(idx) for s in symbols if s not in missing})
    full = tab.dropna()                                                 # 大家都有價格的第一天才開始比
    if tab.shape[1] < 2 or len(full) < 5:
        raise ValueError("這幾檔同時有價格的日子太少，換一檔或換長一點的期間")
    late = [s for s in tab if s != main and pd.isna(tab[s].iloc[0]) and tab[s].first_valid_index() == full.index[0]] if full.index[0] > idx[0] else []
    ret = (full / full.iloc[0] - 1) * 100
    rows = []
    for s in ret:
        r = {"symbol": s, "name": _name(s), "main": s == main, "ret": float(ret[s].iloc[-1]), "high": float(ret[s].max()), "low": float(ret[s].min()), "mdd": float((full[s] / full[s].cummax() - 1).min()) * 100}
        if s != main:
            gap = ret[main] - ret[s]
            cross = {etfcmp._market(main), etfcmp._market(s)}  # noqa: SLF001
            a, b = (day[k][day[k].index >= day[k].index[-1] - pd.Timedelta(days=366)] if len(day[k]) else day[k] for k in (main, s))
            c = etfcmp.pair(a, b, None, len(cross) > 1)
            r |= {"gap": float(gap.iloc[-1]), "ahead": float((gap.iloc[1:] > 0).mean() * 100), "corr": c["corr"] if c else None, "sync": c["label"] if c else None}
        rows.append(r)
    m, peers = rows[0], rows[1:]
    order = sorted(rows, key=lambda r: -r["ret"])
    P = lambda v: f"{v:+.1f}%"  # noqa: E731
    points = [f"從 {full.index[0].date()} 開始，{m['name']} {P(m['ret'])}，" + "、".join(f"{r['name']} {P(r['ret'])}" for r in peers) + f"。漲跌幅最好的是 {order[0]['name']}。"]
    for r in peers:
        w = "多" if r["gap"] >= 0 else "少"
        points.append(f"{m['name']} 比 {r['name']} {w}了 {abs(r['gap']):.1f} 個百分點；這段期間有 {r['ahead']:.0f}% 的時間領先。" if abs(r["gap"]) >= .05 else f"{m['name']} 和 {r['name']} 幾乎一樣。")
    hint = []
    price_idx = [s for s in ret if s in TW_PRICE]
    if price_idx and any(not s.startswith("^") for s in ret):
        hint.append(f"{'、'.join(_name(s) for s in price_idx)}沒有算進配息，個股和 ETF 有算，所以指數會吃虧一點。想公平比，改疊「含息大盤」。" if "^TWII" in price_idx else f"{'、'.join(_name(s) for s in price_idx)}沒有算進配息，個股和 ETF 有算，所以指數會吃虧一點。")
    cur = sorted({etfcmp._cur(s) for s in ret if not s.startswith("^")})  # noqa: SLF001
    if len(cur) > 1:
        hint.append(f"幣別不同（{'、'.join(cur)}），各自用原幣計算，沒有算匯率。")
    p0 = next((s for s in ret if s != main), None)
    rec = None
    try:
        if p0 and len(day[main]) and len(day[p0]):
            rec = record(day[main], day[p0])
            if rec:
                rec["peer"] = _name(p0)
                rec["text"] = f"過去 {rec['years']:.0f} 年，{m['name']} 最近 {LOOK} 個交易日贏過 {_name(p0)} 的時候，接下來 {H} 個交易日有 {rec['win'] * 100:.0f}% 的機會繼續贏；平常是 {rec['base'] * 100:.0f}%。{rec['verdict']}"
    except Exception:  # noqa: BLE001 — 歷史檢查算不出來，不影響疊圖
        rec = None
    return five._clean({"symbol": ",".join(symbols), "q": {"s": ",".join(symbols), "n": n}, "range_name": RANGES[n], "unit": UNIT[iv], "from": str(full.index[0].date()), "as_of": str(full.index[-1].date()),  # noqa: SLF001
                        "base": float(full[main].iloc[0]), "t": [str(x.date()) for x in full.index], "ret": {s: [round(float(v), 3) for v in ret[s]] for s in ret}, "rows": rows, "points": points, "hint": hint,
                        "missing": [_name(s) for s in missing], "late": [{"name": _name(s), "from": str(full.index[0].date())} for s in late], "record": rec})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "gap", "sync", "record", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「走勢疊圖」：把幾檔標的從同一天、同一個起點開始比漲跌幅，線在上面代表漲得比較多。使用者會給你「已經算好」的結果。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以說哪一檔比較好或比較適合誰，不可以預測。\n3. 不要編造漲跌的原因，資料裡沒有。\n"
    "4. 換一個起點，名次可能就不一樣，要講清楚。\n5. 歷史檢查的結論照給的寫。\n"
    '只輸出 JSON：{"summary":"2～3 句，誰跑在前面","gap":"1～2 句，主角和其他人差多少、領先多久","sync":"1～2 句，走勢像不像","record":"1～2 句，歷史檢查說了什麼","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"期間：{r['range_name']}，{r['from']} 到 {r['as_of']}；主角是 {r['rows'][0]['name']}", *r["points"], *r["hint"]]
    L += [f"{x['name']}：漲跌 {x['ret']:+.1f}%，中途從高點最多跌 {abs(x['mdd']):.1f}%" + (f"，和主角的同步程度 {x['corr']:.2f}（{x['sync']}）" if x.get("corr") is not None else "") for x in r["rows"]]
    if r["record"]:
        L.append("歷史檢查：" + r["record"]["text"])
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    skip = set() if r["record"] else {"record"}
    if all(x.get("corr") is None for x in r["rows"]):
        skip.add("sync")
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), [k for k in KEYS if k not in skip]), "key": key(r), "as_of": r["as_of"]}
