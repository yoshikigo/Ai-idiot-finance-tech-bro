"""一句話測試策略：想法 → 條件（本機 AI）→ 回測與可信度檢查 → 程式判斷過不過 → 模擬追蹤（假錢）。

AI 只負責把中文變成條件。步驟順序、數字、過不過關都由這裡的程式決定：
沒草稿不能測試、沒測試不能追蹤、沒通過不能追蹤。沒有任何真實下單的功能。
"""
from __future__ import annotations

import datetime as dt
import json
import os
import re
import threading
from pathlib import Path

KEEP = 60
MANY = 5            # 90 天內測過這麼多個想法以上，「不是碰巧」的門檻改嚴
FIXED = ("start", "end", "benchmark", "fee_discount", "slippage")   # 考試規則：不讓 AI 決定
_lock = threading.Lock()
FOOT = "這是用過去資料的測試，不代表以後，也不是買賣建議。"


def _file() -> Path:
    return Path(os.environ.get("FT_DATA", "/data")) / "strategy_lab.json"


def _load() -> dict:
    try:
        d = json.loads(_file().read_text())
    except (OSError, ValueError):
        d = {}
    return {"next": int(d.get("next") or 1), "items": d.get("items") or {}}


def _save(d: dict):
    f = _file()
    f.parent.mkdir(parents=True, exist_ok=True)
    t = f.with_suffix(".tmp")
    t.write_text(json.dumps(d, ensure_ascii=False))
    t.replace(f)


def add(idea: str, spec: dict, expl: str) -> dict:
    with _lock:
        d = _load()
        x = {"id": f"S{d['next']}", "idea": idea.strip()[:300], "spec": spec, "expl": expl[:600], "stage": "draft", "at": dt.datetime.now().isoformat(timespec="seconds")}
        d["next"] += 1
        d["items"][x["id"]] = x
        for k in list(d["items"])[:-KEEP]:
            d["items"].pop(k)
        _save(d)
    return x


def get(sid: str = "") -> dict:
    """編號；空白＝最近一個。"""
    items = _load()["items"]
    sid = (sid or "").strip().upper()
    if not sid:
        if not items:
            raise ValueError("還沒有任何策略。先說一個選股想法。")
        return list(items.values())[-1]
    if not re.fullmatch(r"S\d{1,6}", sid) or sid not in items:
        raise ValueError(f"找不到策略 {sid[:12]}")
    return items[sid]


def patch(sid: str, **kw) -> dict:
    with _lock:
        d = _load()
        d["items"][sid].update(kw)
        _save(d)
        return d["items"][sid]


def _same(spec: dict) -> str:
    return json.dumps({k: v for k, v in spec.items() if k not in ("name", "description", "id")}, ensure_ascii=False, sort_keys=True)


def tested_recently(spec: dict, days: int = 90) -> int:
    """最近測過幾個「別的」策略（內容一樣的只算一個）。"""
    since = (dt.datetime.now() - dt.timedelta(days=days)).isoformat()
    return len({_same(x["spec"]) for x in _load()["items"].values() if x.get("result") and x["result"]["at"] >= since} - {_same(spec)})


# ------------------------------------------------------------------ 程式判斷
def judge(m: dict, va: dict, others: int = 0) -> dict:
    """m＝回測的 metrics、va＝可信度檢查。→ 五個關卡（全過才算通過）＋提醒。"""
    rt, sp, mc, e = va.get("random") or {}, va.get("split") or {}, va.get("mc") or {}, m.get("expectancy") or {}
    p, lim, g, w = rt.get("p_value"), .01 if others + 1 >= MANY else .05, [], []

    def gate(name, ok, text):
        g.append({"name": name, "ok": bool(ok), "text": text})
    gate("交易次數夠多", (m.get("trades") or 0) >= 30, f"{m.get('trades') or 0} 筆，至少要 30 筆")
    b = m.get("bench_cagr")
    gate("贏過一直抱著 0050", b is not None and m["cagr"] > b, "沒有 0050 的資料可以比" if b is None else f"平均每年 {m['cagr']:+.1f}%，0050 是 {b:+.1f}%")
    gate("扣掉成本後還有賺", (e.get("value") or 0) > 0, "沒有交易" if e.get("value") is None else f"平均每筆 {e['value']:+.2f}%")
    gate("不像是碰巧", p is not None and p <= lim, "沒有算出來" if p is None else f"亂選股票有 {p * 100:.0f}% 的機會做得一樣好，要 {lim * 100:.0f}% 以下")
    a, z = (sp.get("in") or {}).get("sharpe"), (sp.get("out") or {}).get("sharpe")
    gate("後半段沒有失效", None not in (a, z) and z > 0 and not sp.get("faded"),
         "資料太短，看不出來" if None in (a, z) else f"夏普值（賺的對比震盪，越高越好）前段 {a}、後段 {z}")
    if e.get("ex_top") is not None and e["value"] > 0 and e["ex_top"] <= 0:
        w.append(f"獲利只靠少數幾筆：拿掉賺最多的 {e['top']} 筆就變成賠錢")
    if (o := (mc.get("dd_over") or {}).get("30")) is not None and o >= 30:
        w.append(f"5 年內有 {o:.0f}% 的機會，中途會跌超過 30%")
    if m.get("mdd") is not None and m.get("bench_mdd") is not None and m["mdd"] < m["bench_mdd"]:
        w.append(f"最慘時跌 {abs(m['mdd']):.0f}%，比 0050 的 {abs(m['bench_mdd']):.0f}% 還深")
    if others + 1 >= MANY:
        w.append(f"最近 90 天已經測了 {others + 1} 個想法。測越多，越容易有一個碰巧過關，所以「不像是碰巧」的門檻改嚴了")
    return {"ok": all(x["ok"] for x in g), "gates": g, "warn": w}


