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


def test_every_term_has_a_valid_figure():
    F = json.loads((ROOT / "terminal/static/termfigs.json").read_text())
    js = (ROOT / "terminal/static/termfig.js").read_text()
    kinds = set(re.findall(r"^  (\w+)\(s\) \{", js, re.M))
    plays = set(re.findall(r"^  (\w+): \{ sl:", js, re.M))
    assert set(F) == {t["t"] for t in D["terms"]} and len(kinds) == 11 and len(plays) >= 15
    for t, f in F.items():
        assert f["k"] in kinds and f.get("p", "clt") in plays, t
        assert 2 <= len(f["s"]) <= 3 and all(4 <= len(s) <= 60 for s in f["s"]), t
        assert max(f.get("at", [0])) <= len(f["s"]) - 1, t
    assert plays == {f["p"] for f in F.values() if "p" in f}
    assert not re.search("期权|信息|視頻|質量", json.dumps(F, ensure_ascii=False))
