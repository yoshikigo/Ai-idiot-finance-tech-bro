"""策略進化：本機 AI 一次只提一個小修改，程式用固定規則考試，變穩才留下，每一代都要人同意。

資料切成三段：練習、考試、封存。封存的那段（最近的資料）在進化過程中完全不會被計算，最後只能考一次。
為了不把「試很多次，總有一次碰巧變好」當成進步：試越多次，「不像碰巧」的門檻越嚴（0.10 ÷ 嘗試次數）；AI 只知道過或沒過，看不到分數。
風險設定（停損、停利、單檔上限、流動性門檻、成本、比較基準、期間）鎖住，不讓 AI 改；持股檔數不能變少。
沒有任何真實下單的功能；最後考試通過也只能開始模擬追蹤。

「發明新指標」：AI 只交一條公式（只能用 expr 允許的欄位和函數，不會執行 AI 寫的程式），先用練習段做體檢：
算得出來、不是換名字的老指標、看得出差別；體檢過了才和原本的排名各半合在一起，進同一套考試。
"""
from __future__ import annotations

import ast
import datetime as dt
import json
import re
import threading

import numpy as np
import pandas as pd

from .. import five, ollama, zhtw
from . import ai, backtest as B, expr, fields as F, store, track, validate as V

ROOT = store.ROOT / "evolve"
MAX_TRIES, MAX_OPEN = 30, 12
ALPHA, BLOCK, BOOT = .10, 20, 1000
PARTS = (.55, .25)                    # 練習、考試；剩下 20% 封存
MIN_DAYS = 750
EVOLVES = ("conditions", "rank", "ascending", "top_n", "rebalance")
OPS = {"edit_condition": "改一個條件", "remove_condition": "拿掉一個條件", "add_condition": "加一個條件", "rank": "換排名方式", "top_n": "改持股檔數", "rebalance": "改換股頻率"}
_lock = threading.RLock()
_run = threading.Lock()               # 一次只算一個，避免記憶體爆掉
_busy: dict[str, str] = {}
_err: dict[str, str] = {}


# ------------------------------------------------------------------ 檔案
def _path(eid: str):
    if not re.fullmatch(r"E\d{1,6}", eid):
        raise FileNotFoundError(eid)
    return ROOT / f"{eid}.json"


def load(eid: str) -> dict:
    e = json.loads(_path(eid).read_text())
    if e["status"] == "final" and not e["final"] and eid not in _busy:   # 考到一半引擎重開：沒有人看到成績，可以重考
        e["status"] = "open"
    return e


def _save(e: dict):
    ROOT.mkdir(parents=True, exist_ok=True)
    t = _path(e["id"]).with_suffix(".tmp")
    t.write_text(json.dumps(B.py(e), ensure_ascii=False))
    t.replace(_path(e["id"]))


def every() -> list[dict]:
    out = []
    for f in ROOT.glob("E*.json") if ROOT.exists() else []:
        try:
            out.append(json.loads(f.read_text()))
        except (OSError, ValueError):
            continue
    return sorted(out, key=lambda e: int(e["id"][1:]), reverse=True)


def view(e: dict) -> dict:
    p = next((t for t in e["tries"] if t["state"] == "pending"), None)
    n = sum("p" in t for t in e["tries"])
    return {**e, "busy": _busy.get(e["id"]), "error": _err.get(e["id"]), "pending": p["n"] if p else None, "tested": n, "next_alpha": ALPHA / (n + 1), "max_tries": MAX_TRIES,
            "rebal_names": B.REBALANCE, "text": lines(e["gens"][-1]["spec"], _names(e)), "factors": _names(e)}


def _names(e: dict) -> list[dict]:
    """現在的規則裡用到的新指標。"""
    r = e["gens"][-1]["spec"].get("rank") or ""
    return [t["factor"] for t in e["tries"] if t.get("factor") and t["state"] == "approved" and t["factor"]["expr"] in r]


def lines(s: dict, new: list[dict] | tuple = ()) -> list[str]:
    L = list(s["conditions"])
    if s.get("rank"):
        r = s["rank"]
        for f in new:
            r = r.replace(f["expr"], f["name"])
        L.append(f"依「{r}」{'由小到大' if s.get('ascending') else '由大到小'}，買前 {s['top_n']} 檔")
    else:
        L.append(f"最多買 {s['top_n']} 檔")
    return [*L, f"{B.REBALANCE[s['rebalance']]}換股", *(f"新指標「{f['name']}」＝{f['expr']}" for f in new)]


