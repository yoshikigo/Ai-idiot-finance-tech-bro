#!/usr/bin/env python3
"""Hermes cron（--no-agent）：一天一次向 FT 金融終端拿提醒。有文字就印出來（Hermes 會傳到手機），沒事不印（不會傳）。"""
import os
import sys
import urllib.request

URL = os.environ.get("FT_URL", "http://127.0.0.1:8130").rstrip("/") + "/api/agent/alerts/pull"
try:
    req = urllib.request.Request(URL, data=b"", method="POST", headers={"X-FT": "1"})
    with urllib.request.urlopen(req, timeout=100) as r:
        text = r.read().decode("utf-8").strip()
except Exception as e:  # noqa: BLE001
    print(f"FT 金融終端沒有回應，今天沒檢查到提醒（{type(e).__name__}）", file=sys.stderr)
    sys.exit(1)
if text:
    print(text)
