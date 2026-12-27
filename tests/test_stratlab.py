"""一句話測試策略：順序由伺服器把關、沒通過不能追蹤、公開網址拿不到、不碰持股。"""
import asyncio
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common"), str(ROOT / "terminal")]
from ft_common import stratlab as L  # noqa: E402

M = {"trades": 80, "cagr": 18.0, "bench_cagr": 12.0, "mdd": -30.0, "bench_mdd": -34.0, "start": "2016-01-04", "end": "2026-12-24",
     "expectancy": {"value": 1.4, "top": 5, "ex_top": .6}}
V = {"random": {"p_value": .02}, "split": {"in": {"sharpe": 1.2}, "out": {"sharpe": .9}, "faded": False},
     "mc": {"years": 5, "end": {"p5": .8, "p50": 1.9, "p95": 4.1}, "dd_over": {"20": 88.0, "30": 41.0, "50": 3.0}},
     "scan": {"params": [{"label": "收盤價 > 【10】"}], "current": [1, 0], "sharpe": [[1.0], [1.1], [.9]], "neighbour": [[1.05], [.95], [1.0]], "spike": False,
              "walk_forward": {"folds": [{"test_ret": 9.0}, {"test_ret": -3.0}, {"test_ret": 12.0}], "oos": {"sharpe": .7, "cagr": 8.5}}}}
S = V["scan"]
SPEC = {"name": "投信買超", "conditions": ["收盤價 > 10"], "rank": "", "top_n": 10, "ascending": False, "rebalance": "W", "stop_loss": None}
H = {"X-FT": "1"}


@pytest.mark.parametrize("name,m,v", [
    ("交易次數夠多", {"trades": 12}, {}), ("贏過一直抱著 0050", {"cagr": 11.9}, {}), ("贏過一直抱著 0050", {"bench_cagr": None}, {}),
    ("扣掉成本後還有賺", {"expectancy": {"value": -.1}}, {}), ("扣掉成本後還有賺", {"expectancy": None}, {}),
    ("不像是碰巧", {}, {"random": {"p_value": .06}}), ("不像是碰巧", {}, {"random": {}}),
    ("後半段沒有失效", {}, {"split": {"in": {"sharpe": 1.2}, "out": {"sharpe": .3}, "faded": True}}),
    ("後半段沒有失效", {}, {"split": {"in": {"sharpe": -.2}, "out": {"sharpe": -.3}, "faded": False}}), ("後半段沒有失效", {}, {"split": None}),
    ("換個數字還有效", {}, {"scan": None}), ("換個數字還有效", {}, {"scan": S | {"spike": True}}), ("換個數字還有效", {}, {"scan": S | {"walk_forward": {"note": "太短"}}}),
    ("換個數字還有效", {}, {"scan": S | {"walk_forward": S["walk_forward"] | {"oos": {"sharpe": -.1, "cagr": -2.0}}}}), ("換個數字還有效", {}, {"scan": S | {"sharpe": [[1.0], [None], [.9]]}}),
    ("換個數字還有效", {}, {"scan": S | {"sharpe": [[1.0], [-.2], [.9]]}})])
def test_each_gate_alone_fails_it(name, m, v):
    assert L.judge(M, V)["ok"]
    j = L.judge(M | m, V | v)
    assert not j["ok"] and [g["name"] for g in j["gates"] if not g["ok"]] == [name]


def test_many_ideas_make_it_stricter():
    assert L.judge(M, V, 3)["ok"]
    j = L.judge(M, V, 4)
    assert not j["ok"] and "5 個想法" in " ".join(j["warn"])
    assert L.judge(M, V | {"random": {"p_value": .009}}, 9)["ok"]


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    import agent_api
    st = {"calls": [], "m": M, "v": V, "slow": 0}

    async def fake(method, path, body=None, timeout=0):
        st["calls"].append((method, path))
        if path == "validate" and st["slow"]:
            await asyncio.sleep(st["slow"])
        return {"catalog": {"presets": [], "defaults": {"slippage": .001, "start": "2015-01-01", "benchmark": "0050"}, "rebalance": {"W": "每週"}}, "ai": {"spec": SPEC | {"slippage": 0, "start": "2024-06-01", "benchmark": "9999"}, "explanation": "用收盤價"},
                "backtest": {"spec": SPEC, "metrics": st["m"]}, "validate": st["v"],
                "tracks": {"id": "20261225-abcdef", "name": (body or {}).get("name")} if method == "POST" else st.get("ts", [])}[path]
    monkeypatch.setattr(agent_api, "_lab", fake)
    monkeypatch.setattr(agent_api, "_hooks", {"load_settings": dict, "llm_block": lambda s: {}, "engines": {"research": "x"}})
    monkeypatch.setattr(agent_api, "_testing", {})
    a = FastAPI()
    a.include_router(agent_api.router)
    with TestClient(a) as c:
        yield c, st


