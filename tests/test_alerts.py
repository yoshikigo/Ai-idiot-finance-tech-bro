"""手機提醒：只在狀態改變時傳、一天一則、抓不到不誤報、不碰持股、公開網址拿不到。"""
import importlib
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "common"))
from ft_common import alerts as A, econtemp, market, twmacro, twmarket  # noqa: E402


@pytest.fixture
def W(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    w = {"px": [100.0] * 200, "light": ("2026-10", 36.0), "us": ("2026-10", -.05), "prem": {"0050": .1, "00878": .2}, "down": set()}

    def ck(k):
        if k in w["down"]:
            raise RuntimeError("HTTP 500")
    ms = lambda t: pd.Series([t[1]], index=[pd.Timestamp(t[0] + "-01")])  # noqa: E731
    monkeypatch.setattr(market, "history", lambda s, p: (ck("px"), pd.DataFrame({"Close": w["px"]}, index=pd.bdate_range(end="2026-12-25", periods=len(w["px"]))))[1])
    monkeypatch.setattr(twmacro, "raw", lambda s: (ck("light"), ms(w["light"]))[1])
    monkeypatch.setattr(econtemp, "_score", lambda m: (ck("us"), ms(w["us"]))[1])
    monkeypatch.setattr(twmarket, "zh_name", lambda s: None)
    monkeypatch.setattr(twmarket, "etf_table", lambda *a, **k: (ck("prem"), {"rows": [{"code": c, "name": "", "category": "股票型", "premium": v} for c, v in w["prem"].items()]})[1])
    A.configure({}, ["0050.TW"])
    assert "接好了" in A.pull("d0")
    return w


def test_quiet_then_only_on_change(W):
    assert A.pull("d1") == ""
    W["px"] += [89.0]
    t = A.pull("d2")
    assert "跌了 11.0%" in t and "跌破 10%" in t and t.count("📉") == 1 and "不是買賣建議" in t
    assert A.pull("d2") == t                                        # 同一天重拿一樣
    W["px"] += [88.0, 92.0, 89.0]
    assert A.pull("d3") == ""                                       # 在同一關上下不重複
    W["px"] += [79.0]
    assert "跌破 20%" in A.pull("d4")
    W["px"] += [96.0]
    assert A.pull("d5") == ""
    W["px"] += [88.0]
    assert "跌破 10%" in A.pull("d6")                               # 回到高點附近後重新算
    assert [x["day"] for x in A.status()["log"]] == ["d6", "d4", "d2", "d0"]


def test_macro_and_premium(W):
    W["light"] = ("2026-11", 40.0)
    W["us"] = ("2026-11", -.8)
    W["prem"] = {"0050": .1, "00878": 3.0}
    t = A.pull("d1")
    assert "黃紅燈變成紅燈" in t and "進入「衰退警戒」" in t and "00878" in t and "3.0%" in t
    W["prem"]["00878"] = 1.5
    assert A.pull("d2") == ""
    W["prem"]["00878"] = 2.5
    assert A.pull("d3") == ""                                       # 沒縮回 1% 以下，不重複吵
    W["prem"]["00878"] = .5
    A.pull("d4")
    W["prem"]["00878"] = 2.5
    assert "00878" in A.pull("d5")
    W["us"] = ("2026-12", -.6)
    assert "離開「衰退警戒」" in A.pull("d6")


def test_source_down_keeps_state_and_catches_up(W):
    W["px"] += [85.0]
    W["down"] = {"px", "light", "us", "prem"}
    assert A.pull("d1") == "" and all("error" in r for r in A.status()["rows"])
    W["down"] = set()
    assert "跌破 10%" in A.pull("d2")


def test_bad_split_is_not_an_alert(W):
    W["px"] += [25.0]
    assert A.pull("d1") == "" and "不合理" in A.status()["rows"][0]["error"]


def test_module_never_touches_private_data():
    src = (ROOT / "common/ft_common/alerts.py").read_text()
    assert not any(x in src for x in ("holdings", "dca_plans", "trades", "import auth", "ledger", "ollama"))


def test_api(tmp_path, monkeypatch):
    monkeypatch.setenv("FT_DATA", str(tmp_path))
    monkeypatch.setenv("FT_PUBLIC_HOSTS", "fin.example.com")
    monkeypatch.setattr(market, "FAKE", True)
    monkeypatch.setattr(twmarket, "FAKE", True)
    sys.path.insert(0, str(ROOT / "terminal"))
    import auth
    importlib.reload(auth)
    import app as appmod
    importlib.reload(appmod)
    from fastapi.testclient import TestClient
    H = {"X-FT": "1"}
    c, pub = TestClient(appmod.app), TestClient(appmod.app, base_url="https://fin.example.com")
    assert pub.post("/api/agent/alerts/pull", headers=H).status_code == 404 and pub.get("/api/alerts").status_code == 401
    assert c.post("/api/agent/alerts/pull").status_code == 403
    assert c.put("/api/alerts", json={"rules": {"us": False}, "symbols": ["0056", "0050"]}, headers=H).json()["config"]["symbols"] == ["0056.TW", "0050.TW"]
    assert c.put("/api/alerts", json={"symbols": [f"{2330 + i}" for i in range(9)]}, headers=H).status_code == 400
    r = c.post("/api/agent/alerts/pull", headers=H)
    assert r.status_code == 200 and "接好了" in r.text and "美國經濟" not in r.text
    d = c.get("/api/alerts").json()
    assert d["pulled"] and not d["stale"] and len(d["rows"]) == 4
    auth.create_user("alice", "correct-horse-1")
    pub.post("/api/auth/login", json={"username": "alice", "password": "correct-horse-1"}, headers=H)
    assert pub.put("/api/alerts", json={}, headers=H).status_code == 403


def test_hermes_script_prints_only_when_there_is_something():
    box = {"text": ""}

    class S(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def do_POST(self):
            ok = self.path == "/api/agent/alerts/pull" and self.headers.get("X-FT") == "1"
            b = box["text"].encode()
            self.send_response(200 if ok else 404); self.send_header("content-length", str(len(b))); self.end_headers(); self.wfile.write(b)
    s = HTTPServer(("127.0.0.1", 0), S)
    threading.Thread(target=s.serve_forever, daemon=True).start()
    run = lambda url: subprocess.run([sys.executable, ROOT / "hermes/scripts/ft-alerts.py"], capture_output=True, text=True, env={**os.environ, "FT_URL": url, "no_proxy": "127.0.0.1"})  # noqa: E731
    u = f"http://127.0.0.1:{s.server_port}"
    r = run(u)
    assert r.returncode == 0 and r.stdout == ""
    box["text"] = "🔔 測試"
    assert run(u).stdout == "🔔 測試\n"
    s.shutdown()
    s.server_close()
    r = run(u)
    assert r.returncode == 1 and r.stdout == "" and "沒有回應" in r.stderr