# ------------------------------------------------------------------ 計算
class _Run:
    def __init__(self, spec: dict, end: str | None):
        self.P = P = B.prepare({**spec, "end": end})
        self.sim = V.Sim(P)
        self.picks = self.sim.picks(P["cond"], P["score"])
        self.r = self.sim.run(self.picks)
        self.used = P["used"]

    def dear(self) -> pd.Series:
        """交易成本加倍。"""
        s = self.sim
        old = s.buy_cost, s.sell_cost
        s.buy_cost, s.sell_cost = old[0] * 2, old[1] * 2
        try:
            return s.run(self.picks)
        finally:
            s.buy_cost, s.sell_cost = old

    def buys(self, since=None) -> int:
        prev, n = set(), 0
        for i, p in zip(self.sim.reb_i, self.picks):
            cur = set(p.tolist())
            if since is None or self.sim.cal[i] >= pd.Timestamp(since):
                n += len(cur - prev)
            prev = cur
        return n


def _sh(x: np.ndarray) -> np.ndarray:
    sd = x.std(axis=-1)
    return np.where(sd > 1e-12, x.mean(axis=-1) / np.where(sd > 1e-12, sd, 1) * np.sqrt(252), 0.0)


def luck(child: pd.Series, parent: pd.Series, seed: int = 5) -> float:
    """夏普值進步多少是碰巧做得到的：兩個策略的同一段日子一起重抽（區塊自助法），保留彼此的關聯。回傳單尾 p 值。"""
    a, b = child.to_numpy(float), parent.to_numpy(float)
    n = len(a)
    d = float(_sh(a) - _sh(b))
    rng = np.random.default_rng(seed)
    st = rng.integers(0, n, (BOOT, int(np.ceil(n / BLOCK))))
    ix = ((st[:, :, None] + np.arange(BLOCK)) % n).reshape(BOOT, -1)[:, :n]
    x = _sh(a[ix]) - _sh(b[ix])
    return float((1 + ((x - d) >= d - 1e-12).sum()) / (BOOT + 1))


def _split(idx: pd.DatetimeIndex) -> dict:
    n = len(idx)
    if n < MIN_DAYS:
        raise ValueError(f"資料只有 {n} 個交易日，切成練習、考試、封存三段至少要 {MIN_DAYS} 天。請等資料庫補齊，或換用到比較早就有資料的欄位")
    i, j = int(n * PARTS[0]), int(n * (PARTS[0] + PARTS[1]))
    return {"from": str(idx[0].date()), "exam": str(idx[i].date()), "seal": str(idx[j].date()), "last": str(idx[j - 1].date()), "end": str(idx[-1].date())}


def _stat(r: pd.Series) -> dict:
    return {k: V._r(v) for k, v in V.stats(r).items()}  # noqa: SLF001


def _score(r: pd.Series, sp: dict) -> dict:
    return {"practice": _stat(r[r.index < sp["exam"]]), "exam": _stat(r[r.index >= sp["exam"]])}


def judge(child: _Run, parent: _Run, sp: dict, tested: int, simpler: bool) -> dict:
    ix = child.r.index.intersection(parent.r.index)
    ix = ix[ix < pd.Timestamp(sp["seal"])]                              # 封存段本來就沒有算，這裡再擋一次
    c, p = child.r[ix], parent.r[ix]
    if (ix >= pd.Timestamp(sp["exam"])).sum() < 60 or (ix < pd.Timestamp(sp["exam"])).sum() < 120:
        raise ValueError("改完之後能比的日子太少")
    a, b = _score(c, sp), _score(p, sp)
    alpha = ALPHA / (tested + 1)
    pv = luck(c, p)
    ca, cb = V.stats(c), V.stats(p)
    dear = V.stats(child.dear()[ix])["sharpe"], V.stats(parent.dear()[ix])["sharpe"]
    slack = .05 if simpler else 0.0
    buys = child.buys(ix[0])
    f = lambda v: "—" if v is None else f"{v:.2f}"  # noqa: E731
    nz = lambda v: -9.0 if v is None else v  # noqa: E731
    g = [("交易次數夠多", buys >= 30, f"買進 {buys} 次，至少要 30 次"),
         ("練習的那段沒有變差", nz(a["practice"]["sharpe"]) >= nz(b["practice"]["sharpe"]) - .05, f"夏普值 {f(b['practice']['sharpe'])} → {f(a['practice']['sharpe'])}"),
         ("考試的那段沒有變差" if simpler else "考試的那段變好", nz(a["exam"]["sharpe"]) >= nz(b["exam"]["sharpe"]) - slack if simpler else nz(a["exam"]["sharpe"]) > nz(b["exam"]["sharpe"]), f"夏普值 {f(b['exam']['sharpe'])} → {f(a['exam']['sharpe'])}"),
         ("最慘的時候沒有跌更深", nz(ca["mdd"]) >= nz(cb["mdd"]) - 2, f"最大跌幅 {abs(cb['mdd'] or 0):.0f}% → {abs(ca['mdd'] or 0):.0f}%"),
         ("交易成本加倍也不輸", nz(dear[0]) >= nz(dear[1]) - slack, f"成本加倍時，夏普值 {f(dear[1])} → {f(dear[0])}")]
    if simpler:
        g.append(("規則變簡單了", True, "拿掉一條規則、成績沒變差就可以留下，因為規則越少越不容易是背答案"))
    else:
        g.append(("進步不像是碰巧", pv <= alpha, f"碰巧也能進步這麼多的機率 {pv * 100:.1f}%，這是第 {tested + 1} 次嘗試，要 {alpha * 100:.1f}% 以下"))
    g = [{"name": n, "ok": bool(o), "text": t} for n, o, t in g]
    return {"gates": g, "ok": all(x["ok"] for x in g), "p": pv, "alpha": alpha, "score": a, "parent_score": b}


