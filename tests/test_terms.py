"""名詞小字典：每個詞都寫完整、不重複，測驗答案對得到名詞，「在終端看」的指令真的存在。"""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
D = json.loads((ROOT / "terminal/static/terms.json").read_text())
JS = (ROOT / "terminal/static/app.js").read_text()


def test_terms_are_complete_and_unique():
    words = [w.upper() for t in D["terms"] for w in [t["t"], *t["a"]]]
    assert len(words) == len(set(words)) and len(D["terms"]) >= 80
    for t in D["terms"]:
        assert all(t[k].strip() for k in ("t", "c", "d", "e", "m")) and len(t["d"]) <= 70, t["t"]
        if t.get("go"):
            assert f'"{t["go"].split()[0]}":' in JS or f'"{t["go"].split()[0]}"' in JS, t["go"]


def test_quiz():
    names = {t["t"] for t in D["terms"]}
    assert len(D["quiz"]) >= 20 and len({q["q"] for q in D["quiz"]}) == len(D["quiz"])
    for q in D["quiz"]:
        assert q["t"] in names and len(set(q["o"])) == 4 and q["why"]


def test_no_mainland_terms():
    s = json.dumps(D, ensure_ascii=False)
    assert not re.search("LPR|股民|基民|期权|存款準備金|信息|視頻|質量", s)
