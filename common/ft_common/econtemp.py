"""美國／台灣經濟溫度：一個官方的綜合分數，加上成長、通膨、就業、利率、資金五項白話說明。

分數不自己發明：
- 美國＝芝加哥聯準銀行全國活動指數的三個月平均（CFNAIMA3，85 項數據合成；0＝和長期平均一樣快，-0.7 與 +0.7 是該行研究用的門檻）。
- 台灣＝國發會景氣對策信號（9～45 分，五種燈號）。
每一項分開抓，一項抓不到不影響其他。
"""
from __future__ import annotations

import datetime as dt
import hashlib

import numpy as np
import pandas as pd

from . import five, fred, market, twmacro

HOLD = 3          # 之後看幾個月
LAG = 2           # 某月的分數最晚隔月底公布，所以從「隔兩個月的月初」才算看得到
CONF = {
    "us": {"symbol": "US", "title": "美國經濟溫度", "score": "芝加哥聯準銀行活動指數（三個月平均）", "unit": "", "dec": 2, "lo": -1.5, "hi": 1.5, "bench": "^GSPC", "bname": "S&P 500", "since": "1990-01-01",
           "zones": [(-99, "衰退警戒", "#4ba3ff"), (-0.7, "比平常慢", "#8fb4c9"), (0, "比平常快", "#3ad67a"), (0.7, "可能過熱", "#ff4d4f")],
           "what": "把美國 85 項經濟數據合成一個數字。0 代表和長期平均一樣快，負的是比平常慢，正的是比平常快。芝加哥聯準銀行的研究用 -0.7 當衰退警戒、+0.7 當通膨升溫的警戒。",
           "url": "https://www.chicagofed.org/cfnai", "src": "芝加哥聯準銀行（經 FRED）"},
    "tw": {"symbol": "TW", "title": "台灣經濟溫度", "score": "景氣對策信號", "unit": " 分", "dec": 0, "lo": 9, "hi": 45, "bench": "^TWII", "bname": "加權指數", "since": "1997-07-01",
           "zones": [(-99, "藍燈", "#4ba3ff"), (17, "黃藍燈", "#d6c43a"), (23, "綠燈", "#3ad67a"), (32, "黃紅燈", "#ff9f40"), (38, "紅燈", "#ff4d4f")],
           "what": "國發會把九項數據加起來打分數，9 分最冷、45 分最熱。藍燈是低迷，綠燈是穩定，紅燈是熱絡；黃藍燈和黃紅燈是在中間轉換。",
           "url": "https://index.ndc.gov.tw/n/zh_tw", "src": "國發會"},
}


def _zone(mkt: str, v: float) -> int:
    return max(k for k, (lo, _, _) in enumerate(CONF[mkt]["zones"]) if v >= lo)


def _ago(s: pd.Series, months: int) -> float | None:
    p = s[s.index <= s.index[-1] - pd.DateOffset(months=months)]
    return float(p.iloc[-1]) if len(p) else None


def _vs(now: float, old: float | None, unit: str, eps: float, dec: int = 1, when: str = "一年前") -> str:
    if old is None:
        return ""
    d = now - old
    return f"和{when}差不多" if abs(d) < eps else f"比{when}{'高' if d > 0 else '低'} {abs(d):.{dec}f} {unit}"


def _join(*xs: str) -> str:
    return "，".join(x for x in xs if x)


def _ym(t: pd.Timestamp) -> str:
    return t.strftime("%Y-%m")


def _q(t: pd.Timestamp) -> str:
    return f"{t.year} 年第 {(t.month - 1) // 3 + 1} 季"


def _item(key, name, value, text, date, what, pitfall) -> dict:
    return {"key": key, "name": name, "value": value, "text": text, "date": date, "what": what, "pitfall": pitfall}


