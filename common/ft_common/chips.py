"""籌碼溫度（台股、美股、加密貨幣）：期貨大戶押哪一邊、選擇權的 Put/Call 比，和自己平常比、和以前比。

- 台股：期交所每日「三大法人－區分各期貨契約（臺股期貨）」和「臺指選擇權 Put/Call 比」。前者期交所只留約三年，所以抓到的都存起來。
- 美股、加密貨幣：美國 CFTC 每週交易人部位報告（TFF，只看期貨），E-mini S&P 500 與 CME 比特幣期貨。週二的部位，週五才公布。
- 美股 Put/Call：SPY 近兩個月到期的選擇權未平倉（Yahoo）；加密：Deribit 全部比特幣、以太幣選擇權未平倉。這兩個沒有免費歷史，從裝好那天開始自己記。
一個來源抓不到不影響其他的。
"""
from __future__ import annotations

import csv
import datetime as dt
import hashlib
import io
import json
import logging
import os
import threading
import time
from pathlib import Path

import numpy as np
import pandas as pd

from . import five, market

log = logging.getLogger("ft.chips")
TAIFEX = "https://www.taifex.com.tw/cht/3/"
CFTC = "https://publicreporting.cftc.gov/resource/gpe5-46if.json"
DERIBIT = "https://www.deribit.com/api/v2/public/get_book_summary_by_currency"
HEAD = {"User-Agent": "fin-terminal"}
WHO = {"外資": "外資", "投信": "投信", "自營": "自營商"}
ZN = ("比平常偏空", "和平常差不多", "比平常偏多")
PACE = 1.5                 # 期交所每次請求之間休息幾秒
CONF = {
    "tw": {"symbol": "TW", "title": "台股籌碼溫度", "bench": "^TWII", "bname": "加權指數", "head": "外資", "since": "2021-01-01", "win": 120, "winname": "近半年", "step": 20, "lag": 0, "fwd": 20, "fwdname": "20 個交易日",
           "every": "每 20 個交易日看一次", "src": "臺灣期貨交易所", "url": "https://www.taifex.com.tw/cht/3/futContractsDate"},
    "us": {"symbol": "US", "title": "美股籌碼溫度", "bench": "^GSPC", "bname": "S&P 500", "head": "資產管理公司", "since": "2006-01-01", "win": 156, "winname": "近三年", "step": 4, "lag": 3, "fwd": 20, "fwdname": "20 個交易日",
           "every": "每 4 週看一次", "code": "13874A", "src": "美國 CFTC", "url": "https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm"},
    "crypto": {"symbol": "CRYPTO", "title": "比特幣籌碼溫度", "bench": "BTC-USD", "bname": "比特幣", "head": "資產管理公司", "since": "2017-12-01", "win": 156, "winname": "近三年", "step": 4, "lag": 3, "fwd": 28, "fwdname": "28 天",
               "every": "每 4 週看一次", "code": "133741", "src": "美國 CFTC", "url": "https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm"},
}
_lock = threading.Lock()
_fill = threading.Lock()


# ------------------------------------------------------------------ 存檔
def _file() -> Path:
    return Path(os.environ.get("FT_DATA", "/data")) / "chips.json"


def _load() -> dict:
    try:
        d = json.loads(_file().read_text())
    except (OSError, ValueError):
        d = {}
    return {k: d.get(k) or {} for k in ("inst", "pcr", "spy", "btc", "eth", "asked")}


def _merge(**parts: dict):
    with _lock:
        d = _load()
        for k, v in parts.items():
            d[k].update(v)
        f = _file()
        f.parent.mkdir(parents=True, exist_ok=True)
        t = f.with_suffix(".tmp")
        t.write_text(json.dumps(d))
        t.replace(f)


