"""市場天氣：現在是趨勢、盤整，還是混亂？以及「一個策略在哪種天氣賺、在哪種天氣賠」。

只用當天收盤以前的資料分類，不回頭改：
- 混亂：近 20 天的震盪，比過去三年裡 85% 的日子都大（降到 75% 以下才算結束）。
- 趨勢：近 60 天走的距離，超過同樣震盪下隨便亂晃通常會走的距離（1 個標準差）。分往上、往下。
- 其他是盤整。新的天氣要連續 3 天才換，免得天天跳來跳去。
"""
from __future__ import annotations

import datetime as dt

import numpy as np
import pandas as pd

from . import five, market, pattern

MARKETS = {"tw": ("0050.TW", "台股", "0050"), "us": ("SPY", "美股", "S&P 500 ETF（SPY）"), "crypto": ("BTC-USD", "加密貨幣", "比特幣")}
UP, DOWN, FLAT, WILD = "up", "down", "flat", "wild"
STATES = {UP: ("趨勢往上", "一路往上走，而且走得比平常亂晃遠。"), DOWN: ("趨勢往下", "一路往下走，而且走得比平常亂晃遠。"),
          FLAT: ("盤整", "上上下下，最後沒走多遠。"), WILD: ("混亂", "每天漲跌的幅度比過去三年多數時候都大，方向也容易突然變。")}
VOL, TREND, LOOK, ENTER, LEAVE, HOLD = 20, 60, 756, .85, .75, 3
FWD = 20
COST = .002                 # 停手／回來各一次的成本（單邊，含手續費、稅、滑價的概估）
SURE = .05 / 4              # 一次比四種天氣，門檻跟著變嚴
STOP = (WILD, DOWN)         # 固定規則：這兩種天氣停手。不從結果裡挑，免得湊答案


def measure(c: pd.Series) -> pd.DataFrame:
    r = np.log(c / c.shift(1))
    vol = r.rolling(VOL).std()
    # 今天的震盪在過去三年（含今天）排第幾
    rank = vol.rolling(LOOK, min_periods=252).rank(pct=True)
    move = np.log(c / c.shift(TREND)) / (r.rolling(TREND).std() * np.sqrt(TREND))
    return pd.DataFrame({"c": c, "vol": vol, "rank": rank, "move": move.replace([np.inf, -np.inf], np.nan)})


def classify(c: pd.Series) -> pd.Series:
    """每一天收盤後看到的天氣（資料不夠的日子是 None）。"""
    x = measure(c)
    out, now, wild, cand, k = [], None, False, None, 0
    for rank, move in zip(x["rank"].to_numpy(), x["move"].to_numpy()):
        if rank != rank or move != move:
            out.append(None)
            continue
        wild = rank >= (LEAVE if wild else ENTER)
        raw = WILD if wild else UP if move >= 1 else DOWN if move <= -1 else FLAT
        if now is None:
            now = raw
        elif raw == now:
            cand, k = None, 0
        else:
            k = k + 1 if raw == cand else 1
            cand = raw
            if k >= HOLD:
                now, cand, k = raw, None, 0
        out.append(now)
    return pd.Series(out, index=c.index, dtype=object)


def _spells(s: pd.Series) -> list[tuple[str, int]]:
    g = (s != s.shift()).cumsum()
    return [(v.iloc[0], len(v)) for _, v in s.groupby(g)]


def _shift_p(x: np.ndarray, m: np.ndarray) -> float:
    """這種天氣的平均和全部平均的差距，把天氣整段平移到別的日期有多常也做得到。"""
    n = len(x)
    null = np.fft.irfft(np.conj(np.fft.rfft(m.astype(float))) * np.fft.rfft(x), n)[1:] / m.sum()
    return float((1 + (np.abs(null - x.mean()) >= abs(x[m].mean() - x.mean()) - 1e-15).sum()) / n)


