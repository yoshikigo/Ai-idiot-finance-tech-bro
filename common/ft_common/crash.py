"""大跌有多常見：一天（或一週）跌這麼多，大約幾年會遇到一次？

- 極端值理論的「超過門檻」做法：只拿最差的那一小部分來估尾巴（廣義 Pareto 分布，機率加權矩法），不用全部的日子。
- 同時列出「用一般鐘形曲線算」和「實際發生過幾次」，讓人看到公式會低估多少。
- 誤差範圍：把歷史切成一段一段重新抽 400 次（大跌常常連著來，所以整段抽）。
不靠 AI 計算。
"""
from __future__ import annotations

import hashlib
import math

import numpy as np
import pandas as pd

from . import five, market, twmarket

LEVELS = (3, 5, 7, 10, 15, 20, 30, 40, 50)
TAIL, BOOT, BLOCK, YEARS = .05, 400, 60, 25
SPAN = {"1": ("一天", 1), "5": ("一週", 5)}


def gpd(y: np.ndarray) -> tuple[float, float]:
    """超過門檻的部分 → (形狀 ξ, 尺度 β)。機率加權矩法（Hosking & Wallis），小樣本比較穩。"""
    y = np.sort(y)
    n = len(y)
    a0 = y.mean()
    a1 = float((y * (n - np.arange(1, n + 1)) / (n - 1)).mean())       # E[Y(1−F)]
    k = a0 / (a0 - 2 * a1) - 2
    return float(np.clip(-k, -.5, .9)), float(2 * a0 * a1 / (a0 - 2 * a1))


def tail(loss: np.ndarray, at: np.ndarray) -> np.ndarray:
    """loss＝跌幅（正數代表跌，%）→ 跌超過 at 的機率。門檻以下直接數。"""
    u = np.quantile(loss, 1 - TAIL)
    y = loss[loss > u] - u
    if len(y) < 20 or y.mean() <= 0:
        return np.full(len(at), np.nan)
    xi, b = gpd(y)
    z = np.maximum(at - u, 0) / b
    p = np.exp(-z) if abs(xi) < 1e-6 else np.maximum(1 + xi * z, 0) ** (-1 / xi)
    return np.where(at <= u, [(loss >= a).mean() for a in at], len(y) / len(loss) * p)


def _phi(x: float) -> float:
    return .5 * math.erfc(x / math.sqrt(2))


def often(per_year: float) -> str:
    """一年幾次 → 白話。"""
    if not per_year > 0:
        return "幾乎不會"
    if per_year >= 1.5:
        return f"一年約 {per_year:.0f} 次"
    y = 1 / per_year
    return f"約 {y:.0f} 年一次" if y >= 1.5 and y < 1000 else "約一年一次" if y < 1.5 else "超過 1,000 年一次"


def read(sym: str, n: str = "1") -> dict:
    if n not in SPAN:
        raise ValueError("只能看一天或一週")
    if sym.startswith("FUND:"):
        raise ValueError("基金沒有每天的市價，不能看這個")
    return dict(market.cached(f"crash:{sym}:{n}:{pd.Timestamp.now().date()}", 12 * 3600, lambda: _read(sym, n)))