# ------------------------------------------------------------------ 期交所
def parse_csv(body: bytes, need: tuple[str, ...]) -> list[dict]:
    """期交所下載的 CSV（cp950）。查詢被拒絕時它回 200 和一頁 HTML，不是錯誤碼。"""
    t = body.decode("cp950", errors="replace").lstrip("\ufeff")
    if t.lstrip()[:1] == "<" or "DateTime error" in t:
        raise ValueError("期交所沒有這段期間的資料")
    rows = [r for r in csv.reader(io.StringIO(t)) if r and r[0].strip()]
    if not rows:
        return []
    head = [x.strip() for x in rows[0]]
    miss = [x for x in need if x not in head]
    if miss:
        raise ValueError(f"期交所的欄位改了（少了 {miss[0]}）")
    ix = {x: head.index(x) for x in need}
    return [{x: r[i].strip() for x, i in ix.items()} for r in rows[1:] if len(r) > max(ix.values())]


def _post(path: str, a: dt.date, b: dt.date, **form) -> bytes:
    from .twhttp import fetch
    return fetch(TAIFEX + path, method="POST", data={"queryStartDate": f"{a:%Y/%m/%d}", "queryEndDate": f"{b:%Y/%m/%d}", **form}, headers=HEAD, timeout=60)


def _inst(a: dt.date, b: dt.date) -> dict:
    out: dict = {}
    for r in parse_csv(_post("futContractsDateDown", a, b, commodityId="TXF"), ("日期", "商品名稱", "身份別", "多空未平倉口數淨額")):
        who = next((v for k, v in WHO.items() if r["身份別"].startswith(k)), None)
        if who and r["商品名稱"] in ("臺股期貨", "台股期貨"):
            out.setdefault(r["日期"].replace("/", "-"), {})[who] = int(r["多空未平倉口數淨額"].replace(",", ""))
    return out


def _pcr(a: dt.date, b: dt.date) -> dict:
    out = {}
    for r in parse_csv(_post("pcRatioDown", a, b), ("日期", "買賣權未平倉量比率%")):
        try:
            out[r["日期"].replace("/", "-")] = float(r["買賣權未平倉量比率%"].replace(",", ""))
        except ValueError:
            continue
    return out


def fill_tw(back: bool = False):
    """補齊台股資料：最近一段每次都抓；back=True 時往回補到三年前（只補沒問過的區段，每次請求間隔 1.5 秒）。"""
    if market.FAKE or not _fill.acquire(blocking=False):
        return
    try:
        today = dt.date.today()
        err = None
        for name, fn, span in (("inst", _inst, 88), ("pcr", _pcr, 28)):
            b = today
            floor = today - dt.timedelta(days=3 * 365 - 7)
            first = True
            while b > floor:
                a = max(b - dt.timedelta(days=span - 1), floor)
                k = f"{name}:{a}:{b}"
                have = _load()
                known = [d for d in have[name] if a.isoformat() <= d <= b.isoformat()]
                if first or (len(known) < (b - a).days * .5 and k not in have["asked"]):
                    try:
                        got = fn(a, b)
                        _merge(**{name: got}, **({} if first else {"asked": {k: today.isoformat()}}))
                    except Exception as e:  # noqa: BLE001
                        err = err or e
                        if first:
                            break                                    # 最近的都抓不到，就不用再往回問
                    time.sleep(PACE)
                first = False
                if not back:
                    break
                b = a - dt.timedelta(days=1)
        if err:
            raise err
    finally:
        _fill.release()


# ------------------------------------------------------------------ 美國與加密
def _get(url: str, params: dict):
    import httpx
    r = httpx.get(url, params=params, timeout=40, headers=HEAD, follow_redirects=True)
    r.raise_for_status()
    return r.json()