# ------------------------------------------------------------------ 美國五項
def _us_growth():
    s = fred.transformed("A191RL1Q225SBEA")
    v = float(s.iloc[-1])
    return _item("growth", "成長", f"{v:.1f}%", _join("經濟在擴張" if v > 0 else "經濟在縮小", f"上一季是 {float(s.iloc[-2]):.1f}%"), _q(s.index[-1]),
                 "實質 GDP 成長率：扣掉物價後，整個國家賺的錢比上一季多多少。", "美國的算法是把一季的成長放大成一整年的速度，台灣是和去年同一季比，兩個數字不能直接比大小。")


def _us_inflation():
    s = fred.transformed("PCEPILFE")
    v = float(s.iloc[-1])
    return _item("inflation", "通膨", f"{v:.1f}%", _join("高於 Fed 的 2% 目標" if v >= 2.25 else "低於 Fed 的 2% 目標" if v < 1.75 else "接近 Fed 的 2% 目標", _vs(v, _ago(s, 12), "個百分點", .1)), _ym(s.index[-1]),
                 "核心 PCE 物價年增率：不看食品和能源，東西比一年前貴多少。Fed 最看重這個數字。", "通膨下降代表漲得比較慢，不是東西變便宜。")


def sahm(u: pd.Series) -> float | None:
    """薩姆法則：失業率近三個月平均，減掉之前十二個月裡（三個月平均的）最低點。"""
    m = u.rolling(3).mean().dropna()
    return float(m.iloc[-1] - m.iloc[-13:-1].min()) if len(m) >= 13 else None


def _us_jobs():
    s = fred.transformed("UNRATE")
    v, sa = float(s.iloc[-1]), sahm(s)
    return _item("jobs", "就業", f"{v:.1f}%", _join(f"失業率{_vs(v, _ago(s, 12), '個百分點', .1)}", "" if sa is None else f"從低點回升 {max(sa, 0):.2f} 個百分點，" + ("已經到 0.5 的衰退警戒線" if sa >= .5 else "還沒到 0.5 的衰退警戒線")), _ym(s.index[-1]),
                 "失業率：想工作卻找不到的人佔多少。「薩姆法則」說，近三個月平均比過去一年低點高 0.5 個百分點以上時，過去常常已經進入衰退。", "失業率通常變差得比較慢，等它明顯上升時，經濟可能已經轉弱一陣子了。")


def _us_rates():
    s, c = fred.transformed("DFEDTARU"), fred.transformed("T10Y3M")
    v, g = float(s.iloc[-1]), float(c.iloc[-1])
    return _item("rates", "利率", f"{v:.2f}%", _join(f"Fed 利率{_vs(v, _ago(s, 12), '個百分點', .01, 2)}", f"長天期利率比短天期{'高' if g >= 0 else '低'} {abs(g):.2f} 個百分點（{'正常' if g >= 0 else '倒掛'}）"), str(s.index[-1].date()),
                 "Fed 決定的短期利率上限。利率高，貸款貴、存款利息多，經濟容易降溫。長天期利率反而比短天期低叫「倒掛」，以前常出現在衰退之前。", "倒掛到真的衰退常常隔一年以上，也有倒掛了卻沒衰退的時候。")


def _pct_rank(s: pd.Series) -> tuple[float, int]:
    s = s[s.index >= s.index[-1] - pd.DateOffset(years=10)]
    return float((s < s.iloc[-1]).mean()) * 100, max(1, round((s.index[-1] - s.index[0]).days / 365.25))


def _us_money():
    s = fred.transformed("BAMLH0A0HYM2")
    p, y = _pct_rank(s)
    return _item("money", "金融壓力", f"{float(s.iloc[-1]):.2f}%", f"比近 {y} 年裡 {p:.0f}% 的時候高，" + ("借錢給體質差的公司，大家現在很小心" if p >= 75 else "借錢給體質差的公司，大家現在不太擔心" if p <= 25 else "大致在平常的範圍"), str(s.index[-1].date()),
                 "高收益債利差：體質比較差的公司借錢，要比美國政府多付多少利息。數字越大，代表越多人怕公司還不出錢。", "數字很低代表大家很放心，不代表風險不存在。")


