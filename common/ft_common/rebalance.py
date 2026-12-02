"""目標配置與再平衡 — target weights per holding (and cash), how far each one has drifted, and the whole-share
trades that would bring it back, in each market's own trading unit.

Pure functions over the rows that ``auth.portfolio`` already builds (value converted to TWD, currency, fx, last price),
so nothing here talks to the network, an AI or Obsidian. Rules:

* drift is measured in percentage points of total assets (holdings + cash, all in TWD): 現在 23% vs 目標 20% → +3 pp.
  Only items with a target get a suggestion; holdings without one are listed as 未設目標.
* cash's target is the one you set, or else whatever the other targets leave over (100 − Σ).
* a trade is suggested only when |drift| ≥ the threshold (default 5 pp). Shares = the TWD gap converted to the
  holding's currency, divided by its price, rounded *down* to the market's trading unit, so a suggestion never
  overshoots the target. Gap too small for one unit → 金額不足一個交易單位.
* units: Taiwan .TW/.TWO 1 share (零股) or 1000 (整張) by setting; Tokyo .T 100; funds and crypto fractional;
  everything else 1. Fees and taxes are not included.
"""
from __future__ import annotations

import math

CASH = "CASH"
CASH_CCY = ("TWD", "USD", "JPY")


def lot_size(sym: str, lot_tw: int = 1) -> float:
    if sym.startswith("FUND:"):
        return 0.0          # fund units: any amount
    if sym.endswith((".TW", ".TWO")):
        return float(lot_tw if lot_tw in (1, 1000) else 1)
    if sym.endswith(".T"):
        return 100.0
    if sym.endswith(("-USD", "-TWD", "-TWD.BITO")) or sym.endswith("=X"):
        return 0.0          # crypto / fx: fractional
    return 1.0


def _round_units(n: float, lot: float) -> float:
    if lot <= 0:
        return math.floor(n * 1e4) / 1e4
    return math.floor(n / lot) * lot


def plan(rows: list[dict], cash: dict[str, float], targets: dict[str, float], fx: dict[str, float | None],
         gap_pp: float = 5.0, lot_tw: int = 1) -> dict:
    """rows: auth.portfolio()["rows"]; cash: {currency: amount}; targets: {symbol or "CASH": percent};
    fx: {currency: TWD per unit}. Returns per-item drift and suggested trades."""
    cash_twd, cash_missing = 0.0, []
    for ccy, amt in (cash or {}).items():
        if not amt:
            continue
        r = 1.0 if ccy == "TWD" else fx.get(ccy)
        if r:
            cash_twd += amt * r
        else:
            cash_missing.append(ccy)
    priced = [r for r in rows if r.get("value_twd") is not None]
    total = sum(r["value_twd"] for r in priced) + cash_twd
    tsum = sum(v for k, v in targets.items() if k != CASH and v is not None)
    cash_tgt = targets.get(CASH)
    cash_auto = cash_tgt is None
    if cash_auto:
        cash_tgt = max(0.0, 100.0 - tsum)
    notes = []
    if tsum + (0 if cash_auto else cash_tgt) > 100.05:
        notes.append(f"目標加起來 {tsum + (0 if cash_auto else cash_tgt):.1f}%，超過 100%：建議會偏向全部買不到。")
    elif not cash_auto and abs(tsum + cash_tgt - 100) > 0.05:
        notes.append(f"目標加起來 {tsum + cash_tgt:.1f}%，不是 100%：剩下的 {100 - tsum - cash_tgt:.1f}% 沒有歸屬。")
    if cash_missing:
        notes.append("沒有匯率、未計入現金：" + "、".join(cash_missing))
    items, buy_twd, sell_twd = [], 0.0, 0.0
    if total <= 0:
        return {"items": [], "total": 0.0, "cash_twd": cash_twd, "notes": notes or ["沒有可計價的持股或現金。"],
                "gap_pp": gap_pp, "targets_sum": tsum, "cash_target": cash_tgt, "cash_target_auto": cash_auto}
    for r in rows:
        sym = r["symbol"]
        cur = (r.get("value_twd") or 0) / total * 100 if r.get("value_twd") is not None else None
        tgt = targets.get(sym)
        it = {"key": sym, "name": r.get("name"), "currency": r.get("currency"), "last": r.get("last"), "shares": r.get("shares"),
              "value_twd": r.get("value_twd"), "current": cur, "target": tgt, "drift": None, "action": "none", "units": 0.0,
              "amount_twd": 0.0, "lot": lot_size(sym, lot_tw)}
        if cur is None:
            it["action"] = "no_price"
        elif tgt is None:
            it["action"] = "no_target"
        else:
            it["drift"] = cur - tgt
            gap_twd = (tgt - cur) / 100 * total          # + = buy
            if abs(it["drift"]) >= gap_pp:
                rate = r.get("fx") or 1.0
                px = r.get("last")
                units = _round_units(abs(gap_twd) / rate / px, it["lot"]) if px else 0.0
                if units > 0:
                    it["action"] = "buy" if gap_twd > 0 else "sell"
                    if it["action"] == "sell":
                        units = min(units, r.get("shares") or units)
                    it["units"] = units
                    it["amount_twd"] = units * px * rate
                    if it["action"] == "buy":
                        buy_twd += it["amount_twd"]
                    else:
                        sell_twd += it["amount_twd"]
                else:
                    it["action"] = "too_small"
            it["gap_twd"] = gap_twd
        items.append(it)
    for k in targets:
        if k != CASH and not any(r["symbol"] == k for r in rows):
            notes.append(f"{k} 有目標但不在持股裡，先新增持股（股數可以填很小）才會出現建議。")
    cur_cash = cash_twd / total * 100
    items.append({"key": CASH, "name": "現金", "currency": "TWD", "value_twd": cash_twd, "current": cur_cash, "target": cash_tgt,
                  "target_auto": cash_auto, "drift": cur_cash - cash_tgt, "action": "cash",
                  "after_twd": cash_twd + sell_twd - buy_twd})
    after = cash_twd + sell_twd - buy_twd
    if after < -0.5:
        notes.append(f"照建議買賣，現金會不夠 {-after:,.0f} 元：先賣再買，或少買一些。")
    return {"items": items, "total": total, "cash_twd": cash_twd, "buy_twd": buy_twd, "sell_twd": sell_twd,
            "cash_after_twd": after, "gap_pp": gap_pp, "targets_sum": tsum, "cash_target": cash_tgt,
            "cash_target_auto": cash_auto, "notes": notes}


def snapshot(rows: list[dict], cash_twd: float) -> dict | None:
    """Today's total assets and allocation, or None when any holding is unpriced / has no FX rate
    (a partial total would look like a crash on the chart)."""
    if any(r.get("value_twd") is None for r in rows) or (not rows and not cash_twd):
        return None
    total = sum(r["value_twd"] for r in rows) + cash_twd
    if total <= 0:
        return None
    alloc = {r["symbol"]: round(r["value_twd"] / total * 100, 2) for r in rows}
    if cash_twd:
        alloc[CASH] = round(cash_twd / total * 100, 2)
    return {"total_twd": round(total, 2), "cash_twd": round(cash_twd, 2),
            "basis_twd": round(sum((r.get("basis") or 0) * (r.get("fx") or 0) for r in rows), 2), "alloc": alloc}
