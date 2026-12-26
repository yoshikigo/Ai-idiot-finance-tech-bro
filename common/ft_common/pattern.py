"""歷史規律：重要的日子之後怎麼走（事件研究），以及哪個月份真的比較不一樣（月份規律）。

兩張卡都在回答同一個問題：這個說法是真的，還是碰巧？
事件：和同一檔平常的日子比。把所有事件日整組平移到別的日期，看隨便挑的日子有多常做得到一樣大的差距。
月份：每一年裡把 12 個月的順序打亂，看「最特別的那個月」靠運氣能有多特別，再拿真正的月份去比。
"""
from __future__ import annotations

import datetime as dt
import hashlib

import numpy as np
import pandas as pd

from . import events, five, market, twmarket

# 例行會議的決策日（federalreserve.gov 的歷年會議頁；不含 2020 年 3 月等臨時會議）。2025 年起用 events.FOMC。
_FOMC = """2016-01-27 2016-03-16 2016-04-27 2016-06-15 2016-07-27 2016-09-21 2016-11-02 2016-12-14
2017-02-01 2017-03-15 2017-05-03 2017-06-14 2017-07-26 2017-09-20 2017-11-01 2017-12-13
2018-01-31 2018-03-21 2018-05-02 2018-06-13 2018-08-01 2018-09-26 2018-11-08 2018-12-19
2019-01-30 2019-03-20 2019-05-01 2019-06-19 2019-07-31 2019-09-18 2019-10-30 2019-12-11
2020-01-29 2020-04-29 2020-06-10 2020-07-29 2020-09-16 2020-11-05 2020-12-16
2021-01-27 2021-03-17 2021-04-28 2021-06-16 2021-07-28 2021-09-22 2021-11-03 2021-12-15
2022-01-26 2022-03-16 2022-05-04 2022-06-15 2022-07-27 2022-09-21 2022-11-02 2022-12-14
2023-02-01 2023-03-22 2023-05-03 2023-06-14 2023-07-26 2023-09-20 2023-11-01 2023-12-13
2024-01-31 2024-03-20 2024-05-01 2024-06-12 2024-07-31 2024-09-18 2024-11-07 2024-12-18""".split()
# 公布日（bls.gov 新聞稿存檔的檔名）。2025 年起用 events.USREL。
_CPI = """2016-02-19 2016-03-16 2016-04-14 2016-05-17 2016-06-16 2016-07-15 2016-08-16 2016-09-16 2016-10-18 2016-11-17 2016-12-15
2017-01-18 2017-02-15 2017-03-15 2017-04-14 2017-05-12 2017-06-14 2017-07-14 2017-08-11 2017-09-14 2017-10-13 2017-11-15 2017-12-13
2018-01-12 2018-02-14 2018-03-13 2018-04-11 2018-05-10 2018-06-12 2018-07-12 2018-08-10 2018-09-13 2018-10-11 2018-11-14 2018-12-12
2019-01-11 2019-02-13 2019-03-12 2019-04-10 2019-05-10 2019-06-12 2019-07-11 2019-08-13 2019-09-12 2019-10-10 2019-11-13 2019-12-11
2020-01-14 2020-02-13 2020-03-11 2020-04-10 2020-05-12 2020-06-10 2020-07-14 2020-08-12 2020-09-11 2020-10-13 2020-11-12 2020-12-10
2021-01-13 2021-02-10 2021-03-10 2021-04-13 2021-05-12 2021-06-10 2021-07-13 2021-08-11 2021-09-14 2021-10-13 2021-11-10 2021-12-10
2022-01-12 2022-02-10 2022-03-10 2022-04-12 2022-05-11 2022-06-10 2022-07-13 2022-08-10 2022-09-13 2022-10-13 2022-11-10 2022-12-13
2023-01-12 2023-02-14 2023-03-14 2023-04-12 2023-05-10 2023-06-13 2023-07-12 2023-08-10 2023-09-13 2023-10-12 2023-11-14 2023-12-12
2024-01-11 2024-02-13 2024-03-12 2024-04-10 2024-05-15 2024-06-12 2024-07-11 2024-08-14 2024-09-11 2024-10-10 2024-11-13 2024-12-11""".split()
_NFP = """2016-02-05 2016-03-04 2016-04-01 2016-05-06 2016-06-03 2016-07-08 2016-08-05 2016-09-02 2016-10-07 2016-11-04 2016-12-02
2017-01-06 2017-02-03 2017-03-10 2017-04-07 2017-05-05 2017-06-02 2017-07-07 2017-08-04 2017-09-01 2017-10-06 2017-11-03 2017-12-08
2018-01-05 2018-02-02 2018-03-09 2018-04-06 2018-05-04 2018-06-01 2018-07-06 2018-08-03 2018-09-07 2018-10-05 2018-11-02 2018-12-07
2019-01-04 2019-02-01 2019-03-08 2019-04-05 2019-05-03 2019-06-07 2019-07-05 2019-08-02 2019-09-06 2019-10-04 2019-11-01 2019-12-06
2020-01-10 2020-02-07 2020-03-06 2020-04-03 2020-05-08 2020-06-05 2020-07-02 2020-08-07 2020-09-04 2020-10-02 2020-11-06 2020-12-04
2021-01-08 2021-02-05 2021-03-05 2021-04-02 2021-05-07 2021-06-04 2021-07-02 2021-08-06 2021-09-03 2021-10-08 2021-11-05 2021-12-03
2022-01-07 2022-02-04 2022-03-04 2022-04-01 2022-05-06 2022-06-03 2022-07-08 2022-08-05 2022-09-02 2022-10-07 2022-11-04 2022-12-02
2023-01-06 2023-02-03 2023-03-10 2023-04-07 2023-05-05 2023-06-02 2023-07-07 2023-08-04 2023-09-01 2023-10-06 2023-11-03 2023-12-08
2024-01-05 2024-02-02 2024-03-08 2024-04-05 2024-05-03 2024-06-07 2024-07-05 2024-08-02 2024-09-06 2024-10-04 2024-11-01 2024-12-06""".split()

