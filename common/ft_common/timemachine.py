"""時光機：回到過去某一天，只看當天以前的資料，猜完再揭曉。

不偷看未來是這個功能的重點：before() 絕不回傳那天之後的任何東西；價格換算成當時實際看到的數字
（還原權息後的走勢 × 一個固定倍數，讓最後一根收盤等於當天真正的收盤價）；大事只取前一個交易日以前，
因為事件紀錄會把美股和隔天台股的反應合併寫在一起。

「如果那天買」一律用收盤後才知道的訊號、隔天開盤成交；出場也是。
"""
from __future__ import annotations

import datetime as dt
import hashlib
import random

import numpy as np
import pandas as pd

from . import events, five, journal, market, toolkit, twmarket

WARM = 120                                  # 那天以前至少要有這麼多交易日
SHOW = 250                                  # 圖上往前看幾根
HORIZONS = (20, 60, 120)
STOPS = (5, 8, 10, 15)
RULES = {"hold": "抱著不動", "stop": "固定停損", "trail": "移動停損", "ma20": "跌破 20 日線就賣"}


def _data(sym: str) -> pd.DataFrame:
    if sym.startswith("FUND:"):
        raise ValueError("基金沒有開高低收，時光機不支援")
    df = toolkit._hist(sym, "10y")  # noqa: SLF001
    if len(df) < WARM + HORIZONS[0] + 1:
        raise ValueError(f"{sym} 的歷史太短，沒辦法回到過去")
    return df


def _pos(df: pd.DataFrame, d: str) -> int:
    """d 當天（休市就往前找）在第幾根。"""
    try:
        t = pd.Timestamp(dt.date.fromisoformat(d))
    except ValueError as e:
        raise ValueError("日期格式要像 2024-08-05") from e
    k = int(df.index.searchsorted(t, side="right")) - 1
    if k < WARM - 1:
        raise ValueError(f"最早可以回到 {df.index[WARM - 1].date()}")
    if k > len(df) - 1 - HORIZONS[0]:
        raise ValueError(f"最晚只能到 {df.index[len(df) - 1 - HORIZONS[0]].date()}，不然還不知道後來怎樣")
    return k


def _scale(sym: str, df: pd.DataFrame, k: int) -> float:
    """把還原價換回當時的實際價格；抓不到未還原的資料就用 1（走勢形狀不變）。"""
    try:
        d = df.index[k].date()
        raw = journal.frame(sym, d - dt.timedelta(days=5))
        v = float(raw["close"].asof(df.index[k]))
        return v / float(df["Close"].iloc[k]) if v > 0 else 1.0
    except Exception:  # noqa: BLE001
        return 1.0


def _bars(df: pd.DataFrame, f: float) -> list[dict]:
    return [{"time": t.strftime("%Y-%m-%d"), "open": float(r.Open * f), "high": float(r.High * f), "low": float(r.Low * f),
             "close": float(r.Close * f), "volume": float(r.Volume or 0)} for t, r in df.iterrows()]


def before(sym: str, d: str | None = None) -> dict:
    """那一天以前的一切；d 空白＝隨機挑一天。"""
    df = _data(sym)
    k = _pos(df, d) if d else random.randint(WARM - 1, len(df) - 1 - max(h for h in HORIZONS if WARM + h < len(df)))
    past = df.iloc[:k + 1]                                       # 之後的計算都只碰 past
    f = _scale(sym, df, k)
    c = past["Close"]
    x, dd = five._dirs(past)  # noqa: SLF001
    items = five._items(x, dd)  # noqa: SLF001
    for i in items:                                             # 價格類的數字換成當時的實際價格
        if i["key"] in ("ema", "vwap", "boll", "macd"):
            i["value"] = ""
        i.pop("what", None), i.pop("pitfall", None)

    def chg(n):
        return float(c.iloc[-1] / c.iloc[-1 - n] - 1) * 100 if len(c) > n else None
    y = past.iloc[-250:]
    prev = past.index[-2].date()
    try:
        ev = events.markers((prev - dt.timedelta(days=60)).isoformat(), prev.isoformat(), sym)
    except Exception:  # noqa: BLE001
        ev = []
    return five._clean({"symbol": sym, "date": str(past.index[-1].date()), "price": float(c.iloc[-1] * f), "bars": _bars(past.iloc[-SHOW:], f),  # noqa: SLF001
                        "chg": {"1 個月": chg(21), "3 個月": chg(63), "1 年": chg(250)},
                        "from_high": float(c.iloc[-1] / y["High"].max() - 1) * 100, "from_low": float(c.iloc[-1] / y["Low"].min() - 1) * 100,
                        "summary": five._summary(items), "items": items,  # noqa: SLF001
                        "events": [{"date": e["date"], "title": e["title"]} for e in ev[-6:]][::-1],
                        "horizons": [h for h in HORIZONS if k + h < len(df)],
                        "first": str(df.index[WARM - 1].date()), "last": str(df.index[len(df) - 1 - HORIZONS[0]].date())})