def _stop_test(r: np.ndarray, state: np.ndarray, lag: int, cost: float) -> dict:
    """壞天氣停手、好天氣回來，和一直抱著比。state 是當天收盤看到的；lag＝隔幾天才生效。"""
    on = ~np.isin(state, STOP)
    pos = np.r_[np.ones(lag, bool), on[:-lag]].astype(float)

    def play(p):
        chg = np.abs(np.diff(p, prepend=1.0))
        return p * r - chg * cost, int(chg.sum())
    mine, n = play(pos)

    def sharpe(v):
        return float(v.mean() / v.std() * np.sqrt(252)) if v.std() > 0 else 0.0

    def end(v):
        e = np.cumprod(1 + v)
        return float(e[-1] * 100), float((e / np.maximum.accumulate(np.r_[1.0, e])[1:] - 1).min() * 100)
    s0 = sharpe(mine)
    step = max(1, len(r) // 500)
    null = [sharpe(play(np.roll(pos, k))[0]) for k in range(FWD, len(r) - FWD, step)]
    p = (1 + sum(v >= s0 for v in null)) / (1 + len(null))
    (e1, d1), (e0, d0) = end(mine), end(r)
    return {"hold": e0, "stop": e1, "hold_dd": d0, "stop_dd": d1, "switches": n, "off": float(1 - pos.mean()), "p": float(p)}


def _stop_text(t: dict, who: str, since: str) -> str:
    a = (f"{since}到現在，{who}放 100 元變成 {t['hold']:,.0f} 元，最慘跌 {abs(t['hold_dd']):.0f}%；遇到「混亂」或「趨勢往下」就停手，"
         f"變成 {t['stop']:,.0f} 元，最慘跌 {abs(t['stop_dd']):.0f}%，進出 {t['switches']} 次（已扣成本）。")
    if t["p"] < .05:
        return a + "停手的時機比隨便挑日子停手好，不太像碰巧，但過去有效不保證以後有效。"
    if abs(t["stop_dd"]) < abs(t["hold_dd"]) - 3:
        return a + "跌得比較少，主要是因為有一段時間沒有投入；隨便挑日子停手也常做得到差不多的成績，看不出天氣真的有幫助。"
    return a + "和隨便挑日子停手看不出差別，也就是說，看天氣停手沒有真的幫上忙。"


# ------------------------------------------------------------------ 市場天氣頁
def read(m: str) -> dict:
    m = m if m in MARKETS else "tw"
    return dict(market.cached(f"weather:{m}:{dt.date.today()}", 1800, lambda: _read(m)))


def _read(m: str) -> dict:
    sym, mname, name = MARKETS[m]
    c = pattern._close(sym, "max")  # noqa: SLF001
    c = c[c.index >= f"{dt.date.today().year - 20}-01-01"]
    x, s = measure(c), classify(c)
    ok = s.notna()
    if ok.sum() < 500:
        raise ValueError(f"{name} 的歷史不到三年，還不能判斷")
    x, s = x[ok], s[ok]
    now, sp = s.iloc[-1], _spells(s)
    v, st = x["c"].to_numpy(), s.to_numpy()
    fwd = (v[FWD:] / v[:-FWD] - 1) * 100
    rows = []
    for k, (n, what) in STATES.items():
        mask = st[:-FWD] == k
        lens = [b for a, b in sp if a == k]
        row = {"key": k, "name": n, "what": what, "share": float((st == k).mean()), "times": len(lens), "typical": float(np.median(lens)) if lens else None}
        if mask.sum():
            z = five._stats(fwd, mask)  # noqa: SLF001
            row |= {"n": z["episodes"], "mean": z["mean"], "up": z["up_rate"], "worst": z["p10"],
                    "note": "次數太少" if z["episodes"] < 10 else (f"之後比平常{'好' if z['mean'] > z['base_mean'] else '差'}" if z["p"] < SURE else "看不出差別")}
        else:
            row |= {"n": 0, "mean": None, "up": None, "worst": None, "note": "沒有出現過"}
        rows.append(row)
    last, r = x.iloc[-1], np.r_[0.0, v[1:] / v[:-1] - 1]
    stop = _stop_test(r, st, 2, COST)                                   # 今天收盤看到，明天收盤才換手，後天的漲跌才算
    sig = [q["name"] for q in rows if q["note"].startswith("之後")]
    since = str(s.index[0].date())
    move, rank = float(last["move"]), float(last["rank"])
    why = (f"近 20 天的震盪比過去三年 {rank * 100:.0f}% 的日子大" if rank < .995 else "近 20 天的震盪是過去三年最大的一段")
    why += f"；近 60 天{'漲' if move >= 0 else '跌'}了 {abs(c.iloc[-1] / c.iloc[-1 - TREND] - 1) * 100:.1f}%，是一般亂晃距離的 {abs(move):.1f} 倍（超過 1 倍才算趨勢）。"
    k3 = x.index >= x.index[-1] - pd.Timedelta(days=1100)
    ann = 365 if m == "crypto" else 252
    return five._clean({"symbol": sym, "q": {"s": m}, "market": m, "title": f"{mname}現在的天氣", "name": name, "as_of": str(x.index[-1].date()), "since": since,  # noqa: SLF001
                        "state": now, "label": STATES[now][0], "what": STATES[now][1], "days": sp[-1][1], "why": why,
                        "vol": float(last["vol"] * np.sqrt(ann) * 100), "rank": rank, "move": move, "rows": rows,
                        "base": {"mean": float(fwd.mean()), "up": float((fwd > 0).mean())},
                        "record_text": (f"過去只有「{'、'.join(sig)}」之後和平常不一樣，其他看不出差別。" if sig else "四種天氣之後的漲跌都和平常看不出差別。天氣說的是現在，不是預報。"),
                        "stop": stop, "stop_text": _stop_text(stop, name, since[:4] + " 年"),
                        "series": [{"t": str(d.date()), "v": round(float(a), 4), "s": b} for d, a, b in zip(x.index[k3], x["c"][k3], s[k3])]})


AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「市場天氣」：把市場分成趨勢往上、趨勢往下、盤整、混亂四種，看現在是哪一種。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 現在是哪一種照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測。\n"
    "4. 天氣說的是現在，不是預報。歷史說看不出差別，就要照實說。\n5. 不要編造原因。\n"
    '只輸出 JSON：{"summary":"2～3 句，現在是什麼天氣、怎麼看出來的","past":"1～2 句，以前這種天氣之後怎樣","stop":"1～2 句，壞天氣停手有沒有用","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"市場：{r['title'][:-5]}，用 {r['name']} 判斷，資料到 {r['as_of']}", f"現在：{r['label']}（{r['what']}）已經 {r['days']} 個交易日", f"怎麼看出來：{r['why']}",
         f"平常：之後 {FWD} 個交易日平均 {r['base']['mean']:+.1f}%，{r['base']['up'] * 100:.0f}% 的時候上漲"]
    for x in r["rows"]:
        if x["mean"] is not None:
            L.append(f"{x['name']}：占 {x['share'] * 100:.0f}% 的日子，之後 {FWD} 個交易日平均 {x['mean']:+.1f}%，{x['up'] * 100:.0f}% 的時候上漲，{x['note']}")
    return "\n".join([*L, "以前準不準：" + r["record_text"], "壞天氣停手：" + r["stop_text"]])