WINDOWS = [("day", "當天"), ("h1", "隔天"), ("h5", "之後 5 天"), ("h20", "之後 20 天")]
GAP = 20
MIN_N = 10
STRICT, LOOSE = .01, .05
ASIA = (".TW", ".TWO", ".T", ".HK", ".SS", ".SZ", ".KS", ".KQ", ".AX", ".SI")
ASIA_IDX = {"^TWII", "^TWOII", "^N225", "^HSI", "^KS11", "^AXJO", "^STI"}
WHAT = {
    "fomc": ("Fed 開會", "美國聯準會決定利率的那一天，一年 8 次。利率會影響全世界的錢往哪裡跑。"),
    "cpi": ("美國 CPI 公布", "美國公布物價漲多少（通膨）的那一天，每個月一次。"),
    "nfp": ("美國非農公布", "美國公布上個月多了多少工作（非農就業）的那一天，每個月一次。"),
    "settle": ("台指期結算", "台灣指數期貨每個月第三個星期三結算，常聽人說這天會被「拉高」或「壓低」。"),
    "drop": ("單日大跌", "這一檔自己一天跌很多的日子，看之後是反彈還是繼續跌。"),
}


def _close(sym: str, period: str) -> pd.Series:
    df = market.history(sym, period, "1d")
    if df is None or not len(df):
        raise ValueError("抓不到這一檔的歷史價格")
    s = df["Close"].astype(float)
    s.index = pd.DatetimeIndex([pd.Timestamp(str(t)[:10]) for t in s.index])
    s = s[(s > 0) & (s.index < pd.Timestamp(dt.date.today()))]          # 今天還沒收完，不算
    return s[~s.index.duplicated(keep="last")].sort_index()


def _jump(sym: str, c: pd.Series) -> str | None:
    """台股一天最多漲跌 10%，超過很多就是分割沒調整好。"""
    if not twmarket.is_tw(sym):
        return None
    r = c.pct_change().abs()
    return str(r.idxmax().date()) if len(r) > 1 and r.max() > .25 else None


