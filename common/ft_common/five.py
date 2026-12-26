"""五指標判讀（RSI、EMA、MACD、VWAP、布林通道）：給投資新手看的說明卡。

判讀全部用固定規則算，不靠 AI，所以同一份資料每次結果都一樣；AI 只負責把算好的結果翻成白話，
而且它寫的數字若不在資料裡、或寫出買賣建議，那一段會被丟掉。

歷史回測回答「這種組合以前出現後，真的比較會漲／跌嗎？」：和同一檔所有日子比較，用循環平移檢定
（把訊號整段平移，保留它的連續性）估計差距是不是碰巧。
"""
from __future__ import annotations

import hashlib
import json
import math
import re

import numpy as np
import pandas as pd

from . import toolkit

HORIZON = 20
MIN_EPISODES = 10
KEYS = ("rsi", "ema", "macd", "vwap", "boll")
NAMES = {"rsi": "RSI", "ema": "EMA", "macd": "MACD", "vwap": "VWAP", "boll": "布林通道"}
DIR = {1: "偏多", 0: "中性", -1: "偏空"}
WHAT = {
    "rsi": "看最近 14 天「漲的力道」占多少，0～100 分。50 是中間，越高代表最近漲得越兇。",
    "ema": "兩條平均價格線：12 日（短期）和 26 日（中期），越近的價格算得越重。短期線在上面，代表最近的價格比之前高。",
    "macd": "把 EMA 兩條線的距離畫出來（DIF），再和它自己的 9 日平均（DEA）比，看漲跌的力道是在加強還是減弱。",
    "vwap": "把成交量算進去的平均成交價。這裡用最近 20 天，可以想成「這 20 天買進的人平均成本大約在哪」。",
    "boll": "以 20 日均價為中線，上下各加兩倍的價格波動。通道變寬代表波動大，變窄代表波動小。",
}
PITFALL = {
    "rsi": "強勢股可以在 70 以上停留好幾週，所以「超過 70」不等於馬上會跌。",
    "ema": "股價橫著走時，兩條線會一直交叉來交叉去，訊號常常是假的。",
    "macd": "它是由平均價算出來的，反應比股價慢，常常漲或跌了一段才轉向。",
    "vwap": "只是平均值，不是每個人的成本；除權息、爆量那幾天會讓它偏一邊。",
    "boll": "碰到上緣不代表該賣，碰到下緣也不代表該買；大行情時股價會貼著邊緣走。",
}


def _dirs(df: pd.DataFrame) -> tuple[pd.DataFrame, pd.DataFrame]:
    """每天的指標數值與方向（1 偏多、0 中性、-1 偏空、NaN 不能算）。每一天只用到當天為止的資料。"""
    c, v = df["Close"].astype(float), df["Volume"].fillna(0).astype(float)
    x = pd.DataFrame(index=df.index)
    x["close"] = c
    x["rsi"] = toolkit._rsi(c)  # noqa: SLF001
    x["ema12"], x["ema26"] = c.ewm(span=12, adjust=False).mean(), c.ewm(span=26, adjust=False).mean()
    x["dif"] = x.ema12 - x.ema26
    x["dea"] = x.dif.ewm(span=9, adjust=False).mean()
    x["hist"] = x.dif - x.dea
    tr = pd.concat([df["High"] - df["Low"], (df["High"] - c.shift()).abs(), (df["Low"] - c.shift()).abs()], axis=1).max(axis=1)
    x["atr"] = tr.rolling(14).mean()
    tp = (df["High"] + df["Low"] + c) / 3
    vv = v.rolling(20).sum()
    x["vwap"] = (tp * v).rolling(20).sum() / vv.where(vv > 0)
    x["mid"], sd = c.rolling(20).mean(), c.rolling(20).std(ddof=0)      # 和走勢圖的布林通道同一種算法
    x["up"], x["lo"] = x.mid + 2 * sd, x.mid - 2 * sd
    x["pctb"] = (c - x.lo) / (x.up - x.lo).where(sd > 0)
    x["width"] = (x.up - x.lo) / x.mid

    def three(bull, bear, ok):
        return pd.Series(np.where(~ok, np.nan, np.where(bull, 1.0, np.where(bear, -1.0, 0.0))), index=df.index)
    warm = pd.Series(np.arange(len(df)) >= 60, index=df.index)          # 前 60 天指標還沒穩定
    d = pd.DataFrame({
        "rsi": three(x.rsi > 55, x.rsi < 45, warm),
        "ema": three((x.ema12 > x.ema26) & (c > x.ema26), (x.ema12 < x.ema26) & (c < x.ema26), warm),
        "macd": three(x["hist"] > 0.05 * x.atr, x["hist"] < -0.05 * x.atr, warm & x.atr.notna()),
        "vwap": three(c > x.vwap * 1.005, c < x.vwap * 0.995, warm & x.vwap.notna()),
        "boll": three(x.pctb > 0.6, x.pctb < 0.4, warm & x.pctb.notna()),
    })
    return x, d