# ------------------------------------------------------------------ AI 提修改
PROPOSE = """

現在的工作不是建立新策略，而是「一次只改一個地方」讓下面的策略更穩。只輸出 JSON：
{{"op": "...", "index": 0, "value": "...", "ascending": false, "why": "用繁體中文 1～2 句，給沒有投資經驗的人看：為什麼這樣改可能比較穩"}}

op 只能是其中一種：
- edit_condition：把第 index 個條件（從 0 開始）換成 value
- remove_condition：拿掉第 index 個條件（規則變少通常比較穩，優先考慮）
- add_condition：加上一個條件 value
- rank：排名改用 value，ascending 表示由小到大
- top_n：持股檔數改成 value（整數，只能變多，不能比現在少）
- rebalance：換股頻率改成 value（D、W、M、Q、revenue、financial）

規則：
- 只能改一個地方。不可以碰停損、停利、單檔上限、成本、期間。
- 要有道理，不要亂調數字。試過的不要再提，換數字試同一件事也不要。
- why 不可以保證會變好，不可以叫人買賣。"""


def apply(spec: dict, d: dict) -> tuple[dict, str, bool]:
    """→ (新 spec, 改了什麼, 是不是變簡單)。做法本身就保證只動一個地方。"""
    s = json.loads(json.dumps(spec))
    op, v = d.get("op"), d.get("value")
    if op not in OPS:
        raise ValueError(f"op 只能是 {'、'.join(OPS)}")
    if op in ("edit_condition", "remove_condition"):
        try:
            i = int(d.get("index"))
            old = s["conditions"][i] if i >= 0 else 1 / 0
        except (TypeError, ValueError, IndexError, ZeroDivisionError):
            raise ValueError(f"index 要是 0～{len(s['conditions']) - 1}") from None
        if op == "remove_condition":
            if len(s["conditions"]) < 2:
                raise ValueError("只剩一個條件，不能再拿掉")
            s["conditions"].pop(i)
            txt = f"拿掉「{old}」"
        else:
            s["conditions"][i] = str(v or "").strip()
            txt = f"「{old}」改成「{s['conditions'][i]}」"
            if not s["conditions"][i]:
                raise ValueError("value 是空的")
    elif op == "add_condition":
        if not str(v or "").strip():
            raise ValueError("value 是空的")
        if len(s["conditions"]) >= 8:
            raise ValueError("條件已經很多了，不要再加")
        s["conditions"].append(str(v).strip())
        txt = f"加上「{str(v).strip()}」"
    elif op == "rank":
        s["rank"], s["ascending"] = str(v or "").strip(), bool(d.get("ascending"))
        if not s["rank"]:
            raise ValueError("value 是空的")
        txt = f"排名從「{spec.get('rank') or '成交金額'}」改成「{s['rank']}」{'由小到大' if s['ascending'] else '由大到小'}"
    elif op == "top_n":
        try:
            s["top_n"] = int(v)
        except (TypeError, ValueError):
            raise ValueError("top_n 的 value 要是整數") from None
        if not spec["top_n"] < s["top_n"] <= 50:
            raise ValueError(f"持股檔數只能變多（現在 {spec['top_n']} 檔，最多 50）；變少會讓風險更集中")
        txt = f"持股從 {spec['top_n']} 檔改成 {s['top_n']} 檔"
    else:
        s["rebalance"] = str(v or "")
        txt = f"換股從「{B.REBALANCE[spec['rebalance']]}」改成「{B.REBALANCE.get(s['rebalance'], v)}」"
    s = B.normalize(s)
    for c in s["conditions"] + ([s["rank"]] if s["rank"] else []):
        expr.names(c)
    if _sig(s) == _sig(spec):
        raise ValueError("沒有改到任何東西")
    return s, txt, op == "remove_condition"


