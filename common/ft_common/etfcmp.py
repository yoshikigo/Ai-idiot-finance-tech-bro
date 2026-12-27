"""ETF 比較：從同一天開始算，把總報酬、只看股價的漲跌、配息殖利率和中途最大跌幅放在一起。

總報酬用還原權息價（假設配息全部再買回去）；只看股價用沒有還原配息的收盤價（已調整分割）。各檔用自己的計價幣別。
"""
from __future__ import annotations

import datetime as dt
import hashlib
from concurrent.futures import ThreadPoolExecutor

import pandas as pd

from . import five, market, twmarket

MAX_N = 12
RANGES = {"ytd": "今年以來", "1y": "近 1 年", "3y": "近 3 年", "5y": "近 5 年"}
JUMP = 0.25      # 一天變動超過這個比例，多半是分割或資料沒調整好
MIN_DAYS = 10


def _start(rng: str, today: dt.date) -> dt.date:
    return dt.date(today.year - 1, 12, 31) if rng == "ytd" else (pd.Timestamp(today) - pd.DateOffset(years=int(rng[0]))).date()


def _prices(sym: str, start: str) -> pd.DataFrame:
    df = market.raw_history(sym, start)
    if df is None or not len(df):
        return pd.DataFrame()
    out = df[["Close", "Adj"]].astype(float)
    if market.FAKE:   # 示範資料沒有配息：讓股價每年少漲 6%
        out["Close"] = out["Adj"] * (0.94 ** ((out.index - out.index[0]).days / 365.25))
    out = out[(out["Close"] > 0) & (out["Adj"] > 0)]
    return out[~out.index.duplicated(keep="last")].sort_index()


def _yield(sym: str, p: pd.DataFrame, today: dt.date, listed: dt.date | None) -> dict:
    """近 12 個月實際配息 ÷ 現在股價。"""
    d = twmarket.dividend_summary(sym, float(p["Close"].iloc[-1]))
    y = p[p.index >= pd.Timestamp(today - dt.timedelta(days=365))]
    k = (y["Adj"] / y["Close"]) if len(y) else pd.Series(dtype=float)
    paid = len(k) > 1 and k.iloc[-1] / k.iloc[0] - 1 > 0.002        # 還原價看得出有配息
    if not d["count_1y"]:
        return {"yield": None if paid else 0.0, "freq": "查不到配息資料" if paid else "近一年未配息", "partial": False}
    return {"yield": d["yield_ttm"], "freq": d["frequency"], "partial": bool(listed and (today - listed).days < 365)}


def _mdd(s: pd.Series) -> tuple[float, str, str]:
    dd = s / s.cummax() - 1
    low = dd.idxmin()
    return float(dd.min()) * 100, str(s[:low].idxmax().date()), str(low.date())


def pain(s: pd.Series) -> dict:
    """抱著難不難受：Ulcer Index（每天離前高幾 % 的均方根，跌越深、越久都會變大）＋最長一次多久沒回到前高。"""
    dd = (s / s.cummax() - 1) * 100
    best, start = (0, s.index[0], s.index[0], False), None
    for d, v in dd.items():
        if v >= -1e-9:
            if start is not None and (d - start).days > best[0]:
                best = ((d - start).days, start, d, False)
            start = None
            last = d
        elif start is None:
            start = last
    if start is not None and (s.index[-1] - start).days > best[0]:
        best = ((s.index[-1] - start).days, start, s.index[-1], True)
    return {"ulcer": float((dd ** 2).mean() ** .5), "under_days": best[0], "under_from": str(best[1].date()), "under_to": str(best[2].date()), "under_open": best[3]}


def _long(days: int) -> str:
    return f"{days} 天" if days < 60 else f"{days / 30.4:.0f} 個月"


# ------------------------------------------------------------------ 撞籃檢查：買這幾檔，真的有分散嗎
SAME, ALIKE, SOME = .9, .7, .4


def _look(c: float) -> str:
    return "幾乎是同一籃" if c >= SAME else "很像" if c >= ALIKE else "有一點分散" if c >= SOME else "有分散到" if c > -SOME else "常常相反"


def _market(s: str) -> str:
    return "tw" if twmarket.is_tw(s) else "crypto" if s.endswith(("-USD", "-TWD", "-USDT")) else "us"