def news(sym: str, d: str) -> list[dict]:
    """那天以前一週的新聞標題。搜尋引擎給的日期偶爾不準，所以再過濾一次。"""
    day = dt.date.fromisoformat(d)
    q = events.NEWS_Q if sym.startswith("^") else twmarket.news_query_for(sym)
    rows = twmarket.news_between(q, (day - dt.timedelta(days=7)).isoformat(), (day + dt.timedelta(days=1)).isoformat(), 30)
    out = [{"title": r["title"], "publisher": r.get("publisher"), "link": r.get("link"), "date": str(r.get("time") or "")[:10]} for r in rows]
    return sorted([r for r in out if r["date"] and r["date"] <= d], key=lambda r: r["date"], reverse=True)[:8]


# ------------------------------------------------------------------ 揭曉
def simulate(o: np.ndarray, c: np.ndarray, starts: np.ndarray, h: int, pct: float) -> dict[str, dict[str, np.ndarray]]:
    """每個 start：隔天開盤買，最多抱到 start+h 收盤。收盤觸發出場條件 → 再隔天開盤賣。"""
    w = np.lib.stride_tricks.sliding_window_view(c, h)[starts + 1]          # 買進後第 1～h 天的收盤
    entry = o[starts + 1]
    ma = pd.Series(c).rolling(20).mean().to_numpy()
    wm = np.lib.stride_tricks.sliding_window_view(ma, h)[starts + 1]
    peak = np.maximum.accumulate(np.column_stack([entry, w]), axis=1)[:, 1:]
    sig = {"hold": np.zeros_like(w, bool), "stop": w <= entry[:, None] * (1 - pct / 100), "trail": w <= peak * (1 - pct / 100), "ma20": w < wm}
    low = np.minimum.accumulate(w, axis=1)
    rows = np.arange(len(starts))
    out = {}
    for r, s in sig.items():
        j = np.where(s.any(axis=1), s.argmax(axis=1), h)                    # 第幾天收盤觸發（h＝沒觸發）
        early = j < h - 1
        px = np.where(early, o[np.minimum(starts + 2 + j, len(o) - 1)], c[starts + h])
        held = np.where(early, j, h - 1)
        out[r] = {"ret": (px / entry - 1) * 100, "worst": np.minimum(low[rows, held] / entry - 1, 0) * 100,
                  "exit": np.where(early, starts + 2 + j, starts + h), "early": early}
    return out