# ------------------------------------------------------------------ 台灣五項
def _tw_growth():
    s = twmacro.raw("GDP")
    v = float(s.iloc[-1])
    return _item("growth", "成長", f"{v:.1f}%", _join("比去年同一季多" if v > 0 else "比去年同一季少", f"上一季是 {float(s.iloc[-2]):.1f}%"), _q(s.index[-1]),
                 "經濟成長率：扣掉物價後，整個國家賺的錢比去年同一季多多少。", "台灣很靠出口，成長率高有時集中在少數產業，不代表每個人都有感。")


def _tw_inflation():
    s = twmacro.raw("CPI")
    v = float(s.iloc[-1])
    try:
        c = twmacro.raw("CORE")
        core = f"不含蔬果和能源是 {float(c.iloc[-1]):.1f}%" + ("" if c.index[-1] == s.index[-1] else f"（{_ym(c.index[-1])}）")
    except Exception:  # noqa: BLE001
        core = ""
    return _item("inflation", "通膨", f"{v:.1f}%", _join("高於大家常看的 2%" if v >= 2.25 else "低於大家常看的 2%" if v < 1.75 else "在大家常看的 2% 附近", _vs(v, _ago(s, 12), "個百分點", .1), core), _ym(s.index[-1]),
                 "CPI 年增率：一般家庭買的東西，比一年前貴多少。", "通膨下降代表漲得比較慢，不是東西變便宜。颱風後菜價大漲，也會讓單一個月的數字跳高。")


def _tw_jobs():
    s = twmacro.raw("UNEMP")
    v = float(s.iloc[-1])
    return _item("jobs", "就業", f"{v:.2f}%", f"失業率{_vs(v, _ago(s, 12), '個百分點', .05, 2, '去年同月')}" if _ago(s, 12) is not None else "沒有去年同月的資料可以比", _ym(s.index[-1]),
                 "失業率：想工作卻找不到的人佔多少。", "畢業季前後失業率本來就會變高，所以要和去年同一個月比，不要和上個月比。")


def _tw_rates():
    s = twmacro.raw("DISCOUNT")
    v = float(s.iloc[-1])
    d = "" if len(s) < 2 else f"{_ym(s.index[-1])} 從 {float(s.iloc[-2]):.3f}% {'升' if v > s.iloc[-2] else '降'}到現在的水準，之後沒變"
    return _item("rates", "利率", f"{v:.3f}%", d or "近期沒有變動", str(s.index[-1].date()) + " 起",
                 "央行重貼現率：台灣的基準利率，每季開會決定。房貸和存款利率大多跟著它動。", "台灣利率長期比美國低，兩邊差距大時，資金比較容易往美元跑。")


def _tw_money():
    a, b = twmacro.raw("M1B"), twmacro.raw("M2")
    t = min(a.index[-1], b.index[-1])
    x, y = float(a[t]), float(b[t])
    return _item("money", "資金", f"{x - y:+.2f}", f"活錢（M1B）年增 {x:.2f}%，全部的錢（M2）年增 {y:.2f}%，" + ("活錢長得比較快" if x > y else "定存那類的錢長得比較快"), _ym(t),
                 "M1B 是隨時能動用的錢，M2 再加上定存。右邊的數字是兩個年增率相減（百分點）。活錢長得比較快，股市圈叫「黃金交叉」。", "它代表錢比較活，不代表錢一定會進股市。")


ITEMS = {"us": [("成長", _us_growth), ("通膨", _us_inflation), ("就業", _us_jobs), ("利率", _us_rates), ("金融壓力", _us_money)],
         "tw": [("成長", _tw_growth), ("通膨", _tw_inflation), ("就業", _tw_jobs), ("利率", _tw_rates), ("資金", _tw_money)]}