def pair(a: pd.Series, b: pd.Series, bench: pd.Series | None, weekly: bool) -> dict | None:
    """兩檔的報酬有多同步，以及大盤最差的那 10% 日子有沒有一起跌。weekly：收盤時間不同的市場用週報酬，不然會因為時差看起來不同步。"""
    x = pd.concat([a, b] + ([bench] if bench is not None else []), axis=1, join="inner").dropna()
    if weekly:
        x = x.resample("W-FRI").last().dropna()
    r = x.pct_change().dropna()
    if len(r) < (26 if weekly else 60) or (r.iloc[:, :2].std() == 0).any():
        return None
    p, q = r.iloc[:, 0], r.iloc[:, 1]
    c, big = float(p.corr(q)), p.std() / q.std()
    out = {"corr": c, "label": _look(c), "n": len(r), "unit": "週" if weekly else "天", "from": str(x.index[0].date()), "ratio": float(max(big, 1 / big)), "wild": 0 if big >= 1 else 1, "bad": None}
    if bench is not None:
        k = max(5, len(r) // 10)
        w = r[r.iloc[:, 2] <= r.iloc[:, 2].nsmallest(k).iloc[-1]].head(len(r))
        out["bad"] = {"n": len(w), "both": int(((w.iloc[:, 0] < 0) & (w.iloc[:, 1] < 0)).sum()), "a": float(w.iloc[:, 0].mean() * 100), "b": float(w.iloc[:, 1].mean() * 100)}
    return out


def baskets(names: list[str], corr: dict) -> list[list[str]]:
    """彼此都幾乎同步的放同一籃（同一籃裡任兩檔都要 ≥ SAME）。"""
    out: list[list[str]] = []
    for s in names:
        for g in out:
            if all(corr.get(frozenset((s, t)), 0) >= SAME for t in g):
                g.append(s)
                break
        else:
            out.append([s])
    return out


def overlap(px: dict, good: list[dict], start: pd.Timestamp, get) -> dict | None:
    syms = [r["symbol"] for r in good]
    if len(syms) < 2:
        return None
    adj = {s: px[s]["Adj"][px[s].index >= start] for s in syms}
    nm = {r["symbol"]: _nm(r) for r in good}
    bench: dict = {}

    def bm(s):
        if s not in bench:
            p = px[s] if s in px else get(s)
            bench[s] = p["Adj"][p.index >= start].rename("bench") if len(p) else None
        return bench[s]
    pairs, corr, short = [], {}, []
    for i, a in enumerate(syms):
        for b in syms[i + 1:]:
            mk = {_market(a), _market(b)}
            tw = mk == {"tw"}
            d = pair(adj[a], adj[b], bm("0050.TW" if tw else "SPY"), len(mk) > 1)
            if d is None:
                short.append(f"{nm[a]} 和 {nm[b]}")
                continue
            corr[frozenset((a, b))] = d["corr"]
            text = d["label"]
            if d["corr"] >= ALIKE and d["ratio"] >= 1.5:
                text += f"，但 {nm[(a, b)[d['wild']]]} 的震盪是另一檔的 {d['ratio']:.1f} 倍"
            if d["bad"]:
                text += f"。{'0050' if tw else 'S&P 500'} 最差的 {d['bad']['n']} {d['unit']}裡，有 {d['bad']['both']} {d['unit']}兩檔一起跌"
            pairs.append({"a": a, "b": b, "an": nm[a], "bn": nm[b], **d, "text": text + "。"})
    if not pairs:
        return {"pairs": [], "baskets": [], "short": short, "text": "這幾檔同時有價格的日子太少，還看不出有沒有撞籃。"}
    pairs.sort(key=lambda r: -r["corr"])
    known = [s for s in syms if any(s in k for k in corr)]
    g = baskets(known, corr)
    dup = [x for x in g if len(x) > 1]
    if dup:
        text = "；".join("、".join(nm[s] for s in x) for x in dup) + f" 幾乎一起漲跌，算同一籃。這 {len(known)} 檔合起來，大約只有 {len(g)} 籃。"
    else:
        text = f"沒有哪兩檔幾乎一模一樣。最像的是 {pairs[0]['an']} 和 {pairs[0]['bn']}（同步程度 {pairs[0]['corr']:.2f}，{pairs[0]['label']}）。"
    return {"pairs": pairs, "baskets": [[nm[s] for s in x] for x in g], "short": short, "text": text}


def _note(r: dict) -> str | None:
    if r["jump"]:
        return f"{r['jump']} 的價格一天變動超過 25%，可能是分割或資料沒調整好，這一檔的數字先不要相信"
    if r["yield"] and r["yield"] >= 3 and r["price"] < 0:
        return "有領到配息，但股價本身是跌的" + ("，加上配息後還是虧" if r["total"] < 0 else "，賺的都來自配息")
    if r["partial"]:
        return "上市不到一年，殖利率不是完整一年的數字"
    return None


def read(symbols: list[str], rng: str = "ytd") -> dict:
    symbols = list(dict.fromkeys(symbols))
    if rng not in RANGES:
        raise ValueError("期間只能是今年以來、1 年、3 年或 5 年")
    if not 2 <= len(symbols) <= MAX_N:
        raise ValueError(f"請選 2～{MAX_N} 檔來比較")
    return dict(market.cached(f"etfcmp:{','.join(symbols)}:{rng}", 600, lambda: _read(symbols, rng)))


def _read(symbols: list[str], rng: str) -> dict:
    today = dt.date.today()
    want = _start(rng, today)
    first = min(want, today - dt.timedelta(days=400)) - dt.timedelta(days=12)   # 多抓一點，才知道上市滿一年沒有

    def get(s):
        try:
            return _prices(s, first.isoformat())
        except Exception:  # noqa: BLE001 — 一檔抓不到不影響其他檔
            return pd.DataFrame()
    with ThreadPoolExecutor(4) as ex:
        px = dict(zip(symbols, ex.map(get, symbols)))
    missing = [s for s, p in px.items() if len(p) < MIN_DAYS]
    px = {s: p for s, p in px.items() if s not in missing}
    if len(px) < 2:
        raise ValueError("抓得到價格的不到 2 檔，稍後再試或換幾檔")
    listed = {s: (p.index[0].date() if p.index[0].date() > first + dt.timedelta(days=20) else None) for s, p in px.items()}
    late = max(p.index[0] for p in px.values())
    base = max(late, min(p.index[p.index <= pd.Timestamp(want)][-1] if (p.index <= pd.Timestamp(want)).any() else p.index[0] for p in px.values()))
    end = min(p.index[-1] for p in px.values())
    adj = pd.DataFrame({s: p["Adj"] for s, p in px.items()}).sort_index().ffill()
    raw = pd.DataFrame({s: p["Close"] for s, p in px.items()}).sort_index().ffill()
    adj, raw = adj[(adj.index >= base) & (adj.index <= end)], raw[(raw.index >= base) & (raw.index <= end)]
    if len(adj) < MIN_DAYS:
        raise ValueError("這幾檔同時有價格的日子太少（可能有剛上市的），拿掉最新的那檔再試")
    limit = [s for s in px if px[s].index[0] == late] if late > pd.Timestamp(want) + pd.Timedelta(days=10) else []
    rows = []
    for s in px:
        a = adj[s]
        jump = a.pct_change().abs()
        mdd, top, low = _mdd(a)
        r = {"symbol": s, "name": twmarket.zh_name(s) if twmarket.is_tw(s) else None, "total": float(a.iloc[-1] / a.iloc[0] - 1) * 100,
             "price": float(raw[s].iloc[-1] / raw[s].iloc[0] - 1) * 100, "mdd": mdd, "mdd_from": top, "mdd_to": low, **pain(a),
             "now_dd": float(a.iloc[-1] / a.max() - 1) * 100, "peak": float(a.max() / a.iloc[0] - 1) * 100,
             "listed": str(listed[s]) if listed[s] else None, "last": float(px[s]["Close"].iloc[-1]),
             "jump": str(jump.idxmax().date()) if jump.max() > JUMP else None, **_yield(s, px[s], today, listed[s])}
        r["note"] = _note(r)
        rows.append(r)
    rows.sort(key=lambda r: -r["total"])
    step = max(1, len(adj) // 500)
    keep = adj.iloc[sorted({*range(0, len(adj), step), len(adj) - 1})]
    dd = (adj / adj.cummax() - 1).loc[keep.index] * 100
    good = [r for r in rows if not r["jump"]]
    ylds = [r for r in good if r["yield"] is not None]
    points = []
    if len(good) > 1:
        deep = min(good, key=lambda r: r["mdd"])
        points.append(f"{_nm(good[0])} 這段期間總報酬最高（{good[0]['total']:+.1f}%）；中途跌最深的是 {_nm(deep)}，從高點最多跌了 {abs(deep['mdd']):.1f}%。")
    if len(ylds) > 1:
        top = max(ylds, key=lambda r: r["yield"])
        rank = good.index(top) + 1
        if top["yield"] > 0:
            points.append(f"殖利率最高的是 {_nm(top)}（{top['yield']:.1f}%），但總報酬排第 {rank}（共 {len(good)} 檔）。" if rank > 1 else
                          f"{_nm(top)} 這次殖利率（{top['yield']:.1f}%）和總報酬都最高，但兩者通常不是同一回事。")
    if len(good) > 1:
        calm, hard = min(good, key=lambda r: r["ulcer"]), max(good, key=lambda r: r["ulcer"])
        if hard["ulcer"] > calm["ulcer"] * 1.1:
            points.append(f"過程最不難熬的是 {_nm(calm)}（胃痛指數 {calm['ulcer']:.1f}），最難熬的是 {_nm(hard)}（{hard['ulcer']:.1f}），"
                          f"它最久有 {_long(hard['under_days'])}沒回到前一個高點{'，而且現在還沒回去' if hard['under_open'] else ''}。")
    cur = sorted({_cur(s) for s in px})
    ov = overlap(px, good, min(pd.Timestamp(want), pd.Timestamp(today - dt.timedelta(days=365))), get)
    return five._clean({"symbol": ",".join(symbols), "q": {"s": ",".join(symbols), "n": rng}, "range": rng, "range_name": RANGES[rng],  # noqa: SLF001
                        "from": str(adj.index[0].date()), "as_of": str(adj.index[-1].date()), "days": len(adj), "rows": rows, "points": points, "overlap": ov, "missing": missing,
                        "limit": [{"symbol": s, "listed": str(px[s].index[0].date())} for s in limit], "currencies": cur, "t": [str(x.date()) for x in keep.index],
                        "ret": {s: [round((v / adj[s].iloc[0] - 1) * 100, 2) for v in keep[s]] for s in px}, "dd": {s: [round(v, 2) for v in dd[s]] for s in px}})


def _cur(s: str) -> str:
    from . import dca
    return dca.currency_of(s)


def _nm(r: dict) -> str:
    return f"{r['symbol'].split('.')[0]}" + (f" {r['name']}" if r["name"] else "")


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「ETF 比較」：總報酬是假設配息全部再買回去的結果，只看股價是不算配息的漲跌，殖利率是近 12 個月配息除以現在股價，"
    "最大跌幅是中途從高點跌到低點最多跌多少，胃痛指數把跌多深和跌多久一起算（越低越好抱，和賺多少無關）。請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以說哪一檔比較好、比較適合誰，不可以預測。\n"
    "3. 不要編造漲跌的原因，資料裡沒有。\n4. 殖利率高不等於賺得多，要講清楚。\n5. 標明資料可能有問題的那檔不要拿來說。\n6. 同步程度接近 1 代表幾乎一起漲跌，買兩檔等於買一檔；有沒有撞籃照給的寫，不可以改。\n"
    '只輸出 JSON：{"summary":"2～3 句，這幾檔整體怎麼樣","yield":"1～2 句，殖利率和總報酬為什麼不一樣，用這裡的例子","drop":"1～2 句，用胃痛指數和沒回到前高的時間，說抱著的感覺","basket":"1～2 句，這幾檔放在一起有沒有分散到","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"比較期間 {r['from']} 到 {r['as_of']}（{r['range_name']}，大家從同一天開始算）"]
    for x in r["rows"]:
        L.append(f"{_nm(x)}：總報酬 {x['total']:+.1f}%、只看股價 {x['price']:+.1f}%、殖利率 " + ("查不到" if x["yield"] is None else f"{x['yield']:.1f}%（{x['freq']}）")
                 + f"、中途最大跌幅 {abs(x['mdd']):.1f}%、現在離這段高點 {abs(x['now_dd']):.1f}%、胃痛指數 {x['ulcer']:.1f}、最久 {_long(x['under_days'])}沒回到前高" + (f"。注意：{x['note']}" if x["note"] else ""))
    if r.get("overlap"):
        L.append("撞籃檢查：" + r["overlap"]["text"])
        L += [f"{p['an']} 和 {p['bn']}：同步程度 {p['corr']:.2f}，{p['text']}" for p in r["overlap"]["pairs"][:6]]
    return "\n".join([*L, *r["points"]])


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ["summary", "yield", "drop", "basket", "remind"], "1 12"), "key": key(r), "as_of": r["as_of"]}
