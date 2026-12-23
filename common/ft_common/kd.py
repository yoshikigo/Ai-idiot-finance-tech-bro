"""K 值（KD 指標，9,3,3）落在哪一區、以前在各區之後怎樣，以及「等 K 值掉下來再買」有沒有比較好。規則計算，不靠 AI。"""
from __future__ import annotations

import hashlib

import numpy as np

from . import five, toolkit

ZONES = [  # 下限、上限、名稱、說明
    (0, 20, "低檔區", "收盤價靠近最近 9 天的最低點，這幾天跌得兇。俗稱「超賣」，但弱勢時可以一直待在這裡。"),
    (20, 40, "偏低區", "收盤價在最近 9 天的下半部，短線偏弱。"),
    (40, 60, "中間區", "收盤價在最近 9 天的中間，短線看不出偏強還是偏弱。"),
    (60, 80, "偏高區", "收盤價在最近 9 天的上半部，短線偏強。"),
    (80, 101, "高檔區", "收盤價靠近最近 9 天的最高點，這幾天漲得急。俗稱「超買」，但強勢時可以一直待在這裡。"),
]
WHAT = {
    "zone": "K 值把現在的收盤價，放在最近 9 天最高和最低價之間打分數，0 是最低、100 是最高，再平滑一下。它只比「最近 9 天」，不是說股價貴或便宜。",
    "cross": "D 值是 K 值再平均一次，走得比較慢。K 往上穿過 D 叫黃金交叉，往下穿過叫死亡交叉。",
    "stay": "K 值連續待在同一區幾天。在 80 以上或 20 以下待很久叫「鈍化」，這時「太高該跌、太低該漲」的想法常常失效。",
    "wait40": "拿過去每一天當作「本來要買的日子」，比較當天就買，和等 K 值低於 40 才買，最後同樣的錢差多少。",
    "wait20": "同樣的比法，改成等 K 值低於 20 才買。",
}


def zone(k: float) -> int:
    return next(i for i, z in enumerate(ZONES) if k < z[1])


def wait_test(c: np.ndarray, k: np.ndarray, years: np.ndarray, thr: float) -> dict:
    """每一天都當作一次「本來要買的日子」。等到最後都沒等到的，算到最後一天（錢一直閒著，這也是等待的代價）。"""
    n = len(c)
    nxt = np.full(n, n - 1)
    hit = -1
    for i in range(n - 1, -1, -1):
        if k[i] < thr:
            hit = i
        nxt[i] = hit if hit >= 0 else n - 1
    gain = (c / c[nxt] - 1) * 100                                 # 等待讓同樣的錢多（少）買到幾 %
    days = nxt - np.arange(n)
    w = days > 0
    ys = [float(gain[years == y].mean()) for y in np.unique(years) if (years == y).sum() >= 60]
    mean = float(gain.mean())
    good = sum(v > 0 for v in ys)
    out = {"thr": thr, "gain": mean, "cheaper": float((gain[w] > 0).mean()) if w.any() else None, "days": float(days[w].mean()) if w.any() else 0.0,
           "max_days": int(days.max()), "worst": float(np.percentile(gain, 5)), "years": len(ys), "good_years": good}
    out["verdict"] = "better" if mean > 0.3 and good >= 0.7 * len(ys) else "worse" if mean < -0.3 and good <= 0.5 * len(ys) else "same"
    return out


def _wait_text(t: dict) -> str:
    if t["cheaper"] is None:
        return "過去幾乎都在這個值以下，沒有差別。"
    head = (f"要等的話平均等 {t['days']:.0f} 個交易日（最久 {t['max_days']} 天），其中 {t['cheaper'] * 100:.0f}% 等到比較便宜的價格；"
            f"但全部平均下來，同樣的錢{'多' if t['gain'] >= 0 else '少'}買到 {abs(t['gain']):.1f}%，{t['years']} 個年度裡有 {t['good_years']} 年等比較划算。")
    return head + {"better": "這檔過去等待有一點好處，但不保證以後也是。", "worse": "這檔過去等待反而吃虧，因為等的時候股價常常先漲上去。",
                   "same": "等或不等差不多。"}[t["verdict"]]


