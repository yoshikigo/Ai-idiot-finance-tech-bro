"""策略進化：一次只改一個、風險設定鎖住、封存段碰不到、試越多越嚴、最後只考一次、沒過不能追蹤。"""
import importlib
import json
import sys
import time
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common")]
N = 1200


@pytest.fixture
def R(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    monkeypatch.setenv("FT_FAKE_DATA", "1")
    import ft_common.market as market
    import ft_common.twmarket as twmarket
    importlib.reload(market)
    importlib.reload(twmarket)
    from ft_common.research import ai, backtest, collect, evolve, expr, fields, store, track, validate
    for m in (store, fields, expr, collect, backtest, validate, track, ai, evolve):
        importlib.reload(m)
    return store, evolve


def _prices(store, tail=1.0, n=N, seed=4):
    """12 檔：編號越後面長期越會漲；tail 只改封存段的價格。"""
    days = pd.bdate_range("2021-01-04", periods=n)
    g = np.random.default_rng(seed)
    rows = []
    for k in range(12):
        c = 50 * np.exp(np.cumsum(g.normal(k * .00012, .012, n)))
        c[int(n * .85):] *= tail
        rows += [(f"90{k:02d}", d.date().isoformat(), x, x * 1.01, x * .99, x, x, 2_000_000) for d, x in zip(days, c)]
    store.upsert("prices", rows)
    store.bump_version()
    return days


SPEC = {"name": "測試", "conditions": ["收盤價 > 1", "收盤價 > ma(收盤價, 20)"], "rank": "pct(收盤價, 20)", "top_n": 3, "rebalance": "W", "start": "2021-01-01", "stop_loss": .1, "max_weight": .4, "universe": {"min_value": 0}}


def _wait(E, eid):
    for _ in range(600):
        if eid not in E._busy:
            return E.view(E.load(eid))
        time.sleep(.05)
    raise AssertionError("還在算")


def _say(E, monkeypatch, *ds):
    it, seen = iter(ds), []
    monkeypatch.setattr(E.ollama, "chat", lambda llm, msgs, **k: seen.append([dict(m) for m in msgs]) or json.dumps(next(it), ensure_ascii=False))
    monkeypatch.setattr(E.ollama, "resolve", lambda llm, k=None: llm)
    return seen


def test_apply_changes_exactly_one_thing(R):
    _, E = R
    s = E.B.normalize(SPEC)
    ok = [{"op": "edit_condition", "index": 1, "value": "收盤價 > ma(收盤價, 60)"}, {"op": "remove_condition", "index": 0}, {"op": "add_condition", "value": "成交量 > 100"},
          {"op": "rank", "value": "收盤價", "ascending": True}, {"op": "top_n", "value": 5}, {"op": "rebalance", "value": "M"}]
    for d in ok:
        n, txt, simple = E.apply(s, {**d, "stop_loss": None, "max_weight": 1})
        diff = [k for k in s if s[k] != n[k]]
        assert set(diff) <= set(E.EVOLVES) and (len(diff) == 1 or diff == ["rank", "ascending"] or set(diff) == {"rank", "ascending"}) and txt and simple == (d["op"] == "remove_condition")
        assert n["stop_loss"] == .1 and n["max_weight"] == .4
    for d in ({"op": "stop_loss", "value": .5}, {"op": "top_n", "value": 2}, {"op": "top_n", "value": 3}, {"op": "edit_condition", "index": 9, "value": "收盤價 > 1"}, {"op": "edit_condition", "index": -1, "value": "收盤價 > 1"},
              {"op": "add_condition", "value": "__import__('os')"}, {"op": "rebalance", "value": "每秒"}, {"op": "edit_condition", "index": 0, "value": "收盤價 > 1"}, {}):
        with pytest.raises(ValueError):
            E.apply(s, d)


def test_sealed_part_is_never_touched(R, monkeypatch):
    """把封存段的價格乘 5 倍，考試結果必須一模一樣；考試用的報酬也不能有封存段的日子。"""
    store, E = R
    child = {**SPEC, "rank": "收盤價"}
    out = []
    for tail in (1.0, 5.0):
        _prices(store, tail)
        e = E.create(SPEC)
        sp = e["split"]
        a, b = E._Run(child, sp["last"]), E._Run(SPEC, sp["last"])
        assert a.r.index[-1] < pd.Timestamp(sp["seal"]) and sp["from"] < sp["exam"] < sp["seal"] < sp["end"]
        out.append((e["gens"][0]["score"], E.judge(a, b, sp, 0, False)))
    assert out[0] == out[1]


def test_luck_is_calibrated_and_threshold_tightens(R):
    _, E = R
    ix, hit = pd.bdate_range("2021-01-01", periods=700), 0
    for s in range(60):
        g = np.random.default_rng(s)
        base = g.normal(.0004, .01, 700)
        hit += E.luck(pd.Series(base + g.normal(0, .004, 700), ix), pd.Series(base + g.normal(0, .004, 700), ix)) <= .10
    assert hit <= 13                                                    # 沒有差別時，10% 的門檻大約只會誤判 10%
    g = np.random.default_rng(1)
    base = g.normal(.0002, .01, 700)
    assert E.luck(pd.Series(base + .0015, ix), pd.Series(base, ix)) < .01


def test_flow(R, monkeypatch):
    store, E = R
    _prices(store)
    e = E.create(SPEC, "我的策略")
    eid = e["id"]
    assert e["next_alpha"] == pytest.approx(.10) and len(e["gens"]) == 1 and e["gens"][0]["score"]["exam"]["sharpe"] is not None
    with pytest.raises(ValueError, match="浪費"):
        E.final(eid)
    with pytest.raises(ValueError, match="沒有等你決定"):
        E.decide(eid, True)
    # 第一個回答不合規（想碰停損）→ 要求重來；why 有買賣建議 → 不顯示
    seen = _say(E, monkeypatch, {"op": "stop_loss", "value": .5}, {"op": "add_condition", "value": "收盤價 < 1", "why": "建議你趕快買進。"})
    E.step(eid, {})
    e = _wait(E, eid)
    t = e["tries"][0]
    assert t["state"] == "rejected" and not t["ok"] and t["why"] == "" and "不能用" in seen[1][-1]["content"] and e["error"] is None
    # 拿掉多餘的條件：成績一樣 → 通過，等人決定
    seen = _say(E, monkeypatch, {"op": "add_condition", "value": "收盤價 < 1"}, {"op": "remove_condition", "index": 0, "why": "規則越少，越不容易背答案。"})
    E.step(eid, {})
    e = _wait(E, eid)
    t = e["tries"][1]
    assert t["state"] == "pending" and e["pending"] == 2 and t["why"] and "已經試過" in seen[1][-1]["content"]
    assert "：沒過" in seen[0][1]["content"] and "夏普" not in seen[0][1]["content"]   # AI 只知道過或沒過，看不到分數
    with pytest.raises(ValueError, match="先決定"):
        E.step(eid, {})
    with pytest.raises(ValueError):
        E.final(eid)
    e = E.decide(eid, True)
    assert len(e["gens"]) == 2 and e["gens"][1]["spec"]["conditions"] == ["收盤價 > ma(收盤價, 20)"] and e["gens"][1]["spec"]["stop_loss"] == .1
    with pytest.raises(ValueError, match="沒有通過"):
        E.start_track(eid)
    E.final(eid)
    e = _wait(E, eid)
    f = e["final"]
    assert f["from"] >= e["split"]["seal"] and len(f["gates"]) == 3 and e["status"] == "final"
    for fn in (lambda: E.final(eid), lambda: E.step(eid, {}), lambda: E.decide(eid, True)):
        with pytest.raises(ValueError, match="已經考過"):
            fn()
    if not f["ok"]:
        with pytest.raises(ValueError, match="沒有通過"):
            E.start_track(eid)
    z = E.load(eid)
    z["final"]["ok"] = True
    E._save(z)
    monkeypatch.setattr(E.track, "create", lambda spec, name: {"id": "t1", "name": name})
    assert E.start_track(eid)["track"] == "t1"
    with pytest.raises(ValueError, match="已經在"):
        E.start_track(eid)
    json.dumps(e, allow_nan=False)
    assert "第 2 次" in E.facts(e) and "最後考試" in E.facts(e)
    E.delete(eid)
    with pytest.raises(FileNotFoundError):
        E.load(eid)


def test_several_tries_stop_at_the_first_pass(R, monkeypatch):
    store, E = R
    _prices(store)
    eid = E.create(SPEC)["id"]
    _say(E, monkeypatch, {"op": "add_condition", "value": "收盤價 < 1"}, {"op": "remove_condition", "index": 0}, {"op": "top_n", "value": 9})
    E.step(eid, {}, 5)
    e = _wait(E, eid)
    assert [t["state"] for t in e["tries"]] == ["rejected", "pending"] and e["error"] is None


def test_more_tries_stricter(R):
    store, E = R
    _prices(store)
    e = E.create(SPEC)
    a, b = E._Run({**SPEC, "rank": "收盤價"}, e["split"]["last"]), E._Run(SPEC, e["split"]["last"])
    x, y = E.judge(a, b, e["split"], 0, False), E.judge(a, b, e["split"], 9, False)
    assert x["alpha"] == pytest.approx(.1) and y["alpha"] == pytest.approx(.01) and x["p"] == y["p"] and len(x["gates"]) == 6


def test_failed_final_is_not_burned(R, monkeypatch):
    store, E = R
    _prices(store)
    e = E.create(SPEC)
    z = E.load(e["id"])
    z["gens"].append({**z["gens"][0], "n": 2})
    E._save(z)
    monkeypatch.setattr(E.B, "benchmark", lambda *a: 1 / 0)
    E.final(e["id"])
    v = _wait(E, e["id"])
    assert v["status"] == "open" and v["final"] is None and v["error"]
    z = E.load(e["id"])
    z["status"] = "final"                                              # 考到一半引擎重開
    E._save(z)
    assert E.load(e["id"])["status"] == "open"


def test_short_history_and_bad_id(R):
    store, E = R
    _prices(store, n=500)
    with pytest.raises(ValueError, match="至少要"):
        E.create(SPEC)
    for bad in ("../x", "E", "e1", "E1/../../x"):
        with pytest.raises(FileNotFoundError):
            E.load(bad)


def test_worker_api(R, monkeypatch):
    store, E = R
    _prices(store)
    import importlib.util as iu                                        # 每個引擎都叫 worker.py，照路徑載入才不會拿錯
    sp = iu.spec_from_file_location("research_worker", ROOT / "engines/research/worker.py")
    W = iu.module_from_spec(sp)
    sp.loader.exec_module(W)
    monkeypatch.setattr(W, "evolve", E)
    from fastapi.testclient import TestClient
    c = TestClient(W.app)
    r = c.post("/evolve", json={"spec": SPEC, "name": "甲"})
    assert r.status_code == 200, r.text
    eid = r.json()["id"]
    assert c.get("/evolve").json()[0]["name"] == "甲" and c.get(f"/evolve/{eid}").json()["text"]
    assert c.get("/evolve/E99").status_code == 404 and c.post(f"/evolve/{eid}", json={"action": "x"}).status_code == 400 and c.post(f"/evolve/{eid}", json={"action": "final"}).status_code == 400
    assert c.post("/evolve", json={"spec": {}}).status_code == 400
    assert c.post(f"/evolve/{eid}", json={"action": "delete"}).json() == {"deleted": eid}


# ------------------------------------------------------------------ 發明新指標
def _many(store, seed=9, k=40, tail=1.0, drift=.0, cut=None):
    """40 檔；drift>0 時，過去 60 天漲得多的，之後真的比較會漲。"""
    days, g, rows = pd.bdate_range("2021-01-04", periods=N), np.random.default_rng(seed), []
    cut = pd.Timestamp(cut or days[-1])
    for j in range(k):
        r, m = np.zeros(N), 0.0
        for i in range(1, N):
            m = .985 * m + g.normal(0, .0005)
            r[i] = g.normal(.0002, .012) + m * drift
        c = 50 * np.exp(np.cumsum(r))
        c[days >= cut] *= tail
        rows += [(f"{9000 + j}", d.date().isoformat(), x, x * 1.01, x * .99, x, x, 2_000_000) for d, x in zip(days, c)]
    store.upsert("prices", rows)
    store.bump_version()


def _check(E, x, higher=True, known=None):
    e = E.every()[0] if E.every() else E.create({**SPEC, "conditions": ["收盤價 > 1"], "rank": "收盤價"})
    base = E._Run(e["gens"][-1]["spec"], e["split"]["last"])
    return E.checkup(E.check_factor({"name": "測試", "expr": x, "higher": higher}), base, e["split"], E.OLD if known is None else known)


def test_factor_formula_is_restricted(R):
    _, E = R
    ok = E.check_factor({"name": "量價<b>齊揚", "expr": "rank(pct(收盤價, 20)) + rank(pct(成交量, 20))", "higher": True})
    assert ok["cols"] == ["收盤價", "成交量"] and "<" not in ok["name"]
    for x in ("__import__('os').system('ls')", "收盤價.values", "shift(收盤價, -5)" * 20, "5", "收盤價 > 10", "收盤價 > 1 and 成交量 > 1", "ma(ma(ma(ma(ma(ma(ma(收盤價, 2), 2), 2), 2), 2), 2), 2)", ""):
        with pytest.raises(ValueError):
            E.check_factor({"name": "甲", "expr": x, "higher": True})
    for d in ({"expr": "收盤價", "higher": True}, {"name": "甲", "expr": "收盤價", "higher": "yes"}):
        with pytest.raises(ValueError):
            E.check_factor(d)


def test_negative_shift_cannot_peek(R):
    store, E = R
    _many(store, k=25)
    with pytest.raises(ValueError):
        _check(E, "shift(收盤價, -5) / 收盤價")


def test_blend_keeps_direction_and_only_changes_rank(R):
    _, E = R
    s, f = E.B.normalize({**SPEC, "rank": "本益比", "ascending": True}), E.check_factor({"name": "甲", "expr": "pct(收盤價, 60)", "higher": False})
    a, txt = E.blend(s, f)
    assert a["rank"] == "-rank(本益比) - rank(pct(收盤價, 60))" and not a["ascending"] and "甲" in txt
    assert {k for k in s if s[k] != a[k]} == {"rank", "ascending"}
    b, _ = E.blend(a, E.check_factor({"name": "乙", "expr": "成交量", "higher": True}))
    assert b["rank"] == a["rank"] + " + rank(成交量)"
    c, _ = E.blend(E.B.normalize({**SPEC, "rank": ""}), f)
    assert c["rank"] == "pct(收盤價, 60)" and c["ascending"]


def test_checkup_finds_real_factor_and_rejects_noise_copy_and_thin(R):
    store, E = R
    _many(store, drift=1.0)
    r = _check(E, "pct(收盤價, 60)", known={})
    assert r["ok"] and r["t"] > E.T_MIN and r["groups"][-1] > r["groups"][0]
    assert not _check(E, "pct(收盤價, 60)", False, known={})["ok"]
    r = _check(E, "pct(收盤價, 60) * 2 + 1")                              # 只是換寫法
    assert not r["ok"] and r["near"] == "60 天漲跌幅" and r["same"] > .99
    with pytest.raises(ValueError, match="少數幾種"):
        _check(E, "count(收盤價 > 0, 5)", known={})
    r = _check(E, "本益比", known={})
    assert not r["ok"] and len(r["gates"]) == 1


def test_checkup_random_prices_rarely_pass(R):
    store, E = R
    hit = 0
    for s in range(8):
        _many(store, seed=50 + s, k=30)
        hit += sum(_check(E, x, known={})["ok"] for x in ("pct(收盤價, 60)", "std(pct(收盤價, 1), 20)", "收盤價 / ma(收盤價, 120)"))
    assert hit <= 5


def test_checkup_never_touches_exam(R):
    store, E = R
    _many(store, k=25, drift=1.0)
    out = [_check(E, "pct(收盤價, 60)", known={})]
    exam = E.every()[0]["split"]["exam"]
    _many(store, tail=7.0, k=25, drift=1.0, cut=exam)                   # 從考試第一天起價格全部乘 7
    out.append(_check(E, "pct(收盤價, 60)", known={}))
    assert E._Run(SPEC, None).sim.closes[-1].max() > 200
    assert out[0] == out[1]


def test_invent_flow(R, monkeypatch):
    store, E = R
    _many(store, drift=1.0)
    eid = E.create({**SPEC, "conditions": ["收盤價 > 1"], "rank": "收盤價", "top_n": 5})["id"]
    good = {"name": "中期強勢", "expr": "pct(收盤價, 60)", "higher": True, "why": "漲得多的常常繼續強。"}
    monkeypatch.setattr(E, "OLD", {})
    # 第一個公式不合規、第二個沒有資料 → 要求重來；體檢沒過就不進考試，門檻不變嚴
    seen = _say(E, monkeypatch, {**good, "expr": "收盤價 > 5"}, {**good, "expr": "本益比"}, {**good, "expr": "pct(收盤價, 60)", "higher": False, "why": "建議你趕快買進。"})
    E.step(eid, {}, 1, True)
    e = _wait(E, eid)
    t = e["tries"][0]
    assert e["error"] is None and len(seen) == 3 and "沒有「本益比」" in seen[2][-1]["content"]
    assert t["op"] == "invent" and not t["ok"] and "p" not in t and e["tested"] == 0 and t["why"] == "" and t["factor"]["check"]["groups"]
    seen = _say(E, monkeypatch, good, {**good, "name": "強勢", "expr": "pct(收盤價, 60) + 0 * 成交量"})
    monkeypatch.setattr(E, "judge", lambda *a, **k: {"gates": [{"name": "x", "ok": True, "text": ""}], "ok": True, "p": .01, "alpha": .1, "score": e["gens"][0]["score"], "parent_score": {}})
    E.step(eid, {}, 1, True)
    e = _wait(E, eid)
    assert "已經試過" in seen[1][-1]["content"] and "看不出差別" in seen[0][1]["content"] and e["pending"] == 2 and len(e["tries"][1]["gates"]) == 4
    e = E.decide(eid, True)
    assert e["factors"][0]["name"] == "強勢" and any("新指標「強勢」" in x for x in e["text"]) and "rank(強勢)" in " ".join(e["text"]) and "公式" in E.facts(e)
    json.dumps(e, allow_nan=False)
    monkeypatch.setattr(E, "MAX_NEW", 1)
    with pytest.raises(ValueError, match="太複雜"):
        E.step(eid, {}, 1, True)