_card = pattern._Card(read, facts, AI_SYSTEM, ["summary", "past", "stop", "remind"])  # noqa: SLF001
key = _card.key


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ["summary", "past", "stop", "remind"], "1 3 4 20 60"), "key": key(r), "as_of": r["as_of"]}


# ------------------------------------------------------------------ 策略怕什麼天氣
def of_strategy(eq: pd.Series, bench: pd.Series | None, index: pd.Series | None) -> dict | None:
    """eq＝策略淨值（從 1 開始）；bench＝同期比較基準；index＝0050 的完整歷史（判斷天氣用）。
    每一天的賺賠，算在「前一天收盤看到的天氣」上。"""
    if index is None or len(eq) < 250:
        return None
    st = classify(index.dropna()).shift(1).reindex(eq.index)
    r = eq / eq.shift(1).fillna(1.0) - 1
    b = bench.reindex(eq.index).ffill().pct_change().fillna(0) if bench is not None else None
    ok = st.notna()
    if ok.sum() < 250:
        return None
    s, rv = st[ok], r[ok].to_numpy()
    bv = b[ok].to_numpy() if b is not None else None
    sp, rows = _spells(s), []
    for k, (n, _) in STATES.items():
        m = (s == k).to_numpy()
        row = {"key": k, "name": n, "days": int(m.sum()), "share": float(m.mean()), "times": sum(a == k for a, _ in sp), "ret": None, "bench": None, "p": None}
        if m.sum():
            row |= {"ret": float(rv[m].mean() * FWD * 100), "bench": float(bv[m].mean() * FWD * 100) if bv is not None else None}
        few = m.sum() < 60 or row["times"] < 5
        if not few:
            row["p"] = _shift_p(rv, m)
        row["note"] = ("天數太少，不能當參考" if few else ("平均賺" if row["ret"] > 0 else "平均賠") + ("，和其他天氣明顯不同" if row["p"] < SURE else "，和其他天氣看不出差別"))
        rows.append(row)
    use = [x for x in rows if x["p"] is not None]
    if not use:
        return None
    bad = min(use, key=lambda x: x["ret"])
    good = max(use, key=lambda x: x["ret"])
    text = f"「{good['name']}」時表現最好，每 20 個交易日平均 {good['ret']:+.1f}%；" + (
        f"最怕「{bad['name']}」，平均 {bad['ret']:+.1f}%。" if bad["ret"] < 0 else f"最弱的是「{bad['name']}」，平均也有 {bad['ret']:+.1f}%。")
    if bad["p"] >= SURE and good["p"] >= SURE:
        text += "不過各種天氣的差距可能只是碰巧。"
    elif bad["bench"] is not None and bad["ret"] < 0 and bad["bench"] < 0:
        text += f"同一段時間 0050 也是 {bad['bench']:+.1f}%，所以不全是策略的問題。" if bad["bench"] <= bad["ret"] else f"同一段時間 0050 是 {bad['bench']:+.1f}%，策略賠得更多。"
    warn = f"怕「{bad['name']}」：遇到這種天氣，每 20 個交易日平均 {bad['ret']:+.1f}%" if bad["ret"] < 0 and bad["p"] < SURE else None
    # 天氣已經是前一天的，淨值換手再晚一天
    stop = _stop_test(rv, s.shift(-1).fillna(s.iloc[-1]).to_numpy(), 2, .004)
    now = classify(index.dropna()).iloc[-1]
    return five._clean({"rows": rows, "text": text, "warn": warn, "since": str(s.index[0].date()), "stop": stop,  # noqa: SLF001
                        "stop_text": _stop_text(stop, "這個策略", str(s.index[0].year) + " 年"), "now": now, "now_label": STATES[now][0]})