# ------------------------------------------------------------------ 分數與歷史檢查
def _score(mkt: str) -> pd.Series:
    s = fred.raw("CFNAIMA3") if mkt == "us" else twmacro.raw("SIGNAL")
    s = s.dropna().sort_index()
    if len(s) < 24:
        raise ValueError("分數的歷史資料太少")
    return s


def record(mkt: str, s: pd.Series, close: pd.Series) -> dict | None:
    """以前在各區時，大盤之後三個月的漲跌。只用當時已經公布的分數；每三個月取一次，互不重疊。"""
    c = CONF[mkt]
    close = close.dropna().sort_index()

    def px(t):                                                     # t 當天或之後第一個交易日
        k = close.index.searchsorted(t)
        return float(close.iloc[k]) if k < len(close) and (close.index[k] - t).days <= 10 else None
    v, z, since = [], [], None
    for m in s.index[::-1][::HOLD]:
        t0 = (m + pd.DateOffset(months=LAG)).replace(day=1)
        a, b = px(t0), px(t0 + pd.DateOffset(months=HOLD))
        if a and b and t0 >= close.index[0]:
            v.append((b / a - 1) * 100)
            z.append(_zone(mkt, float(s[m])))
            since = _ym(t0)
    if len(v) < 24:
        return None
    v, z = np.array(v), np.array(z)
    rows = []
    for k, (_, name, _) in enumerate(c["zones"]):
        a, b = v[z == k], v[z != k]
        t = 0.0
        if len(a) >= 10 and len(b) >= 10:
            se = np.sqrt(a.var(ddof=1) / len(a) + b.var(ddof=1) / len(b))
            t = float((a.mean() - b.mean()) / se) if se > 0 else 0.0
        rows.append({"name": name, "n": len(a), "up": float((a > 0).mean()) if len(a) else None, "mean": float(a.mean()) if len(a) else None,
                     "note": "次數太少" if len(a) < 10 else "看不出差別" if abs(t) <= 2.5 else "之後通常比較好" if t > 0 else "之後通常比較差"})
    sig = [r["name"] for r in rows if r["note"].startswith("之後")]
    return {"rows": rows, "n": len(v), "since": since, "bench": c["bname"], "base": {"up": float((v > 0).mean()), "mean": float(v.mean())},
            "text": f"只有「{'、'.join(sig)}」之後和其他時候明顯不同，但以前這樣不代表以後也會。" if sig else
            "各區之後的漲跌看不出明顯差別。經濟好不好和股市漲不漲常常不同步，所以這個分數只能描述現在，不能拿來決定買賣時間。"}


def _head(mkt: str) -> dict:
    c, s = CONF[mkt], _score(mkt)
    v, k = float(s.iloc[-1]), _zone(mkt, float(s.iloc[-1]))
    y = s.iloc[-13:]
    ago = {}
    for name, m in (("上個月", 1), ("半年前", 6), ("一年前", 12)):
        x = _ago(s, m)
        if x is not None:
            ago[name] = {"value": round(x, c["dec"]), "zone": c["zones"][_zone(mkt, x)][1]}
    try:
        p = market.history(c["bench"], start=c["since"])["Close"].astype(float)
        p.index = pd.DatetimeIndex(p.index).tz_localize(None).normalize()
        rec = record(mkt, s, p)
    except Exception:  # noqa: BLE001 — 沒有大盤價格就只少這張表
        rec = None
    span = c["hi"] - c["lo"]
    edge = [c["lo"], *[z[0] for z in c["zones"][1:]], c["hi"]]
    same = 1
    while same < len(s) and _zone(mkt, float(s.iloc[-1 - same])) == k:
        same += 1
    return {"value": round(v, c["dec"]), "zone": c["zones"][k][1], "k": k, "date": _ym(s.index[-1]), "ago": ago, "same": same,
            "min": {"value": round(float(y.min()), c["dec"]), "date": _ym(y.idxmin())}, "max": {"value": round(float(y.max()), c["dec"]), "date": _ym(y.idxmax())},
            "pos": min(100.0, max(0.0, (v - c["lo"]) / span * 100)), "old": (dt.date.today() - s.index[-1].date()).days > 110,
            "zones": [{"name": z[1], "color": z[2], "w": (edge[q + 1] - edge[q]) / span * 100} for q, z in enumerate(c["zones"])],
            "series": [{"t": str(t.date()), "v": round(float(x), 3)} for t, x in s.iloc[-120:].items()], "record": rec}


