"""一頁看完：把每天要看的東西放在同一頁。這裡只整理公開資料；持股在瀏覽器用本機的持股接口另外畫，不會經過這裡，也不會給 AI。"""
from __future__ import annotations

import datetime as dt
import hashlib
import logging
from concurrent.futures import ThreadPoolExecutor

from . import alerts, digest, divcal, econtemp, etfcmp, five, market, twmarket, weather

log = logging.getLogger("ft.home")
INDEX = [("^TWII", "加權指數"), ("^GSPC", "S&P 500"), ("^IXIC", "那斯達克"), ("^SOX", "費半"), ("BTC-USD", "比特幣"), ("TWD=X", "美元兌台幣")]
BIG = {"BTC-USD": 5.0, "TWD=X": .8}      # 一天漲跌超過多少 % 才提；其他用 2%
SOON = 3                                 # 幾天內的除息、財報、大事要提


def _nm(s: str) -> str:
    n = twmarket.zh_name(s) if twmarket.is_tw(s) else None
    return s.split(".")[0] + (f" {n}" if n else "")


def _quotes(watch: list[str]) -> dict:
    idx = [s for s, _ in INDEX]
    mine = [s for s in dict.fromkeys(watch) if s not in idx and not s.startswith(("^", "FUND:")) and "=" not in s][:40]
    q = {x["symbol"]: x for x in market.quotes(idx + mine) if x.get("pct") is not None}
    row = lambda s, n: {"symbol": s, "name": n, "last": q[s]["last"], "pct": q[s]["pct"]}  # noqa: E731
    movers = sorted((row(s, _nm(s)) for s in mine if s in q), key=lambda r: -r["pct"])
    return {"index": [row(s, n) for s, n in INDEX if s in q], "up": [r for r in movers if r["pct"] > 0][:4], "down": [r for r in movers[::-1] if r["pct"] < 0][:4], "n": len(movers)}


def _weather() -> list[dict]:
    out = []
    for m, n in (("tw", "台股"), ("us", "美股")):
        r = weather.read(m)
        out.append({"m": m, "name": n, "state": r["state"], "label": r["label"], "what": r["what"], "days": r["days"]})
    return out


def _econ() -> list[dict]:
    out = []
    for m, n in (("tw", "台灣經濟"), ("us", "美國經濟")):
        h = econtemp.read(m).get("head")
        if h:
            out.append({"m": m, "name": n, "zone": h["zone"], "date": h["date"]})
    return out


def _digest() -> dict | None:
    d = digest.read()
    if not d:
        return None
    a = d.get("ai") or {}
    return {"day": d.get("date"), "headline": a.get("headline"), "points": [p["text"] for p in a.get("points") or [] if p.get("text")][:3]}


def _alerts() -> dict:
    a = alerts.status()
    return {"hit": [{"name": r["name"], "now": r["now"]} for r in a["rows"] if r["rule"] == "price" and r.get("on") and r.get("now")],
            "n": sum(r["rule"] == "price" for r in a["rows"]), "last": (a["log"] or [None])[0], "pulled": a["pulled"], "stale": a["stale"]}


def read(watch: list[str]) -> dict:
    return dict(market.cached("home:" + ",".join(watch), 120, lambda: _read(watch)))


def _read(watch: list[str]) -> dict:
    t = dt.date.today()
    cal = [s for s in watch if not s.startswith(("^", "FUND:")) and "=" not in s and etfcmp._market(s) != "crypto"]  # noqa: SLF001
    jobs = {"quotes": lambda: _quotes(watch), "weather": _weather, "econ": _econ, "digest": _digest, "alerts": _alerts, "calendar": lambda: divcal.read(cal) if cal else None}
    names = {"quotes": "報價", "weather": "市場天氣", "econ": "經濟溫度", "digest": "每日摘要", "alerts": "提醒", "calendar": "行事曆"}
    out, fails = {}, []

    def go(k):
        try:
            return jobs[k]()
        except Exception as e:  # noqa: BLE001 — 一格壞掉不影響其他格
            log.info("home %s: %s", k, e)
            fails.append(names[k])
            return None
    with ThreadPoolExecutor(6) as ex:
        out = dict(zip(jobs, ex.map(go, jobs)))
    c = out["calendar"]
    out["calendar"] = {"rows": [{k: r[k] for k in ("date", "wd", "in", "kind", "symbol", "name", "title", "est")} for r in c["rows"] if r["kind"] != "rule"][:7], "fails": c["fails"]} if c else None
    return five._clean({"symbol": "HOME", "q": {"s": ""}, "as_of": t.isoformat(), **out, "watch": _watch_list(out), "fails": fails})  # noqa: SLF001