def _p(v: float) -> str:
    return f"{v:,.2f}" if abs(v) < 1000 else f"{v:,.0f}"


def _items(x: pd.DataFrame, d: pd.DataFrame) -> list[dict]:
    r, dd = x.iloc[-1], d.iloc[-1]
    out = []

    def add(k, value, text):
        ok = not pd.isna(dd[k])
        out.append({"key": k, "name": NAMES[k], "dir": int(dd[k]) if ok else None, "label": DIR[int(dd[k])] if ok else "無法計算",
                    "value": value if ok else "—", "text": text if ok else "這個標的沒有成交量或資料不足，這項不列入。",
                    "what": WHAT[k], "pitfall": PITFALL[k]})
    v = float(r.rsi)
    add("rsi", f"{v:.0f}", "漲勢偏熱（70 以上），追高的風險比平常大。" if v >= 70 else "跌勢偏深（30 以下），賣壓很重，但不代表已經止跌。" if v <= 30
        else "最近漲的力道比跌的強。" if v > 55 else "最近跌的力道比漲的強。" if v < 45 else "漲跌力道差不多。")
    e = int(dd.ema) if not pd.isna(dd.ema) else 0
    add("ema", f"12日 {_p(r.ema12)}／26日 {_p(r.ema26)}",
        "短期平均在中期平均上面，股價也站在上面，方向向上。" if e > 0 else "短期平均在中期平均下面，股價也在下面，方向向下。" if e < 0
        else "平均線和股價的位置不一致，方向還不明確。")
    h = d["macd"].dropna()
    prev = x["hist"].iloc[-2] if len(x) > 1 else r["hist"]
    grow = abs(r["hist"]) > abs(prev)
    m = int(dd.macd) if len(h) and not pd.isna(dd.macd) else 0
    crossed = len(x) > 1 and (prev <= 0 < r["hist"] or prev >= 0 > r["hist"])
    add("macd", f"DIF {r.dif:.2f}／DEA {r.dea:.2f}",
        ("今天剛" + ("黃金交叉（轉強）。" if r["hist"] > 0 else "死亡交叉（轉弱）。")) if crossed else
        ("跌勢正在緩和，但還沒轉為上漲。" if r.dif < 0 else "上漲力道" + ("還在加強。" if grow else "仍在，但開始變小。")) if m > 0 else
        ("漲勢正在減弱，但還沒轉為下跌。" if r.dif > 0 else "下跌力道" + ("還在加強。" if grow else "仍在，但開始變小。")) if m < 0 else "力道接近零，看不出方向。")
    if pd.isna(r.vwap):
        add("vwap", "—", "")
    else:
        gap = (r.close / r.vwap - 1) * 100
        add("vwap", f"20日 {_p(r.vwap)}", f"現價比近 20 天平均成交價高 {gap:.1f}%，這段時間買的人平均是賺的。" if dd.vwap == 1 else
            f"現價比近 20 天平均成交價低 {-gap:.1f}%，這段時間買的人平均是賠的。" if dd.vwap == -1 else "現價和近 20 天平均成交價差不多。")
    if pd.isna(r.pctb):
        add("boll", "—", "")
    else:
        w = x.width.iloc[-252:].dropna()
        t = "股價衝出通道上緣，短線漲得很急。" if r.pctb > 1 else "股價跌出通道下緣，短線跌得很急。" if r.pctb < 0 else \
            "股價在通道上半部。" if r.pctb > 0.6 else "股價在通道下半部。" if r.pctb < 0.4 else "股價在通道中間。"
        if len(w) >= 120 and (w <= r.width).mean() <= 0.15:
            t += "通道比過去一年多數時候都窄，波動很小，之後可能放大，但看不出往哪邊。"
        add("boll", f"{_p(r.lo)}～{_p(r.up)}", t)
    return out


