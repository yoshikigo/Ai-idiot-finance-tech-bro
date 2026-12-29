"""網頁外殼：壓縮、逐字回覆不壓縮、經典版面真的拿掉了、程式用到的元素都在。"""
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
ST = ROOT / "terminal" / "static"


def test_no_classic_left():
    js, html = (ST / "app.js").read_text() + (ST / "kchart.js").read_text() + (ST / "keys.js").read_text(), (ST / "index.html").read_text()
    for w in ("S.clean", "otherPane(", "toggleMax(", "setLayout(", 'id="fkeys"', 'id="tape"', "launchpad"):
        assert w not in js and w not in html, w
    made = set(re.findall(r'id: "([\w-]+)"', js)) | set(re.findall(r'id="([\w-]+)"', js + html))
    used = set(re.findall(r'\$\("#([\w-]+)"\)\.', js))                       # 直接拿來用、沒檢查有沒有的
    assert used <= made, used - made


def test_gzip_and_stream(tmp_path):
    code = r"""
import sys; sys.path[:0] = [%r, %r]
import app
from starlette.responses import StreamingResponse
from starlette.testclient import TestClient
@app.app.get('/_s')
def _s(): return StreamingResponse((f'data: {"x" * 900}\n\n' for _ in range(9)), media_type='text/event-stream')
c = TestClient(app.app)
a = c.get('/static/app.js', headers={'accept-encoding': 'gzip'})
assert a.headers['content-encoding'] == 'gzip' and len(a.content) > 400000 and int(a.headers.get('content-length', 0)) < 260000, dict(a.headers)
assert 'content-encoding' not in c.get('/static/app.js', headers={'accept-encoding': 'identity'}).headers
assert c.get('/static/app.js', headers={'accept-encoding': 'gzip', 'if-none-match': a.headers['etag']}).status_code == 304
import re
h = c.get('/'); v = re.search(r'data-v="(\w{12})"', h.text)[1]
assert h.headers['cache-control'] == 'no-store' and h.text.count('?v=' + v) >= 8 and not re.search(r'/static/[^"]+\.(js|css)"', h.text)
assert 'immutable' in c.get('/static/app.js?v=' + v).headers['cache-control'] and c.get('/static/app.js?v=old').headers['cache-control'] == 'no-cache'
assert c.get('/static/nope.js?v=' + v).headers.get('cache-control', 'no-cache') == 'no-cache'
f = app.STATIC / 'zz_test.txt'
try: f.write_text('1'); assert app.web_version() != v
finally: f.unlink()
assert app.web_version() == v
assert 'content-encoding' not in c.get('/_s', headers={'accept-encoding': 'gzip'}).headers
""" % (str(ROOT / "common"), str(ROOT / "terminal"))
    r = subprocess.run([sys.executable, "-c", code], env={**os.environ, "FT_FAKE_DATA": "1", "FT_WORLD": "0", "FT_DATA": str(tmp_path)}, cwd=ROOT / "terminal", capture_output=True, text=True, timeout=120)
    assert r.returncode == 0, r.stderr[-1500:]


def test_keyboard_is_wired():
    html, js, keys = ((ST / f).read_text() for f in ("index.html", "app.js", "keys.js"))
    assert html.index("app.js") < html.index("keys.js") and 'el.dataset.k = ""' in js
    for code in ("ArrowDown", "Tab", "Enter", "Escape", "Backspace", "Semicolon", "Slash", "BracketLeft", "Comma"):
        assert f'"{code}"' in keys or code in keys, code
    assert "e.isComposing" in keys                                     # 注音、拼音選字時不能搶按鍵


def test_ai_page_is_full_width_on_every_tab():
    css = open(os.path.join(os.path.dirname(__file__), "..", "terminal", "static", "app.css"), encoding="utf-8").read()
    full = [ln for ln in css.splitlines() if "side-full" in ln]
    assert full and not any("1040px" in ln for ln in full)
    assert any("#side.dca .side-body" in ln for ln in full)
