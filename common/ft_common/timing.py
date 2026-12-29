"""買賣時機測試：一檔標的用一種常見規則決定什麼時候買、什麼時候賣，一次試幾千組數字，和「一直抱著」比。

- 收盤後看訊號，隔天開盤才買賣；空手時錢不生利息；扣交易成本。
- 只用前 80% 的資料挑數字，而且挑「附近的數字也不差」的那一區，不是挑第一名；最後 20% 拿來考。
- 試幾千組，一定會有幾組碰巧很好。所以把同一檔的每天漲跌順序打亂 199 次，每次都重試全部數字，看亂數裡的第一名有多好。
不靠 AI 計算，也不用外部回測套件。
"""
from __future__ import annotations

import hashlib
import logging
import os
import pickle
import subprocess
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import pandas as pd

from . import etfcmp, five, market, twmarket

YEARS, MIN_DAYS, SEAL, SHUF = 20, 1000, .2, 199
TRADES = 5                              # 前 80% 裡至少要完整買賣這麼多次，才算一組有效的數字
_run = threading.Lock()
log = logging.getLogger("ft.timing")
_ma = np.arange
RULES = {
    "ma": {"name": "均線交叉", "a": "短天期", "b": "長天期", "A": _ma(1, 61), "B": _ma(5, 251, 5), "say": lambda a, b: (f"股價站上 {b} 日均線就買，跌破就賣" if a == 1 else f"{a} 日均線在 {b} 日均線上面就抱著，掉到下面就賣"),
           "what": "均線是最近幾天的平均價。短的在長的上面，代表最近比較強。"},
    "breakout": {"name": "突破新高", "a": "買：創幾天新高", "b": "賣：創幾天新低", "A": _ma(5, 251, 5), "B": _ma(5, 126, 5), "say": lambda a, b: f"收盤創 {a} 天新高就買，創 {b} 天新低就賣",
                 "what": "漲過前面一段時間的最高點就跟上，跌破一段時間的最低點就離開。"},
    "kd": {"name": "KD", "a": "買：K 值低於", "b": "賣：K 值高於", "A": _ma(5, 51), "B": _ma(50, 96), "say": lambda a, b: f"K 值低於 {a} 就買，高於 {b} 就賣", "what": "K 值看收盤價在最近 9 天裡偏高還是偏低。這是「跌深了買、漲多了賣」的做法。"},
    "rsi": {"name": "RSI", "a": "買：RSI 低於", "b": "賣：RSI 高於", "A": _ma(15, 51), "B": _ma(50, 91), "say": lambda a, b: f"14 日 RSI 低於 {a} 就買，高於 {b} 就賣", "what": "RSI 比較最近漲的力道和跌的力道。這是「跌深了買、漲多了賣」的做法。"},
    "boll": {"name": "布林通道", "a": "天數", "b": "寬度（幾倍震盪）", "A": _ma(10, 61), "B": np.round(np.arange(1, 3.01, .1), 1), "say": lambda a, b: f"跌破 {a} 天、{b:g} 倍的下緣就買，漲過上緣就賣", "what": "用平均價加減平常的震盪畫出上下兩條線，跌出下緣算便宜、漲出上緣算貴。"},
    "macd": {"name": "MACD", "a": "快線天數", "b": "慢線天數", "A": _ma(3, 31), "B": _ma(10, 101, 2), "say": lambda a, b: f"MACD（{a}, {b}, 9）的快線在訊號線上面就抱著，掉到下面就賣", "what": "MACD 看兩條平均價的距離是在拉開還是縮小。拉開就抱著，開始縮小就離開。"},
    "vol": {"name": "爆量突破", "a": "買：創幾天新高", "b": "買：成交量是平常幾倍", "A": _ma(5, 251, 5), "B": np.round(np.arange(.8, 3.01, .1), 1), "say": lambda a, b: f"收盤創 {a} 天新高、而且成交量是前 20 天平均的 {b:g} 倍以上才買，創 20 天新低就賣",
            "what": "漲過前面的最高點，而且當天特別多人買賣，才跟上。想看「有量的突破比較可靠」是不是真的。"},
    "frvp": {"name": "突破大量價位", "a": "反轉幾倍震盪才算換一段", "b": "離最大量價位幾 %", "A": np.round(np.arange(2, 12.01, .5), 1), "B": np.round(np.arange(0, 5.01, .25), 2),
             "say": lambda a, b: f"股價反轉超過平常一天震盪的 {a:g} 倍算換一段；漲過上一段最大量價位{f'再多 {b:g}%' if b else ''}就買，跌破{f'超過 {b:g}%' if b else ''}就賣",
             "what": "把走勢切成一段漲、一段跌，用上一段成交最多的價位當分界，站上去才跟、跌破就離開。轉折要等確認後才用，不偷看。"},
    "pull": {"name": "順勢回到大量價位", "a": "反轉幾倍震盪才算換一段", "b": "離最大量價位幾 % 以內", "A": np.round(np.arange(2, 12.01, .5), 1), "B": np.round(np.arange(.5, 8.01, .5), 2),
             "say": lambda a, b: f"股價反轉超過平常一天震盪的 {a:g} 倍算換一段；最近一段的最大量價位比前一段高（順勢向上），而且股價回到那個價位上下 {b:g}% 以內就買；跌破超過 {b:g}%，或最大量價位變低就賣",
             "what": "先看方向：每一段成交最多的價位越墊越高，才算順勢。再等股價回到最近那個價位附近才買，不追高。轉折要等確認後才用，不偷看。"},
}
LUCK = .05 / len(RULES)                 # 有幾種規則可以輪流試，門檻就除以幾


