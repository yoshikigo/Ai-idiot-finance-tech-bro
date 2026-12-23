"""交易日誌：我的買賣 vs 定期定額（全部在本機計算，不經過任何 AI）。

把「我自己挑時間買賣」的結果拆成兩塊，每一塊都和一個不用動腦的做法比：
  挑買點：同樣的錢、同一段期間，改成每月固定一天平均買（扣款日 1～28 號各算一次取平均）差多少；
          再把每一筆買進換成同期間的隨機交易日，重複幾千次，看自己贏過幾成 → 是眼光還是運氣。
  賣出：和「買了都沒賣」比差多少（賣出後的現金當作 0% 報酬）。

價格一律換成還原權息、分割後的基準（股利視為再投入），所以損益和券商 App 會有落差；兩邊用同一個基準，比較才公平。
"""
from __future__ import annotations

import csv
import datetime as dt
import io
import re
from collections import Counter

import numpy as np
import pandas as pd

from . import dca, market

SIMS = 4000
MIN_BUYS = 3            # 少於這個次數、或首尾買進相隔太短，就不比較買點
MIN_SPAN = 60
TOL = 0.15              # 成交價離當天高低超過 15% 視為打錯


def frame(sym: str, start: dt.date) -> pd.DataFrame:
    """每日 adj（還原權息）、low／high（當時實際看到的價格）、split（那天之後的累積分割倍數）。"""
    if sym.startswith("FUND:"):
        s = dca.prices(sym, start)
        return pd.DataFrame({"adj": s, "low": s, "high": s, "close": s, "split": 1.0})
    df = market.raw_history(sym, (start - dt.timedelta(days=120)).isoformat())
    if df is None or not len(df):
        return pd.DataFrame(columns=["adj", "low", "high", "close", "split"], dtype=float)
    df = df[~df.index.duplicated(keep="last")].sort_index()
    sp = df["Split"].fillna(0).replace(0, 1.0)
    after = sp[::-1].cumprod()[::-1] / sp                       # 嚴格在這天「之後」的分割
    return pd.DataFrame({"adj": df["Adj"], "low": df["Low"] * after, "high": df["High"] * after,
                         "close": df["Close"] * after, "split": after})


def _factor(price: float, row) -> tuple[float, float] | None:
    """(還原價／成交價, 股數倍數)。使用者可能填當時的價格，也可能填券商已調整分割後的價格，看哪個對得上。"""
    for s in dict.fromkeys((1.0, float(row.split))):
        lo, hi = row.low / s, row.high / s
        if lo * (1 - TOL) <= price <= hi * (1 + TOL):
            return float(row.adj / (row.close / s)), float(row.split / s)
    return None