def _read(sym: str, n: str) -> dict:
    word, step = SPAN[n]
    df = market.history(sym, "max", "1d")
    c = df["Close"].astype(float).dropna() if df is not None and len(df) else pd.Series(dtype=float)
    c.index = pd.DatetimeIndex(c.index).tz_localize(None).normalize()
    c = c[(c > 0) & ~c.index.duplicated(keep="last")]
    if len(c):
        c = c[c.index >= c.index[-1] - pd.DateOffset(years=YEARS)]
    if len(c) < 1250:
        raise ValueError("歷史不到 5 年，大跌的次數太少，估不準")
    s = c.iloc[::-1].iloc[::step].iloc[::-1]
    r = (s / s.shift(1) - 1).dropna()
    limit = twmarket.is_tw(sym) and not sym.startswith("^") and step == 1
    loss = -r.to_numpy() * 100
    if not sym.endswith("-USD") and np.abs(loss).max() > 60:
        raise ValueError("這檔的歷史價格有異常跳動，算出來會不準")
    years = (c.index[-1] - c.index[0]).days / 365.25
    per = len(loss) / years
    mu, sd = float(-loss.mean()), float(loss.std())
    at = np.array([k for k in LEVELS if k >= 1.2 * sd and (not limit or k <= 9)], float)
    if limit:
        at = np.array([k for k in (2, 3, 5, 7, 9) if k >= 1.2 * sd], float)
    p = tail(loss, at)
    top = np.minimum(loss.max() * 2, 95)
    keep = (at <= top) & np.isfinite(p) & (p * per > 1 / 500)
    at, p = at[keep][:7], p[keep][:7]
    if len(at) < 2:
        raise ValueError("大跌的次數太少，估不準")
    rng = np.random.default_rng(int(hashlib.sha1(f"{sym}{n}".encode()).hexdigest()[:8], 16))
    size = max(4, BLOCK // step)
    starts = rng.integers(0, len(loss) - size, (BOOT, math.ceil(len(loss) / size)))
    sim = np.array([tail(loss[(q[:, None] + np.arange(size)).ravel()[:len(loss)]], at) for q in starts])
    lo, hi = np.nanquantile(sim, [.05, .95], axis=0)
    rows = [{"loss": float(a), "seen": int((loss >= a).sum()), "year": float(q * per), "lo": float(x * per), "hi": float(y * per), "bell": _phi((a + mu) / sd) * per,
             "often": often(q * per), "bell_often": often(_phi((a + mu) / sd) * per)} for a, q, x, y in zip(at, p, lo, hi, strict=True)]
    worst = [{"t": str(r.index[i].date()), "loss": float(loss[i])} for i in np.argsort(-loss)[:5]]
    pick = next((q for q in rows if q["year"] < 1), rows[-1])
    ten = next((float(a) for a in np.arange(at[0], 95, .1) if tail(loss, np.array([a]))[0] * per <= .1), None)
    if limit and (ten is None or ten > 9.9):
        ten = None
    text = f"{word}跌 {pick['loss']:g}% 以上，{pick['often']}（過去 {years:.0f} 年真的發生過 {pick['seen']} 次）。用一般的鐘形曲線算，會說{pick['bell_often']}。"
    return five._clean({"symbol": sym, "name": twmarket.zh_name(sym) if twmarket.is_tw(sym) else None, "q": {"s": sym, "n": n}, "n": n, "word": word, "as_of": str(c.index[-1].date()), "from": str(c.index[0].date()), "years": years, "sd": sd,  # noqa: SLF001
                        "text": text, "rows": rows, "worst": worst, "ten": ten, "limit": bool(limit), "used": int((loss > np.quantile(loss, 1 - TAIL)).sum())})


KEYS = ("summary", "why", "range", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「大跌有多常見」：這檔跌這麼多，大約幾年會遇到一次。使用者會給你「已經算好」的結果。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以預測什麼時候會跌。\n3. 「幾年一次」是平均，不是固定間隔，要講清楚。\n"
    '只輸出 JSON：{"summary":"2～3 句","why":"1～2 句，為什麼鐘形曲線會低估","range":"1～2 句，為什麼只能給範圍","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"標的：{r['symbol']} {r['name'] or ''}，{r['from']} 到 {r['as_of']}，看{r['word']}的跌幅。{r['text']}"]
    L += [f"{r['word']}跌 {q['loss']:g}% 以上：估計{q['often']}，發生過 {q['seen']} 次，鐘形曲線說{q['bell_often']}" for q in r["rows"]]
    L += [f"最慘的一次：{r['worst'][0]['t']} 跌 {r['worst'][0]['loss']:.1f}%"]
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), list(KEYS)), "key": key(r), "as_of": r["as_of"]}