def _sig(s: dict) -> str:
    return json.dumps({k: sorted(s[k]) if k == "conditions" else s.get(k) for k in EVOLVES}, ensure_ascii=False, sort_keys=True).replace(" ", "")


def propose(e: dict, llm: dict, tries: int = 4) -> tuple[dict, dict, str, bool]:
    s = e["gens"][-1]["spec"]
    seen = {_sig(g["spec"]) for g in e["gens"]} | {t["sig"] for t in e["tries"]}
    hist = "\n".join(f"- {t['change']}：{'過了' if t['ok'] else '沒過'}" for t in e["tries"][-20:]) or "（還沒有）"
    llm = ollama.resolve(llm, "research")
    msgs = [{"role": "system", "content": ai.system_prompt() + PROPOSE.replace("{{", "{").replace("}}", "}")},
            {"role": "user", "content": "一次只改一個地方\n現在的策略：" + json.dumps({k: s[k] for k in EVOLVES}, ensure_ascii=False) + f"\n已經試過的修改：\n{hist}"}]
    last = ""
    for _ in range(tries):
        raw = ollama.chat(llm, msgs, json_mode=True, timeout=600)
        try:
            d = ai._extract(raw)  # noqa: SLF001
            new, txt, simpler = apply(s, d)
            if _sig(new) in seen:
                raise ValueError("這個修改已經試過了，換一個不同的想法")
            why = zhtw.walk(str(d.get("why") or "").strip()[:240])
            d["why"] = why if five.check(why, five._numbers(why)) else ""  # noqa: SLF001 — 寫到買賣建議就不顯示
            return new, d, txt, simpler
        except (ValueError, B.SpecError, expr.ExprError, KeyError, TypeError) as x:
            last = str(x)
            msgs += [{"role": "assistant", "content": raw[:2000]}, {"role": "user", "content": f"不能用：{last}。請換一個，只輸出 JSON。"}]
    raise ValueError(f"AI 這次提不出能用的修改（{last[:120]}），再按一次試試")


# ------------------------------------------------------------------ AI 發明新指標
AHEAD, STEPS, MIN_X, T_MIN, SAME, MAX_NEW = 20, 12, 20, 1.65, .9, 3    # 看之後 20 天；至少 12 期、每期 20 檔；太像老指標的門檻；最多放 3 個
OLD = {"20 天漲跌幅": "pct(收盤價, 20)", "60 天漲跌幅": "pct(收盤價, 60)", "250 天漲跌幅": "pct(收盤價, 250)", "離月線多遠": "收盤價 / ma(收盤價, 20)", "RSI": "rsi(收盤價, 14)",
       "成交量": "ma(成交量, 20)", "股價高低": "收盤價", "震盪大小": "std(收盤價, 20) / ma(收盤價, 20)", "本益比": "本益比", "殖利率": "殖利率", "營收年增率": "營收年增率"}
INVENT = """

現在的工作不是建立策略，而是「發明一個新指標」：一條公式，替每一檔股票算出一個數字，用來把股票從好排到壞。只輸出 JSON：
{"name": "2～10 個字的中文名字", "expr": "公式", "higher": true, "why": "用繁體中文 1～2 句，給沒有投資經驗的人看：這個指標在量什麼，為什麼可能有用"}

規則：
- 公式只能用上面列出的欄位和函數，最多 3 種欄位、6 個函數、160 個字。結果要是連續的數字，不是成立或不成立。
- higher=true 表示數字越大越好，false 表示越小越好。
- 要有道理，最好把兩種不同的資料合在一起看（例如價格配成交量、營收配股價）。不要只是老指標換天數。
- 試過的不要再提，換數字試同一個想法也不要。
- why 不可以保證會賺，不可以叫人買賣。"""


def check_factor(d: dict) -> dict:
    x, nm = str(d.get("expr") or "").strip(), re.sub(r"[^\w\u4e00-\u9fff]", "", str(zhtw.walk(str(d.get("name") or ""))))[:12]
    if not nm or not x:
        raise ValueError("name 和 expr 都要有")
    if not isinstance(d.get("higher"), bool):
        raise ValueError("higher 要是 true 或 false")
    if len(x) > 160:
        raise ValueError("公式太長，最多 160 個字")
    tree, cols = expr.parse(x), expr.names(x)
    if not 1 <= len(cols) <= 3:
        raise ValueError("公式要用 1～3 種欄位")
    if sum(isinstance(n, ast.Call) for n in ast.walk(tree)) > 6:
        raise ValueError("函數太多，最多 6 個")
    if isinstance(tree.body, (ast.Compare, ast.BoolOp)):
        raise ValueError("結果要是數字，不是成立或不成立")
    return {"name": nm, "expr": x, "higher": d["higher"], "cols": cols, "sig": ast.dump(tree)}


