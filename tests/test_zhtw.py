"""簡轉繁：轉得對、原本的繁體／日文／英文不動、三個出口都有接上。"""
import json
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "common"))
from ft_common import notes, ollama, zhtw  # noqa: E402


@pytest.mark.parametrize("a,b", [
    ("转强区有四个产业：生医医疗业近3个月相对大盘+46.2%，成交热度+118%", "轉強區有四個產業：生醫醫療業近3個月相對大盤+46.2%，成交熱度+118%"),
    ("电子通路业从4周前的落后翻上来，两只股票、周边设备业", "電子通路業從4週前的落後翻上來，兩檔股票、周邊設備業"),
    ("电子零组件业最近一个月已经转正，有在追上来。", "電子零組件業最近一個月已經轉正，有在追上來。"),
    ("台积电：美联储、通胀、芯片", "台積電：聯準會、通膨、晶片"),
    ("干扰、皇后、之后、头发、发展、面条、方面、里面、公里、复杂、恢复", "干擾、皇后、之後、頭髮、發展、麵條、方面、裡面、公里、複雜、恢復")])
def test_converts(a, b):
    assert zhtw.tw(a) == b and zhtw.tw(b) == b


def test_leaves_correct_text_alone():
    for s in ("台積電在台灣，本周上漲；皇后、公里、群聚、峰值、秘書、只有、干涉", "日本の経済と学会、国会", "Fed holds rates", "", "臺灣銀行"):
        assert zhtw.tw(s) == s
    for f in subprocess.check_output(["git", "ls-files", "*.md", "terminal/static/app.js", "common/*.py", "engines/*.py"], cwd=ROOT, text=True).split():
        if "zhtw" in f:
            continue
        t = (ROOT / f).read_text("utf-8")
        assert zhtw.tw(t) == t, f                                       # 整個專案的繁體文字，一個字都不能變
    assert zhtw.tw("後台、臺北、群聚\n产业") == "後台、臺北、群聚\n產業"      # 只動有簡體的那一行


def test_walk_and_stream():
    assert zhtw.walk({"区": ["涨", 1, None, {"a": "两档"}]}) == {"区": ["漲", 1, None, {"a": "兩檔"}]}
    s, text = zhtw.Stream(), "台积电的头发展现，联储会议。The Fed 维持利率"
    assert "".join([s.feed(c) for c in text] + [s.flush()]) == zhtw.tw(text)
    s = zhtw.Stream()
    assert s.feed("Hello ") == "Hello "


def test_every_exit(tmp_path, monkeypatch):
    class R:
        status_code = 200
        text = ""
        def raise_for_status(self): ...
        def json(self): return {"message": {"content": json.dumps({"summary": "转强区"}, ensure_ascii=False)}}

    class Cl:
        def __init__(self, **k): ...
        def __enter__(self): return self
        def __exit__(self, *a): ...
        def post(self, *a, **k): return R()
    monkeypatch.setattr(ollama.httpx, "Client", Cl)
    assert json.loads(ollama.ask({"model": "m"}, "s", "u", json_mode=True)) == {"summary": "轉強區"}
    monkeypatch.setattr(notes, "OUTBOX", tmp_path)
    assert notes._write_outbox("a/b.md", "# 技术分析师\n股价上涨").read_text() == "# 技術分析師\n股價上漲"
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    import importlib
    from ft_common import engine
    engine = importlib.reload(engine)
    monkeypatch.setattr(engine, "DATA", tmp_path)
    import time
    e = engine.Engine("tzh", "t", "", [], lambda ctx: {"markdown": "评等：加码", "summary": "看涨"})
    j = engine.Job("tzh", {}, {})
    e.jobs[j.id] = j
    e.q.put(j)
    for _ in range(100):
        if j.status == "done":
            break
        time.sleep(.05)
    assert j.result["markdown"] == "評等：加碼" and j.result["summary"] == "看漲"


def test_missing_library_is_harmless(monkeypatch):
    monkeypatch.setattr(zhtw, "_tools", lambda: (None, None))
    assert zhtw.tw("转强") == "转强"