def _name(sym: str) -> str:
    n = twmarket.zh_name(sym) if twmarket.is_tw(sym) else None
    return sym.split(".")[0] + (f" {n}" if n else "")


# ------------------------------------------------------------------ 事件研究
def dates(kind: str, last: str) -> list[str]:
    if kind == "fomc":
        d = _FOMC + events.FOMC
    elif kind in ("cpi", "nfp"):
        d = (_CPI if kind == "cpi" else _NFP) + [x for x, k, _ in events.USREL if k == kind]
    else:
        d = [t.date().isoformat() for t in pd.date_range("2016-01-01", last, freq="WOM-3WED")]
    return sorted({x for x in d if x <= last})


def locate(idx: pd.DatetimeIndex, days: list[str], after: bool) -> list[int]:
    """每個事件對應到「市場第一次能反應」的交易日。after：美國的消息在亞洲收盤後才出來，算下一個交易日。"""
    out = []
    for d in days:
        t = pd.Timestamp(d)
        k = int(idx.searchsorted(t, side="right" if after else "left"))
        if 0 < k < len(idx) and (idx[k] - t).days <= 12:                # 連假（農曆年）最多等 12 天
            out.append(k)
    return sorted(set(out))


def _spaced(pos: np.ndarray, gap: int) -> list[int]:
    out: list[int] = []
    for k in pos:
        if not out or k - out[-1] >= gap:
            out.append(int(k))
    return out


def _test(x: np.ndarray, pos: list[int]) -> dict | None:
    """x：每一天的值（NaN＝還不知道）。整組事件日一起平移，保留事件之間的間隔。"""
    ok = np.flatnonzero(np.isfinite(x))
    lo, hi = ok[0], ok[-1] + 1
    v = np.nan_to_num(x[lo:hi], nan=float(np.nanmean(x)))
    p = [k - lo for k in pos if lo <= k < hi and np.isfinite(x[k])]
    n = len(v)
    if len(p) < MIN_N or n < 252:
        return None
    m = np.zeros(n)
    m[p] = 1
    s = np.fft.irfft(np.conj(np.fft.rfft(m)) * np.fft.rfft(v), n) / len(p)
    base, r = float(v.mean()), v[p]
    null = s[1:]
    pv = float((1 + (np.abs(null - base) >= abs(r.mean() - base) - 1e-12).sum()) / (1 + len(null)))
    return {"n": len(p), "mean": float(r.mean()), "up": float((r > 0).mean()), "base": base, "base_up": float((v > 0).mean()), "p": pv}


def read_events(sym: str) -> dict:
    return dict(market.cached(f"evstudy:{sym}:{dt.date.today()}", 3600, lambda: _events(sym)))


def _events(sym: str) -> dict:
    c = _close(sym, "max")
    c = c[c.index >= "2015-12-15"]
    if len(c) < 500:
        raise ValueError("歷史不到兩年，次數太少，沒辦法統計")
    v, n = c.to_numpy(), len(c)
    crypto = sym.endswith(("-USD", "-TWD", "-USDT"))
    asia = sym.endswith(ASIA) or sym in ASIA_IDX
    tw = twmarket.is_tw(sym) or sym in ("^TWII", "^TWOII")
    day = np.full(n, np.nan)
    day[1:] = (v[1:] / v[:-1] - 1) * 100
    series = {"day": day}
    for h in (1, 5, 20):
        f = np.full(n, np.nan)
        f[:-h] = (v[h:] / v[:-h] - 1) * 100                             # 從反應那天的收盤算起：看到消息後才買得到的
        series[f"h{h}"] = f
    cut = 8 if crypto else 3
    rows, last = [], str(c.index[-1].date())
    for k in ("fomc", "cpi", "nfp", *(["settle"] if tw else []), "drop"):
        pos = _spaced(np.flatnonzero(day <= -cut), GAP) if k == "drop" else locate(c.index, dates(k, last), asia and k != "settle")
        w = {q: (None if k == "drop" and q == "day" else _test(x, pos)) for q, x in series.items()}
        rows.append({"key": k, "name": WHAT[k][0] if k != "drop" else f"單日跌超過 {cut}%", "what": WHAT[k][1], "n": len(pos),
                     "w": w, "shake": None if k == "drop" else _test(np.abs(day), pos)})
    tests = sum(1 for r in rows for t in [*r["w"].values(), r["shake"]] if t)
    for r in rows:
        r["text"], r["diff"] = _say(r)
    base = {q: {"mean": float(np.nanmean(x)), "up": float((x[np.isfinite(x)] > 0).mean())} for q, x in series.items()}
    return five._clean({"symbol": sym, "name": _name(sym), "as_of": last, "since": str(c.index[0].date()), "rows": rows, "base": base,  # noqa: SLF001
                        "windows": WINDOWS, "tests": tests, "asia": asia, "jump": _jump(sym, c), "summary": _ev_summary(rows)})