def _summary(items: list[dict]) -> dict:
    ok = [i for i in items if i["dir"] is not None]
    n = {k: sum(i["dir"] == k for i in ok) for k in (1, 0, -1)}
    net = n[1] - n[-1]
    label = "偏多" if net >= 3 else "偏空" if net <= -3 else "看法分歧" if n[1] and n[-1] else "方向不明"
    by = {i["key"]: i["dir"] for i in items}
    notes = []
    if n[1] and n[-1]:
        notes.append(f"互相矛盾：{'、'.join(i['name'] for i in ok if i['dir'] == 1)} 偏多，{'、'.join(i['name'] for i in ok if i['dir'] == -1)} 偏空。")
    if by.get("ema") == 1 and by.get("macd") == -1:
        notes.append("中期方向向上，但短期力道在減弱，常見於漲多後休息。")
    if by.get("ema") == -1 and by.get("macd") == 1:
        notes.append("中期方向向下，但短期力道在回升，常見於跌深後反彈。")
    return {"label": label, "bull": n[1], "neutral": n[0], "bear": n[-1], "total": len(ok), "net": net, "notes": notes,
            "text": f"{n[1]} 項偏多、{n[0]} 項中性、{n[-1]} 項偏空"}


def _episodes(mask: np.ndarray, gap: int) -> int:
    """互不重疊的次數：每算一次就跳過 gap 天（連續 20 天同訊號只算一次）。"""
    n, i, idx = 0, -gap, np.flatnonzero(mask)
    for j in idx:
        if j - i >= gap:
            n, i = n + 1, j
    return n


def _stats(fwd: np.ndarray, mask: np.ndarray) -> dict:
    r, base = fwd[mask], float(fwd.mean())
    obs = float(r.mean())
    n = len(fwd)
    # 循環平移：sum(mask[i] * fwd[i+k])，用 FFT 一次算完所有平移量
    s = np.fft.irfft(np.conj(np.fft.rfft(mask.astype(float))) * np.fft.rfft(fwd), n) / mask.sum()
    null = s[HORIZON:n - HORIZON + 1]
    p = float((1 + (np.abs(null - base) >= abs(obs - base) - 1e-12).sum()) / (1 + len(null)))
    q = np.percentile(r, [10, 50, 90])
    return {"days": int(mask.sum()), "episodes": _episodes(mask, HORIZON), "up_rate": float((r > 0).mean()), "median": float(q[1]),
            "p10": float(q[0]), "p90": float(q[2]), "mean": obs, "base_up_rate": float((fwd > 0).mean()),
            "base_median": float(np.median(fwd)), "base_mean": base, "p": p}