BLEND = re.compile(r"-?rank\(.*\)( [+-] rank\(.*\))+")


def blend(spec: dict, f: dict) -> tuple[dict, str]:
    """新指標和原本的排名各占一份。每一份先換成 0～1 的名次，才不會被數字大的那個蓋過去。"""
    s, r = json.loads(json.dumps(spec)), spec.get("rank") or ""
    if not r:
        s["rank"], s["ascending"] = f["expr"], not f["higher"]
        txt = f"發明「{f['name']}」，用它來排名"
    else:
        old = r if BLEND.fullmatch(r) and not spec.get("ascending") else f"{'-' if spec.get('ascending') else ''}rank({r})"
        s["rank"], s["ascending"] = f"{old} {'+' if f['higher'] else '-'} rank({f['expr']})", False
        txt = f"發明「{f['name']}」，和原本的排名合在一起看"
    s = B.normalize(s)
    expr.names(s["rank"])
    return s, txt


def _hist(t: dict) -> str:
    if t["ok"]:
        return "過了"
    bad = [g["name"] for g in t.get("gates", []) if not g["ok"]]
    return "沒過（" + ("換名字的老指標" if "不是換名字的老指標" in bad else "很多股票算不出來" if {"大部分股票都算得出來", "算得出來"} & set(bad) else "看不出差別" if "練習段看得出差別" in bad else "沒通過考試") + "）"


def invent(e: dict, llm: dict, tries: int = 4) -> tuple[dict, dict, str, dict]:
    s = e["gens"][-1]["spec"]
    old = [t for t in e["tries"] if t.get("factor")]
    seen = {t["factor"]["sig"] for t in old}
    hist = "\n".join(f"- {t['factor']['name']}＝{t['factor']['expr']}：{_hist(t)}" for t in old[-20:]) or "（還沒有）"
    llm = ollama.resolve(llm, "research")
    msgs = [{"role": "system", "content": ai.system_prompt() + INVENT},
            {"role": "user", "content": "發明一個新指標\n現在的策略：" + json.dumps({k: s[k] for k in ("conditions", "rank", "ascending")}, ensure_ascii=False) + f"\n已經試過的新指標：\n{hist}"}]
    last = ""
    for _ in range(tries):
        raw = ollama.chat(llm, msgs, json_mode=True, timeout=600)
        try:
            d = ai._extract(raw)  # noqa: SLF001
            f = check_factor(d)
            if f["sig"] in seen or f["expr"].replace(" ", "") == (s.get("rank") or "").replace(" ", ""):
                raise ValueError("這個公式已經試過了，換一個不同的想法")
            for c in f["cols"]:
                if F.raw(F.BY_NAME[c]).empty:
                    raise ValueError(f"資料庫現在沒有「{c}」的資料，換一個欄位")
            new, txt = blend(s, f)
            why = zhtw.walk(str(d.get("why") or "").strip()[:240])
            return new, f, txt, {"why": why if five.check(why, five._numbers(why)) else ""}  # noqa: SLF001
        except (ValueError, B.SpecError, expr.ExprError, KeyError, TypeError) as x:
            last = str(x)
            msgs += [{"role": "assistant", "content": raw[:2000]}, {"role": "user", "content": f"不能用：{last}。請換一個，只輸出 JSON。"}]
    raise ValueError(f"AI 這次想不出能用的新指標（{last[:120]}），再按一次試試")