def _say(r: dict) -> tuple[str, bool]:
    if r["n"] < MIN_N:
        return f"只有 {r['n']} 次，太少，不能當參考。", False
    out, hit = [], False
    names = dict(WINDOWS)
    for q, t in r["w"].items():
        if t and t["p"] < STRICT:
            hit = True
            out.append(f"{names[q]}平均 {t['mean']:+.1f}%，平常是 {t['base']:+.1f}%，不太像碰巧")
        elif t and t["p"] < LOOSE:
            out.append(f"{names[q]}平均 {t['mean']:+.1f}%，和平常的 {t['base']:+.1f}% 有點差距，但也可能是碰巧")
    text = ("；".join(out) if out else "漲跌和平常看不出差別") + "。"
    s = r["shake"]
    if s and s["p"] < STRICT:
        text += f"當天震盪比平常{'大' if s['mean'] > s['base'] else '小'}：平均動 {s['mean']:.1f}%，平常 {s['base']:.1f}%。"
    return text, hit


def _ev_summary(rows: list[dict]) -> str:
    hit = [r["name"] for r in rows if r["diff"]]
    shake = [r["name"] for r in rows if r["shake"] and r["shake"]["p"] < STRICT and r["shake"]["mean"] > r["shake"]["base"]]
    a = f"{'、'.join(hit)}之後，漲跌和平常不太一樣。" if hit else "這些日子過後，漲跌和平常看不出差別，不需要為了它們提早買或賣。"
    return a + (f"{'、'.join(shake)}當天會晃得比平常大，但往哪邊晃猜不到。" if shake and not hit else f"{'、'.join(shake)}當天晃得比平常大。" if shake else "")


# ------------------------------------------------------------------ 月份規律
def month_returns(c: pd.Series, today: dt.date | None = None) -> pd.DataFrame:
    """年 × 月 的報酬（%）。還沒過完的月份不算。"""
    me = c.groupby(c.index.to_period("M")).last()
    me = me[me.index < pd.Period(today or dt.date.today(), "M")]
    r = (me / me.shift(1) - 1) * 100
    r = r[[i == 0 or me.index[i] - me.index[i - 1] == pd.offsets.MonthEnd(1) for i in range(len(me))]].dropna()
    t = pd.DataFrame({"y": r.index.year, "m": r.index.month, "r": r.to_numpy()})
    return t.pivot(index="y", columns="m", values="r").reindex(columns=range(1, 13))


def _tstat(a: np.ndarray) -> np.ndarray:
    """a：(…, 年, 12)。每個月的平均離全部平均幾個標準誤。"""
    n = np.isfinite(a).sum(-2)
    allm, sd = np.nanmean(a, axis=(-2, -1), keepdims=True)[..., 0], np.nanstd(a, axis=(-2, -1), keepdims=True)[..., 0]
    with np.errstate(invalid="ignore", divide="ignore"):
        return (np.nansum(a, -2) / n - allm) / (sd / np.sqrt(n))


