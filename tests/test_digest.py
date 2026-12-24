"""每日摘要：解析、去重、等級、社群佐證、AI 出處與買賣建議把關、一天一次。"""
import datetime as dt
import importlib
import json
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "common"))
TW = dt.timezone(dt.timedelta(hours=8))


@pytest.fixture
def D(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    from ft_common import digest, market, notes, ollama
    d = importlib.reload(digest)
    monkeypatch.setattr(market, "FAKE", False)
    monkeypatch.setattr(notes, "OUTBOX", tmp_path / "out")
    monkeypatch.setattr(notes, "SETTINGS", tmp_path / "s.json")
    monkeypatch.setattr(d.fred, "snapshot", lambda ids: [{"name": "x", "value": 1.0, "chg": 0.0, "date": "2026-12-01"}])
    d.asked = []

    def ask(llm, system, text, **k):
        d.asked.append(text)
        return json.dumps(d.reply, ensure_ascii=False)
    monkeypatch.setattr(ollama, "ask", ask)
    d.reply = {"headline": "今天沒有大事。", "points": []}
    d.root = tmp_path
    return d


def it(D, title, level="媒體", src="gnews", source="甲報", h=1, summary=""):
    return {"src": src, "source": source, "level": level, "title": title, "summary": summary, "time": D._now() - dt.timedelta(hours=h), "link": "https://x.test/a"}


def test_parse_mops_real_shape(D):
    rows = [{"出表日期": "1151223", "發言日期": "1151222", "發言時間": "62014", "公司代號": "2330", "公司名稱": "台積電", "主旨 ": "公告本公司董事會\r\n決議", "符合條款": "第26款", "事實發生日": "1151220", "說明": "1.事實\r\n2.金額 5 億"},
            {"發言日期": "1151222", "發言時間": "173000", "公司代號": "1234", "主旨 ": "x"}, {"發言日期": "", "公司代號": "2330"}]
    r = D.parse_mops(rows, {"2330": "台積電"})
    assert len(r) == 1 and r[0]["title"] == "台積電：公告本公司董事會 決議" and r[0]["time"] == dt.datetime(2026, 12, 22, 6, 20, tzinfo=TW) and r[0]["level"] == "官方"


def test_parse_rss_and_atom(D):
    rss = b"""\n<?xml version="1.0"?><rss xmlns:m="urn:m"><channel><title>Feed</title><item><title><![CDATA[Fed &amp; rates]]></title><link>https://f.test/1</link>
      <description>&lt;p&gt;Hello  world&lt;/p&gt;</description><pubDate>Tue, 22 Dec 2026 15:00:00 GMT</pubDate><m:id>9</m:id></item><item><title>js</title><link>javascript:alert(1)</link></item></channel></rss>"""
    a, b = D.parse_feed(rss)
    assert a["title"] == "Fed & rates" and a["summary"] == "Hello world" and a["time"].hour == 15 and b["link"] == "" and b["time"] is None
    atom = b"""<feed xmlns="http://www.w3.org/2005/Atom"><title>E</title><entry><title>Compute</title><link href="https://epoch.ai/x"/><updated>2026-12-20T00:00:00Z</updated><summary>s</summary></entry></feed>"""
    assert [(x["title"], x["link"]) for x in D.parse_feed(atom)] == [("Compute", "https://epoch.ai/x")]


def test_levels(D):
    assert [D.level_of(p) for p in ("經濟日報", "PTT 股票板", "Dcard", "中央銀行", "股市爆料同學會", "Yahoo奇摩股市")] == ["媒體", "社群", "社群", "官方", "社群", "媒體"]


def test_merge_keeps_highest_level_and_checks_social(D):
    items = [it(D, "台積電董事會核准資本支出200億美元 擴產", source="乙報"), it(D, "台積電：董事會核准資本支出200億美元", "官方", "mops", "證交所重大訊息"), it(D, "台積電董事會核准資本支出 200 億美元", source="甲報"),
             it(D, "聽說某大廠明天要被併購", "社群", source="PTT"), it(D, "網友熱議台積電核准資本支出擴產", "社群", source="Dcard"),
             it(D, "NVDA 申報 8-K：高階主管異動", "官方", "sec", "SEC"), it(D, "AAPL 申報 8-K：高階主管異動", "官方", "sec", "SEC")]
    m = D.merge(items)
    top = next(x for x in m if x["src"] == "mops")
    assert {a["source"] for a in top["also"]} >= {"甲報", "乙報"} and not any(x["source"] in ("甲報", "乙報") for x in m)
    assert next(x for x in m if x["source"] == "PTT")["backed"] is False
    assert sum(x["src"] == "sec" for x in m) == 2                                       # 不同公司的申報不能併在一起
    sent = D.pick(m, False)
    assert not any("併購" in x["title"] for x in sent)


def _run(D, monkeypatch, items):
    monkeypatch.setattr(D, "collect", lambda: (items, [{"src": "gnews", "name": "g", "ok": True, "n": len(items), "note": ""}]))
    return D.build({"model": "m"})


def test_points_need_sources_and_no_advice(D, monkeypatch):
    D.reply = {"headline": "聯準會利率不變。", "points": [
        {"text": "聯準會維持利率在 4.25%。", "why": "借錢成本短期不變。", "ids": [1]},
        {"text": "聯準會維持利率在 9.99%。", "why": "", "ids": [1]},                      # 數字對不上
        {"text": "建議你逢低加碼。", "why": "", "ids": [1]},                               # 買賣建議
        {"text": "有人說要併購。", "why": "", "ids": []},                                   # 沒有出處
        {"text": "某事。", "ids": [99]}, "壞掉",
        {"text": "聯準會開完會了。", "why": "適合現在加碼。", "ids": ["1"]}]}
    r = _run(D, monkeypatch, [it(D, "聯準會維持利率在 4.25% 不變"), it(D, "聽說下個月有大事發生喔", "社群", source="PTT")])
    assert [p["text"] for p in r["ai"]["points"]] == ["聯準會維持利率在 4.25%。", "聯準會開完會了。"] and r["ai"]["points"][1]["why"] == "" and r["ai"]["dropped"] == 5
    assert "聽說" not in D.asked[0] and "（媒體｜甲報）" in D.asked[0]
    md = next((D.root / "out").rglob("*.md")).read_text()
    assert "〔媒體〕" in md and "加碼" not in md and "聽說" not in md


def test_social_only_point_is_dropped(D):
    s = {**it(D, "台積電擴產", "社群", source="PTT"), "also": [], "key": "k", "backed": True}
    D.reply = {"headline": "x", "points": [{"text": "台積電擴產。", "ids": [1]}]}
    assert D.summarize([s], {"model": "m"})["points"] == []


def test_yesterdays_items_do_not_repeat_and_ai_failure_keeps_list(D, monkeypatch):
    a = it(D, "聯準會維持利率在 4.25% 不變")
    _run(D, monkeypatch, [a])
    f = D._dir() / f"{D._now().date()}.json"
    f.rename(D._dir() / f"{D._now().date() - dt.timedelta(days=1)}.json")
    D.reply = "nope"
    r = _run(D, monkeypatch, [a, it(D, "日本央行宣布升息一碼")])
    assert [x["title"] for x in r["items"]] == ["日本央行宣布升息一碼"] and "格式" in r["ai"]["error"]
    r = _run(D, monkeypatch, [a])
    assert r["items"] == [] and "沒有新的消息" in r["ai"]["headline"]


def test_one_source_down_and_all_down(D, monkeypatch):
    boom = lambda: (_ for _ in ()).throw(RuntimeError("x"))  # noqa: E731
    monkeypatch.setattr(D.edgar, "enabled", lambda: False)
    monkeypatch.setattr(D, "SOURCES", {k: (n, boom, d) for k, (n, _, d) in D.SOURCES.items()})
    with pytest.raises(ValueError, match="連不上"):
        D.build({})
    assert D.days() == [] and D.state["running"] is False
    monkeypatch.setitem(D.SOURCES, "gnews", ("g", lambda: [it(D, "一則新聞標題在這裡"), it(D, "太舊的新聞標題", h=90)], 1.25))
    items, st = D.collect()
    assert len(items) == 1 and sum(s["ok"] for s in st) == 1 and "FT_SEC_USER_AGENT" in next(s for s in st if s["src"] == "sec")["note"]


def test_once_a_day(D):
    at = lambda h, m: dt.datetime.now().astimezone().replace(hour=h, minute=m)  # noqa: E731
    assert not D.due("", at(18, 29)) and D.due("", at(18, 30)) and D.due("7:05", at(8, 0)) and not D.due("99:99", at(8, 0))
    (D._dir() / f"{D._now().date()}.json").write_text("{}")
    assert not D.due("", at(23, 0))
    with pytest.raises(ValueError):
        D.read("../../x")