def test_order_is_enforced(api):
    c, st = api
    P = lambda p, **k: c.post(f"/api/agent/lab/{p}", params=k, headers=H)  # noqa: E731
    assert c.post("/api/agent/lab/draft", params={"q": "投信在買"}).status_code == 403
    assert P("test", id="S1").status_code == 404
    t = P("draft", q="投信在買的股票").text
    assert "【S1】" in t and "收盤價 > 10" in t and "測試 S1" in t
    s = L.get("S1")["spec"]
    assert (s["slippage"], s["start"], s["benchmark"]) == (.001, "2015-01-01", "0050")   # AI 不能改考試規則
    assert ("POST", "backtest") not in st["calls"]                      # 只給看條件，不會偷跑
    assert P("track", id="S1").status_code == 409 and ("POST", "tracks") not in st["calls"]
    t = P("test", id="s1").text
    assert "六關全過" in t and "普通 190 萬" in t and "追蹤 S1" in t
    assert "開始用假錢追蹤" in P("track", id="S1").text
    assert "已經在追蹤" in P("track", id="S1").text and st["calls"].count(("POST", "tracks")) == 1


def test_failed_cannot_be_tracked(api):
    c, st = api
    st["m"] = M | {"cagr": 3.0}
    c.post("/api/agent/lab/draft?q=亂買", headers=H)
    t = c.post("/api/agent/lab/test?id=S1", headers=H).text
    assert "沒有通過" in t and "回「追蹤" not in t
    r = c.post("/api/agent/lab/track?id=S1", headers=H)
    assert r.status_code == 409 and "贏過一直抱著 0050" in r.text and ("POST", "tracks") not in st["calls"]


def test_slow_test_is_pending_then_joined(api):
    c, st = api
    st["slow"] = 1.5
    c.post("/api/agent/lab/draft?q=慢慢來", headers=H)
    assert c.post("/api/agent/lab/test?id=S1&wait=1", headers=H).text.startswith("PENDING S1")
    assert "六關全過" in c.post("/api/agent/lab/test?id=S1&wait=9", headers=H).text
    assert st["calls"].count(("POST", "backtest")) == 1


def test_same_spec_counts_once(api):
    c, _ = api
    for i in range(6):
        c.post("/api/agent/lab/draft?q=同一個", headers=H)
        assert "六關全過" in c.post(f"/api/agent/lab/test?id=S{i + 1}", headers=H).text
    assert L.tested_recently(SPEC) == 0 and L.tested_recently(SPEC | {"top_n": 5}) == 1


def test_status_text(api):
    c, st = api
    assert "沒有在追蹤" in c.get("/api/agent/lab/status").text
    st["ts"] = [{"name": "甲（S1）", "t0": "2026-12-01", "status": "active", "last": {"days": 15, "ret": 2.1, "bench_ret": 3.0, "lo": -8.0, "hi": 11.0, "status": "符合預期", "next_rebalance": "2026-12-31"}},
                {"name": "乙", "t0": "2026-12-25", "status": "active", "last": {"days": 0, "ret": 0.0}}]
    t = c.get("/api/agent/lab/status").text
    assert "+2.1%，同期 0050 +3.0%" in t and "還不能說好或不好" in t and "剛開始" in t


def test_no_holdings_anywhere():
    s = (ROOT / "common/ft_common/stratlab.py").read_text() + (ROOT / "terminal/agent_api.py").read_text()
    assert not any(w in s for w in ("import portfolio", "import auth", "me_portfolio", "tradelog", "import dividends"))


def test_weather_warning_is_passed_on(api, monkeypatch):
    c, st = api
    import agent_api
    old = agent_api._lab  # noqa: SLF001

    async def lab(method, path, body=None, timeout=0):
        r = await old(method, path, body, timeout)
        return {**r, "weather": {"warn": "怕「盤整」：測試"}} if path == "backtest" else r
    monkeypatch.setattr(agent_api, "_lab", lab)
    c.post("/api/agent/lab/draft?q=怕盤整", headers=H)
    t = c.post("/api/agent/lab/test?id=S1", headers=H).text
    assert "怕「盤整」" in t and "六關全過" in t


def test_plain_summary_and_facts():
    p = L.plain(V)
    assert p["text"].startswith("四項都過了") and [x["ok"] for x in p["items"]] == [True] * 4 + [None] and p["names"] == "收盤價 > 【10】"
    p = L.plain(V | {"random": {"p_value": .4}, "scan": S | {"spike": True}})
    assert "有 2 項沒過：不是亂選也能做到、換個數字還有效" in p["text"]
    assert len(L.plain({k: v for k, v in V.items() if k != "scan"})["items"]) == 3
    f = L.facts(V | {"spec": SPEC})
    assert "收盤價 > 10" in f and "3 年裡 2 年賺錢" in f and "考沒看過的年份還有賺：過，" in f


def test_old_results_keep_their_own_count():
    x = {"id": "S1", "spec": SPEC, "stage": "tested", "result": {"metrics": M, "mc": {}, "judge": {"ok": True, "gates": [{"name": "a", "ok": True, "text": ""}] * 5, "warn": []}}}
    assert "五關全過" in L.result_text(x)