def month_test(a: np.ndarray, n: int = 3000, seed: int = 7) -> np.ndarray:
    """每個月的 p 值，已經把「12 個月裡總會有一個最特別」算進去。每年內部打亂月份，保留好年壞年的差別。"""
    rng = np.random.default_rng(seed)
    fin = np.isfinite(a)
    order = np.argsort(np.where(fin, rng.random((n, *a.shape)), 2.0), axis=-1)      # 有資料的排前面、順序隨機
    sh = np.take_along_axis(np.broadcast_to(a, order.shape), order, -1)
    slot = np.where(fin, np.cumsum(fin, -1) - 1, 0)
    mixed = np.where(fin, np.take_along_axis(sh, np.broadcast_to(slot, order.shape), -1), np.nan)
    best = np.nanmax(np.abs(_tstat(mixed)), -1)
    return (1 + (best[:, None] >= np.abs(_tstat(a))[None] - 1e-12).sum(0)) / (1 + n)


def read_season(sym: str) -> dict:
    return dict(market.cached(f"season:{sym}:{dt.date.today()}", 3600, lambda: _season(sym)))


def _season(sym: str) -> dict:
    c = _close(sym, "max")
    c = c[c.index >= f"{dt.date.today().year - 21}-12-01"]
    if len(c) < 252:
        raise ValueError("歷史不到 6 年，每個月份只有幾次，沒辦法統計")
    t = month_returns(c)
    cnt = t.notna().sum()
    if cnt.min() < 5:
        raise ValueError("歷史不到 6 年，每個月份只有幾次，沒辦法統計")
    a = t.to_numpy(float)
    p, half = month_test(a), len(a) // 2
    allm = float(np.nanmean(a))
    rows = []
    for m in range(1, 13):
        x = t[m].dropna()
        e, z = t[m].iloc[:half].mean(), t[m].iloc[half:].mean()
        rows.append({"m": m, "n": len(x), "mean": float(x.mean()), "median": float(x.median()), "up": float((x > 0).mean()), "ups": int((x > 0).sum()),
                     "worst": float(x.min()), "worst_y": int(x.idxmin()), "best": float(x.max()), "best_y": int(x.idxmax()), "p": float(p[m - 1]),
                     "early": None if e != e else float(e), "late": None if z != z else float(z), "real": bool(p[m - 1] < LOOSE)})
    hi, lo = max(rows, key=lambda r: r["mean"]), min(rows, key=lambda r: r["mean"])
    real = [r for r in rows if r["real"]]
    head = f"平均最好的是 {hi['m']} 月（{hi['mean']:+.1f}%），最差的是 {lo['m']} 月（{lo['mean']:+.1f}%）。"
    head += (f"其中 {'、'.join(str(r['m']) + ' 月' for r in real)}的差別不太像碰巧，但過去這樣不保證以後也這樣。" if real else
             "但是 12 個月裡面本來就一定有一個最好、一個最差，這裡的差距靠運氣也做得到，不能說真的有「好月份」。")
    full = t[t.notna().all(axis=1)]
    skip = None
    if len(full) >= 5:                                                   # 「五窮六絕」：每年 5、6 月空手
        g = 1 + full / 100
        hold, out = float(g.to_numpy().prod()), float(g.drop(columns=[5, 6]).to_numpy().prod())
        both = [float(((g[5] * g[6] - 1) * 100).mean()), int((g[5] * g[6] < 1).sum())]
        skip = {"years": len(full), "from": int(full.index[0]), "to": int(full.index[-1]), "hold": hold * 100, "skip": out * 100, "avg": both[0], "down": both[1]}
        skip["text"] = (f"{skip['from']}～{skip['to']} 年，5、6 月合起來平均 {both[0]:+.1f}%，{len(full)} 年裡有 {both[1]} 年是跌的。"
                        f"一直抱著，100 元變成 {hold * 100:,.0f} 元；每年 5、6 月都賣掉不碰，變成 {out * 100:,.0f} 元（還沒扣手續費和稅）。")
    return five._clean({"symbol": sym, "name": _name(sym), "as_of": str(c.index[-1].date()), "rows": rows, "avg": allm, "years": [int(y) for y in t.index],  # noqa: SLF001
                        "grid": [[None if v != v else round(float(v), 1) for v in r] for r in a], "summary": head, "skip": skip,
                        "any_real": bool(real), "jump": _jump(sym, c)})