def analyse_symbol(trades: list[dict], px: pd.DataFrame, rate: pd.Series | None, sims: int = SIMS) -> dict:
    """trades：同一檔，每筆 {side, date, shares, price, fee}。金額都換成台幣。"""
    trades = sorted(trades, key=lambda t: (t["date"], t["side"] != "buy"))
    if not len(px):
        raise ValueError("抓不到歷史價格")
    r = pd.Series(1.0, index=px.index) if rate is None else rate.reindex(rate.index.union(px.index)).ffill().bfill().reindex(px.index)
    p = px["adj"] * r                                            # 一單位（還原後）值多少台幣
    now = float(p.iloc[-1])
    idx = px.index
    held_sh = held_u = cost = proceeds = fees = all_u = sell_fx = buy_net = buy_fee = 0.0
    buys, sells, pos60 = [], [], []
    for t in trades:
        k = int(idx.searchsorted(pd.Timestamp(t["date"]), side="right")) - 1
        if k < 0:
            raise ValueError(f"{t['date']} 還沒有歷史價格，沒辦法比較")
        f = _factor(t["price"], px.iloc[k])
        if f is None:
            row = px.iloc[k]
            raise ValueError(f"{t['date']} 填的價格 {t['price']:g} 和當天行情（{row.low:.2f}～{row.high:.2f}）差太多，請檢查日期或價格")
        fac, mult = f
        fx = float(r.iloc[k])
        sh = t["shares"] * mult
        fee = (t.get("fee") or 0.0) * fx
        fees += fee
        unit_px = t["price"] * fac * fx                          # 這筆成交換成還原基準的台幣單價
        if t["side"] == "buy":
            net = t["shares"] * t["price"] * fx
            u = net / unit_px
            held_sh, held_u, all_u = held_sh + sh, held_u + u, all_u + u
            cost += net + fee
            buy_net, buy_fee = buy_net + net, buy_fee + fee
            buys.append((k, net))
            w = px["adj"].iloc[max(0, k - 59):k + 1]
            if len(w) >= 20 and w.max() > w.min():
                pos60.append(float(np.clip((t["price"] * fac - w.min()) / (w.max() - w.min()), 0, 1)))
        else:
            if sh > held_sh * (1 + 1e-6) + 1e-9:
                raise ValueError(f"{t['date']} 賣出的股數比手上的多，請補上更早的買進")
            u = held_u * min(1.0, sh / held_sh)                  # 依比例賣，已再投入的股利一起算
            held_sh, held_u = held_sh - sh, held_u - u
            proceeds += u * unit_px - fee
            eff = u * (unit_px - now) - fee
            sell_fx += eff
            sells.append({"date": t["date"], "effect": eff, "since": (now / unit_px - 1) * 100})
    value = held_u * now
    out = {"n_buy": len(buys), "n_sell": len(sells), "cost": cost, "fees": fees, "value": value, "proceeds": proceeds,
           "pnl": value + proceeds - cost, "hold_pnl": all_u * now - cost, "sell_effect": sell_fx if sells else None,
           "sells": sells, "pos60": float(np.mean(pos60)) if pos60 else None, "timing": None}
    out["ret"] = out["pnl"] / cost * 100 if cost else None
    if not buys:
        return out
    k0, k1 = buys[0][0], buys[-1][0]
    span = (idx[k1] - idx[k0]).days
    if len(buys) < MIN_BUYS or span < MIN_SPAN:
        out["timing_note"] = f"買進 {len(buys)} 次、前後 {span} 天；至少要 {MIN_BUYS} 次、相隔 {MIN_SPAN} 天才比得出來"
        return out
    inv = 1.0 / p.to_numpy()
    d0, d1 = idx[k0].date(), idx[k1].date()
    per = []                                                     # 每投入 1 元拿到幾單位，各種扣款日
    for day in range(1, 29):
        ks = [int(idx.searchsorted(pd.Timestamp(d))) for d in dca.schedule(d0, d1, "monthly", [day])]
        ks = [k for k in ks if k <= k1]
        if ks:
            per.append(inv[ks].mean())
    dca_u = buy_net * float(np.mean(per))
    rng = np.random.default_rng(20261223)
    w = np.array([n for _, n in buys])
    rand = inv[rng.integers(k0, k1 + 1, size=(sims, len(w)))] @ w
    pct = float((rand < all_u).mean() + (rand == all_u).mean() / 2) * 100
    out["timing"] = {
        "dca_pnl": dca_u * now - buy_net - buy_fee, "effect": (all_u - dca_u) * now, "effect_pct": (all_u / dca_u - 1) * 100,
        "avg": buy_net / all_u, "dca_avg": buy_net / dca_u,      # 平均買價（還原後、台幣）；手續費兩邊相同，不影響比較
        "beat": pct, "from": d0.isoformat(), "to": d1.isoformat(),
        "verdict": "good" if pct >= 95 else "bad" if pct <= 5 else "same"}
    return out


def report(trades: list[dict]) -> dict:
    """全部標的。算不出來的標的列出原因，不混進合計。"""
    by: dict[str, list[dict]] = {}
    for t in trades:
        by.setdefault(t["symbol"], []).append(t)
    rows, bad = [], []
    for sym, ts in by.items():
        try:
            start = dt.date.fromisoformat(min(t["date"] for t in ts))
            cur = dca.currency_of(sym)
            rows.append({"symbol": sym, "currency": cur, **analyse_symbol(ts, frame(sym, start), dca.twd_rate(cur, start))})
        except Exception as e:  # noqa: BLE001
            bad.append({"symbol": sym, "error": str(e)[:200] or type(e).__name__})
    tm = [r["timing"] for r in rows if r["timing"]]
    se = [r for r in rows if r["sell_effect"] is not None]
    pos = [(r["pos60"], r["n_buy"]) for r in rows if r["pos60"] is not None]
    cost = sum(r["cost"] for r in rows)
    pnl = sum(r["pnl"] for r in rows)
    tot = {"cost": cost, "pnl": pnl, "ret": pnl / cost * 100 if cost else None, "fees": sum(r["fees"] for r in rows),
           "n_buy": sum(r["n_buy"] for r in rows), "n_sell": sum(r["n_sell"] for r in rows),
           "timing": sum(t["effect"] for t in tm) if tm else None, "timing_n": len(tm),
           "good": sum(t["verdict"] == "good" for t in tm), "bad": sum(t["verdict"] == "bad" for t in tm),
           "sell": sum(r["sell_effect"] for r in se) if se else None,
           "sell_up": sum(s["since"] > 0 for r in se for s in r["sells"]),
           "pos60": sum(a * n for a, n in pos) / sum(n for _, n in pos) if pos else None}
    return {"rows": sorted(rows, key=lambda r: -r["cost"]), "errors": bad, "total": tot}


# ------------------------------------------------------------------ 匯入（券商匯出的 CSV 或貼上的表格）
_HEAD = {"date": ("成交日", "交易日", "日期", "date"), "symbol": ("代號", "代碼", "股票", "商品", "標的", "名稱", "symbol", "ticker"),
         "side": ("買賣", "交易別", "交易類別", "類別", "side", "action", "type"),
         "shares": ("成交股數", "股數", "數量", "單位數", "shares", "quantity", "qty"),
         "price": ("成交價", "成交單價", "單價", "價格", "price"), "fee": ("手續費", "fee", "commission"), "tax": ("交易稅", "證交稅", "稅", "tax")}