def costs(sym: str) -> tuple[float, float, str]:
    if twmarket.is_tw(sym) and not sym.startswith("^"):
        tax = .001 if sym.startswith("00") else .003
        return .001425, .001425 + tax, f"買賣手續費各 0.1425%（沒算折扣），賣出證交稅 {tax * 100:g}%"
    return .001, .001, "買、賣各算 0.1%（假設值，請換成你自己的費用想）"


def _hold(e: np.ndarray) -> np.ndarray:
    """事件 1＝買、-1＝賣、0＝沒事 → 每天收盤時想不想抱著（沿用最近一次事件）。"""
    # 每個事件編號 2×(第幾天＋1)＋(買＝1)，往下取最大值就是最近一次事件，單數代表是買
    n = np.arange(1, len(e) + 1, dtype=np.int16 if len(e) < 16000 else np.int32)[:, None] * 2
    v = np.where(e != 0, n + (e > 0), 0).astype(n.dtype, copy=False)
    np.maximum.accumulate(v, axis=0, out=v)
    return (v & 1).astype(bool)


def positions(rule: str, df: pd.DataFrame, only: tuple[int, int] | None = None):
    """逐列（第一個數字）產生 (i, 有效欄位, 天數 × 第二個數字 的持有矩陣)。only＝只算某一格。"""
    R = RULES[rule]
    A, B = R["A"], R["B"]
    rows = range(len(A)) if only is None else [only[0]]
    cols = np.arange(len(B)) if only is None else np.array([only[1]])
    c = df["Close"].to_numpy(float)
    n = len(c)
    if rule == "ma":
        cs = np.r_[0.0, np.cumsum(c)]

        def ma(w):
            out = np.full(n, np.nan)
            out[w - 1:] = (cs[w:] - cs[:-w]) / w if w > 1 else c
            return out
        slow = np.column_stack([ma(int(w)) for w in B[cols]])
        for i in rows:
            ok = B[cols] > A[i]
            if ok.any():
                yield i, cols[ok], ma(int(A[i]))[:, None] > slow[:, ok]
    elif rule == "breakout":
        s = df["Close"]
        lows = np.column_stack([c < s.rolling(int(m)).min().shift(1).to_numpy() for m in B[cols]])
        for i in rows:
            up = c > s.rolling(int(A[i])).max().shift(1).to_numpy()
            yield i, cols, _hold(np.where(up[:, None], 1, np.where(lows, -1, 0)).astype(np.int8))
    elif rule == "macd":                                               # EMA 可以相減：柱狀體＝快線那份 − 慢線那份，所以每個天數只要算一次
        spans = sorted({*A[list(rows)].tolist(), *B[cols].tolist()})
        e = pd.DataFrame({w: df["Close"].ewm(span=w, adjust=False).mean() for w in spans})
        z = (e - e.ewm(span=9, adjust=False).mean()).to_numpy()
        at = {w: k for k, w in enumerate(spans)}
        slow = z[:, [at[w] for w in B[cols].tolist()]]
        for i in rows:
            ok = B[cols] > A[i]
            if ok.any():
                m = z[:, at[int(A[i])]][:, None] > slow[:, ok]
                m[:60] = False                                         # 前面還不穩定
                yield i, cols[ok], m
    elif rule == "vol":
        s, x = df["Close"], df["VR"].to_numpy(float)[:, None] >= B[cols] - 1e-9
        low = (c < s.rolling(20).min().shift(1).to_numpy())[:, None]
        for i in rows:
            up = (c > s.rolling(int(A[i])).max().shift(1).to_numpy())[:, None]
            yield i, cols, _hold(np.where(up & x, 1, np.where(low, -1, 0)).astype(np.int8))
    elif rule == "frvp":
        from . import segvol
        for i in rows:
            lv = segvol.levels(df, float(A[i]))[:, None]
            with np.errstate(invalid="ignore"):
                yield i, cols, _hold(np.where(c[:, None] > lv * (1 + B[cols] / 100), 1, np.where(c[:, None] < lv * (1 - B[cols] / 100), -1, 0)).astype(np.int8))
    elif rule == "pull":
        from . import segvol
        for i in rows:
            lv = segvol.levels(df, float(A[i]))
            ok = np.flatnonzero(np.r_[False, lv[1:] != lv[:-1]] & np.isfinite(lv))      # 換到新一段的那幾天
            up = np.zeros(n, bool)
            for q in range(1, len(ok)):
                up[ok[q]:] = lv[ok[q]] > lv[ok[q - 1]]
            g = (c / lv - 1)[:, None] * 100
            with np.errstate(invalid="ignore"):
                yield i, cols, _hold(np.where((np.isfinite(lv) & ~up)[:, None] | (g < -B[cols]), -1, np.where(up[:, None] & (np.abs(g) <= B[cols]), 1, 0)).astype(np.int8))
    elif rule == "boll":
        s = df["Close"]
        for i in rows:
            r = s.rolling(int(A[i]))
            z = ((s - r.mean()) / r.std(ddof=0).replace(0, np.nan)).fillna(0).to_numpy()[:, None]
            yield i, cols, _hold(np.where(z < -B[cols], 1, np.where(z > B[cols], -1, 0)).astype(np.int8))
    else:
        if rule == "kd":
            lo, hi = df["Low"].rolling(9).min(), df["High"].rolling(9).max()
            x = ((df["Close"] - lo) / (hi - lo).replace(0, np.nan) * 100).fillna(50).ewm(alpha=1 / 3, adjust=False).mean().to_numpy().copy()
        else:
            d = df["Close"].diff()
            u, w = (y.ewm(alpha=1 / 14, adjust=False).mean() for y in (d.clip(lower=0), -d.clip(upper=0)))
            x = (100 - 100 / (1 + u / w.replace(0, 1e-12))).fillna(50).to_numpy().copy()
        x[:60] = np.nan                                                # 前面還不穩定
        sell = x[:, None] > B[cols]
        for i in rows:
            ok = B[cols] > A[i]
            if ok.any():
                yield i, cols[ok], _hold(np.where((x < A[i])[:, None], 1, np.where(sell[:, ok], -1, 0)).astype(np.int8))