def checkup(f: dict, base: _Run, sp: dict, known: dict) -> dict:
    """體檢：只用練習段，連「之後 20 天」都不可以碰到考試段。"""
    m, P = base.sim, base.P
    cal, codes = P["cal"], P["codes"]
    ev = lambda x: expr.evaluate(x, cal, codes).daily(cal).reindex(columns=codes).astype(float).values  # noqa: E731
    top = int(cal.searchsorted(pd.Timestamp(sp["exam"])))
    at = [i for i in range(m.reb_i[0], len(cal), AHEAD) if i + 1 + AHEAD < top]
    v = ev(f["expr"])
    v = np.where(np.isfinite(v), v, np.nan)
    rk = lambda a: pd.Series(a).rank().to_numpy()  # noqa: E731
    cover, ic, groups, kinds, keep = [], [], [], [], []
    for i in at:
        ok = m.maskv[i]
        if ok.sum() < MIN_X:
            continue
        cover.append(np.isfinite(v[i][ok]).mean())
        with np.errstate(divide="ignore", invalid="ignore"):
            nxt = m.closes[i + 1 + AHEAD] / m.closes[i + 1] - 1
        k = np.flatnonzero(ok & np.isfinite(v[i]) & np.isfinite(nxt))
        if len(k) < MIN_X:
            continue
        x, y = v[i][k] * (1 if f["higher"] else -1), nxt[k]
        kinds.append(len(np.unique(x)))
        if kinds[-1] < 5:
            continue
        keep.append((i, k, rk(x)))
        ic.append(float(np.corrcoef(rk(x), rk(y))[0, 1]))
        groups.append([float(q.mean()) * 100 for q in np.array_split(y[np.argsort(x, kind="stable")], 5)])
    if not cover:
        raise ValueError(f"這個策略的選股範圍常常不到 {MIN_X} 檔，太少，沒辦法檢查指標有沒有用。放寬股票範圍再試")
    c = float(np.mean(cover))
    if kinds and np.median(kinds) < 5:
        raise ValueError("算出來只有少數幾種數字，沒辦法把股票排出先後")
    out = {"cover": c * 100, "n": len(ic)}
    g = [("大部分股票都算得出來", c >= .5 and len(ic) >= STEPS, f"平均 {c * 100:.0f}% 的股票有數字，至少要 50%" + ("" if len(ic) >= STEPS else f"；能比的只有 {len(ic)} 期，至少要 {STEPS} 期"))]
    if g[0][1]:
        near = ("", 0.0)
        for nm, x in known.items():
            try:
                w = ev(x)
            except (ValueError, KeyError):
                continue
            q = []
            for i, k, r in keep:
                b = np.isfinite(w[i][k])
                if b.sum() >= MIN_X and len(np.unique(w[i][k][b])) > 4:
                    q.append(np.corrcoef(rk(r[b]), rk(w[i][k][b]))[0, 1])
            if q and abs(np.mean(q)) > abs(near[1]):
                near = (nm, float(np.mean(q)))
        g.append(("不是換名字的老指標", abs(near[1]) < SAME, f"最像「{near[0]}」，相似度 {abs(near[1]):.2f}，要小於 {SAME:.2f}（1 是一模一樣）" if near[0] else "沒有相似的老指標"))
        a = np.array(ic)
        t = float(a.mean() / (a.std(ddof=1) / np.sqrt(len(a)))) if a.std() > 0 else 0.0
        gr = np.mean(groups, axis=0)
        out |= {"ic": float(a.mean()), "t": t, "hit": float((a > 0).mean()) * 100, "groups": [round(float(q), 2) for q in gr], "near": near[0], "same": abs(near[1])}
        g.append(("練習段看得出差別", t >= T_MIN, f"{len(a)} 期裡有 {(a > 0).sum()} 期，排前面的之後真的比較會漲。穩定程度 {t:.1f}，要 {T_MIN} 以上"))
    out["gates"] = [{"name": n, "ok": bool(o), "text": x} for n, o, x in g]
    out["ok"] = len(g) == 3 and all(q["ok"] for q in out["gates"])
    return out


# ------------------------------------------------------------------ 流程
def create(spec: dict, name: str = "") -> dict:
    s = B.normalize({**(spec or {}), "end": None})
    with _run:
        r = B.prepare(s)
        idx = V.Sim(r)
        days = idx.cal[idx.reb_i[0] + 1: idx.end_i + 1]
        sp = _split(days)
        run = _Run(s, sp["last"])
    with _lock:
        if sum(e["status"] == "open" for e in every()) >= MAX_OPEN:
            raise ValueError(f"最多同時進化 {MAX_OPEN} 個策略，先刪掉不用的")
        n = max([int(e["id"][1:]) for e in every()] or [0]) + 1
        now = dt.datetime.now().isoformat(timespec="seconds")
        e = {"id": f"E{n}", "name": (name or s["name"] or "未命名策略").strip()[:60], "created": now, "status": "open", "split": sp,
             "gens": [{"n": 1, "spec": s, "change": "一開始的規則", "why": "", "at": now, "score": _score(run.r[run.r.index < sp["seal"]], sp)}], "tries": [], "final": None, "ai": None}
        _save(e)
    return view(e)


def _job(eid: str, what: str, fn):
    with _lock:
        if eid in _busy:
            raise ValueError("還在算，等一下")
        _busy[eid] = what
        _err.pop(eid, None)

    def go():
        try:
            fn()
        except Exception as x:  # noqa: BLE001
            _err[eid] = (str(x) or type(x).__name__)[:300]
        finally:
            _busy.pop(eid, None)
    threading.Thread(target=go, daemon=True).start()


