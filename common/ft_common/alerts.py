"""手機提醒：只提醒少數重要的事，一天最多一則。只看公開市場資料，不讀任何人的持股、定期定額或交易日誌。

由外面的排程（Hermes cron，一天一次）來拿：pull() 檢查一次，有新的事才回文字，沒事回空字串（Hermes 就不發送）。
只在「狀態改變」時提醒，不會每天重複同一件事。
"""
from __future__ import annotations

import datetime as dt
import json
import logging
import os
import threading
from pathlib import Path

import pandas as pd

log = logging.getLogger("ft.alerts")
LEVELS = (10, 20, 30, 40, 50)      # 從近一年高點跌這麼多 % 各提醒一次
RESET = 5                          # 回到離高點 5% 以內，才重新開始算
PREM_ON, PREM_OFF, TOP = 2.0, 1.0, 40
MAX_SYMS = 8
RULES = {"drop": ("從高點跌很多", f"離近一年最高點跌超過 {'、'.join(map(str, LEVELS[:3]))}%… 時各提醒一次"),
         "light": ("景氣燈號變色", "國發會景氣對策信號換了一種燈"),
         "us": ("美國經濟進出警戒區", "芝加哥聯準銀行活動指數（三個月平均）進入或離開「衰退警戒」「可能過熱」"),
         "premium": ("ETF 溢價過高", f"規模前 {TOP} 大的台股 ETF，市價比淨值貴 {PREM_ON:g}% 以上")}
DEFAULT = {"rules": {k: True for k in RULES}, "symbols": ["0050.TW", "VOO"]}
_lock = threading.Lock()


def _file() -> Path:
    return Path(os.environ.get("FT_DATA", "/data")) / "alerts.json"


def _load() -> dict:
    try:
        d = json.loads(_file().read_text())
    except (OSError, ValueError):
        d = {}
    c = d.get("config") or {}
    d["config"] = {"rules": {k: bool((c.get("rules") or {}).get(k, True)) for k in RULES}, "symbols": c.get("symbols") if isinstance(c.get("symbols"), list) else list(DEFAULT["symbols"])}
    d.setdefault("state", {})
    d.setdefault("log", [])
    return d


def _save(d: dict):
    f = _file()
    f.parent.mkdir(parents=True, exist_ok=True)
    t = f.with_suffix(".tmp")
    t.write_text(json.dumps(d, ensure_ascii=False))
    t.replace(f)


def configure(rules: dict, symbols: list[str]) -> dict:
    symbols = list(dict.fromkeys(symbols))
    if len(symbols) > MAX_SYMS:
        raise ValueError(f"最多看 {MAX_SYMS} 檔")
    with _lock:
        d = _load()
        d["config"] = {"rules": {k: bool(rules.get(k, True)) for k in RULES}, "symbols": symbols}
        _save(d)
    return d["config"]


# ------------------------------------------------------------------ 四種檢查：(舊狀態) → (新狀態, 現況文字, 提醒文字 或 None)
def _label(sym: str) -> str:
    from . import twmarket
    n = twmarket.zh_name(sym) if twmarket.is_tw(sym) else None
    return sym.split(".")[0] + (f" {n}" if n else "")


def _drop(sym: str, old: dict | None):
    from . import market
    s = market.history(sym, "1y")["Close"].astype(float).dropna()
    if len(s) < 60:
        raise ValueError("歷史價格太少")
    if s.pct_change().abs().max() > .4:
        raise ValueError("價格有不合理的跳動，可能是分割沒調整，先不判斷")
    s = s.iloc[-252:]
    off = (1 - float(s.iloc[-1] / s.max())) * 100
    hit = max([x for x in LEVELS if off >= x], default=0)
    prev = (old or {}).get("level", 0)
    day = f"{s.index[-1]:%m/%d}"
    new = {"level": 0 if off < RESET else max(prev, hit), "off": round(off, 1)}
    now = f"離近一年高點 {off:.1f}%（{day}）"
    if old is None or hit <= prev:
        return new, now, None
    return new, now, (f"📉 {_label(sym)} 從近一年高點跌了 {off:.1f}%（到 {day}，高點在 {s.idxmax():%m/%d}）。\n"
                      f"這是第一次跌破 {hit}% 這一關。跌到這個程度在股市不算罕見，先看看當初的計畫，不用急著做決定。")


def _light(old: dict | None):
    from . import twmacro
    s = twmacro.raw("SIGNAL")
    v, name, m = float(s.iloc[-1]), twmacro.light(float(s.iloc[-1]))["name"], f"{s.index[-1]:%Y-%m}"
    new, now = {"light": name, "month": m}, f"{m} {v:.0f} 分，{name}"
    if old is None or old["light"] == name or m <= old["month"]:
        return (new if old is None or m >= old["month"] else old), now, None
    return new, now, (f"🚦 景氣燈號從{old['light']}變成{name}（{m}，{v:.0f} 分）。\n"
                      "燈號說的是一兩個月前的經濟，而且股市常常走在它前面，不適合拿來決定買賣時間。")