# ------------------------------------------------------------------ 本機 AI 白話註解
_RULES = ("請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n"
          "2. 不可以叫人買或賣，不可以預測。\n3. 資料說看不出差別或可能是碰巧，就要照實說，不可以硬講成有規律。\n4. 不要編造漲跌的原因。\n")
EV_SYSTEM = ("你在教完全沒有投資經驗的新手看懂「事件研究」：把過去每一次重要日子之後的漲跌平均起來，和平常的日子比，看是不是真的不一樣。" + _RULES
             + '只輸出 JSON：{"summary":"2～3 句，整體看到什麼","shake":"1～2 句，當天晃得大和漲跌方向是兩回事","drop":"1～2 句，這一檔大跌之後以前怎樣","remind":"1 句，新手最容易誤會什麼"}')
SE_SYSTEM = ("你在教完全沒有投資經驗的新手看懂「月份規律」：把歷年同一個月的漲跌平均起來，看是不是真的有比較好或比較差的月份，還是只是碰巧。" + _RULES
             + '只輸出 JSON：{"summary":"2～3 句，整體看到什麼","luck":"1～2 句，為什麼一定會有一個月看起來最好","skip":"1～2 句，解釋 5、6 月空手的比較，資料沒有就留空字串","remind":"1 句，新手最容易誤會什麼"}')


def ev_facts(r: dict) -> str:
    L = [f"標的：{r['name']}，統計 {r['since']} 到 {r['as_of']}", f"整體：{r['summary']}"]
    b = r["base"]
    L.append("平常的日子：" + "、".join(f"{n}平均 {b[q]['mean']:+.1f}%" for q, n in r["windows"]))
    for x in r["rows"]:
        t = "、".join(f"{n}平均 {x['w'][q]['mean']:+.1f}%（{x['w'][q]['up'] * 100:.0f}% 的次數上漲）" for q, n in r["windows"] if x["w"][q])
        L.append(f"{x['name']}（{x['n']} 次）：{t or '次數太少'}。{x['text']}")
    if r["jump"]:
        L.append(f"注意：{r['jump']} 的價格可能沒調整好，數字先不要相信")
    return "\n".join(L)


def se_facts(r: dict) -> str:
    L = [f"標的：{r['name']}，{r['years'][0]} 到 {r['years'][-1]} 年", f"整體：{r['summary']}", f"所有月份平均 {r['avg']:+.1f}%"]
    L += [f"{x['m']} 月：平均 {x['mean']:+.1f}%，{x['n']} 年裡 {x['ups']} 年上漲，最差 {x['worst']:+.1f}%（{x['worst_y']}）{'，不太像碰巧' if x['real'] else ''}" for x in r["rows"]]
    if r["skip"]:
        L.append("5、6 月空手的比較：" + r["skip"]["text"])
    if r["jump"]:
        L.append(f"注意：{r['jump']} 的價格可能沒調整好，數字先不要相信")
    return "\n".join(L)


class _Card:
    """app.py 的卡片介面：read／key／explain。"""
    def __init__(self, reader, facts, system, keys):
        self.read, self.facts, self.system, self.keys = reader, facts, system, keys

    def key(self, r: dict) -> str:
        return hashlib.sha256(self.facts(r).encode()).hexdigest()[:16]

    def explain(self, r: dict, llm: dict) -> dict:
        return {**five.ask_notes(llm, self.system, self.facts(r), self.keys, "12"), "key": self.key(r), "as_of": r["as_of"]}


evstudy = _Card(read_events, ev_facts, EV_SYSTEM, ["summary", "shake", "drop", "remind"])
season = _Card(read_season, se_facts, SE_SYSTEM, ["summary", "luck", "skip", "remind"])