def step(eid: str, llm: dict, n: int = 1, new_factor: bool = False):
    """試 n 次；有一個通過就停下來等人決定。new_factor＝發明新指標，不是改現有的規則。"""
    e = load(eid)
    _open(e)
    if any(t["state"] == "pending" for t in e["tries"]):
        raise ValueError("有一個修改通過了，先決定要不要採用")
    if len(e["tries"]) >= MAX_TRIES:
        raise ValueError(f"已經試了 {MAX_TRIES} 次。再試下去，碰巧過關的機會太高，建議直接做最後考試")
    if new_factor and len(_names(e)) >= MAX_NEW:
        raise ValueError(f"規則裡已經有 {MAX_NEW} 個新指標，再加就太複雜，容易只是背答案")
    first = "AI 想一個新指標" if new_factor else "AI 想一個小修改"

    def fn():
        base = None
        for k in range(max(1, min(int(n), 5))):
            e = load(eid)
            if len(e["tries"]) >= MAX_TRIES:
                return
            tag = f"（{k + 1}／{n}）" if n > 1 else ""
            _busy[eid] = f"{first}{tag}"
            fac = None
            if new_factor:
                new, fac, txt, d = invent(e, llm)
                d["op"], simpler = "invent", False
            else:
                new, d, txt, simpler = propose(e, llm)
            _busy[eid] = f"{'體檢和' if fac else ''}考試中{tag}：{txt}"
            t = {"n": len(e["tries"]) + 1, "op": d["op"], "change": txt, "why": d["why"], "simpler": simpler, "spec": new, "sig": _sig(new), "at": dt.datetime.now().isoformat(timespec="seconds"), "ok": False, "state": "rejected"} | ({"factor": fac} if fac else {})
            try:
                with _run:
                    last = e["split"]["last"]
                    base = base or _Run(e["gens"][-1]["spec"], last)
                    ck = checkup(fac, base, e["split"], OLD | ({"原本的排名": s0} if (s0 := e["gens"][-1]["spec"].get("rank")) else {}) | {x["name"]: x["expr"] for x in _names(e)}) if fac else None
                    if ck:
                        fac["check"] = {q: v for q, v in ck.items() if q not in ("gates", "ok")}
                        t["gates"] = ck["gates"]
                    if not ck or ck["ok"]:                               # 體檢沒過就不進考試，也不會讓門檻變嚴
                        t |= judge(_Run(new, last), base, e["split"], sum("p" in x for x in e["tries"]), simpler)
                        if ck:
                            t["gates"] = ck["gates"] + t["gates"]
                t["state"] = "pending" if t["ok"] else "rejected"
            except (ValueError, KeyError) as x:                          # 改完沒有資料、選不到股票：也算一次失敗，免得 AI 一直提同一個
                t["gates"] = [{"name": "算得出來", "ok": False, "text": str(x)[:160]}]
            with _lock:
                z = load(eid)
                z["tries"].append(t)
                _save(z)
            if t["ok"]:
                return
    _job(eid, first, fn)


def _open(e: dict):
    if e["status"] != "open":
        raise ValueError("最後考試已經考過，不能再改了。想繼續就用新的策略重新開始")


def decide(eid: str, yes: bool) -> dict:
    with _lock:
        e = load(eid)
        _open(e)
        t = next((x for x in e["tries"] if x["state"] == "pending"), None)
        if not t:
            raise ValueError("沒有等你決定的修改")
        t["state"] = "approved" if yes else "declined"
        if yes:
            e["gens"].append({"n": len(e["gens"]) + 1, "spec": t["spec"], "change": t["change"], "why": t["why"], "at": dt.datetime.now().isoformat(timespec="seconds"), "score": t["score"]})
        _save(e)
        return view(e)


