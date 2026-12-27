"""財報與除息行事曆：一份清單接下來 45 天的除息日、財報日，加上經濟大事。只看公開資料，不讀任何人的持股。

來源：上市除權息預告表（證交所 OpenAPI）、上櫃除權息預告表（櫃買 OpenAPI）、Yahoo（美股除息日、財報日，財報日常是預估）、
終端自己的大事表（Fed、台灣央行、美國 CPI／非農）。台股財報與月營收另外標法定最晚期限。
"""
from __future__ import annotations

import datetime as dt
import hashlib
import logging
import re
from concurrent.futures import ThreadPoolExecutor

from . import etfcmp, five, market, twmarket
from .twhttp import fetch_json

log = logging.getLogger("ft.divcal")
DAYS, MAX_N = 45, 40
WD = "一二三四五六日"
TPEX_URL = f"{twmarket.TPEX_OPENAPI}/tpex_exright_prepost"
# 上市櫃公司財報最晚公布日（一般公司；金融業、大公司的期限可能不同，遇假日順延）
DEADLINES = [(3, 31, "去年全年財報"), (5, 15, "第一季財報"), (8, 14, "第二季財報"), (11, 14, "第三季財報")]


def _roc(s) -> dt.date | None:
    """'1160107'、'116/01/07'、'116年01月07日'、'20270107' → date"""
    d = re.sub(r"\D", "", str(s or ""))
    try:
        return dt.date(int(d[:4]), int(d[4:6]), int(d[6:])) if len(d) == 8 else dt.date(int(d[:3]) + 1911, int(d[3:5]), int(d[5:])) if len(d) == 7 else None
    except ValueError:
        return None


def _num(s) -> float | None:
    try:
        v = float(str(s).replace(",", ""))
        return v if v > 0 else None
    except ValueError:
        return None


def parse_ex(rows: list[dict]) -> list[dict]:
    """除權息預告表 → [{code,name,date,kind,cash,stock}]。上市、上櫃的欄位名稱不同，所以照欄位的意思找。"""
    out = []
    for r in rows:
        low = {re.sub(r"[^a-z\u4e00-\u9fff]", "", k.lower()): v for k, v in r.items()}

        def pick(pat, low=low):
            return next((v for k, v in low.items() if re.search(pat, k)), None)
        # 有的表另外有一欄「資料日期」，先找名字裡就寫除權息的那一欄
        dates = sorted((k for k in low if "date" in k or "日期" in k), key=lambda k: not re.search(r"^ex|除", k))
        date = next((d for k in dates if (d := _roc(low[k]))), None)
        code = str(pick(r"^code$|companycode|代號") or "").strip()
        if not date or not re.fullmatch(r"\d{4,6}[A-Z]?", code):
            continue
        kind = next((str(v).strip() for v in low.values() if str(v).strip() in ("息", "權", "權息", "除息", "除權", "除權息")), "息").replace("除", "")
        out.append({"code": code, "name": str(pick(r"name|名稱") or "").strip(), "date": date.isoformat(), "kind": kind,
                    "cash": _num(pick(r"cashdividend|現金股利")), "stock": _num(pick(r"stockdividend|無償配股"))})
    return out


def _table(which: str) -> list[dict]:
    if market.FAKE:
        t = dt.date.today()
        return [] if which == "otc" else [{"code": c, "name": n, "date": (t + dt.timedelta(days=k)).isoformat(), "kind": "息", "cash": v, "stock": None}
                                          for c, n, k, v in (("0056", "元大高股息", 9, 0.86), ("00878", "國泰永續高股息", 22, None), ("2330", "台積電", 30, 6.0), ("00929", "復華台灣科技優息", 9, .12))]
    url = f"{twmarket.TWSE_OPENAPI}/exchangeReport/TWT48U_ALL" if which == "tse" else TPEX_URL
    got = parse_ex(fetch_json(url, timeout=30))
    if not got:
        raise ValueError("格式和預期不同")
    return got


def _yahoo(sym: str) -> dict:
    """→ {ex, earn:[起,迄], eps}"""
    if market.FAKE:
        k = market._seed(sym) % 40  # noqa: SLF001
        t = dt.date.today()
        return {"earn": [t + dt.timedelta(days=k + 1)] * 2, "eps": 1.5, "ex": t + dt.timedelta(days=(k + 13) % 45) if not twmarket.is_tw(sym) else None}
    c = market._yf().Ticker(sym).calendar or {}  # noqa: SLF001
    e = [d for d in c.get("Earnings Date") or [] if isinstance(d, dt.date)]
    ex = c.get("Ex-Dividend Date")
    return {"ex": ex if isinstance(ex, dt.date) else None, "earn": [min(e), max(e)] if e else None, "eps": c.get("Earnings Average")}