def fwd(df: pd.DataFrame) -> np.ndarray:
    """第 t 天收盤做的決定，賺到的是 t+1 開盤到 t+2 開盤。最後兩天還沒有結果，用收盤價補最後一段。"""
    o, c = df["Open"].to_numpy(float), df["Close"].to_numpy(float)
    r = np.zeros(len(o))
    r[:-2] = o[2:] / o[1:-1] - 1
    r[-2] = c[-1] / o[-1] - 1
    return r


def grid(rule: str, df: pd.DataFrame, end: int, cb: float, cs: float) -> np.ndarray:
    """前 end 天，每一格的夏普值；買賣次數太少的是 NaN。"""
    R = RULES[rule]
    out = np.full((len(R["A"]), len(R["B"])), np.nan)
    r = fwd(df)[:end]
    r2 = (r * r).astype(np.float32)
    rf = r.astype(np.float32)
    for i, cols, pos in positions(rule, df):
        p = pos[:end]
        q = np.vstack([np.zeros((1, p.shape[1]), bool), p[:-1]])
        buy, sell = p & ~q, ~p & q
        nb, ns = buy.sum(0), sell.sum(0)
        f = p.astype(np.float32)
        m = (rf @ f - cb * nb - cs * ns) / end
        sq = (r2 @ f - 2 * cb * (rf @ buy.astype(np.float32)) + cb * cb * nb + cs * cs * ns) / end
        sd = np.sqrt(np.maximum(sq - m * m, 1e-14))
        out[i, cols] = np.where(ns >= TRADES, m / sd * np.sqrt(252), np.nan)
    return out