def read(mkt: str) -> dict:
    mkt = str(mkt).lower()
    if mkt not in CONF:
        raise ValueError("只有美國（us）和台灣（tw）")
    c = CONF[mkt]
    r: dict = {"symbol": c["symbol"], "q": {"s": mkt}, "market": mkt, "title": c["title"], "score": c["score"], "unit": c["unit"], "dec": c["dec"], "what": c["what"], "url": c["url"], "src": c["src"], "items": [], "errors": []}

    def part(name, fn):
        try:
            return fn()
        except Exception as e:  # noqa: BLE001
            r["errors"].append(f"{name}（{str(e)[:80] or type(e).__name__}）")
            return None
    r["head"] = part(c["score"], lambda: _head(mkt))
    r["items"] = [x for x in (part(n, f) for n, f in ITEMS[mkt]) if x]
    if not r["head"] and not r["items"]:
        raise ValueError("資料來源現在都連不上，稍後再試")
    r["as_of"] = r["head"]["date"] if r["head"] else dt.date.today().isoformat()
    return five._clean(r)  # noqa: SLF001


# ------------------------------------------------------------------ 本機 AI 白話註解
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「經濟溫度」：有一個官方的綜合分數，再加上成長、通膨、就業、利率、資金（或金融壓力）五項。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋現在的狀況，多說和一般人生活的關係，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 分區或燈號照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以預測股市、利率或經濟接下來會怎樣。\n"
    "4. 不要編造原因，資料裡沒有。\n5. 中間有沒有變化，要看給的最低和最高，不可以只看幾個時間點就說一直都一樣。\n6. 經濟好不代表股市會漲，回測說看不出差別就要老實講。\n"
    '只輸出 JSON：{"summary":"2～3 句，整體現在怎麼樣","head":"1～2 句，綜合分數","growth":"1～2 句","inflation":"1～2 句","jobs":"1～2 句","rates":"1～2 句","money":"1～2 句","remind":"1 句，新手最容易誤會什麼"}，沒有資料的那項就不要寫')


def facts(r: dict) -> str:
    L, h = [f"{r['title']}"], r["head"]
    if h:
        f = lambda v: f"{v:.{r['dec']}f}{r['unit']}"  # noqa: E731
        L += [f"綜合分數（head）｜{r['score']}，{h['date']}：{f(h['value'])}，屬於「{h['zone']}」，已經連續 {h['same']} 個月在這一區；" + "、".join(f"{k} {f(x['value'])}（{x['zone']}）" for k, x in h["ago"].items())
              + f"；近一年最低 {f(h['min']['value'])}（{h['min']['date']}）、最高 {f(h['max']['value'])}（{h['max']['date']}）", "這個分數是什麼：" + r["what"]]
        if h["record"]:
            L.append("以前準不準：" + h["record"]["text"])
    L += [f"{x['name']}（{x['key']}）｜{x['date']}：{x['value']}；{x['text']}" for x in r["items"]]
    return "\n".join(L)


def key(r: dict) -> str:
    return hashlib.sha256(facts(r).encode()).hexdigest()[:16]


def explain(r: dict, llm: dict) -> dict:
    ks = ["summary", *(["head"] if r["head"] else []), *[x["key"] for x in r["items"]], "remind"]
    return {**five.ask_notes(llm, AI_SYSTEM, facts(r), ks, " ".join(x["what"] for x in r["items"]) + " 2 3 12"), "key": key(r), "as_of": r["as_of"]}