def _skip(s: str) -> bool:
    return s.startswith(("^", "FUND:")) or "=" in s or etfcmp._market(s) == "crypto"  # noqa: SLF001


def _nm(s: str) -> str:
    n = twmarket.zh_name(s) if twmarket.is_tw(s) else None
    return s.removesuffix(".TWO").removesuffix(".TW") + (f" {n}" if n else "")


def read(symbols: list[str], today: dt.date | None = None) -> dict:
    syms = [s for s in dict.fromkeys(symbols) if not _skip(s)][:MAX_N]
    if not syms:
        raise ValueError("清單裡沒有股票或 ETF（指數、匯率、加密貨幣沒有除息和財報）")
    t = today or dt.date.today()
    return dict(market.cached(f"divcal:{','.join(syms)}:{t}", 3600, lambda: _read(syms, t)))


def _read(syms: list[str], t: dt.date) -> dict:
    end = t + dt.timedelta(days=DAYS)
    fails, rows, tables = [], [], {}
    for k, nm in (("tse", "上市除息預告表"), ("otc", "上櫃除息預告表")):
        try:
            tables[k] = market.cached(f"divcal-{k}", 6 * 3600, lambda k=k: _table(k))
        except Exception as e:  # noqa: BLE001 — 一個來源壞掉不影響其他的
            log.info("%s: %s", k, e)
            fails.append(nm)

    def get(s):
        r = {"y": None, "div": []}
        etf = twmarket.is_tw(s) and (twmarket.lookup(s) or {}).get("kind") == "ETF"
        if not etf:
            try:
                r["y"] = _yahoo(s)
            except Exception as e:  # noqa: BLE001 — ETF 沒有這項資料，Yahoo 會回錯誤
                log.info("calendar %s: %s", s, e)
        r["div"] = twmarket.dividends(s)
        return r
    with ThreadPoolExecutor(4) as ex:
        info = dict(zip(syms, ex.map(get, syms)))
    ok = lambda d: d is not None and t <= d <= end  # noqa: E731

    def add(d: dt.date, kind, title, detail, s=None, est=False):
        rows.append({"date": d.isoformat(), "wd": WD[d.weekday()], "in": (d - t).days, "kind": kind, "symbol": s, "name": _nm(s) if s else None, "title": title, "detail": detail, "est": est})
    plan = {r["code"]: r for k in tables for r in tables[k]}
    quiet = []
    for s in syms:
        code, tw = s.split(".")[0], twmarket.is_tw(s)
        cur = "元" if tw else " " + etfcmp._cur(s)  # noqa: SLF001
        div, y = info[s]["div"], info[s]["y"] or {}
        paid = [x for x in div if x["date"] <= t.isoformat()]
        last = f"上次 {paid[0]['date']} 每股 {paid[0]['amount']:g}{cur}" if paid else ""
        n0, known = len(rows), None
        if tw and code in plan and ok(d := dt.date.fromisoformat(plan[code]["date"])):
            p, known = plan[code], d
            amt = f"每股配現金 {p['cash']:g} 元" if p["cash"] else "" if p["kind"] == "權" else "金額還沒公布"
            add(d, "ex", {"息": "除息", "權": "除權", "權息": "除權息"}.get(p["kind"], "除息"), "；".join(x for x in (amt, "有配股票" if p["stock"] or "權" in p["kind"] else "", last if not p["cash"] else "") if x), s)
        elif not tw and ok(y.get("ex")):
            known = y["ex"]
            add(known, "ex", "除息", last or "金額請看公司公告", s)
        if not known:   # 還沒公布：去年同一段時間有除息就提醒一下，不當成確定的日期
            for x in div:
                d0 = dt.date.fromisoformat(x["date"])
                d = d0 + dt.timedelta(days=364)
                if ok(d) and d > t:
                    add(d, "ex", "可能除息", f"還沒公布。去年是 {d0} 除息，每股 {x['amount']:g}{cur}，今年日期和金額都可能不同", s, True)
                    break
        if y.get("earn") and ok(y["earn"][0]):
            a, b = y["earn"]
            add(a, "earn", "財報", (f"可能落在 {a:%m/%d}～{b:%m/%d}；" if b != a else "") + "Yahoo 的日期，可能是預估" + (f"；市場預估每股盈餘 {y['eps']:.2f}" if isinstance(y.get("eps"), (int, float)) else ""), s, True)
        if len(rows) == n0:
            quiet.append(_nm(s))
    stocks = [s for s in syms if twmarket.is_tw(s) and (twmarket.lookup(s) or {}).get("kind") != "ETF"]
    if stocks:
        for k in range(3):
            d = dt.date(t.year + (t.month - 1 + k) // 12, (t.month - 1 + k) % 12 + 1, 10)
            if ok(d):
                add(d, "rule", "台股月營收最晚公布日", f"上市櫃公司要公布 {(d.month + 10) % 12 + 1} 月的營收，遇假日順延")
        for y0 in (t.year, t.year + 1):
            for mo, da, nm in DEADLINES:
                if ok(d := dt.date(y0, mo, da)):
                    add(d, "rule", f"台股{nm}最晚公布日", "一般公司的期限，很多公司會提早；金融業和大型公司可能不同")
    try:
        from . import events
        for e in events.list_events(t.isoformat(), end.isoformat(), ["fomc", "cbc", "macro"], world_too=False):
            add(dt.date.fromisoformat(e["date"][:10]), "macro", e["title_final"], "全市場的大事，不只影響一檔")
    except Exception as e:  # noqa: BLE001
        log.info("macro: %s", e)
        fails.append("經濟大事")
    order = {"ex": 0, "earn": 1, "rule": 2, "macro": 3}
    rows.sort(key=lambda r: (r["date"], order[r["kind"]], r["name"] or ""))
    n = {k: sum(r["kind"] == k for r in rows) for k in order}
    sure = [r for r in rows if r["kind"] == "ex" and not r["est"]]
    points = [f"接下來 {DAYS} 天：{len(sure)} 個確定的除息日、{n['earn']} 個財報日、{n['macro']} 個經濟大事。"]
    if sure:
        x = sure[0]
        points.append(f"最近的除息是 {x['name']}，{x['date']}（星期{x['wd']}）" + ("，就是今天。" if not x["in"] else f"，還有 {x['in']} 天。想領這次配息，要在除息日的前一個交易日收盤前就持有。"))
    mine = {s.split(".")[0] for s in syms}
    allx = sorted(({**r, "in": (dt.date.fromisoformat(r["date"]) - t).days, "mine": r["code"] in mine} for k in tables for r in tables[k] if ok(dt.date.fromisoformat(r["date"]))), key=lambda r: (r["date"], r["code"]))
    return five._clean({"symbol": ",".join(syms), "q": {"s": ",".join(syms)}, "as_of": t.isoformat(), "to": end.isoformat(), "days": DAYS, "rows": rows, "count": n,  # noqa: SLF001
                        "points": points, "quiet": quiet, "fails": fails, "all": allx})


# ------------------------------------------------------------------ 本機 AI 白話註解
KEYS = ("summary", "ex", "earn", "macro", "remind")
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「財報與除息行事曆」：除息日是股價扣掉配息的日子，財報日是公司公布賺多少錢的日子。使用者會給你接下來 45 天的日期。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 只能用提供的日期和數字，照抄，不要自己算新的數字。\n2. 不可以叫人買或賣，不可以預測財報好壞或漲跌。\n3. 配息不是多賺的錢，除息那天股價會跟著扣掉，要講清楚。\n"
    "4. 標「預估」或「可能」的日期要說還不確定。\n"
    '只輸出 JSON：{"summary":"2～3 句，這段時間有什麼要知道","ex":"1～2 句，除息","earn":"1～2 句，財報","macro":"1～2 句，經濟大事","remind":"1 句，新手最容易誤會什麼"}')


def facts(r: dict) -> str:
    L = [f"今天 {r['as_of']}，看到 {r['to']}", *r["points"]]
    L += [f"{x['date']}（還有 {x['in']} 天）｜{x['name'] or '市場'}｜{x['title']}{'（預估）' if x['est'] else ''}｜{x['detail']}" for x in r["rows"][:45]]
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    keys = [k for k in KEYS if k in ("summary", "remind") or r["count"].get(k)]
    # 模型常把 2027-01-07 寫成 1/7、1月7日：把月、日也放進可以引用的數字
    extra = " ".join(f"{int(x['date'][5:7])} {int(x['date'][8:])}" for x in r["rows"])
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), keys, extra), "key": key(r), "as_of": r["as_of"]}