def after(sym: str, d: str, h: int = 60, pct: float = 8) -> dict:
    df = _data(sym)
    k = _pos(df, d)
    if h not in HORIZONS or pct not in STOPS:
        raise ValueError("天數或停損百分比不在選項裡")
    if k + h >= len(df):
        raise ValueError(f"到現在還不滿 {h} 個交易日，請選短一點")
    f = _scale(sym, df, k)
    o, c = df["Open"].to_numpy(float), df["Close"].to_numpy(float)
    one = simulate(o, c, np.array([k]), h, pct)
    starts = np.arange(WARM - 1, len(c) - h)
    every = simulate(o, c, starts, h, pct)
    fwd = (c[starts + h] / c[starts] - 1) * 100
    rules = []
    for r, name in RULES.items():
        a, e = one[r], every[r]
        rules.append({"key": r, "name": name + (f" {pct:g}%" if r in ("stop", "trail") else ""), "ret": float(a["ret"][0]), "worst": float(a["worst"][0]),
                      "exit": str(df.index[int(a["exit"][0])].date()), "early": bool(a["early"][0]),
                      "all_mean": float(e["ret"].mean()), "all_win": float((e["ret"] > 0).mean()), "all_p5": float(np.percentile(e["ret"], 5)),
                      "all_beat": None if r == "hold" else float((e["ret"] > every["hold"]["ret"] + 1e-9).mean())})
    move = float(c[k + h] / c[k] - 1) * 100
    hold, best = rules[0], max(rules[1:], key=lambda q: q["all_mean"])
    diff = best["all_mean"] - hold["all_mean"]
    lesson = (f"把過去每一天都當作買進日，平均報酬最高的是「{best['name']}」，比抱著不動多 {diff:.1f}%。" if diff > 0.3 else
              f"把過去每一天都當作買進日，三種賣法的平均報酬都沒有明顯贏過抱著不動（最好的「{best['name']}」{'多' if diff >= 0 else '少'} {abs(diff):.1f}%）。")
    prot = max(rules[1:], key=lambda q: q["all_p5"])
    if prot["all_p5"] - hold["all_p5"] > 1:
        lesson += f"但運氣最差的 5% 時候，「{prot['name']}」賠 {abs(prot['all_p5']):.1f}% 左右，抱著不動賠 {abs(hold['all_p5']):.1f}%。"
        lesson += (f"代價是平均報酬從 {hold['all_mean']:+.1f}% 變成 {prot['all_mean']:+.1f}%：少賠是用少賺換來的。" if prot["all_mean"] < hold["all_mean"] - 0.3 else "")
    seg = df.iloc[k + 1:k + h + 1]
    return five._clean({"symbol": sym, "date": str(df.index[k].date()), "as_of": str(df.index[k].date()), "h": h, "pct": pct,  # noqa: SLF001
                        "q": {"s": sym, "n": f"{df.index[k].date()},{h},{pct:g}"}, "bars": _bars(seg, f), "price": float(c[k] * f), "end": str(seg.index[-1].date()),
                        "end_price": float(c[k + h] * f), "move": move, "high": float(seg["High"].max() / c[k] - 1) * 100, "low": float(seg["Low"].min() / c[k] - 1) * 100,
                        "up_rate": float((fwd > 0).mean()), "n_days": int(len(starts)), "rules": rules, "lesson": lesson,
                        "then": five._summary(five._items(*five._dirs(df.iloc[:k + 1])))["text"]})  # noqa: SLF001


def read(sym: str, n: str | None) -> dict:
    p = (n or "").split(",")
    try:
        return after(sym, p[0], int(p[1]), float(p[2]))
    except IndexError as e:
        raise ValueError("缺少日期、天數或停損百分比") from e


# ------------------------------------------------------------------ 本機 AI 回顧
AI_SYSTEM = (
    "你在陪完全沒有投資經驗的新手做「回到過去」練習：他看了某一天以前的走勢，現在揭曉後來怎樣。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣帶他回顧，可以用生活化的比喻；出現專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不要說「早就看得出來」：事後看都很清楚，當時並不知道。\n"
    "3. 不要編造漲跌的原因，資料裡沒有。\n4. 不可以叫人買或賣，不可以預測現在之後的漲跌。\n5. 一次的結果不能證明哪種賣法比較好，要看所有日子的統計。\n"
    '只輸出 JSON：{"summary":"2～3 句，當時看起來怎樣、後來怎樣","rules":"2～3 句，四種做法這次的差別","all":"1～2 句，放到所有日子來看又是怎樣","remind":"1 句，這次練習最值得記住什麼"}')


def facts(r: dict) -> str:
    L = [f"標的：{r['symbol']}，回到 {r['date']}，當時收盤 {five._p(r['price'])}", f"當時五個技術指標：{r['then']}",  # noqa: SLF001
         f"後來 {r['h']} 個交易日（到 {r['end']}）：{'漲' if r['move'] >= 0 else '跌'} {abs(r['move']):.1f}%，中間最高 {r['high']:+.1f}%，最低 {r['low']:+.1f}%",
         f"這檔平常任選一天，之後 {r['h']} 個交易日上漲的比例是 {r['up_rate'] * 100:.0f}%", "如果隔天開盤買進："]
    L += [f"- {x['name']}：這次 {x['ret']:+.1f}%{'（' + x['exit'] + ' 賣出）' if x['early'] else '（抱到最後）'}，中間最慘 {x['worst']:.1f}%；"
          f"所有日子平均 {x['all_mean']:+.1f}%，賺錢比例 {x['all_win'] * 100:.0f}%，最差 5% 時 {x['all_p5']:.1f}%" for x in r["rules"]]
    return "\n".join([*L, r["lesson"]])


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ("summary", "rules", "all", "remind")), "key": key(r), "as_of": r["as_of"]}