def cot(code: str) -> pd.DataFrame:
    """每週：資產管理公司、避險基金的淨部位（口）。索引＝部位日（週二）。"""
    def load():
        if market.FAKE:
            ix = pd.date_range(end=dt.date.today() - dt.timedelta(days=4), periods=620, freq="W-TUE")
            rng = np.random.default_rng(int(code[:5]))
            f = lambda m, s: m + s * np.sin(np.arange(620) / 17) + np.cumsum(rng.normal(0, s / 12, 620))  # noqa: E731
            k = 1 if code.startswith("138") else .01
            return pd.DataFrame({"資產管理公司": f(7e5 * k, 2e5 * k).round(), "避險基金": f(-3e5 * k, 1.5e5 * k).round()}, index=ix)
        rows = _get(CFTC, {"$select": "report_date_as_yyyy_mm_dd,asset_mgr_positions_long,asset_mgr_positions_short,lev_money_positions_long,lev_money_positions_short",
                           "$where": f"cftc_contract_market_code='{code}'", "$order": "report_date_as_yyyy_mm_dd", "$limit": 5000})
        d = {}
        for r in rows:
            try:
                d[pd.Timestamp(r["report_date_as_yyyy_mm_dd"][:10])] = (float(r["asset_mgr_positions_long"]) - float(r["asset_mgr_positions_short"]), float(r["lev_money_positions_long"]) - float(r["lev_money_positions_short"]))
            except (KeyError, TypeError, ValueError):
                continue
        if len(d) < 60:
            raise ValueError("CFTC 回傳的資料太少")
        return pd.DataFrame.from_dict(d, orient="index", columns=["資產管理公司", "避險基金"]).sort_index()
    return market.cached(f"cot:{code}", 6 * 3600, load)


def deribit_ratio(rows: list[dict]) -> float:
    """Put 未平倉 ÷ Call 未平倉 ×100。商品名稱最後一碼是 P 或 C。"""
    s = {"P": 0.0, "C": 0.0}
    for r in rows:
        k = str(r.get("instrument_name", ""))[-2:]
        if k in ("-P", "-C"):
            s[k[1]] += float(r.get("open_interest") or 0)
    if s["C"] <= 0 or s["P"] <= 0:
        raise ValueError("Deribit 沒有未平倉資料")
    return s["P"] / s["C"] * 100