def verdict(st: dict, who: str) -> tuple[str, str]:
    if st["episodes"] < MIN_EPISODES:
        return "few", f"過去只出現過 {st['episodes']} 次，次數太少，不能當參考。"
    if st["p"] < 0.05:
        return "diff", (f"過去出現這種狀況後，表現比平常{'好' if st['mean'] > st['base_mean'] else '差'}，不太像碰巧。但過去有效不保證以後有效。")
    return "same", f"上面的差距可能只是碰巧，還不能說真的有差。也就是說，{who}對這檔接下來 {HORIZON} 天幫助不大。"


def backtest(x: pd.DataFrame, d: pd.DataFrame, items: list[dict]) -> dict:
    """同一檔過去出現相同狀態後 20 個交易日的漲跌（收盤到收盤，不含手續費與稅）。"""
    use = [i["key"] for i in items if i["dir"] is not None]
    c = x.close.to_numpy()
    if not use or len(c) < 60 + 252 + HORIZON:
        return {"ok": False, "text": "歷史資料不到一年半，沒辦法回測。"}
    good = d[use].notna().all(axis=1).to_numpy(copy=True)
    good[-HORIZON:] = False                                             # 最後 20 天還不知道結果
    pos = np.flatnonzero(good)
    fwd = (c[pos + HORIZON] / c[pos] - 1) * 100
    dv = d[use].to_numpy()[pos]
    today = np.array([i["dir"] for i in items if i["dir"] is not None], float)
    mask, how = (dv == today).all(axis=1), "exact"
    if _episodes(mask, HORIZON) < MIN_EPISODES:                         # 完全相同的太少 → 改看整體狀況相同
        net = (dv == 1).sum(1) - (dv == -1).sum(1)
        b = _summary(items)["net"]
        mask = net >= 3 if b >= 3 else net <= -3 if b <= -3 else np.abs(net) < 3
        how = "overall"
    out = {"ok": True, "how": how, "horizon": HORIZON, "since": str(x.index[pos[0]].date())}
    what = "五項指標和今天完全相同" if how == "exact" else {1: "整體同樣偏多", -1: "整體同樣偏空", 0: "整體同樣沒有明確方向"}[
        1 if _summary(items)["net"] >= 3 else -1 if _summary(items)["net"] <= -3 else 0]
    if how == "exact" and len(use) < 5:
        what = f"{len(use)} 項指標和今天完全相同"
    out["what"] = what
    if not mask.any() or mask.all():
        return {**out, "ok": False, "text": "過去沒有可以比較的日子。"}
    st = _stats(fwd, mask)
    out.update(st)
    out["verdict"], out["text"] = verdict(st, "光看這五個指標，")
    return out


def _clean(o):
    if isinstance(o, dict):
        return {k: _clean(v) for k, v in o.items()}
    if isinstance(o, list):
        return [_clean(v) for v in o]
    return None if isinstance(o, float) and not math.isfinite(o) else o


def read(sym: str) -> dict:
    df = toolkit._hist(sym, "10y")  # noqa: SLF001
    if len(df) < 61:
        raise ValueError(f"{sym} 上市不到 61 個交易日，指標還不穩定")
    x, d = _dirs(df)
    items = _items(x, d)
    out = {"symbol": sym, "as_of": str(df.index[-1].date()), "close": float(x.close.iloc[-1]), "summary": _summary(items),
           "items": items, "backtest": backtest(x, d, items)}
    return _clean(out)


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看技術指標。使用者會給你一檔標的「已經算好」的五項指標判讀。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；出現專有名詞要馬上解釋。\n"
    "規則：\n1. 方向（偏多／中性／偏空）照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n"
    "3. 不可以叫人買或賣，不可以預測漲跌或目標價。\n4. 指標互相矛盾時要直接說。\n5. 回測說看不出差別或次數太少，就要老實講指標幫助有限。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","rsi":"1～2 句","ema":"1～2 句","macd":"1～2 句","vwap":"1～2 句","boll":"1～2 句",'
    '"remind":"1 句，新手這時候最容易誤會什麼"}')
