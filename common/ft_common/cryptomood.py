"""加密市場溫度：恐懼與貪婪指數（Alternative.me、CoinMarketCap，加上自己算的各幣分數）、BTC／ETH 永續合約的資金費率和未平倉金額（OKX）。都是公開資料、不用金鑰。

每個來源分開抓，一個抓不到不影響其他的。
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import os
import time
from pathlib import Path

import numpy as np
import pandas as pd

from . import five, market, spotflow

CMC = "https://pro-api.coinmarketcap.com/public-api/v3/fear-and-greed/latest"   # 官方的免金鑰版，次數限制很緊
FNG_URL = "https://api.alternative.me/fng/"
OKX = "https://www.okx.com/api/v5"
COINS = ("BTC", "ETH")
ZONES = {"Extreme Fear": "極度恐懼", "Fear": "恐懼", "Neutral": "中性", "Greed": "貪婪", "Extreme Greed": "極度貪婪"}
FWD = 30
DAY = 86_400_000


def _get(url: str, params: dict) -> dict:
    import httpx
    r = httpx.get(url, params=params, timeout=15, headers={"User-Agent": "fin-terminal"}, follow_redirects=True)
    r.raise_for_status()
    return r.json()


def _okx(path: str, params: dict) -> list:
    d = _get(OKX + path, params)
    if str(d.get("code")) != "0":
        raise ValueError(f"OKX：{d.get('msg') or d.get('code')}")
    return d.get("data") or []


# ------------------------------------------------------------------ 抓資料
def _fng_rows() -> list[tuple[str, int, str]]:
    """[(日期, 分數, 分區)]，舊的在前。"""
    if market.FAKE:
        n = 2000
        v = np.clip(50 + 30 * np.sin(np.arange(n) / 40) + np.random.default_rng(3).normal(0, 6, n), 3, 97).astype(int)
        names = list(ZONES)
        return [((dt.date.today() - dt.timedelta(days=n - 1 - i)).isoformat(), int(x), names[int(np.searchsorted([25, 46, 55, 76], x, side="right"))]) for i, x in enumerate(v)]
    out = []
    for x in _get(FNG_URL, {"limit": 0}).get("data") or []:
        if x.get("value_classification") in ZONES:
            out.append((dt.datetime.fromtimestamp(int(x["timestamp"]), dt.timezone.utc).date().isoformat(), int(x["value"]), x["value_classification"]))
    if len(out) < 30:
        raise ValueError("恐懼與貪婪指數回傳的資料太少")
    return sorted(out)


def _funding_rows(coin: str) -> list[tuple[int, float]]:
    """[(毫秒, 費率)]，舊的在前。OKX 只留大約三個月。"""
    if market.FAKE:
        rng, now = np.random.default_rng(len(coin) + ord(coin[0])), int(dt.datetime.now().timestamp() * 1000) // (DAY // 3) * (DAY // 3)
        return [(now - (269 - i) * DAY // 3, float(x)) for i, x in enumerate(0.00006 + 0.00005 * np.sin(np.arange(270) / 25) + rng.normal(0, .00002, 270))]
    rows, after = {}, None
    for _ in range(4):
        got = _okx("/public/funding-rate-history", {"instId": f"{coin}-USDT-SWAP", "limit": 100, **({"after": after} if after else {})})
        for x in got:
            rows[int(x["fundingTime"])] = float(x.get("realizedRate") or x["fundingRate"])
        if len(got) < 100:
            break
        after = min(int(x["fundingTime"]) for x in got)
    return sorted(rows.items())


def _oi_rows(coin: str) -> list[tuple[int, float]]:
    """[(毫秒, 未平倉金額 美元)]，每天一筆，舊的在前。"""
    if market.FAKE:
        now = int(dt.datetime.now().timestamp() * 1000) // DAY * DAY
        return [(now - (89 - i) * DAY, (3e9 if coin == "BTC" else 1.5e9) * (1 + .15 * float(np.sin(i / 15)))) for i in range(90)]
    return sorted((int(x[0]), float(x[1])) for x in _okx("/rubik/stat/contracts/open-interest-volume", {"ccy": coin, "period": "1D"}))


# ------------------------------------------------------------------ 整理
def _record(rows, close: pd.Series) -> dict | None:
    """以前在各分區時，BTC 之後 30 天的漲跌。每 30 天取一次，互不重疊。"""
    z = pd.Series({pd.Timestamp(d): c for d, _, c in rows})
    f = (close.shift(-FWD) / close - 1).dropna() * 100
    ds = f.index.intersection(z.index)[::-1][::FWD]
    if len(ds) < 24:
        return None
    v, c = f.loc[ds].to_numpy(), z.loc[ds].to_numpy()
    out = []
    for k, name in ZONES.items():
        a, b = v[c == k], v[c != k]
        t = 0.0
        if len(a) >= 10 and len(b) >= 10:
            se = np.sqrt(a.var(ddof=1) / len(a) + b.var(ddof=1) / len(b))
            t = float((a.mean() - b.mean()) / se) if se > 0 else 0.0
        out.append({"name": name, "n": len(a), "up": float((a > 0).mean()) if len(a) else None, "mean": float(a.mean()) if len(a) else None,
                    # 一次比五個分區，門檻放嚴，避免碰巧
                    "note": "次數太少" if len(a) < 10 else "看不出差別" if abs(t) <= 2.5 else "之後通常比較好" if t > 0 else "之後通常比較差"})
    sig = [x["name"] for x in out if x["note"].startswith("之後")]
    return {"rows": out, "n": len(ds), "since": str(ds[-1].date()), "base": {"up": float((v > 0).mean()), "mean": float(v.mean())},
            "text": f"只有「{'、'.join(sig)}」後來和其他時候明顯不同，但以前這樣不代表以後也會。" if sig else "各分區之後的漲跌看不出明顯差別，所以它只能描述現在的氣氛，不能拿來猜接下來漲或跌。"}


def _fng() -> dict:
    rows = market.cached("fng", 3600, _fng_rows)
    d, v, c = rows[-1]
    by = {x[0]: x for x in rows}
    ago = {}
    for name, k in (("昨天", 1), ("上週", 7), ("上個月", 30), ("去年", 365)):
        x = by.get((dt.date.fromisoformat(d) - dt.timedelta(days=k)).isoformat())
        if x:
            ago[name] = {"value": x[1], "zone": ZONES[x[2]]}
    try:
        s = market.history("BTC-USD", start=rows[0][0])["Close"].astype(float)
        s.index = pd.DatetimeIndex(s.index).tz_localize(None).normalize()
        s = s[~s.index.duplicated(keep="last")].asfreq("D").ffill()
        rec = _record(rows, s)
    except Exception:  # noqa: BLE001 — 沒有 BTC 價格就只少這張表
        rec = None
    yr = rows[-365:]
    lo, hi = min(yr, key=lambda x: x[1]), max(yr, key=lambda x: x[1])
    return {"date": d, "value": v, "zone": ZONES[c], "min": {"value": lo[1], "date": lo[0]}, "max": {"value": hi[1], "date": hi[0]}, "ago": ago, "series": [{"t": x[0], "v": x[1]} for x in rows[-365:]], "record": rec,
            "old": (dt.datetime.now(dt.timezone.utc).date() - dt.date.fromisoformat(d)).days > 2}


def _cmc_file() -> Path:
    return Path(os.environ.get("FT_DATA", "/data")) / "cmc_fng.json"


_cmc_try = [0.0]


def _cmc(now: float | None = None) -> dict:
    """CoinMarketCap 的恐懼與貪婪指數。免金鑰版很快就會到上限，所以 6 小時最多問一次、失敗隔 1 小時再試；歷史從裝好那天開始自己記。"""
    if market.FAKE:
        return {"value": 38, "zone": "恐懼", "date": dt.date.today().isoformat(), "ago": {"昨天": 41, "上週": 47}, "old": False}
    now = now or time.time()
    try:
        d = json.loads(_cmc_file().read_text())
    except (OSError, ValueError):
        d = {"at": 0, "days": {}}
    if now - d["at"] > 6 * 3600 and now - _cmc_try[0] > 3600:
        _cmc_try[0] = now
        try:
            x = _get(CMC, {})["data"]
            z = {k.lower(): v for k, v in ZONES.items()}[str(x["value_classification"]).lower()]
            d["days"][str(x["update_time"])[:10]] = [int(x["value"]), z]
            d["at"] = now
            _cmc_file().parent.mkdir(parents=True, exist_ok=True)
            _cmc_file().write_text(json.dumps(d, ensure_ascii=False))
        except Exception as e:  # noqa: BLE001 — 有舊的就用舊的
            if not d["days"]:
                raise ValueError("CoinMarketCap 免金鑰的次數用完了，晚點會自動再試") from e
    if not d["days"]:
        raise ValueError("CoinMarketCap 免金鑰的次數用完了，晚點會自動再試")
    k = max(d["days"])
    v, z = d["days"][k]
    t = dt.date.fromisoformat(k)
    ago = {n: d["days"][q][0] for n, g in (("昨天", 1), ("上週", 7), ("上個月", 30)) if (q := (t - dt.timedelta(days=g)).isoformat()) in d["days"]}
    return {"value": v, "zone": z, "date": k, "ago": ago, "old": (dt.datetime.fromtimestamp(now, dt.timezone.utc).date() - t).days > 2}


def _funding(coin: str) -> dict:
    rows = market.cached(f"okxf:{coin}", 600, lambda: _funding_rows(coin))
    if len(rows) < 30:
        raise ValueError("資金費率資料太少")
    s = pd.Series([r for _, r in rows], index=pd.to_datetime([t for t, _ in rows], unit="ms")) * 100
    day = s.resample("D").sum()                                   # 一天收幾次會變，所以加總成「一天付多少」
    day = day.iloc[1:-1] if len(day) > 9 else day                 # 頭尾兩天可能不完整
    w = day.rolling(7).mean().dropna()
    now = float(w.iloc[-1])
    return {"day": now, "last": float(s.iloc[-1]), "pctile": float((w < now).mean()) * 100, "days": len(day), "side": "long" if now >= 0 else "short"}


def _oi(coin: str) -> dict:
    rows = market.cached(f"okxo:{coin}", 600, lambda: _oi_rows(coin))
    if len(rows) < 8:
        raise ValueError("未平倉資料太少")
    t, v = rows[-1]
    past = [x for x in rows if x[0] <= t - 30 * DAY]
    return {"usd": v, "chg": (v / past[-1][1] - 1) * 100 if past and past[-1][1] else None}


def read(_sym: str = "BTC") -> dict:
    r: dict = {"symbol": "BTC", "coins": {}, "errors": []}

    def part(name, fn):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001
            r["errors"].append(f"{name}：{str(e) if isinstance(e, ValueError) else type(e).__name__}"[:120])
            return None
    r["fng"] = part("恐懼與貪婪指數", _fng)
    r["cmc"] = part("CoinMarketCap 指數", _cmc)
    r["own"] = part("各幣恐懼貪婪", lambda: spotflow.fear(market.cached("fng", 3600, _fng_rows) if r["fng"] else None))
    for c in COINS:
        r["coins"][c] = {"funding": part(f"{c} 資金費率", lambda c=c: _funding(c)), "oi": part(f"{c} 未平倉", lambda c=c: _oi(c))}
    if not r["fng"] and not (r["own"] or {}).get("rows") and not any(x["funding"] or x["oi"] for x in r["coins"].values()):
        raise ValueError("這些來源現在都連不上，稍後再試")
    r["as_of"] = r["fng"]["date"] if r["fng"] else dt.date.today().isoformat()
    return five._clean(r)  # noqa: SLF001


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「加密市場溫度」：恐懼與貪婪指數 0 是極度恐懼、100 是極度貪婪；資金費率是永續合約裡做多和做空的人互相付的錢，正的代表做多的付給做空的；"
    "未平倉金額是還沒結清的合約總額。請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 分區照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測漲跌，也不可以說恐懼時就是機會。\n"
    "4. 不要編造原因，資料裡沒有。\n5. 未平倉變多不能說成看漲，每一張合約都同時有人做多、有人做空。\n6. 回測說看不出差別，就要老實講。\n7. 中間有沒有變化，要看給的最低和最高，不可以只看幾個時間點就說一直都一樣。\n"
    '只輸出 JSON：{"summary":"2～3 句，現在整體氣氛","fng":"1～2 句，恐懼與貪婪指數","own":"1～2 句，各幣的分數有沒有不一樣","funding":"1～2 句，資金費率","oi":"1～2 句，未平倉","remind":"1 句，新手最容易誤會什麼"}，沒有資料的那項就不要寫')


def facts(r: dict) -> str:
    L, f = [f"資料日 {r['as_of']}"], r["fng"]
    if f:
        L.append(f"恐懼與貪婪指數 {f['value']}（{f['zone']}）；" + "、".join(f"{k} {x['value']}（{x['zone']}）" for k, x in f["ago"].items())
                 + f"；近一年最低 {f['min']['value']}（{f['min']['date']}）、最高 {f['max']['value']}（{f['max']['date']}）")
        if f["record"]:
            L.append("以前準不準：" + f["record"]["text"])
    if r.get("cmc"):
        L.append(f"另一家 CoinMarketCap 的指數 {r['cmc']['value']}（{r['cmc']['zone']}）")
    if (r.get("own") or {}).get("rows"):
        L.append("各幣自己的分數（和自己過去一年比）：" + "、".join(f"{x['coin']} {x['value']:.0f}（{x['zone']}）" for x in r["own"]["rows"]))
    for c, x in r["coins"].items():
        if x["funding"]:
            u = x["funding"]
            L.append(f"{c} 資金費率：近 7 天平均{'做多的付給做空的' if u['side'] == 'long' else '做空的付給做多的'}，一天約 {abs(u['day']):.3f}%，比近 {u['days']} 天裡 {u['pctile']:.0f}% 的時候高")
        if x["oi"]:
            L.append(f"{c} 未平倉金額 {x['oi']['usd'] / 1e8:.1f} 億美元" + (f"，比 30 天前 {x['oi']['chg']:+.0f}%" if x["oi"]["chg"] is not None else ""))
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    ks = ["summary", *(["fng"] if r["fng"] else []), *(["own"] if (r.get("own") or {}).get("rows") else []), *[k for k in ("funding", "oi") if any(x[k] for x in r["coins"].values())], "remind"]
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ks, "0 7 30 100"), "key": key(r), "as_of": r["as_of"]}