def final(eid: str):
    """封存段只考一次：開考的那一刻就鎖住，算到一半失敗才還原。"""
    with _lock:
        e = load(eid)
        _open(e)
        if len(e["gens"]) < 2:
            raise ValueError("還沒有任何修改被採用，現在考就浪費掉唯一一次機會了")
        if any(t["state"] == "pending" for t in e["tries"]):
            raise ValueError("先決定那個通過的修改要不要採用")
        if eid in _busy:
            raise ValueError("還在算，等一下")
        e["status"] = "final"
        _save(e)

    def fn():
        try:
            with _run:
                seal = pd.Timestamp(e["split"]["seal"])
                a, b = _Run(e["gens"][-1]["spec"], None), _Run(e["gens"][0]["spec"], None)
                ix = a.r.index.intersection(b.r.index)
                ix = ix[ix >= seal]
                if len(ix) < 60:
                    raise ValueError("封存的日子不到 60 天")
                bench = B.benchmark(e["gens"][0]["spec"]["benchmark"], a.P["cal"])
                br = bench.pct_change().reindex(ix).fillna(0) if bench is not None else None
                x, y, z = V.stats(a.r[ix]), V.stats(b.r[ix]), V.stats(br) if br is not None else None
            f = lambda v: "—" if v is None else f"{v:+.1f}%"  # noqa: E731
            g = [{"name": "有賺錢", "ok": (x["total"] or 0) > 0, "text": f"這段時間 {f(x['total'])}"},
                 {"name": "贏過一直抱著 0050", "ok": bool(z) and x["total"] is not None and x["total"] > z["total"], "text": f"{f(x['total'])}，0050 是 {f(z['total'])}" if z else "沒有 0050 的資料可以比"},
                 {"name": "沒有輸給第一代", "ok": None not in (x["sharpe"], y["sharpe"]) and x["sharpe"] >= y["sharpe"], "text": f"夏普值：第一代 {y['sharpe'] or 0:.2f}，最後一代 {x['sharpe'] or 0:.2f}"}]
            out = {"at": dt.datetime.now().isoformat(timespec="seconds"), "from": str(ix[0].date()), "to": str(ix[-1].date()), "days": len(ix), "gates": g, "ok": all(q["ok"] for q in g),
                   "last": {k: V._r(v) for k, v in x.items()}, "first": {k: V._r(v) for k, v in y.items()}, "bench": {k: V._r(v) for k, v in z.items()} if z else None}  # noqa: SLF001
        except Exception:
            with _lock:
                q = load(eid)
                q["status"] = "open"
                _save(q)
            raise
        with _lock:
            q = load(eid)
            q["final"] = out
            _save(q)
    try:
        _job(eid, "最後考試（只有這一次）", fn)
    except ValueError:
        e["status"] = "open"
        _save(e)
        raise


def start_track(eid: str) -> dict:
    with _lock:
        e = load(eid)
        if not (e.get("final") or {}).get("ok"):
            raise ValueError("最後考試沒有通過，所以不能開始模擬追蹤")
        if e.get("track"):
            raise ValueError("已經在模擬追蹤了")
        t = track.create(e["gens"][-1]["spec"], f"{e['name']}（{e['id']} 第 {len(e['gens'])} 代）")
        e["track"] = t["id"]
        _save(e)
        return view(e)


def delete(eid: str):
    with _lock:
        if eid in _busy:
            raise ValueError("還在算，等一下再刪")
        _path(eid).unlink()


# ------------------------------------------------------------------ 白話解釋
AI_SYSTEM = (
    "你在教完全沒有投資經驗的新手看懂「策略進化」：電腦一次改一條選股規則，用考試決定要不要留下。夏普值是賺的錢對比震盪，越高越好。"
    "請用繁體中文（台灣用語）、像跟朋友聊天一樣解釋，可以用生活化的比喻；專有名詞要馬上解釋。\n"
    "規則：\n1. 過或沒過照給的寫，不可以改。\n2. 只能用提供的數字，照抄，不要自己算新的數字。\n3. 不可以叫人買或賣，不可以說以後會賺。\n"
    "4. 大部分修改被退回是正常的，不是壞事，要講清楚。\n5. 不要建議怎麼改來過關。\n"
    '只輸出 JSON：{"summary":"2～3 句，現在進展到哪","change":"1～2 句，最近一次改了什麼、為什麼過或沒過","remind":"1 句，新手最容易誤會什麼"}')


def facts(e: dict) -> str:
    L = [f"策略：{e['name']}，現在第 {len(e['gens'])} 代，試過 {len(e['tries'])} 個修改，{sum(t['ok'] for t in e['tries'])} 個通過考試", "現在的規則：" + "；".join(lines(e["gens"][-1]["spec"], _names(e)))]
    for t in e["tries"][-3:]:
        L.append(f"第 {t['n']} 次：{t['change']}，{'通過' if t['ok'] else '沒過'}" + (f"。新指標的公式：{t['factor']['expr']}，數字越{'大' if t['factor']['higher'] else '小'}排越前面。{t['why']}" if t.get("factor") else ""))
        L += [f"　{g['name']}：{'過' if g['ok'] else '沒過'}，{g['text']}" for g in t.get("gates", [])]
    if e["final"]:
        L += [f"最後考試（{e['final']['from']} 到 {e['final']['to']}，之前完全沒看過）：{'通過' if e['final']['ok'] else '沒過'}"] + [f"　{g['name']}：{'過' if g['ok'] else '沒過'}，{g['text']}" for g in e["final"]["gates"]]
    else:
        L.append("最後考試：還沒考")
    return "\n".join(L)


def explain(eid: str, llm: dict) -> dict:
    e = load(eid)
    n = five.ask_notes(ollama.resolve(llm, "ask"), AI_SYSTEM, facts(e), ["summary", "change", "remind"])
    with _lock:
        e = load(eid)
        e["ai"] = zhtw.walk({**n, "at": dt.datetime.now().isoformat(timespec="seconds"), "n": len(e["tries"]), "status": e["status"]})
        _save(e)
    return view(e)