_ADVICE = re.compile(r"(建議|應該|可以|適合|不妨|趕快|記得)(你|您|現在|考慮|先|分批|逢低|逢高|趁機|立刻|馬上)*(買|賣|進場|出場|加碼|減碼|停損|停利|布局|佈局|放空)|(?<!不)(建議|應該|不妨|趕快|記得|最好)[^，。；！？\n]{0,12}(買進|買入|賣出|賣掉|先買|先賣|進場|出場|加碼|減碼|放空)|目標價|(一定|必定|即將|將會)(會)?(上?漲|下?跌)")
_NEG = re.compile(r"(不代表|不等於|不一定|不見得|並不是|不是|未必|不要以為|誤以為|以為)[^，。；！？\n]*")   # 「不代表一定會跌」是提醒，不是預測
_NUM = re.compile(r"\d[\d,]*(?:\.\d+)?")


def facts(r: dict) -> str:
    s, b = r["summary"], r["backtest"]
    L = [f"標的：{r['symbol']}，日期 {r['as_of']}，收盤 {_p(r['close'])}", f"整體：{s['label']}（{s['text']}）", *s["notes"]]
    L += [f"{i['key']}｜{i['name']}｜{i['label']}｜{i['value']}｜{i['text']}｜常見誤會：{i['pitfall']}" for i in r["items"]]
    if b.get("ok"):
        L.append(f"歷史回測（{b['what']}，之後 {b['horizon']} 個交易日，出現 {b['episodes']} 次）：上漲比例 {b['up_rate'] * 100:.0f}%，"
                 f"平常 {b['base_up_rate'] * 100:.0f}%；漲跌中位數 {b['median']:+.1f}%，平常 {b['base_median']:+.1f}%。{b['text']}")
    else:
        L.append("歷史回測：" + b["text"])
    return "\n".join(L)


def facts_key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def _numbers(t: str) -> set[float]:
    return {float(n.replace(",", "")) for n in _NUM.findall(t)}


def check(text: str, allowed: set[float]) -> bool:
    """AI 寫的一段可不可以給人看：沒有買賣建議，數字都在資料裡（容許四捨五入到整數或一位小數，10 以下的小數目不管）。"""
    if not text or _ADVICE.search(_NEG.sub("", text)):
        return False
    ok = allowed | {float(round(a)) for a in allowed} | {round(a, 1) for a in allowed}
    return all(n in ok or (n <= 10 and n == int(n)) for n in _numbers(text))


def ask_notes(llm: dict, system: str, fact_text: str, keys, extra: str = "") -> dict:
    """請本機 AI 依資料寫註解（JSON，一個 key 一段），逐段檢查後才留下。extra：說明文字裡也可以引用的數字。"""
    from . import ollama
    raw = ollama.ask(llm, system, fact_text, json_mode=True)
    m = re.search(r"\{.*\}", raw or "", re.S)
    try:
        j = json.loads(m.group(0)) if m else None
    except ValueError:
        j = None
    if not isinstance(j, dict):
        raise ValueError("AI 這次沒有照格式回答，請再按一次")
    allowed = _numbers(fact_text) | _numbers(extra) | {100.0}
    out, dropped = {}, 0
    for k in keys:
        t = j.get(k)
        if not isinstance(t, str) or not t.strip():
            continue
        if check(t, allowed):
            out[k] = t.strip()[:400]
        else:
            dropped += 1
    if not out:
        raise ValueError("AI 的回答沒有通過檢查（數字對不上或寫了買賣建議），請再按一次")
    return {"notes": out, "dropped": dropped, "model": llm.get("model")}


def explain(r: dict, llm: dict) -> dict:
    keys = ["summary", *[i["key"] for i in r["items"] if i["dir"] is not None], "remind"]
    return {**ask_notes(llm, AI_SYSTEM, facts(r), keys, " ".join(WHAT.values())), "key": facts_key(r), "as_of": r["as_of"]}
