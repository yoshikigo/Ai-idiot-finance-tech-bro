"""開倉線與停損線：用固定規則（突破一段時間的最高點）算出兩個價位，並檢查這種做法以前在這檔有沒有用。

開倉線＝最近 N 天的最高點，收盤站上去才算突破。停損線＝同一段最低點，再往下半個「平常一天的震盪」。
使用者自己填的金額和改過的價位只留在瀏覽器，不會送到這裡。不靠 AI 計算。
"""
from __future__ import annotations

import datetime as dt
import hashlib

import numpy as np
import pandas as pd

from . import dca, five, market, twmarket
from .timing import costs
from .vprofile import _p

NS = (20, 60, 120)
HOLD, BACK, SIMS, MIN = 60, 10, 500, 12      # 最多抱 60 個交易日；10 天內跌回開倉線下面算假突破；至少 12 次才下結論


def levels(df: pd.DataFrame, n: int) -> tuple[np.ndarray, np.ndarray]:
    """每一天，只用「前一天以前」n 天算出來的（開倉線, 停損線）。"""
    h, lo, c = df["High"], df["Low"], df["Close"]
    tr = pd.concat([h - lo, (h - c.shift()).abs(), (lo - c.shift()).abs()], axis=1).max(axis=1)
    return h.rolling(n).max().shift(1).to_numpy(), (lo.rolling(n).min() - .5 * tr.rolling(14).mean()).shift(1).to_numpy()


def outcome(o, h, lo, c, t: int, stop: float) -> tuple[float, bool, int]:
    """第 t 天開盤買，碰到停損就賣（跳空開在下面就用開盤價），不然抱滿 HOLD 天 → (報酬, 有沒有停損, 出場那天)。"""
    e = min(t + HOLD, len(c)) - 1
    hit = np.flatnonzero(lo[t:e + 1] <= stop)
    if len(hit):
        j = t + int(hit[0])
        return min(o[j], stop) / o[t] - 1, True, j
    return c[e] / o[t] - 1, False, e


def trades(df: pd.DataFrame, n: int) -> list[dict]:
    """收盤第一次站上開倉線，隔天開盤買；出場以前不重複進場。只算已經有結果的。"""
    o, h, lo, c = (df[k].to_numpy(float) for k in ("Open", "High", "Low", "Close"))
    up, dn = levels(df, n)
    out, i = [], n + 15
    while i < len(c) - 1:
        if c[i] > up[i] and dn[i] < o[i + 1]:
            t = i + 1
            r, hit, j = outcome(o, h, lo, c, t, dn[i])
            if not hit and t + HOLD > len(c):
                out.append({"i": i, "t": t, "open": True, "r": r, "entry": up[i], "stop": dn[i]})
                break
            fake = bool((c[t:t + BACK] < up[i]).any())
            out.append({"i": i, "t": t, "open": False, "r": r, "hit": hit, "fake": fake, "pct": dn[i] / o[t] - 1, "end": j, "entry": up[i], "stop": dn[i]})
            i = j
        i += 1
    return out


def record(df: pd.DataFrame, tr: list[dict], fee: float, seed: int) -> dict | None:
    d = [x for x in tr if not x["open"]]
    if len(d) < MIN:
        return None
    o, h, lo, c = (df[k].to_numpy(float) for k in ("Open", "High", "Low", "Close"))
    r = np.array([x["r"] for x in d]) - fee
    rng, pct = np.random.default_rng(seed), np.array([x["pct"] for x in d])
    a, b = d[0]["t"], len(c) - HOLD
    sim = np.array([np.mean([outcome(o, h, lo, c, int(t), o[t] * (1 + q))[0] for t, q in zip(rng.integers(a, b, len(d)), rng.permutation(pct), strict=True)]) for _ in range(SIMS)]) - fee
    p = float((1 + (sim >= r.mean()).sum()) / (SIMS + 1))
    good = p <= .05 and r.mean() > 0
    win, loss = r[r > 0], r[r <= 0]
    return {"n": len(d), "since": str(df.index[d[0]["t"]].date()), "win": float((r > 0).mean()) * 100, "mean": float(r.mean()) * 100, "usual": float(sim.mean()) * 100, "p": p, "ok": bool(good),
            "hit": float(np.mean([x["hit"] for x in d])) * 100, "fake": float(np.mean([x["fake"] for x in d])) * 100, "avg_win": float(win.mean()) * 100 if len(win) else None, "avg_loss": float(loss.mean()) * 100 if len(loss) else None, "worst": float(r.min()) * 100,
            "text": ("過去在這檔，等突破才買比隨便挑一天買好，但不保證以後也是。" if good else "過去在這檔，等突破才買，看不出來比隨便挑一天買好。") + f"平均一次 {r.mean() * 100:+.1f}%，隨便挑一天是 {sim.mean() * 100:+.1f}%。"}


def read(sym: str, n: str | int = 20) -> dict:
    try:
        k = int(n)
    except ValueError:
        k = 0
    if k not in NS:
        raise ValueError("天數只能是 20、60 或 120")
    if sym.startswith("FUND:") or sym.endswith("=X"):
        raise ValueError("這裡只能看股票、ETF、指數和加密貨幣")
    return dict(market.cached(f"boxline:{sym}:{k}", 600, lambda: _read(sym, k)))


def _rate(sym: str) -> tuple[str, float | None]:
    cur = dca.currency_of(sym)
    if cur == "TWD":
        return cur, 1.0
    try:
        return cur, float(dca.twd_rate(cur, dt.date.today() - dt.timedelta(days=30)).dropna().iloc[-1])
    except Exception:  # noqa: BLE001 — 沒有匯率只是不能換算台幣
        return cur, None