# ------------------------------------------------------------------ 給 LINE／Open WebUI 的文字（數字全部由程式填）
def draft_text(x: dict, rebal: dict) -> str:
    s = x["spec"]
    L = [f"【{x['id']}】{s['name']}", f"你的想法：{x['idea']}", "", "AI 把它變成這些條件："]
    L += [f"・{c}" for c in s["conditions"]]
    if s.get("rank"):
        L.append(f"・符合的依「{s['rank']}」{'由小到大' if s.get('ascending') else '由大到小'}，買前 {s['top_n']} 檔")
    L.append(f"・{rebal.get(s['rebalance'], s['rebalance'])}換股" + (f"，跌 {s['stop_loss'] * 100:.0f}% 停損" if s.get("stop_loss") else ""))
    if (u := s.get("universe") or {}).get("min_value"):
        L.append(f"・只看平均每天成交 {u['min_value'] * 100:,.0f} 萬元以上的股票（避免買不到）")
    if x["expl"]:
        L += ["", f"AI 的說明：{x['expl']}"]
    return "\n".join([*L, "", "請先看條件是不是你的意思。", f"對的話回「測試 {x['id']}」；不對就直接說要改什麼。"])


def result_text(x: dict) -> str:
    r, s = x["result"], x["spec"]
    m, mc = r["metrics"], r.get("mc") or {}
    L = [f"【{x['id']}】{s['name']}：{'✅ 五關全過' if r['judge']['ok'] else '❌ 沒有通過'}", f"用 {m['start'][:4]}～{m['end'][:4]} 年的資料測試（已扣手續費和稅）", ""]
    L += [f"{'✅' if g['ok'] else '❌'} {g['name']}：{g['text']}" for g in r["judge"]["gates"]]
    if mc.get("end"):
        L += ["", f"100 萬放 {mc['years']} 年，1000 種可能：運氣差剩 {mc['end']['p5'] * 100:.0f} 萬、普通 {mc['end']['p50'] * 100:.0f} 萬、運氣好 {mc['end']['p95'] * 100:.0f} 萬",
              f"中途跌超過 20% 的機率 {mc['dd_over']['20']:.0f}%，超過 30% 的機率 {mc['dd_over']['30']:.0f}%"]
    if r["judge"]["warn"]:
        L += ["", "要注意："] + [f"・{t}" for t in r["judge"]["warn"]]
    L += ["", f"要用假錢從今天開始追蹤嗎？回「追蹤 {x['id']}」。" if r["judge"]["ok"] and x["stage"] != "tracking" else "已經在用假錢追蹤了。" if x["stage"] == "tracking" else "沒通過，所以不開始追蹤。可以改條件再測一次。"]
    return "\n".join([*L, "", "回測只包含現在還在上市櫃的公司，結果會偏樂觀。" + FOOT])


def tracks_text(ts: list[dict]) -> str:
    if not ts:
        return "目前沒有在追蹤的策略。先說一個選股想法，測試通過後就能用假錢追蹤。"
    L = ["【策略追蹤】用假錢，每天收盤後更新"]
    for t in ts[:12]:
        x = t.get("last") or {}
        L += ["", f"{t['name']}（{t['t0']} 開始{'，已暫停' if t.get('status') == 'paused' else ''}）"]
        if t.get("error"):
            L.append(f"更新失敗：{t['error'][:80]}")
        if not x.get("days"):
            L.append("剛開始，還沒有結果。")
            continue
        L.append(f"{x['days']} 個交易日：{x['ret']:+.1f}%" + (f"，同期 0050 {x['bench_ret']:+.1f}%" if x.get("bench_ret") is not None else ""))
        L.append(f"和回測比：{x['status']}（這段時間正常會落在 {x['lo']:+.1f}%～{x['hi']:+.1f}%）")
        if x["days"] < 60:
            L.append("不到 60 個交易日，還不能說好或不好。")
        if x.get("next_rebalance"):
            L.append(f"下次換股：{x['next_rebalance']}")
    return "\n".join([*L, "", "全部是假錢模擬，不是買賣建議。"])
