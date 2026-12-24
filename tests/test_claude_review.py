"""Claude 審查 → 技能 → 地端：審查範圍、引用查核、保留題測試、套用與停用、隱私。"""
import importlib
import json
import re
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "common"), str(ROOT / "tests")]

CTX = "<details><summary>分析時帶入的 FT 市場背景</summary>\n\n```\n月營收年增 12%，外資買超\n```\n</details>\n"


def job(jid, eng="tradingagents", note=True, day="2099-01-02", **kw):
    md = ("# 2330\n## 🧭 投資組合經理｜最終決策\n\n因為需求強勁，所以維持加碼，目標價上看兩千元。\n\n## 📈 技術分析師\n\n" + "股價站上月線，成交量比上月平均多兩成。" * 15
          + "\n\n## 🐂🐻 多空辯論紀錄\n\n### 多方\n\n辯論內容\n" + CTX)
    if eng == "fingpt":
        md = "# FinGPT\n\n預測上漲，因為新聞很多而且都是好消息。\n<details><summary>FinGPT prompt</summary>\n\n```\n" + "新聞標題一則。" * 40 + "\n```\n</details>\n"
    meta = {"ticker": "2330.TW", "tickers": ["2330.TW"], "name": "台積電", "date": day, **({"note": f"finance/AI 預測/2099-01/{jid}.md"} if note else {})}
    return {"id": jid, "engine": eng, "status": "done", "created": f"{day}T09:00:00", "finished": f"{day}T09:30:00+08:00", "params": {"ticker": "2330.TW"},
            "llm": {"model": "q"}, "log": ["秘密紀錄"], "result": {"markdown": md, "meta": meta, "tables": []}, **kw}