_ORDER = ("date", "symbol", "side", "shares", "price", "fee", "tax")


def parse_date(s: str) -> str:
    s = s.strip().split(" ")[0].split("T")[0]
    m = re.fullmatch(r"(\d{2,4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?", s) or re.fullmatch(r"(\d{3,4})(\d{2})(\d{2})", s)
    if not m:
        raise ValueError(f"看不懂日期「{s}」")
    y, mo, d = map(int, m.groups())
    if y < 1000:
        if y < 60:
            raise ValueError(f"看不懂日期「{s}」，年份請寫 4 位數")
        y += 1911                                                # 民國年
    try:
        return dt.date(y, mo, d).isoformat()
    except ValueError as e:
        raise ValueError(f"沒有這個日期「{s}」") from e


def _num(s: str) -> float:
    s = re.sub(r"[,$\s元股]|NT|US|TWD|USD", "", s or "")
    return float(s) if s else 0.0


def _side(s: str) -> str:
    s = s.strip().lower()
    b, a = "買" in s or s in ("b", "buy", "bought"), "賣" in s or s in ("s", "sell", "sold")
    if a == b:
        raise ValueError(f"看不懂買賣別「{s}」")
    return "buy" if b else "sell"


def clean(sym, side, date, shares, price, fee, note="") -> dict:
    """檢查一筆交易；不合理就 ValueError。"""
    sym = (sym or "").strip()
    if not sym or len(sym) > 40:
        raise ValueError("請輸入標的")
    if side not in ("buy", "sell"):
        raise ValueError("要選買進或賣出")
    date = parse_date(str(date or ""))
    # 容許多一天：主機可能是 UTC，台灣已經是隔天
    if not "1990-01-01" <= date <= (dt.date.today() + dt.timedelta(days=1)).isoformat():
        raise ValueError("日期不能是未來，也不能早於 1990 年")
    try:
        shares, price, fee = float(shares), float(price), float(fee or 0)
    except (TypeError, ValueError) as e:
        raise ValueError("股數、價格、手續費要是數字") from e
    if not (0 < shares <= 1e12 and 0 < price <= 1e9 and 0 <= fee <= 1e9):      # NaN 也會被擋下
        raise ValueError("股數和價格要大於 0，手續費不能是負數")
    return {"symbol": sym, "side": side, "date": date, "shares": shares, "price": price, "fee": fee, "note": (note or "").strip()[:200]}


def parse(text: str, resolve) -> tuple[list[dict], list[str]]:
    """→ (交易, 每一行的錯誤)。第一列是標題就照標題對欄位，否則依：日期、代號、買賣、股數、價格、手續費、稅。"""
    lines = [x for x in text.lstrip("\ufeff").splitlines() if x.strip()]
    if not lines:
        return [], ["沒有內容"]
    delim = "\t" if "\t" in lines[0] else ","
    rows = list(csv.reader(io.StringIO("\n".join(lines)), delimiter=delim))
    cols = {k: n for n, k in enumerate(_ORDER)}
    first = [c.strip().lower() for c in rows[0]]
    n0 = 0
    if not any(re.search(r"\d", c) for c in first):
        n0, cols = 1, {}
        for k, names in _HEAD.items():
            hit = next((j for w in names for j, c in enumerate(first) if w in c and j not in cols.values()), None)
            if hit is not None:
                cols[k] = hit
        miss = [k for k in _ORDER[:5] if k not in cols]
        if miss:
            zh = {"date": "日期", "symbol": "代號", "side": "買賣", "shares": "股數", "price": "價格"}
            return [], [f"標題列找不到：{'、'.join(zh[k] for k in miss)}"]
    out, errs, seen = [], [], {}
    for n, r in enumerate(rows[n0:], n0 + 1):
        try:
            g = lambda k: r[cols[k]].strip() if k in cols and cols[k] < len(r) else ""  # noqa: E731
            name = g("symbol")
            if name not in seen:
                seen[name] = resolve(name) if name else None
            if not seen[name]:
                raise ValueError(f"找不到標的「{name}」")
            out.append(clean(seen[name], _side(g("side")), g("date"), abs(_num(g("shares"))), _num(g("price")), abs(_num(g("fee"))) + abs(_num(g("tax")))))
        except (ValueError, IndexError) as e:
            errs.append(f"第 {n} 列：{e}")
    return out, errs


def key(t: dict) -> tuple:
    return t["symbol"], t["side"], t["date"], round(t["shares"], 6), round(t["price"], 6)


def new_only(incoming: list[dict], existing: list[dict]) -> list[dict]:
    """重複匯入同一份檔案時不重複新增；同一天真的有兩筆一樣的成交則保留兩筆。"""
    have, out = Counter(key(t) for t in existing), []
    for t in incoming:
        if have[key(t)] > 0:
            have[key(t)] -= 1
        else:
            out.append(t)
    return out