def _smooth(g: np.ndarray) -> np.ndarray:
    """每一格和周圍 5×5 的平均；周圍有效的格子不到一半就不算。"""
    p = np.pad(g, 2, constant_values=np.nan)
    w = np.lib.stride_tricks.sliding_window_view(p, (5, 5))
    k = np.isfinite(w).sum((2, 3))
    s = np.where(k >= 13, np.nansum(w, (2, 3)) / np.maximum(k, 1), np.nan)
    return np.where(np.isfinite(g), s, np.nan)


def shuffled(df: pd.DataFrame, rng) -> pd.DataFrame:
    """rng：亂數產生器，或已經抽好的順序。把每一天的漲跌（連同當天的開高低）順序打亂：漲跌的分布和總報酬都一樣，只是沒有規律可以抓。"""
    c = df["Close"].to_numpy(float)
    prev = np.r_[c[0], c[:-1]]
    x = np.column_stack([df[k].to_numpy(float) / prev for k in ("Open", "High", "Low", "Close")])
    ix = rng if isinstance(rng, np.ndarray) else rng.permutation(len(x) - 1)
    x[1:] = x[1:][ix]
    nc = c[0] * np.cumprod(np.r_[1.0, x[1:, 3]])
    y = x * np.r_[c[0], nc[:-1]][:, None]
    y[0] = x[0] * c[0]
    out = pd.DataFrame(y, columns=["Open", "High", "Low", "Close"], index=df.index)
    for k in ("VR", "Volume"):                                         # 那天的量，跟著那天的漲跌一起搬
        if k in df:
            v = df[k].to_numpy(float)
            out[k] = np.r_[v[0], v[1:][ix]]
    return out


def tops(rule: str, base: pd.DataFrame, orders: list, cb: float, cs: float) -> list[float]:
    """每一種打亂的順序，全部數字重試一次，留下第一名的夏普值。"""
    out = []
    for ix in orders:
        z = grid(rule, shuffled(base, ix), len(base), cb, cs)
        out.append(float(np.nanmax(z)) if np.isfinite(z).any() else -9.0)
    return out


def workers() -> int:
    """開幾個幫手：留一顆核心給網頁，最多 8 個。FT_TIMING_WORKERS 可以自己指定，1＝不開。"""
    try:
        return max(1, min(32, int(os.environ["FT_TIMING_WORKERS"])))
    except (KeyError, ValueError):
        pass
    try:
        n = len(os.sched_getaffinity(0))
    except AttributeError:
        n = os.cpu_count() or 1
    return max(1, min(8, n - 1 if n > 2 else n))


