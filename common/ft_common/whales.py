"""巨鯨監控：Hyperliquid 是公開帳本的永續合約交易所，每個錢包的部位任何人都查得到。這裡看大戶加起來押哪一邊。

- 名單：官方排行榜裡「帳戶金額前 300」加「一個月成交量前 300」（檔案約 40 MB，一天抓一次）；部位合計 100 萬美元以上才算巨鯨。
- 每 10 分鐘看一次巨鯨的部位，每 6 小時把整份名單重看一次。官方上限是每分鐘 1,200 點，這裡只用不到一半。
- 只留地址、不留顯示名稱；資料存在 data/whales.json。FT_WHALES=0 關閉。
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

from . import five, market

log = logging.getLogger("ft.whales")
INFO = "https://api.hyperliquid.xyz/info"
BOARD = "https://stats-data.hyperliquid.xyz/Mainnet/leaderboard"
MIN = 1e6            # 部位合計多少美元以上算巨鯨
TOP = 300
GAP = .25            # 每次查詢隔幾秒
EVERY, FULL, BOARD_AGE = 600, 6 * 3600, 86400
KEEP = 30 * 86400
NEAR = .05
_lock = threading.Lock()
_ROW = re.compile(rb'"ethAddress":"(0x[0-9a-fA-F]{40})","accountValue":"(-?[\d.]+(?:[eE][-+]?\d+)?)".*?\["month",\{[^}]*?"vlm":"(-?[\d.]+(?:[eE][-+]?\d+)?)"', re.S)


def _file() -> Path:
    return Path(os.environ.get("FT_DATA", "/data")) / "whales.json"


def _load() -> dict:
    try:
        d = json.loads(_file().read_text())
    except (OSError, ValueError):
        d = {}
    return {"list": [], "list_at": 0, "full_at": 0, "t": 0, "pos": {}, "hist": [], "events": [], **d}


def _save(d: dict):
    f = _file()
    f.parent.mkdir(parents=True, exist_ok=True)
    t = f.with_suffix(".tmp")
    t.write_text(json.dumps(d, separators=(",", ":")))
    t.replace(f)


# ------------------------------------------------------------------ 抓資料
def _post(c, body: dict):
    for wait in (0, 5, 20):
        if wait:
            time.sleep(wait)
        r = c.post(INFO, json=body)
        if r.status_code != 429:
            r.raise_for_status()
            return r.json()
    raise ValueError("Hyperliquid 查詢太頻繁")


def parse_board(raw: bytes, top: int = TOP) -> list[str]:
    """用比對的方式取三個欄位，不把 40 MB 的 JSON 整個展開。"""
    rows = [(a.decode().lower(), float(v), float(m)) for a, v, m in _ROW.findall(raw)]
    if len(rows) < 100:
        raise ValueError("Hyperliquid 排行榜格式變了")
    big = sorted(rows, key=lambda x: -x[1])[:top]
    act = sorted(rows, key=lambda x: -x[2])[:top]
    return list(dict.fromkeys(x[0] for x in [*big, *act]))


def parse_state(j: dict) -> dict:
    """{幣: [數量（負＝做空）, 價值, 槓桿, 進場價, 強平價, 未實現損益]}"""
    out = {}
    for x in j.get("assetPositions") or []:
        p = x["position"]
        n, v = float(p["szi"]), float(p["positionValue"])
        if n and v > 0:
            out[p["coin"]] = [n, v, (p.get("leverage") or {}).get("value"), float(p.get("entryPx") or 0),
                              float(p["liquidationPx"]) if p.get("liquidationPx") else None, float(p.get("unrealizedPnl") or 0)]
    return out


def _tot(p: dict) -> float:
    return sum(x[1] for x in p.values())


KIND = {"open": "開新倉", "add": "加倉", "cut": "減倉", "close": "平倉", "flip": "反手"}


def diff(old: dict, new: dict, px: dict) -> tuple[float, list]:
    """兩次之間的動作（只看數量，價格漲跌不算）。→ (淨買進美元, [[幣, 動作, 美元, 之後方向]])"""
    flow, ev = 0.0, []
    for c in {*old, *new}:
        a, b = (old.get(c) or [0])[0], (new.get(c) or [0])[0]
        p = new[c][1] / abs(b) if b else px.get(c) or old[c][1] / abs(a)
        d = (b - a) * p
        flow += d
        if abs(d) < MIN:
            continue
        k = "open" if not a else "close" if not b else "flip" if a * b < 0 else "add" if abs(b) > abs(a) else "cut"
        ev.append([c, k, abs(d), "long" if (b or a) > 0 else "short"])
    return flow, ev


def sweep(now: float | None = None, client=None) -> dict:
    """看一輪。失敗太多就整輪不算，避免把抓不到誤認成平倉。"""
    import httpx
    now = now or time.time()
    with _lock:
        d = _load()
        c = client or httpx.Client(timeout=60, headers={"User-Agent": "fin-terminal"})
        try:
            if now - d["list_at"] > BOARD_AGE or not d["list"]:
                try:
                    r = c.get(BOARD)
                    r.raise_for_status()
                    d["list"], d["list_at"] = parse_board(r.content), now
                except Exception as e:  # noqa: BLE001 — 有舊名單就先用舊的
                    if not d["list"]:
                        raise
                    log.info("leaderboard: %s", e)
            meta = _post(c, {"type": "metaAndAssetCtxs"})
            px = {u["name"]: float(x.get("markPx") or 0) for u, x in zip(meta[0]["universe"], meta[1])}
            full = now - d["full_at"] > FULL
            todo = list(dict.fromkeys([*(d["list"] if full else []), *d["pos"]]))
            got, bad = {}, 0
            for a in todo:
                try:
                    got[a] = parse_state(_post(c, {"type": "clearinghouseState", "user": a}))
                except Exception as e:  # noqa: BLE001
                    bad += 1
                    log.debug("whale %s: %s", a, e)
                time.sleep(GAP)
        finally:
            if client is None:
                c.close()
        if not todo or bad > len(todo) * .2:
            raise ValueError(f"這一輪有 {bad}/{len(todo)} 個地址抓不到，先不更新")
        old, flow, evs = d["pos"], 0.0, []
        for a, p in got.items():
            if a in old:
                f, ev = diff(old[a], p, px)
                flow += f
                evs += [[int(now), a, *x] for x in ev]
        pos = {a: got.get(a, old.get(a)) for a in todo}
        # 部位變小的，留到下次整份重看再拿掉，平倉才看得到
        d["pos"] = {a: p for a, p in pos.items() if p is not None and (_tot(p) >= MIN or (not full and a in old))}
        w = [p for p in d["pos"].values() if _tot(p) >= MIN]
        L = sum(x[1] for p in w for x in p.values() if x[0] > 0)
        S = sum(x[1] for p in w for x in p.values() if x[0] < 0)
        d["hist"] = [x for x in d["hist"] if x[0] > now - KEEP] + [[int(now), round(L), round(S), round(flow), len(w)]]
        d["events"] = [x for x in d["events"] if x[0] > now - 7 * 86400][-600:] + evs
        d["mkt"] = {u["name"]: [float(x.get("markPx") or 0), float(x.get("openInterest") or 0) * float(x.get("markPx") or 0), float(x.get("funding") or 0), float(x.get("prevDayPx") or 0)]
                    for u, x in zip(meta[0]["universe"], meta[1])}
        d["t"] = int(now)
        if full:
            d["full_at"] = now
        _save(d)
    return d


def loop_forever():
    time.sleep(60)
    while True:
        try:
            sweep()
        except Exception as e:  # noqa: BLE001
            log.info("whales: %s", e)
        time.sleep(EVERY)


# ------------------------------------------------------------------ 整理
def _fake() -> dict:
    import numpy as np
    g, now = np.random.default_rng(5), int(time.time())
    px = {"BTC": 60000., "ETH": 2500., "SOL": 150., "HYPE": 40., "XRP": 1.2, "ZEC": 500.}
    pos = {}
    for i in range(120):
        p = {}
        for c in g.choice(list(px), int(g.integers(1, 4)), replace=False):
            v, s = float(np.exp(g.normal(15, 1.1))), 1 if g.random() < .45 else -1
            e = px[c] * float(g.uniform(.9, 1.1))
            p[str(c)] = [s * v / px[c], v, int(g.choice([3, 5, 10, 20])), e, px[c] * (1 - s * float(g.uniform(.03, .6))), s * (px[c] / e - 1) * v]
        pos["0x" + hashlib.md5(str(i).encode()).hexdigest() + "00000000"] = p
    a = list(pos)
    return {"pos": pos, "t": now, "hist": [[now - (1008 - i) * 600, 2.2e9 + 2e8 * math.sin(i / 90), 2.6e9 + 1e8 * math.cos(i / 60), 3e6 * math.sin(i / 40), 118] for i in range(1009)],
            "events": [[now - 1800 * k, a[k], c, kd, 1.2e6 * (k + 1), s] for k, (c, kd, s) in enumerate([("BTC", "open", "short"), ("ETH", "add", "long"), ("SOL", "close", "long"), ("HYPE", "flip", "short"), ("BTC", "cut", "short")])],
            "mkt": {c: [p, 9e8, 1e-5, p * 1.01] for c, p in px.items()}}


def read(_s: str = "HL") -> dict:
    d = _fake() if market.FAKE else _load()
    if not d["t"]:
        raise ValueError("正在第一次收集巨鯨名單，大約要 5 分鐘，等一下再看")
    w = {a: p for a, p in d["pos"].items() if _tot(p) >= MIN}
    if not w:
        raise ValueError("目前沒有部位超過 100 萬美元的錢包資料")
    L = S = upl = ups = 0.0
    coins: dict = {}
    near, big = [], []
    for a, p in w.items():
        for c, (n, v, lev, entry, liq, u) in p.items():
            long, k = n > 0, coins.setdefault(c, {"coin": c, "long": 0., "short": 0., "nl": 0, "ns": 0})
            k["long" if long else "short"] += v
            k["nl" if long else "ns"] += 1
            L, S, upl, ups = L + v * long, S + v * (not long), upl + u * long, ups + u * (not long)
            x = {"addr": a, "coin": c, "side": "long" if long else "short", "usd": v, "lev": lev, "entry": entry, "liq": liq, "pnl": u}
            big.append(x)
            m = v / abs(n)
            if liq and v >= MIN and abs(liq / m - 1) <= NEAR:
                near.append({**x, "px": m, "dist": abs(liq / m - 1) * 100})
    now, hist = d["t"], d["hist"]
    day = [x for x in hist if x[0] > now - 86400]
    past = next((x for x in hist if abs(x[0] - (now - 86400)) < 1800), None)
    mk = d.get("mkt") or {}
    rows = []
    for k in sorted(coins.values(), key=lambda k: -(k["long"] + k["short"]))[:12]:
        p, oi, fund, prev = mk.get(k["coin"]) or (None, 0, None, 0)
        rows.append({**k, "pl": k["long"] / (k["long"] + k["short"]) * 100, "px": p, "chg": (p / prev - 1) * 100 if p and prev else None, "fund": fund * 24 * 100 if fund is not None else None,
                     "cover": max(k["long"], k["short"]) / oi * 100 if oi else None})
    oi = sum(x[1] for x in mk.values())
    pl = L / (L + S) * 100
    step = max(1, len(hist) // 300)
    r = {"symbol": "HL", "as_of": dt.datetime.fromtimestamp(now).date().isoformat(), "at": now, "old": time.time() - now > 3 * EVERY + 900, "n": len(w), "long": L, "short": S, "net": L - S, "pl": pl,
         "label": "做多做空差不多" if abs(pl - 50) < 5 else "做多的比較多" if pl > 50 else "做空的比較多", "pnl_long": upl, "pnl_short": ups,
         "flow": sum(x[3] for x in day) if past else None, "pl_ago": past[1] / (past[1] + past[2]) * 100 if past and past[1] + past[2] else None, "days": (now - hist[0][0]) / 86400 if hist else 0,
         "cover_long": L / oi * 100 if oi else None, "cover_short": S / oi * 100 if oi else None,
         "coins": rows, "near": sorted(near, key=lambda x: -x["usd"])[:8], "near_n": len(near), "near_long": sum(x["usd"] for x in near if x["side"] == "long"), "near_short": sum(x["usd"] for x in near if x["side"] == "short"),
         "big": sorted(big, key=lambda x: -x["usd"])[:10],
         "events": [{"t": t, "addr": a, "coin": c, "kind": KIND[k], "usd": u, "side": s} for t, a, c, k, u, s in sorted(d["events"], key=lambda x: -x[0])[:15]],
         "series": [{"t": x[0], "v": round(x[1] / (x[1] + x[2]) * 100, 2)} for x in hist[::step] if x[1] + x[2]]}
    return five._clean(r)  # noqa: SLF001


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「巨鯨監控」：Hyperliquid 這個交易所上，部位超過 100 萬美元的錢包合起來做多還是做空。做多是押會漲，做空是押會跌；強平是賠到保證金不夠、被系統強制賣掉。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 偏多還是偏空照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣或跟單，不可以預測漲跌。\n4. 不要編造巨鯨這樣做的原因，也不要猜是誰。\n"
    "5. 要提醒：巨鯨可能在別的地方有反方向的部位，做空不一定是看壞。\n"
    '只輸出 JSON：{"summary":"2～3 句，現在巨鯨整體偏哪邊","coins":"1～2 句，哪些幣比較不一樣","near":"1～2 句，快被強平的部位代表什麼","remind":"1 句，新手最容易誤會什麼"}，沒有資料的那項就不要寫')


def _yi(v: float) -> str:
    return f"{v / 1e8:.1f} 億" if abs(v) >= 1e8 else f"{v / 1e4:,.0f} 萬"


def facts(r: dict) -> str:
    L = [f"{r['n']} 個巨鯨錢包，做多 {_yi(r['long'])}美元、做空 {_yi(r['short'])}美元，做多佔 {r['pl']:.0f}%，結論：{r['label']}"]
    if r["flow"] is not None:
        L.append(f"近 24 小時巨鯨合計淨{'買進' if r['flow'] >= 0 else '賣出'} {_yi(abs(r['flow']))}美元" + (f"；24 小時前做多佔 {r['pl_ago']:.0f}%" if r["pl_ago"] is not None else ""))
    L.append("各幣做多佔比：" + "、".join(f"{x['coin']} {x['pl']:.0f}%" for x in r["coins"][:6]))
    L.append(f"離強平價 5% 以內的大部位 {r['near_n']} 個，做多的 {_yi(r['near_long'])}美元、做空的 {_yi(r['near_short'])}美元" if r["near_n"] else "沒有大部位離強平價 5% 以內")
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ["summary", "coins", "near", "remind"], "5 24 100"), "key": key(r), "as_of": r["as_of"]}