def spy_ratio() -> float:
    t = market._yf().Ticker("SPY")  # noqa: SLF001
    end = (dt.date.today() + dt.timedelta(days=60)).isoformat()
    exps = [e for e in t.options or [] if e <= end]
    exps = exps[:: max(1, len(exps) // 10)][:10]
    p = c = 0.0
    for e in exps:
        ch = t.option_chain(e)
        c += float(ch.calls["openInterest"].fillna(0).sum())
        p += float(ch.puts["openInterest"].fillna(0).sum())
    if c < 1e5 or p < 1e5:
        raise ValueError("Yahoo 現在沒有 SPY 未平倉資料")
    return p / c * 100


def snap(name: str) -> dict:
    """今天的 Put/Call 比；一天記一次，回全部紀錄。"""
    d, today = _load()[name], dt.date.today().isoformat()
    if today not in d and not market.FAKE:
        v = spy_ratio() if name == "spy" else deribit_ratio(_get(DERIBIT, {"currency": name.upper(), "kind": "option"})["result"])
        _merge(**{name: {today: round(v, 1)}})
        d = {**d, today: round(v, 1)}
    return d


def loop_forever():
    """每 6 小時：補台股資料、記一次沒有歷史的 Put/Call 比。"""
    time.sleep(240)
    while True:
        for name, fn in (("tw", lambda: fill_tw(True)), ("spy", lambda: snap("spy")), ("btc", lambda: snap("btc")), ("eth", lambda: snap("eth"))):
            try:
                fn()
            except Exception as e:  # noqa: BLE001
                log.info("chips %s: %s", name, e)
        time.sleep(6 * 3600)


# ------------------------------------------------------------------ 計算
def _rank(s: pd.Series, win: int) -> pd.Series:
    """每一天的值，比「它自己和之前 win 筆」裡百分之幾的時候高。只用當時看得到的資料。"""
    return s.rolling(win, min_periods=max(20, win // 2)).apply(lambda w: (w[:-1] < w[-1]).mean() * 100, raw=True)


def _zone(p: float) -> int:
    return 0 if p < 100 / 3 else 2 if p > 200 / 3 else 1


def record(rank: pd.Series, close: pd.Series, c: dict) -> dict | None:
    """以前在各區時，大盤之後的漲跌。公布後的下一個交易日收盤才算進場；每次互不重疊。"""
    r, v, z, since = rank.dropna(), [], [], None
    for t in r.index[::-1][:: c["step"]]:
        i = close.index.searchsorted(t + pd.Timedelta(days=c["lag"]), side="right")
        if i + c["fwd"] >= len(close) or i == 0:
            continue
        v.append((close.iloc[i + c["fwd"]] / close.iloc[i] - 1) * 100)
        z.append(_zone(float(r[t])))
        since = str(t.date())
    if len(v) < 24:
        return None
    v, z = np.array(v, float), np.array(z)
    rows = []
    for k, name in enumerate(ZN):
        a, b, t = v[z == k], v[z != k], 0.0
        if len(a) >= 10 and len(b) >= 10:
            se = np.sqrt(a.var(ddof=1) / len(a) + b.var(ddof=1) / len(b))
            t = float((a.mean() - b.mean()) / se) if se > 0 else 0.0
        rows.append({"name": name, "n": len(a), "up": float((a > 0).mean()) if len(a) else None, "mean": float(a.mean()) if len(a) else None,
                     "note": "次數太少" if len(a) < 10 else "看不出差別" if abs(t) <= 2.5 else "之後通常比較好" if t > 0 else "之後通常比較差"})
    sig = [x["name"] for x in rows if x["note"].startswith("之後")]
    return {"rows": rows, "n": len(v), "since": since, "base": {"up": float((v > 0).mean()), "mean": float(v.mean())},
            "text": f"只有「{'、'.join(sig)}」之後和其他時候明顯不同，但以前這樣不代表以後也會。" if sig else "看不出明顯差別，所以它只能告訴你大戶現在站哪邊，不能拿來猜接下來漲或跌。"}


WHAT = {"外資": "外國機構在臺股期貨（大台）上，押漲的口數減掉押跌的口數。", "投信": "台灣的基金公司，在臺股期貨上押漲減押跌的口數。", "自營商": "證券商、期貨商用自己的錢，在臺股期貨上押漲減押跌的口數。",
        "資產管理公司": "退休基金、共同基金、ETF 發行商這類長期資金，在期貨上押漲減押跌的口數。", "避險基金": "避險基金這類可以借錢放大部位的資金，在期貨上押漲減押跌的口數。"}
PIT = {"外資": "淨空不等於看壞。外資手上有大量台股，常放空期貨當作買保險；套利交易也會讓淨空變大。", "投信": "投信的期貨部位常是為了配合基金申購贖回，不完全是看法。", "自營商": "自營商常要替自己賣出的權證、選擇權避險，部位方向不代表看法。",
       "資產管理公司": "這類資金幾乎永遠是淨多，所以要看「比平常多還是少」，不是看正負。", "避險基金": "避險基金常買現貨、同時空期貨來賺價差，淨空很大時不代表他們看壞。"}


def _pos(name: str, s: pd.Series, close, c: dict, back: int, bname: str) -> dict:
    s = s.dropna()
    if len(s) < 5:
        raise ValueError("資料太少")
    rk = _rank(s, c["win"])
    v, p = float(s.iloc[-1]), float(rk.iloc[-1]) if pd.notna(rk.iloc[-1]) else None
    d = v - float(s.iloc[-1 - back]) if len(s) > back else None
    rec = record(rk, close, c) if close is not None else None
    return {"key": {"外資": "foreign", "投信": "trust", "自營商": "dealer", "資產管理公司": "asset", "避險基金": "hedge"}[name], "name": name, "value": v, "pct": p, "zone": ZN[_zone(p)] if p is not None else None, "k": _zone(p) if p is not None else None,
            "date": str(s.index[-1].date()), "than": _than(p, c["winname"]) if p is not None else None, "chg": d, "chgname": bname, "what": WHAT[name], "pitfall": PIT[name], "record": rec,
            "text": f"淨{'多' if v >= 0 else '空'} {_lots(abs(v))}" + (f"，{_than(p, c['winname'])}" if p is not None else "，紀錄還不夠多，先不比較") + (f"；{bname}到現在，往{'多' if d >= 0 else '空'}方移動了 {_lots(abs(d))}" if d else ""),
            "series": [{"t": str(t.date()), "v": float(x)} for t, x in s.iloc[-260:].items()]}


def _than(p: float, win: str) -> str:
    return f"比{win} {p:.0f}% 的時候更偏多" if p >= 50 else f"比{win} {100 - p:.0f}% 的時候更偏空"


def _lots(v: float) -> str:
    return f"{v / 1e4:,.1f} 萬口" if v >= 1e4 else f"{v:,.0f} 口"


def _ratio(name: str, s: pd.Series, what: str, close=None, c: dict | None = None) -> dict:
    v = float(s.iloc[-1])
    n = min(len(s), c["win"] if c else 120)
    p = float((s.iloc[-n:-1] < v).mean() * 100) if n >= 60 else None
    rec = record(_rank(s, c["win"]), close, c) if c and close is not None else None
    return {"key": "pcr" if "以太" not in name else "pcr2", "name": name, "value": v, "pct": p, "date": str(s.index[-1].date()), "record": rec, "what": what,
            "text": f"買跌的合約是買漲的 {v:.0f}%" + (f"，比近 {n} 天裡 {p:.0f}% 的時候高" if p is not None else f"。才記錄 {len(s)} 天，滿 60 天才能和平常比"),
            "pitfall": "同一個數字有兩種相反的說法：有人說買跌的多代表害怕，也有人說那是大戶敢賣保險、看好大盤。所以要看下面的歷史檢查，不要只聽一種。" if rec else "買跌的合約常常是用來替手上的部位買保險，不一定是看壞。"}


def _s(d: dict) -> pd.Series:
    return pd.Series({pd.Timestamp(k): v for k, v in d.items()}, dtype=float).sort_index()


def _fake_tw() -> dict:
    ix = pd.bdate_range(end=dt.date.today(), periods=740)
    rng, w = np.random.default_rng(7), np.arange(740)
    f = lambda m, s: (m + s * np.sin(w / 31) + np.cumsum(rng.normal(0, s / 60, 740))).round()  # noqa: E731
    a, b, c, p = f(-25000, 12000), f(12000, 6000), f(1000, 3000), 110 + 25 * np.sin(w / 23) + rng.normal(0, 6, 740)
    return {"inst": {str(t.date()): {"外資": x, "投信": y, "自營商": z} for t, x, y, z in zip(ix, a, b, c)}, "pcr": {str(t.date()): float(x) for t, x in zip(ix, p)}}


def _close(c: dict):
    s = market.history(c["bench"], start=c["since"])["Close"].astype(float).dropna()
    s.index = pd.DatetimeIndex(s.index).tz_localize(None).normalize()
    return s[~s.index.duplicated(keep="last")].sort_index()


def read(mkt: str) -> dict:
    mkt = str(mkt).lower()
    if mkt not in CONF:
        raise ValueError("只有台股（tw）、美股（us）、加密貨幣（crypto）")
    return dict(market.cached(f"chips:{mkt}", 900, lambda: _read(mkt)))


def _read(mkt: str) -> dict:
    c = CONF[mkt]
    r: dict = {"symbol": c["symbol"], "q": {"s": mkt}, "market": mkt, **{k: c[k] for k in ("title", "src", "url", "bname", "winname", "fwdname", "every")}, "head": c["head"], "items": [], "ratios": [], "errors": []}

    def part(name, fn):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001
            r["errors"].append(f"{name}（{str(e)[:80] if isinstance(e, ValueError) else type(e).__name__}）")
            return None
    close = part(f"{c['bname']}價格", lambda: _close(c))
    if mkt == "tw":
        if market.FAKE:
            d = _fake_tw()
        else:
            part("期交所更新", fill_tw)
            d = _load()
            if len(d["inst"]) < 600:                                  # 第一次：背景慢慢往回補三年
                threading.Thread(target=_bg, daemon=True).start()
                r["filling"] = True
        for who in ("外資", "投信", "自營商"):
            x = part(who, lambda who=who: _pos(who, _s({k: v[who] for k, v in d["inst"].items() if who in v}), close, c, 5, "5 個交易日前"))
            if x:
                r["items"].append(x)
        if len(d["pcr"]):
            r["ratios"].append(_ratio("臺指 Put/Call 比", _s(d["pcr"]), "臺指選擇權裡，還沒結清的買跌合約（Put），是買漲合約（Call）的百分之幾。", close, c))
    else:
        t = part("CFTC 部位報告", lambda: cot(c["code"]))
        if t is not None:
            for who in t:
                x = part(who, lambda who=who: _pos(who, t[who], close, c, 4, "4 週前"))
                if x:
                    r["items"].append(x)
        for key_, name, what in ((("spy", "SPY Put/Call 比", "追蹤 S&P 500 的 ETF（SPY），兩個月內到期的選擇權裡，買跌合約是買漲合約的百分之幾。"),) if mkt == "us" else
                                 (("btc", "比特幣 Put/Call 比", "Deribit 交易所全部比特幣選擇權裡，買跌合約是買漲合約的百分之幾。"), ("eth", "以太幣 Put/Call 比", "Deribit 交易所全部以太幣選擇權裡，買跌合約是買漲合約的百分之幾。"))):
            h = {str((dt.date.today() - dt.timedelta(days=k)).isoformat()): 90 + 12 * float(np.sin(k / 9)) for k in range(80)} if market.FAKE else part(name, lambda key_=key_: snap(key_))
            if h:
                r["ratios"].append(_ratio(name, _s(h), what))
    if not r["items"] and not r["ratios"]:
        raise ValueError("資料來源現在都連不上，稍後再試")
    h = next((x for x in r["items"] if x["name"] == c["head"]), None)
    for x in r["items"]:
        if x is not h:
            x.pop("series")
    r["main"] = h
    r["as_of"] = h["date"] if h else dt.date.today().isoformat()
    r["old"] = bool(h) and (dt.date.today() - dt.date.fromisoformat(h["date"])).days > (12 if mkt == "tw" else 21)
    return five._clean(r)  # noqa: SLF001


def _bg():
    try:
        fill_tw(True)
    except Exception as e:  # noqa: BLE001
        log.info("chips backfill: %s", e)


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「籌碼溫度」：期貨是押未來漲跌的合約，淨多是押漲的比押跌的多，淨空相反；Put/Call 比是買跌合約和買漲合約的比例。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 偏多偏空照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測漲跌，也不可以叫人跟著大戶做。\n"
    "4. 不要編造原因，資料裡沒有。\n5. 淨空不等於看壞，可能是買保險或套利，一定要講到。\n6. 回測說看不出差別，就要老實講。\n"
    '只輸出 JSON：{"summary":"2～3 句，大戶現在整體站哪邊、和平常比怎樣","who":"1～2 句，各種大戶的方向有沒有一樣","pcr":"1～2 句，Put/Call 比","remind":"1 句，新手最容易誤會什麼"}，沒有資料的那項就不要寫')


def facts(r: dict) -> str:
    L = [f"{r['title']}，部位資料日 {r['as_of']}"]
    for x in r["items"]:
        L.append(f"{x['name']}：{x['text']}" + (f"，屬於「{x['zone']}」" if x["zone"] else "") + f"。{x['pitfall']}")
        if x["record"]:
            L.append(f"  {x['name']}以前準不準：{x['record']['text']}")
    for x in r["ratios"]:
        L.append(f"{x['name']}：{x['text']}" + (f"。以前準不準：{x['record']['text']}" if x["record"] else ""))
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    ks = ["summary", *(["who"] if r["items"] else []), *(["pcr"] if r["ratios"] else []), "remind"]
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ks, "20 28 60"), "key": key(r), "as_of": r["as_of"]}