def _read(sym: str, n: int) -> dict:
    df = market.history(sym, "10y", "1d")
    if df is None or len(df) < n + 60:
        raise ValueError("歷史太短，算不出來")
    df = df[["Open", "High", "Low", "Close"]].astype(float).dropna()
    df.index = pd.DatetimeIndex(df.index).tz_localize(None).normalize()
    df = df[(df > 0).all(axis=1) & ~df.index.duplicated(keep="last")]
    up, dn = levels(df, n)
    c = float(df["Close"].iloc[-1])
    broke = bool(c > up[-1])                                           # 今天剛站上：用突破前的那一段
    if broke:
        entry, stop = float(up[-1]), float(dn[-1])
    else:                                                              # 還在區間裡：連今天一起算，明天要看的就是這兩條
        z = pd.concat([df, df.iloc[-1:].set_axis([df.index[-1] + pd.Timedelta(days=1)])])
        a, b = levels(z, n)
        entry, stop = float(a[-1]), float(b[-1])
    if not 0 < stop < entry:
        raise ValueError("這檔的波動太大，算不出合理的停損線")
    risk, gap = (1 - stop / entry) * 100, (entry / c - 1) * 100
    tr = trades(df, n)
    cb, cs, cost_text = costs(sym)
    rec = record(df, tr, cb + cs, int(hashlib.sha1(f"{sym}{n}".encode()).hexdigest()[:8], 16))
    last = None
    if tr:
        x = tr[-1]
        last = {"day": str(df.index[x["i"]].date()), "entry": x["entry"], "stop": x["stop"], "open": x["open"], "r": x["r"] * 100, "hit": bool(x.get("hit")), "end": None if x["open"] else str(df.index[x["end"]].date())}
    low = c < stop
    state = "broke" if broke else "inside"
    text = (f"最新收盤 {_p(c)}，剛站上最近 {n} 天的最高點 {_p(entry)}。" if broke else f"最新收盤 {_p(c)}，還沒突破。要收盤站上 {_p(entry)} 才算，還差 {gap:.1f}%。")
    text += f"停損線在 {_p(stop)}，照這兩條線做，錯了大約賠 {risk:.1f}%。"
    items = [{"key": "entry", "name": "開倉線", "value": _p(entry), "text": f"最近 {n} 天的最高點。收盤站上去，才算突破。", "what": "這套方法認為，漲過前面一段時間的最高點，代表買的人變強了。要看收盤價，盤中碰一下不算。", "pitfall": "站上去不代表一定會繼續漲，很常漲一下又跌回來，叫假突破。"},
             {"key": "stop", "name": "停損線", "value": _p(stop), "text": f"最近 {n} 天的最低點，再低一點點。跌到這裡就認錯賣掉。", "what": "先決定錯了要在哪裡離開，才不會越賠越多、越捨不得賣。多留的那一點，是這檔平常一天震盪的一半，避免剛好碰到就被洗出去。", "pitfall": "遇到突然跳空大跌，實際賣到的價格會更低，賠得比算的多。"},
             {"key": "risk", "name": "兩條線的距離", "value": f"{risk:.1f}%", "text": f"買在開倉線、賣在停損線，每一元賠 {risk:.1f}%（還沒算手續費和稅）。", "what": "距離越大，同樣的錢錯一次就賠越多，所以能買的金額要越少。", "pitfall": "不要為了買多一點，就把停損線拉近。拉太近，平常的起伏就會碰到。"}]
    cur, rate = _rate(sym)
    return five._clean({"symbol": sym, "name": twmarket.zh_name(sym) if twmarket.is_tw(sym) else None, "q": {"s": sym, "n": str(n)}, "n": n, "as_of": str(df.index[-1].date()), "close": c, "entry": entry, "stop": stop, "risk": risk, "gap": gap,  # noqa: SLF001
                        "state": state, "label": "剛突破" if broke else "還沒突破", "low": low, "text": text, "items": items, "last": last, "record": rec, "trades": len(tr), "hold": HOLD, "back": BACK, "cost": cost_text, "fee": (cb + cs) * 100,
                        "currency": cur, "rate": rate, "unit": 1e-6 if "-USD" in sym or "-TWD" in sym else 1, "index": sym.startswith("^")})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "entry", "stop", "risk", "record", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「開倉線與停損線」：用固定規則算出突破的價位，和錯了要離開的價位。使用者會給你「已經算好」的結果。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以預測漲跌或目標價，也不可以說現在是好時機。\n3. 開倉線只是這套規則的條件，不可以說站上去就會漲。\n"
    "4. 歷史檢查的結論照給的寫，看不出比較好就說看不出來。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","entry":"1～2 句","stop":"1～2 句","risk":"1～2 句","record":"1～2 句，以前這樣做有沒有比較好","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"標的：{r['symbol']} {r['name'] or ''}，資料到 {r['as_of']}。{r['text']}"]
    L += [f"{i['key']}｜{i['name']}｜{i['value']}｜{i['text']}｜這是什麼：{i['what']}" for i in r["items"]]
    h = r["record"]
    L.append(f"record｜歷史檢查：{h['since']} 以來突破 {h['n']} 次，{h['text']}其中 {h['hit']:.0f}% 碰到停損，{h['fake']:.0f}% 在 {r['back']} 天內跌回開倉線下面，賺錢的比例 {h['win']:.0f}%，最慘一次 {h['worst']:+.1f}%" if h else "record｜歷史檢查：突破的次數太少，還不能下結論")
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), list(KEYS)), "key": key(r), "as_of": r["as_of"]}