@pytest.fixture
def C(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    monkeypatch.setenv("FT_CLAUDE_API_KEY", "sk-test")
    monkeypatch.setenv("FT_CLAUDE_URL", "http://claude.test")
    import mock_ollama
    from ft_common import claude_review, notes, ollama
    c = importlib.reload(claude_review)
    monkeypatch.setattr(notes, "OUTBOX", tmp_path / "out")
    monkeypatch.setattr(notes, "SETTINGS", tmp_path / "settings.json")
    monkeypatch.setattr(notes, "_name", lambda t: "台積電")
    mock = TestClient(mock_ollama.app)
    c.sent, c.traces, c.lf_down = [], [], False

    class Client:
        def __init__(self, **k): ...
        def __enter__(self): return self
        def __exit__(self, *a): ...
        def post(self, url, json=None, headers=None):
            if "/otel/" in url:
                c.traces.append((url, json, headers))
                if c.lf_down:
                    raise c.httpx.ConnectError("down")
                return type("R", (), {"status_code": 200})()
            c.sent.append(json)
            return mock.post(url.replace("http://claude.test", ""), json=json, headers=headers)
    monkeypatch.setattr(c.httpx, "Client", Client)
    c.local = []

    def ask(llm, system, user, **k):
        c.local.append((system, user))
        return mock_ollama.answer([{"content": system}, {"content": user}])
    monkeypatch.setattr(ollama, "ask", ask)

    def put(*js):
        for j in js:
            d = tmp_path / j["engine"] / "jobs"
            d.mkdir(parents=True, exist_ok=True)
            (d / f"{j['id']}.json").write_text(json.dumps(j, ensure_ascii=False))
    c.put, c.root = put, tmp_path
    return c


def test_only_local_ai_reports_already_in_obsidian(C):
    C.put(job("a1"), job("a2", note=False), job("a3", status="error"), job("f1", "fingpt"), job("f2", "fingpt", params={"mode": "sentiment"}),
          job("k1", "kronos"), job("r1", "research"), job("old", day="2020-01-02"))
    assert {j["id"] for j in C.pending()} == {"a1", "f1"}
    for bad in ("a2", "a3"):
        with pytest.raises(ValueError):
            C.review_job("tradingagents", bad)
    with pytest.raises(ValueError):
        C.review_job("kronos", "k1")
    with pytest.raises(ValueError):
        C.review_job("tradingagents", "../../etc/passwd")
    assert not C.sent and C.review_job("tradingagents", "a1")["score"] == 60


def test_review_checks_quotes_and_writes_a_separate_note(C):
    C.put(job("20990102-090000-aa", portfolio={"股數": 777}))
    r = C.review_job("tradingagents", "20990102-090000-aa")
    assert len(r["issues"]) == 1 and r["dropped"] == 1 and len(r["lessons"]) == 2       # 報告裡沒有的「原文」被丟掉
    files = [p for p in (C.root / "out").rglob("*.md")]
    assert len(files) == 1 and files[0].name == "Claude 審查.md" and files[0].parent.name.startswith("2099-01-02 09.00 2330.TW")
    assert "[[finance/AI 預測/2099-01/20990102-090000-aa]]" in files[0].read_text()
    sent = json.dumps(C.sent, ensure_ascii=False)
    assert "月營收年增 12%" in sent and "秘密紀錄" not in sent and "777" not in sent and "sk-test" not in sent
    assert "tool_choice" not in C.sent[0] and "temperature" not in C.sent[0]
    C.review_job("tradingagents", "20990102-090000-aa")
    assert len(C.sent) == 1                                                             # 審過的不再花錢
    assert C.status()["month"]["usd"] > 0


def test_lessons_merge_and_stay_general(C):
    C.put(job("a1"), job("a2", day="2099-01-03"))
    C.review_job("tradingagents", "a1")
    C.review_job("tradingagents", "a2")
    les = C.status()["engines"]["tradingagents"]["lessons"]
    assert len(les) == 2 and all(x["n"] == 2 for x in les)
    assert not C._general("台積電的報告要多寫毛利率變化", job("x")) and not C._general("分析 2330 時要看外資動向喔", job("x"))


def test_a_lesson_turned_off_stays_off(C):
    C.put(*[job(f"a{i}", day=f"2099-01-0{i + 1}") for i in range(7)])
    C.review_job("tradingagents", "a0")
    lid = C.status()["engines"]["tradingagents"]["lessons"][0]["id"]
    C.set_lesson(lid, False)
    for i in range(1, 7):
        C.review_job("tradingagents", f"a{i}")
    les = C.status()["engines"]["tradingagents"]["lessons"]
    assert len(les) == 2 and [x["active"] for x in les if x["id"] == lid] == [0]
    C.build_skill("tradingagents", {})
    distill = next(b for b in C.sent if "rules" in b["output_config"]["format"]["schema"]["properties"])["messages"][0]["content"]
    text = next(x["text"] for x in les if x["id"] == lid)
    assert text in distill.split("使用者停用的通則")[1] and text not in distill.split("使用者停用的通則")[0]


def _six(C, eng="tradingagents", n=6):
    C.put(*[job(f"j{i}", eng, day=f"2099-01-{i + 1:02d}") for i in range(n)])
    for i in range(n):
        C.review_job(eng, f"j{i}")


@pytest.mark.parametrize("eng", ["tradingagents", "fingpt"])
def test_skill_is_tested_on_unseen_reports_then_used(C, eng):
    _six(C, eng, 5)
    assert not C.build_state(eng)["can"]
    with pytest.raises(ValueError):
        C.build_skill(eng, {})
    C.put(job("j5", eng, day="2099-01-06"))
    C.review_job(eng, "j5")
    s = C.build_skill(eng, {})
    assert s["status"] == "active" and [t["job_id"] for t in s["trial"]] == ["j5", "j4", "j3"] and {t["result"] for t in s["trial"]} == {"贏"}
    assert all("新寫法有寫出" in t["reason"] for t in s["trial"])                       # 甲乙換回新舊
    assert len(C.local) == 6 and all("維持加碼" not in u and "預測上漲" not in u for _, u in C.local)      # 學生看不到原本的結論
    distill = next(b for b in C.sent if "rules" in b["output_config"]["format"]["schema"]["properties"])
    assert "（3 次）" in distill["messages"][0]["content"] and "（6 次）" not in distill["messages"][0]["content"]   # 測試題沒有算進去
    text, ver = C.skill_text(eng)
    assert ver == 1 and "寫作技能 v1" in text and (C.root / "skills" / eng / "SKILL.md").read_text().startswith("---\nname: ft-")
    assert not C.build_state(eng)["due"] and not C.build_state(eng)["can"]


def test_losing_skill_is_not_used(C, monkeypatch):
    _six(C)
    real = C.ask_claude

    def judge(kind, system, user, schema, **k):
        if kind != "judge":
            return real(kind, system, user, schema, **k)
        jia_new = "出處" in user.split("<甲>")[1].split("</甲>")[0]
        return {"reason": "甲比較好", "winner": "乙" if jia_new else "甲"}
    monkeypatch.setattr(C, "ask_claude", judge)
    s = C.build_skill("tradingagents", {})
    assert s["status"] == "rejected" and C.skill_text("tradingagents") is None and not (C.root / "skills/tradingagents/SKILL.md").exists()


def test_skill_stops_when_real_scores_drop(C):
    _six(C)
    C.build_skill("tradingagents", {})
    with C._conn() as c:
        for i in range(5):
            c.execute("INSERT INTO reviews(job_id,engine,job_created,score,skill_ver) VALUES(?,?,?,?,1)", (f"n{i}", "tradingagents", "2099-02-01", 50))
    assert C.watch("tradingagents")["stopped"] and C.skill_text("tradingagents") is None
    assert "自動停用" in C.skills("tradingagents")[0]["why"]


def test_errors_are_safe_and_stop_the_batch(C, monkeypatch):
    C.put(job("a1"), job("a2"))
    monkeypatch.setenv("FT_CLAUDE_API_KEY", "sk-wrong")
    with pytest.raises(C.ReviewError) as e:
        C.review_job("tradingagents", "a1")
    assert "401" in str(e.value) and "sk-wrong" not in str(e.value)
    n = len(C.sent)
    assert C.tick(dict) == 0 and len(C.sent) == n + 1
    monkeypatch.setenv("FT_CLAUDE_API_KEY", "")
    assert not C.ready()
    monkeypatch.setenv("FT_CLAUDE_API_KEY", "sk-test")
    monkeypatch.setattr(C, "DAILY", 1)
    assert C.tick(dict) == 1 and C.today_count() == 1


def test_langfuse_gets_tokens_and_cost_but_no_report(C, monkeypatch):
    C.put(job("a1"), job("a2"))
    C.review_job("tradingagents", "a1")
    assert not C.traces                                                                 # 沒設定就不送
    for k, v in {"HOST": "http://lf.test/", "PUBLIC_KEY": "pk-lf-x", "SECRET_KEY": "sk-lf-y"}.items():
        monkeypatch.setenv(f"FT_LANGFUSE_{k}", v)
    C.lf_down = True                                                                    # Langfuse 掛掉也照樣審完
    assert C.review_job("tradingagents", "a2")["score"] == 60
    url, body, head = C.traces[0]
    span = body["resourceSpans"][0]["scopeSpans"][0]["spans"][0]
    a = {x["key"]: x["value"].get("stringValue") for x in span["attributes"]}
    tok, cost = (json.loads(a[f"langfuse.observation.{k}_details"]) for k in ("usage", "cost"))
    assert url == "http://lf.test/api/public/otel/v1/traces" and head["Authorization"].startswith("Basic ") and a["langfuse.session.id"] == "ft-a2"
    assert tok["output"] == 900 and cost["total"] == pytest.approx((tok["input"] * 2 + 900 * 10) / 1e6)
    flat = json.dumps(body, ensure_ascii=False)
    assert "月營收年增 12%" not in flat and "sk-test" not in flat and "股價站上月線" not in flat
    monkeypatch.setenv("FT_CLAUDE_API_KEY", "sk-wrong")
    with pytest.raises(C.ReviewError):
        C.review_job("tradingagents", "a1", force=True)
    assert C.traces[-1][1]["resourceSpans"][0]["scopeSpans"][0]["spans"][0]["status"]["code"] == 2


def test_skill_length_is_capped(C):
    t = C.render_skill({"rules": [{"do": "做" * 200, "check": "查" * 200}] * 20, "bad": "x", "good": "y"})
    assert len(t) <= C.SKILL_MAX


def test_key_is_only_given_to_the_terminal():
    for f in (ROOT / "quadlet").glob("*.container"):
        assert ("claude.env" in f.read_text()) == (f.name == "fin-terminal.container"), f.name
    assert not re.search(r"^FT_CLAUDE_API_KEY=", (ROOT / "config/fin-terminal.env.example").read_text(), re.M)