def _tops(rule: str, base: pd.DataFrame, orders: list, cb: float, cs: float) -> list[float]:
    """分給幾個幫手一起算；任何一個出錯，那一份就改在這裡算。結果和一個一個算完全相同。"""
    w = min(workers(), max(1, len(orders) // 20))                      # 份量太少時，開程式的時間不划算
    if w < 2:
        return tops(rule, base, orders, cb, cs)
    root = str(Path(__file__).resolve().parents[1])
    keep = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG", "TMPDIR", "LD_LIBRARY_PATH", "SYSTEMROOT")}      # 不把金鑰帶過去
    env = {**keep, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONPATH": os.pathsep.join(x for x in (root, os.environ.get("PYTHONPATH")) if x)}

    def one(part):
        try:
            x = subprocess.run([sys.executable, "-m", "ft_common.timing_worker"], input=pickle.dumps((rule, base, part, cb, cs)), capture_output=True, env=env, timeout=300, check=True)
            got = pickle.loads(x.stdout)  # noqa: S301 — 自己開的程式
            if len(got) != len(part):
                raise ValueError("筆數不對")
            return got
        except Exception as e:  # noqa: BLE001
            log.warning("timing worker: %s %s", type(e).__name__, (getattr(e, "stderr", None) or b"")[-300:])
            return tops(rule, base, part, cb, cs)
    with ThreadPoolExecutor(w) as ex:
        got = list(ex.map(one, [orders[k::w] for k in range(w)]))
    out = [0.0] * len(orders)
    for k, g in enumerate(got):
        out[k::w] = g
    return out


def _path(pos: np.ndarray, r: np.ndarray, cb: float, cs: float) -> np.ndarray:
    q = np.r_[False, pos[:-1]]
    return (1 + pos * r) * (1 - cb * (pos & ~q)) * (1 - cs * (~pos & q)) - 1


def _stats(x: np.ndarray, years: float) -> dict:
    eq = np.cumprod(1 + x)
    sd = x.std()
    return {"total": float(eq[-1] - 1) * 100, "cagr": float(eq[-1] ** (1 / max(years, .1)) - 1) * 100 if eq[-1] > 0 else -100.0,
            "mdd": float((eq / np.maximum.accumulate(np.r_[1.0, eq])[1:] - 1).min()) * 100, "sharpe": float(x.mean() / sd * np.sqrt(252)) if sd > 1e-12 else 0.0}


def by_weather(close: pd.Series, x: np.ndarray, hold: np.ndarray) -> dict | None:
    """把同一段歷史按「當天收盤看到的市場天氣」分開算，看是不是只靠某一種時期（辛普森悖論）。x、hold 是當天收盤後才開始的報酬。"""
    from . import weather
    st = weather.classify(close).to_numpy()
    ok = np.array([v is not None for v in st])
    if ok.sum() < 500:
        return None
    e, rows = np.log1p(x) - np.log1p(hold), []
    for k, (nm, _) in weather.STATES.items():
        m = st == k
        if m.sum() < 60:
            continue
        runs = int((m & ~np.r_[False, m[:-1]]).sum())
        y = lambda v, m=m: float(np.expm1(np.log1p(v[m]).mean() * 252)) * 100  # noqa: E731
        rows.append({"key": k, "name": nm, "share": float(m.sum() / ok.sum()) * 100, "runs": runs, "me": y(x), "hold": y(hold), "sum": float(e[m].sum())})
    if len(rows) < 2:
        return None
    part = sum(q["sum"] for q in rows)
    tot = min(part, float(e.sum()))                                    # 最前面一年還沒有天氣，結論要和整段的總成績一致
    win = [q for q in rows if q["me"] > q["hold"]]
    best = max(rows, key=lambda q: q["sum"])
    if tot > 0 and len(win) <= len(rows) / 2:
        text = f"全部混在一起看比較好，但分開看，{len(rows)} 種天氣裡只有 {len(win)} 種比較好，主要靠「{best['name']}」。天氣一變，結果可能就反過來。"
    elif tot > 0:
        text = f"{len(rows)} 種天氣裡有 {len(win)} 種比一直抱著好，不是只靠某一種時期。" + (f"不過拿掉「{best['name']}」就沒有比較好了。" if tot - best["sum"] <= 0 else "")
    else:
        text = f"全部加起來沒有比較好。{len(rows)} 種天氣裡有 {len(win)} 種比一直抱著好" + (f"（{'、'.join(q['name'] for q in win)}），只挑這種時期來說嘴，就會讓人誤會。" if win else "。")
    return {"rows": rows, "text": text}


def read(sym: str, rule: str = "ma") -> dict:
    if rule not in RULES:
        raise ValueError(f"規則只能是 {'、'.join(r['name'] for r in RULES.values())}")
    day = pd.Timestamp.now().date()

    def go():
        with _run:                                                      # 一次只算一個，不搶網頁的 CPU
            return _read(sym, rule)
    return dict(market.cached(f"timing:{sym}:{rule}:{day}", 12 * 3600, go))


def _read(sym: str, rule: str, shuf: int = SHUF) -> dict:
    df = market.history(sym, "max", "1d")
    if df is None or not len(df):
        raise ValueError("抓不到這檔的歷史價格")
    vol = df["Volume"].astype(float).fillna(0) if "Volume" in df else pd.Series(0.0, index=df.index)
    df = df[["Open", "High", "Low", "Close"]].astype(float).dropna()
    df = df[(df > 0).all(axis=1)]
    if rule in ("vol", "frvp", "pull"):
        v = vol.reindex(df.index)
        if (v > 0).mean() < .9:
            raise ValueError(f"這檔沒有完整的成交量資料，不能測「{RULES[rule]['name']}」")
    if rule in ("frvp", "pull"):
        df["Volume"] = v
    if rule == "vol":
        df["VR"] = (v / v.rolling(20).mean().shift(1)).replace([np.inf, -np.inf], 0).fillna(0)
    df.index = pd.DatetimeIndex(df.index).tz_localize(None).normalize()
    df = df[~df.index.duplicated(keep="last")]
    df = df[df.index >= df.index[-1] - pd.DateOffset(years=YEARS)]
    if len(df) < MIN_DAYS:
        raise ValueError(f"歷史只有 {len(df)} 個交易日，至少要 {MIN_DAYS} 天（約 4 年）才測得準")
    R, (cb, cs, cost_text) = RULES[rule], costs(sym)
    n = len(df)
    cut = int(n * (1 - SEAL))
    r = fwd(df)
    g = grid(rule, df, cut, cb, cs)
    hs = float(r[:cut].mean() / max(r[:cut].std(), 1e-12) * np.sqrt(252))
    ok = np.isfinite(g)
    sm = _smooth(g)
    if ok.sum() < 30 or not np.isfinite(sm).any():
        raise ValueError(f"「{R['name']}」在這檔很少出現買賣訊號，測不出來。換一種規則試試")
    pick = np.unravel_index(np.nanargmax(sm), g.shape)
    best = np.unravel_index(np.nanargmax(g), g.shape)
    rng = np.random.default_rng(int(hashlib.sha1(f"{sym}{rule}".encode()).hexdigest()[:8], 16))
    base = df.iloc[:cut]
    top = _tops(rule, base, [rng.permutation(cut - 1) for _ in range(shuf)], cb, cs)
    top = np.array(top)
    p = float((1 + (top >= g[best] - 1e-9).sum()) / (shuf + 1))
    P = lambda i: next(positions(rule, df, i))[2][:, 0]  # noqa: E731
    pos, pb = P(pick), P(best)
    x, xb = _path(pos, r, cb, cs), _path(pb, r, cb, cs)
    yrs = lambda a, b: (df.index[b - 1] - df.index[a]).days / 365.25  # noqa: E731
    hold = r.copy()
    hold[0] = (1 + hold[0]) * (1 - cb) - 1
    part = {k: {"me": _stats(x[a:b], yrs(a, b)), "hold": _stats(hold[a:b], yrs(a, b)), "best": _stats(xb[a:b], yrs(a, b)), "in": float(pos[a:b].mean()) * 100,
                "trades": int((pos[a:b] & ~np.r_[False, pos[a:b - 1]]).sum())} for k, a, b in (("old", 0, cut), ("new", cut, n))}
    beat = float((g[ok] > hs).mean()) * 100
    around = g[max(0, pick[0] - 2):pick[0] + 3, max(0, pick[1] - 2):pick[1] + 3]
    around = around[np.isfinite(around)]
    near = int((around > hs).sum())
    say = lambda i: R["say"](R["A"][i[0]].item(), R["B"][i[1]].item())  # noqa: E731
    o, w = part["old"], part["new"]
    f = lambda v: f"{v:+.1f}%"  # noqa: E731
    gates = [{"name": "不像是碰巧", "ok": p <= LUCK, "text": f"把漲跌順序打亂 {shuf} 次，亂數裡的第一名有 {p * 100:.1f}% 的機會跟這裡的第一名一樣好（因為有 {len(RULES)} 種規則可以輪流試，要 {LUCK * 100:.1f}% 以下才算過）"},
             {"name": "附近的數字也有用", "ok": near >= .8 * len(around), "text": f"旁邊 {len(around)} 組數字裡，有 {near} 組的「賺的對比震盪」比一直抱著好（八成以上才算過）。全部 {int(ok.sum()):,} 組裡是 {beat:.0f}%"},
             {"name": "以前賺得比一直抱著多", "ok": o["me"]["cagr"] > o["hold"]["cagr"], "text": f"平均每年 {f(o['me']['cagr'])}，一直抱著 {f(o['hold']['cagr'])}"},
             {"name": "沒看過的那段也賺比較多", "ok": w["me"]["cagr"] > w["hold"]["cagr"], "text": f"平均每年 {f(w['me']['cagr'])}，一直抱著 {f(w['hold']['cagr'])}"}]
    good = all(q["ok"] for q in gates)
    calm = w["me"]["mdd"] > w["hold"]["mdd"] + 5 and o["me"]["mdd"] > o["hold"]["mdd"] + 5
    text = ("四關都過，過去看起來有用，但不保證以後也有用。" if good else ("四關都沒過" if not any(q["ok"] for q in gates) else f"四關裡有 {sum(not q['ok'] for q in gates)} 關沒過") + "，看不出來會比一直抱著好。") + (
        f"它的好處是跌得比較淺：以前最多跌 {abs(o['me']['mdd']):.0f}%，一直抱著是 {abs(o['hold']['mdd']):.0f}%，主要是因為有 {100 - o['in']:.0f}% 的時間沒有持股。" if calm else "")
    a, b = np.cumprod(1 + x), np.cumprod(1 + hold)
    keep = sorted({*range(0, n, max(1, n // 700)), n - 1})
    return five._clean({"symbol": sym, "name": twmarket.zh_name(sym) if twmarket.is_tw(sym) else None, "q": {"s": sym, "n": rule}, "rule": rule, "rule_name": R["name"], "what": R["what"],  # noqa: SLF001
                        "rules": [{"key": k, "name": v["name"]} for k, v in RULES.items()], "as_of": str(df.index[-1].date()), "from": str(df.index[0].date()), "cut": str(df.index[cut].date()), "days": n,
                        "n": int(ok.sum()), "ga": R["a"], "gb": R["b"], "A": R["A"].tolist(), "B": R["B"].tolist(), "grid": [[None if not np.isfinite(v) else round(float(v - hs), 3) for v in row] for row in g],
                        "pick": [int(v) for v in pick], "best": [int(v) for v in best], "pick_text": say(pick), "best_text": say(best), "p": p, "beat": beat, "luck_mid": float(np.median(top)) - hs, "best_edge": float(g[best]) - hs,
                        "weather": by_weather(df["Close"], x, hold), "old": o, "new": w, "gates": gates, "ok": good, "calm": bool(calm), "text": text, "cost": cost_text, "index": sym.startswith("^"),
                        "curve": [{"t": str(df.index[i].date()), "a": round(float(a[i]), 4), "b": round(float(b[i]), 4)} for i in keep]})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "luck", "exam", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「買賣時機測試」：用一種固定規則決定什麼時候買、什麼時候賣，試了幾千組數字，和一直抱著比。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 過或沒過照給的寫，不可以改，也不可以說「其實還不錯」。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測。\n"
    "4. 試很多組，一定有幾組碰巧很好，要講清楚。\n5. 不要建議換什麼數字會更好。\n"
    '只輸出 JSON：{"summary":"2～3 句，這個方法有沒有比一直抱著好","luck":"1～2 句，為什麼第一名不能信","exam":"1～2 句，沒看過的那段表現如何","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"標的：{r['symbol']} {r['name'] or ''}；規則：{r['rule_name']}，{r['what']}", f"資料 {r['from']} 到 {r['as_of']}；{r['cut']} 以後的那段沒有拿來挑數字", f"試了 {r['n']} 組，挑出附近也穩定的一組：{r['pick_text']}", f"結論：{r['text']}"]
    L += [f"{g['name']}：{'過' if g['ok'] else '沒過'}，{g['text']}" for g in r["gates"]]
    for k, nm in (("old", "挑數字用的那段"), ("new", "沒看過的那段")):
        x = r[k]
        L.append(f"{nm}：這個方法平均每年 {x['me']['cagr']:+.1f}%、最多跌 {abs(x['me']['mdd']):.0f}%；一直抱著 {x['hold']['cagr']:+.1f}%、最多跌 {abs(x['hold']['mdd']):.0f}%；有 {x['in']:.0f}% 的時間抱著，買了 {x['trades']} 次")
    L.append(f"以前的第一名（{r['best_text']}）：以前平均每年 {r['old']['best']['cagr']:+.1f}%，沒看過的那段 {r['new']['best']['cagr']:+.1f}%")
    if r.get("weather"):
        L.append("分市場天氣看：" + r["weather"]["text"])
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), list(KEYS)), "key": key(r), "as_of": r["as_of"]}