def _us(old: dict | None):
    from . import econtemp
    s = econtemp._score("us")  # noqa: SLF001
    v, m = float(s.iloc[-1]), f"{s.index[-1]:%Y-%m}"
    zone = econtemp.CONF["us"]["zones"][econtemp._zone("us", v)][1]  # noqa: SLF001
    warn = zone if zone in ("衰退警戒", "可能過熱") else ""
    new, now = {"warn": warn, "month": m}, f"{m} 是 {v:.2f}，{zone}"
    if old is None or old["warn"] == warn or m <= old["month"]:
        return (new if old is None or m >= old["month"] else old), now, None
    return new, now, (f"🇺🇸 美國經濟指數進入「{warn}」（{m}，{v:.2f}）。" if warn else f"🇺🇸 美國經濟指數離開「{old['warn']}」，回到「{zone}」（{m}，{v:.2f}）。") + "\n這個數字之後還會修正，一個月的變化先當參考。"


def _premium(old: dict | None):
    from . import twmarket
    rows = [r for r in twmarket.etf_table("scale", limit=400)["rows"] if r.get("category") not in ("槓桿/反向", "期貨/商品") and r.get("premium") is not None][:TOP]
    if not rows:
        raise ValueError("拿不到 ETF 淨值")
    was = set((old or {}).get("codes", []))
    high = [r for r in rows if r["premium"] >= PREM_ON]
    seen = {r["code"] for r in rows}
    codes = {r["code"] for r in high} | {r["code"] for r in rows if r["code"] in was and r["premium"] > PREM_OFF} | (was - seen)
    top = max(rows, key=lambda r: r["premium"])
    now = f"{len(high)} 檔超過 {PREM_ON:g}%，最高 {top['code']} {top['premium']:+.1f}%"
    fresh = sorted((r for r in high if r["code"] not in was), key=lambda r: -r["premium"])
    new = {"codes": sorted(codes)}
    if old is None or not fresh:
        return new, now, None
    more = f"，還有 {len(fresh) - 3} 檔" if len(fresh) > 3 else ""
    return new, now, ("💰 這些 ETF 市價比淨值貴很多：" + "、".join(f"{r['code']} {r['name']} 貴 {r['premium']:.1f}%" for r in fresh[:3]) + more + "。\n"
                      "溢價就是多付的錢，溢價縮回去時會直接變成虧損。持有海外股票的 ETF，淨值可能還沒更新，數字會有誤差。")


def _checks(cfg: dict):
    if cfg["rules"]["drop"]:
        for s in cfg["symbols"]:
            yield f"drop:{s}", "drop", _label(s), lambda old, s=s: _drop(s, old)
    for k, fn in (("light", _light), ("us", _us), ("premium", _premium)):
        if cfg["rules"][k]:
            yield k, k, RULES[k][0], fn


def evaluate(d: dict) -> tuple[dict, list[dict], list[str]]:
    """→ (新狀態, 每一項的現況, 要提醒的文字)。一項抓不到就保留舊狀態，等下次再比。"""
    state, rows, msgs = dict(d["state"]), [], []
    for key, rule, name, fn in _checks(d["config"]):
        try:
            new, now, msg = fn(d["state"].get(key))
        except Exception as e:  # noqa: BLE001
            log.info("alert %s: %s", key, e)
            rows.append({"key": key, "rule": rule, "name": name, "error": str(e)[:100] or type(e).__name__})
            continue
        state[key] = new
        rows.append({"key": key, "rule": rule, "name": name, "now": now, "msg": msg})
        if msg:
            msgs.append(msg)
    return state, rows, msgs


def pull(today: str | None = None) -> str:
    """給排程呼叫。同一天再叫一次會拿到同樣的文字，不會重算、也不會漏。"""
    today = today or dt.date.today().isoformat()
    with _lock:
        d = _load()
        d["pulled"] = dt.datetime.now().isoformat(timespec="minutes")
        if d.get("day") == today:
            _save(d)
            return d.get("text", "")
        first = "day" not in d
        d["state"], rows, msgs = evaluate(d)
        if first:
            text = "✅ FT 金融終端的提醒接好了。之後有狀況才會傳，沒事不會吵你。\n\n現在的狀況：\n" + "\n".join(f"・{r['name']}：{r.get('now') or '這次抓不到'}" for r in rows)
        else:
            text = ("🔔 FT 金融終端\n\n" + "\n\n".join(msgs) + "\n\n這是通知，不是買賣建議。") if msgs else ""
        d.update(day=today, text=text)
        if text:
            d["log"] = [{"day": today, "text": text}, *d["log"]][:60]
        _save(d)
        return text


def status() -> dict:
    d = _load()
    _, rows, _ = evaluate(d)
    for r in rows:
        r.pop("msg", None)
    return {"config": d["config"], "rules": [{"key": k, "name": n, "what": w} for k, (n, w) in RULES.items()], "rows": rows, "log": d["log"][:20], "pulled": d.get("pulled"),
            "stale": bool(d.get("pulled")) and pd.Timestamp.now() - pd.Timestamp(d["pulled"]) > pd.Timedelta(hours=30)}