def read(sym: str) -> dict:
    df = toolkit._hist(sym, "10y")  # noqa: SLF001
    if len(df) < 61:
        raise ValueError(f"{sym} 的歷史不到 61 個交易日，K 值還不穩定")
    ks, ds = toolkit._kd(df)  # noqa: SLF001
    k, d, c = ks.to_numpy(float), ds.to_numpy(float), df["Close"].to_numpy(float)
    z = np.array([zone(v) for v in k])
    cur, K, D = int(z[-1]), float(k[-1]), float(d[-1])
    ch = np.flatnonzero(z != cur)
    run = len(z) - 1 - int(ch[-1]) if len(ch) else len(z)
    ends = np.flatnonzero(np.diff(z) != 0)
    lens = np.diff(np.r_[-1, ends])                                # 每一段連續待了幾天（不含現在這段）
    usual = lens[z[ends] == cur]
    lo, hi, name, text = ZONES[cur]
    items = [{"key": "zone", "name": "現在在哪", "value": f"K {K:.1f}", "text": text}]
    s = np.sign(k - d)
    x = np.flatnonzero(s[1:] * s[:-1] < 0) + 1
    ago = len(k) - 1 - int(x[-1]) if len(x) else None
    t = "K 值在 D 值上面，短線力道偏強" if K > D else "K 值在 D 值下面，短線力道偏弱" if K < D else "K 值和 D 值一樣"
    items.append({"key": "cross", "name": "K 和 D", "value": f"D {D:.1f}",
                  "text": t + (f"；{'今天' if ago == 0 else f'{ago} 個交易日前'}{'黃金' if s[x[-1]] > 0 else '死亡'}交叉。" if ago is not None and ago <= 5 else "。")})
    items.append({"key": "stay", "name": "待了多久", "value": f"{run} 天",
                  "text": (f"已經在{name}連續 {run} 天，這叫鈍化，先別急著猜它會反轉。" if cur in (0, 4) and run >= 3 else f"在{name}連續 {run} 天。")
                  + (f"過去每次平均待 {usual.mean():.0f} 天，最久 {usual.max()} 天。" if len(usual) else "")})
    # 以前在各區，之後 20 個交易日
    H, warm = five.HORIZON, 60
    pos, rows, waits, base = np.arange(warm, len(c) - H), [], [], None
    if len(pos) >= 252:
        fwd = (c[pos + H] / c[pos] - 1) * 100
        base = {"up_rate": float((fwd > 0).mean()), "median": float(np.median(fwd))}
        for i, (a, b, nm, _) in enumerate(ZONES):
            m = z[pos] == i
            row = {"name": nm, "lo": a, "hi": min(b, 100), "now": i == cur, "days": int(m.sum())}
            if m.any() and not m.all():
                st = five._stats(fwd, m)  # noqa: SLF001
                # 一次比 5 區，門檻要更嚴（0.05／5），不然很容易有一區碰巧「有差」
                row |= {q: st[q] for q in ("episodes", "up_rate", "median", "p")}
                row["note"] = "次數太少" if st["episodes"] < five.MIN_EPISODES else "可能只是碰巧" if st["p"] >= 0.01 else \
                    "比平常好" if st["mean"] > st["base_mean"] else "比平常差"
            rows.append(row)
        yr = df.index.year.to_numpy()[warm:]
        for thr in (40, 20):
            w = wait_test(c[warm:], k[warm:], yr, thr)
            w["text"] = _wait_text(w)
            waits.append(w)
            items.append({"key": f"wait{thr}", "name": f"等 K < {thr} 再買", "value": f"{w['gain']:+.1f}%", "text": w["text"]})
    for i in items:
        i["what"] = WHAT[i["key"]]
    return five._clean({"symbol": sym, "as_of": str(df.index[-1].date()), "close": float(c[-1]), "k": K, "d": D, "zone": cur, "label": name,  # noqa: SLF001
                        "zones": [{"lo": a, "hi": min(b, 100), "name": nm} for a, b, nm, _ in ZONES], "items": items, "history": rows, "base": base,
                        "since": str(df.index[warm].date()), "horizon": H, "waits": waits})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "zone", "cross", "stay", "wait40", "wait20", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂 K 值（KD 指標的 K：最近 9 天裡，收盤價靠近最高還是最低）。使用者會給你一檔標的「已經算好」的結果。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋這些現象在說什麼，可以用生活化的比喻；出現專有名詞要馬上解釋。\n"
    "規則：\n1. 結論照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測漲跌或目標價。\n"
    "4. K 值高不等於貴、K 值低不等於便宜，要講清楚它只看最近 9 天。\n5. 「等 K 值掉下來再買」的實測結果要老實講，不管是有幫助、吃虧還是差不多。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","zone":"1～2 句","cross":"1～2 句","stay":"1～2 句","wait40":"1～2 句","wait20":"1～2 句",'
    '"remind":"1 句，新手最容易誤會什麼"}，資料沒有給的項目就不要寫')


def facts(r: dict) -> str:
    L = [f"標的：{r['symbol']}，日期 {r['as_of']}，收盤 {five._p(r['close'])}", f"K 值 {r['k']:.1f}，在{r['label']}；D 值 {r['d']:.1f}"]  # noqa: SLF001
    L += [f"{i['key']}｜{i['name']}｜{i['value']}｜{i['text']}｜這是什麼：{i['what']}" for i in r["items"]]
    if r["base"]:
        L.append(f"以前在各區之後 {r['horizon']} 個交易日（平常上漲比例 {r['base']['up_rate'] * 100:.0f}%，漲跌中位數 {r['base']['median']:+.1f}%）：")
        L += [f"{h['name']}（{h['lo']}～{h['hi']}）：上漲比例 {h['up_rate'] * 100:.0f}%，中位數 {h['median']:+.1f}%，{h['note']}" for h in r["history"] if "note" in h]
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    have = {i["key"] for i in r["items"]} | {"summary", "remind"}
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), [q for q in KEYS if q in have]), "key": key(r), "as_of": r["as_of"]}
