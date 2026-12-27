"""選擇權牆：還沒結清的選擇權（未平倉量）集中在哪些履約價。規則計算，不靠 AI。

上面的牆＝現價以上、Call 未平倉最多的履約價；下面的牆＝現價以下、Put 未平倉最多的履約價。
只數張數，不估計造市商避險（GEX）：那要先假設造市商站在哪一邊，公開資料看不出來。
每天存一筆，累積夠久才檢查「牆是不是真的比較難突破」；過去的未平倉量沒有免費來源，不能回頭補。
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import logging
import math
import os
import re
import threading
import time
from pathlib import Path

import numpy as np
import pandas as pd

from . import five, market, toolkit
from .vprofile import _p

log = logging.getLogger("ft.walls")
TAIFEX = "https://openapi.taifex.com.tw/v1/DailyMarketReportOpt"
DERIBIT = "https://www.deribit.com/api/v2/public/get_book_summary_by_currency"
HEAD = {"User-Agent": "fin-terminal"}
TW, COINS = "^TWII", {"BTC-USD": "BTC", "ETH-USD": "ETH"}
DEFAULT = ("SPY", "QQQ", TW, "BTC-USD", "ETH-USD")
DAYS, MAX_EXP, KEEP = 45, 16, 25                   # 只看 45 天內到期；最多抓 16 個到期日；每天最多自動存 25 檔
H, NEED, CLEAR = 10, 20, 1.5                       # 往後看 10 個交易日；不重疊的樣本要 20 次；比第二名多一半才算明顯
WHAT = {
    "call": "Call 是「約定價買進」的權利，常被拿來押漲。很多張集中在同一個價位，就叫牆。常聽到的說法是：漲到這裡會比較難再往上。",
    "put": "Put 是「約定價賣出」的權利，常被拿來押跌或當保險。常聽到的說法是：跌到這裡會比較有支撐。",
    "ratio": "Put 張數除以 Call 張數。大於 1 代表 Put 比較多，可能是押跌，也可能只是替手上的股票買保險，光看數字分不出來。",
    "expiry": "選擇權有期限，到期後就消失，牆也會跟著不見或搬家。",
}
_lock = threading.Lock()


def supported(sym: str) -> bool:
    return sym == TW or sym in COINS or bool(re.fullmatch(r"[A-Z]{1,5}(-[A-Z])?", sym))


# ------------------------------------------------------------------ 抓資料 → DataFrame[exp, strike, side, oi]
def _get(url: str, params: dict | None = None):
    import httpx
    r = httpx.get(url, params=params, timeout=30, headers=HEAD, follow_redirects=True)
    r.raise_for_status()
    return r.json()


def tw_expiry(code: str) -> dt.date | None:
    """期交所的到期代號 → 到期日。202701＝第三個星期三；202701W1＝第一個星期三；202701F2＝第二個星期五（遇假日會順延，這裡不管）。"""
    m = re.fullmatch(r"(\d{4})(\d{2})(?:([WF])(\d))?", code.strip())
    if not m or not 1 <= int(m[2]) <= 12:
        return None
    first, wd = dt.date(int(m[1]), int(m[2]), 1), 4 if m[3] == "F" else 2
    return first + dt.timedelta(days=(wd - first.weekday()) % 7 + 7 * (int(m[4] or 3) - 1))


def _num(v) -> float:
    try:
        x = float(str(v).replace(",", ""))
    except ValueError:
        return 0.0
    return x if math.isfinite(x) and x > 0 else 0.0


def parse_taifex(rows: list[dict]) -> tuple[str, pd.DataFrame]:
    """→ (資料日期, 表)。只留台指選擇權；同一個契約有一般和盤後兩列，盤後那列沒有未平倉量，取大的。"""
    out, day = {}, ""
    for x in rows:
        if str(x.get("Contract", "")).strip() != "TXO":
            continue
        e, k, side = tw_expiry(str(x.get("ContractMonth(Week)", ""))), _num(x.get("StrikePrice")), str(x.get("CallPut", "")).strip()
        side = {"買權": "C", "Call": "C", "C": "C", "賣權": "P", "Put": "P", "P": "P"}.get(side)
        if not (e and k and side):
            continue
        d = re.sub(r"\D", "", str(x.get("Date", "")))
        day = max(day, d)
        q = (d, e, k, side)
        out[q] = max(out.get(q, 0.0), _num(x.get("OpenInterest")))
    if len(day) != 8:
        raise ValueError("期交所沒有回傳台指選擇權的資料，可能是格式改了")
    return f"{day[:4]}-{day[4:6]}-{day[6:]}", pd.DataFrame([(*q[1:], v) for q, v in out.items() if q[0] == day], columns=["exp", "strike", "side", "oi"])


def parse_deribit(rows: list[dict]) -> pd.DataFrame:
    out = []
    for x in rows:
        m = re.fullmatch(r"[A-Z]+-(\d{1,2}[A-Z]{3}\d{2})-(\d+)-([CP])", str(x.get("instrument_name", "")))
        if m:
            out.append((dt.datetime.strptime(m[1].title(), "%d%b%y").date(), float(m[2]), m[3], _num(x.get("open_interest"))))
    return pd.DataFrame(out, columns=["exp", "strike", "side", "oi"])


def pick_expiries(exps: list[str], day: dt.date) -> list[str]:
    """45 天內的到期日，最多 16 個。天天到期的標的（SPY）太多，先留每月第三個星期五（量最大），再從近的補。"""
    ok = [e for e in exps if 0 < (dt.date.fromisoformat(e) - day).days <= DAYS]
    month = [e for e in ok if (d := dt.date.fromisoformat(e)).weekday() == 4 and 15 <= d.day <= 21]
    return sorted((month + [e for e in ok if e not in month])[:MAX_EXP])


def _us(sym: str, day: dt.date) -> pd.DataFrame:
    t = market._yf().Ticker(sym)  # noqa: SLF001
    exps = list(t.options or [])
    if not exps:
        raise ValueError(f"{sym} 沒有掛牌選擇權")
    out = []
    for e in pick_expiries(exps, day):
        ch = t.option_chain(e)
        for side, x in (("C", ch.calls), ("P", ch.puts)):
            out += [(dt.date.fromisoformat(e), float(k), side, _num(v)) for k, v in zip(x["strike"], x["openInterest"], strict=True)]
    return pd.DataFrame(out, columns=["exp", "strike", "side", "oi"])


def _fake(sym: str, spot: float, day: dt.date) -> pd.DataFrame:
    rng = np.random.default_rng(sum(map(ord, sym)))
    step = float(f"{spot * .01:.0e}")
    ks = np.arange(round(spot * .75 / step), round(spot * 1.25 / step) + 1) * step
    out = []
    for w in (5, 12, 26, 40):
        for side, c in (("C", 1.05), ("P", .94)):
            v = 4000 * np.exp(-((ks / spot - c) / .06) ** 2) * rng.uniform(.5, 1.2, len(ks))
            v[int(np.abs(ks - spot * c).argmin())] *= 2.6
            out += [(day + dt.timedelta(days=w), float(k), side, float(round(q))) for k, q in zip(ks, v, strict=True)]
    return pd.DataFrame(out, columns=["exp", "strike", "side", "oi"])


def fetch(sym: str) -> tuple[pd.DataFrame, pd.DataFrame]:
    """→ (選擇權, 截到資料日的日線)。"""
    df = toolkit._hist(sym, "5y")  # noqa: SLF001
    if market.FAKE:
        return _fake(sym, float(df["Close"].iloc[-1]), df.index[-1].date()), df
    if sym == TW:
        day, o = parse_taifex(_get(TAIFEX))
        df = df[df.index <= day]
        if not len(df) or str(df.index[-1].date()) != day:
            raise ValueError(f"期交所的資料是 {day}，但還沒有那天的加權指數，晚一點再看")
        return o, df
    if sym in COINS:
        return parse_deribit(_get(DERIBIT, {"currency": COINS[sym], "kind": "option"})["result"]), df
    return _us(sym, df.index[-1].date()), df


# ------------------------------------------------------------------ 計算
def _span(sym: str) -> float:
    return .15 if sym == TW else .3 if sym in COINS else .2


def wall(o: pd.DataFrame, spot: float, side: str, span: float) -> dict | None:
    """現價以上（C）或以下（P），span 以內未平倉最多的履約價。"""
    s = o[(o.side == side) & (o.oi > 0)]
    s = s[(s.strike >= spot) & (s.strike <= spot * (1 + span))] if side == "C" else s[(s.strike <= spot) & (s.strike >= spot * (1 - span))]
    g = s.groupby("strike").oi.sum()
    if len(g) < 3:
        return None
    k = float(g.idxmax())
    top = g.sort_values(ascending=False)
    exp = s[s.strike == k].groupby("exp").oi.sum()
    return {"strike": k, "oi": float(top.iloc[0]), "dist": (k / spot - 1) * 100, "share": float(top.iloc[0] / g.sum() * 100),
            "second": float(top.index[1]), "second_oi": float(top.iloc[1]), "clear": bool(top.iloc[0] >= CLEAR * top.iloc[1]),
            "exp": str(exp.idxmax()), "exp_share": float(exp.max() / exp.sum() * 100)}


def moves(df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """每一天：往後 H 天最高、最低離當天收盤多遠（用當天以前 20 天的波動當單位），和當天的波動。後面不足 H 天的是 NaN。"""
    c, hi, lo = (df[k].to_numpy(float) for k in ("Close", "High", "Low"))
    sg = pd.Series(np.log(c)).diff().rolling(20).std().to_numpy() * math.sqrt(H)
    up, dn = np.full(len(c), np.nan), np.full(len(c), np.nan)
    if len(c) > H:
        w = np.lib.stride_tricks.sliding_window_view
        up[:-H], dn[:-H] = np.log(w(hi[1:], H).max(1) / c[:-H]), np.log(w(lo[1:], H).min(1) / c[:-H])
    with np.errstate(divide="ignore", invalid="ignore"):
        return up / sg, dn / sg, sg


def reach(z: np.ndarray, sg: float, dist: float) -> float | None:
    """以前波動差不多的時候，H 天內走到這麼遠（dist %）的比例。"""
    z = z[np.isfinite(z)]
    if len(z) < 250 or not sg > 0:
        return None
    q = math.log(1 + dist / 100) / sg
    return float((z >= q).mean() if dist >= 0 else (z <= q).mean())


def _tail(ps: list[float], x: int) -> tuple[float, float]:
    """各次機率不同時，次數 ≤x、≥x 的機率（Poisson-binomial，直接算）。"""
    d = np.array([1.0])
    for p in ps:
        d = np.convolve(d, [1 - p, p])
    return float(d[:x + 1].sum()), float(d[x:].sum())


def record(days: dict, df: pd.DataFrame) -> dict:
    """存檔的每一道牆，之後 H 個交易日有沒有被突破，和「同樣遠、但沒有牆」平常會走到的比例比。只取不重疊的日子。"""
    up, dn, sg = moves(df)
    pos = {str(d.date()): i for i, d in enumerate(df.index)}
    c, hi, lo = (df[k].to_numpy(float) for k in ("Close", "High", "Low"))
    got, last = {"call": [], "put": []}, -H
    for day in sorted(days):
        i = pos.get(day)
        if i is None or i + H >= len(c) or i - last < H:
            continue
        x, last = days[day], i
        for k, z in (("call", up), ("put", dn)):
            if not x.get(k):
                continue
            r = x[k] / x["spot"]
            p = reach(z[:max(0, i - H + 1)], sg[i], (r - 1) * 100)     # 只用當時已經走完的日子
            if p is not None:
                got[k].append((bool(hi[i + 1:i + H + 1].max() / c[i] >= r) if k == "call" else bool(lo[i + 1:i + H + 1].min() / c[i] <= r), p))
    rows = []
    for k, nm in (("call", "上面的牆"), ("put", "下面的牆")):
        v = got[k]
        r = {"key": k, "name": nm, "n": len(v), "note": "次數還不夠"}
        if v:
            r |= {"broke": sum(a for a, _ in v) / len(v) * 100, "usual": sum(p for _, p in v) / len(v) * 100}
        if len(v) >= NEED:
            a, b = _tail([p for _, p in v], sum(q for q, _ in v))
            r["note"] = "比平常難突破" if a <= .025 else "比平常容易突破" if b <= .025 else "看不出差別"
        rows.append(r)
    n, ready = min(r["n"] for r in rows), any(r["n"] >= NEED for r in rows)
    if not ready:
        text = f"已經存了 {len(days)} 天，還不能下結論。要看完 {NEED} 段各 {H} 個交易日（大約 {NEED * H} 個交易日），才能檢查牆有沒有用。"
    else:
        good = [r["name"] for r in rows if r["note"] == "比平常難突破"]
        text = f"{'、'.join(good)}確實比同樣遠的一般價位難突破。這是過去紀錄，不保證以後一樣。" if good else "牆沒有比同樣遠的一般價位更難突破，所以別把它當成一定擋得住。"
    return {"rows": rows, "days": len(days), "n": n, "ready": ready, "need": NEED, "horizon": H, "since": min(days) if days else None, "text": text}


# ------------------------------------------------------------------ 存檔（只有公開市場數字）
def _file() -> Path:
    return Path(os.environ.get("FT_DATA", "/data")) / "walls.json"


def _load() -> dict:
    try:
        d = json.loads(_file().read_text())
        return d if isinstance(d, dict) else {}
    except (OSError, ValueError):
        return {}


def save(sym: str, day: str, spot: float, up: dict | None, dn: dict | None) -> dict:
    """同一天只留第一次看到的，之後不改。→ 這一檔全部的存檔。"""
    with _lock:
        d = _load()
        x = d.setdefault(sym, {})
        if day not in x:
            x[day] = {"spot": spot, "call": up and up["strike"], "put": dn and dn["strike"]}
            f = _file()
            f.parent.mkdir(parents=True, exist_ok=True)
            t = f.with_suffix(".tmp")
            t.write_text(json.dumps(d))
            t.replace(f)
        return dict(x)


def loop_forever():
    """每 6 小時存一次：固定五檔，加上有人看過的（最多 25 檔，最近還在存的優先）。"""
    time.sleep(420)
    while True:
        seen = _load()
        for s in list(dict.fromkeys([*DEFAULT, *sorted(seen, key=lambda k: max(seen[k], default=""), reverse=True)]))[:KEEP]:
            try:
                read(s)
            except Exception as e:  # noqa: BLE001
                log.info("walls %s: %s", s, type(e).__name__ if not isinstance(e, ValueError) else e)
            time.sleep(5)
        time.sleep(6 * 3600)


# ------------------------------------------------------------------ 讀
def read(sym: str) -> dict:
    if not supported(sym):
        raise ValueError("選擇權牆目前只支援美股和美國 ETF、比特幣、以太幣、台股大盤。台股個股和 ETF 可以改看大盤：輸入「選擇權牆 大盤」")
    return dict(market.cached(f"walls:{sym}", 3600, lambda: _read(sym)))


def _md(e: str) -> str:
    return f"{int(e[5:7])}/{int(e[8:10])}"


def _read(sym: str) -> dict:
    o, df = fetch(sym)
    spot, day = float(df["Close"].iloc[-1]), df.index[-1].date()
    o = o[[0 < (e - day).days <= DAYS for e in o.exp]]
    if not len(o) or o.oi.sum() <= 0:
        raise ValueError("現在抓不到未平倉量（資料來源有時會暫時全部是 0），晚一點再看")
    span = _span(sym)
    up, dn = wall(o, spot, "C", span), wall(o, spot, "P", span)
    if not up and not dn:
        raise ValueError("附近的價位幾乎沒有人留著選擇權，看不出牆")
    zu, zd, sg = moves(df)
    unit = "顆" if sym in COINS else "口" if sym == TW else "張"
    items = []
    for k, w, z, nm, side in (("call", up, zu, "上面的牆", "Call"), ("put", dn, zd, "下面的牆", "Put")):
        if not w:
            items.append({"key": k, "name": nm, "value": "沒有", "text": f"{span * 100:.0f}% 以內沒有足夠的 {side}，看不出牆。"})
            continue
        p = w["reach"] = reach(z, float(sg[-1]), w["dist"])
        far = f"離現在 {abs(w['dist']):.1f}%。"
        size = f"這裡有 {w['oi']:,.0f} {unit} {side}，" + (f"明顯比第二名（{_p(w['second'])}）多。" if w["clear"] else f"但第二名（{_p(w['second'])}）也有 {w['second_oi']:,.0f} {unit}，不算很突出。")
        items.append({"key": k, "name": nm, "value": _p(w["strike"]), "text": far + size + (f"以前波動差不多的時候，{H} 個交易日內走到這麼遠的比例大約 {p * 100:.0f}%。" if p is not None else "")})
    near = o[(o.strike >= spot * (1 - span)) & (o.strike <= spot * (1 + span))]
    c, p = (float(near[near.side == s].oi.sum()) for s in "CP")
    if c:
        items.append({"key": "ratio", "name": "Put 和 Call 的比", "value": f"{p / c:.2f}", "text": f"附近的 Put 有 {p:,.0f} {unit}，Call 有 {c:,.0f} {unit}。"})
    ex = near.groupby("exp").oi.sum()
    e0, e1 = str(ex.index.min()), str(ex.idxmax())
    items.append({"key": "expiry", "name": "什麼時候會變", "value": _md(e1), "text": f"{_md(e1)} 到期的最多，佔 {ex.max() / ex.sum() * 100:.0f}%。最近的一次到期是 {_md(e0)}，佔 {ex.iloc[0] / ex.sum() * 100:.0f}%；到期後這些就會消失。"})
    for it in items:
        it["what"] = WHAT[it["key"]]
    g = near.pivot_table(index="strike", columns="side", values="oi", aggfunc="sum", fill_value=0).reindex(columns=["C", "P"], fill_value=0)
    g = g.loc[g.sum(axis=1).nlargest(60).index].sort_index()
    days = save(sym, str(day), spot, up, dn)
    lab = "看不出上面或下面的牆" if not (up and dn) else f"{_p(dn['strike'])}～{_p(up['strike'])} 之間"
    return five._clean({"symbol": sym, "name": {TW: "台股大盤", "BTC-USD": "比特幣", "ETH-USD": "以太幣"}.get(sym, sym), "as_of": str(day), "close": spot, "label": lab,  # noqa: SLF001
                        "call": up, "put": dn, "unit": unit, "items": items, "expiries": len(ex), "within": DAYS, "span": span * 100,
                        "source": "台灣期貨交易所" if sym == TW else "Deribit" if sym in COINS else "Yahoo Finance",
                        "bars": [{"k": float(k), "c": float(r.C), "p": float(r.P)} for k, r in g.iterrows()], "record": record(days, df)})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "call", "put", "ratio", "expiry", "record", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「選擇權牆」：還沒結清的選擇權集中在哪些價位。使用者會給你「已經算好」的結果。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以預測漲跌或目標價。\n3. 牆只是很多人的約定集中在那裡，不可以說成一定擋得住。\n"
    "4. 不可以說這些人是看漲還是看跌，每一張都有買方也有賣方，也可能只是保險。\n5. 歷史檢查的結論照給的寫，還不能下結論就說還不能。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體在說什麼","call":"1～2 句，上面的牆","put":"1～2 句，下面的牆","ratio":"1～2 句","expiry":"1～2 句","record":"1 句，歷史檢查說了什麼","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"標的：{r['name']}（{r['symbol']}），資料日 {r['as_of']}，價格 {_p(r['close'])}，只看 {r['within']} 天內到期的選擇權，兩道牆在 {r['label']}"]
    L += [f"{i['key']}｜{i['name']}｜{i['value']}｜{i['text']}｜這是什麼：{i['what']}" for i in r["items"]]
    L.append(f"record｜歷史檢查：{r['record']['text']}")
    L += [f"{x['name']}：{x['n']} 次裡被突破 {x['broke']:.0f}%，同樣遠的一般價位平常是 {x['usual']:.0f}%，{x['note']}" for x in r["record"]["rows"] if "broke" in x and r["record"]["ready"]]
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), KEYS), "key": key(r), "as_of": r["as_of"]}