def _watch_list(o: dict) -> list[dict]:
    """今天要注意：全部由規則挑出來，沒有就是沒有。go＝點下去開哪一頁。"""
    L = []
    for x in (o["quotes"] or {}).get("index", []):
        if abs(x["pct"]) >= BIG.get(x["symbol"], 2.0):
            L.append({"k": "move", "text": f"{x['name']}最近一天{'漲' if x['pct'] > 0 else '跌'} {abs(x['pct']):.1f}%，幅度比平常大。", "go": x["symbol"]})
    for w in o["weather"] or []:
        if w["state"] in ("wild", "down"):
            L.append({"k": "weather", "text": f"{w['name']}現在的天氣是「{w['label']}」，已經 {w['days']} 個交易日。{w['what']}", "go": f"市場天氣 {w['name']}"})
    for a in (o["alerts"] or {}).get("hit", []):
        L.append({"k": "alert", "text": f"{a['name']}：已經符合你設的條件。", "go": "手機提醒"})
    if (o["alerts"] or {}).get("stale"):
        L.append({"k": "alert", "text": "手機提醒超過一天沒有檢查了，可能停了。", "go": "手機提醒"})
    for r in (o["calendar"] or {}).get("rows", []):
        if r["in"] <= SOON:
            when = "今天" if r["in"] == 0 else "明天" if r["in"] == 1 else f"{r['in']} 天後"
            L.append({"k": "cal", "text": f"{when}：{r['name'] + ' ' if r['name'] else ''}{r['title']}{'（日期未確定）' if r['est'] else ''}", "go": "行事曆"})
    return L[:8]


# ------------------------------------------------------------------ 本機 AI 白話註解（只給公開資料；到價提醒是自己設的，也不給）
KEYS = ("summary", "market", "calendar", "remind")
AI_SYSTEM = (
    "你在幫完全沒有投資經驗的新手看懂「今天的一頁總覽」。使用者會給你已經整理好的公開市場資料。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以預測漲跌。\n3. 不要編造漲跌的原因；新聞只能照給的寫。\n4. 沒什麼特別的就說沒什麼特別的，不要硬找話題。\n"
    '只輸出 JSON：{"summary":"2～3 句，今天整體怎麼樣","market":"1～2 句，漲跌和市場天氣","calendar":"1～2 句，接下來幾天要知道的日子，沒有就留空字串","remind":"1 句，新手今天最容易做錯什麼"}')


def facts(r: dict) -> str:
    L = [f"今天 {r['as_of']}"]
    if r["quotes"]:
        L.append("最近一個交易日：" + "、".join(f"{x['name']} {x['pct']:+.1f}%" for x in r["quotes"]["index"]))
    L += [f"{w['name']}的天氣：{w['label']}，{w['days']} 個交易日，{w['what']}" for w in r["weather"] or []]
    L += [f"{e['name']}：{e['zone']}（{e['date']}）" for e in r["econ"] or []]
    if r["digest"] and r["digest"]["headline"]:
        L.append(f"新聞摘要（{r['digest']['day']}）：{r['digest']['headline']}")
    L += [f"{x['date']}（{x['in']} 天後）：{x['name'] or '市場'} {x['title']}{'（未確定）' if x['est'] else ''}" for x in (r["calendar"] or {}).get("rows", [])]
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    extra = " ".join(f"{int(x['date'][5:7])} {int(x['date'][8:])}" for x in (r["calendar"] or {}).get("rows", []))
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), list(KEYS), extra), "key": key(r), "as_of": r["as_of"]}
