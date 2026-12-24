"""地端模型的簡體中文 → 繁體（台灣）。

提示詞已經要求繁體，但小模型（尤其 Qwen）寫長文還是會滑回簡體，所以在輸出口再轉一次。
只動「出現簡體專用字」的那一行：原本就是繁體的行、英文、日文（有假名）都原樣保留，避免越改越錯。
字詞對照用 OpenCC 的 s2tw（opencc-python-reimplemented，Apache-2.0）；沒裝時原樣返回，不影響分析。
"""
from __future__ import annotations

import logging
import re
import threading
from functools import lru_cache
from pathlib import Path

_lock = threading.Lock()
_KANA = re.compile(r"[\u3041-\u3096\u30a1-\u30fa]")
# OpenCC 只換字，用詞另外補；只列財經文章常見、而且不會誤傷的
WORDS = {"臺": "台", "信息": "資訊", "網絡": "網路", "視頻": "影片", "軟件": "軟體", "硬件": "硬體", "默認": "預設", "服務器": "伺服器", "芯片": "晶片",
         "人工智能": "人工智慧", "互聯網": "網際網路", "智能手機": "智慧型手機", "通脹": "通膨", "美聯儲": "聯準會", "英偉達": "輝達", "特朗普": "川普"}
_WORDS = re.compile("|".join(sorted(WORDS, key=len, reverse=True)))
_WEEK = re.compile(r"(?<=[\d一二兩三四五六七八九十幾每上下本單這前後])(\s?)周(?![邊圍轉年])")
_LOTS = re.compile(r"(?<=[\d一二兩三四五六七八九十幾這那每])(\s?)[隻只](?=(?:股票|股|個股|ETF|基金))")


def _common_in_taiwan(c: str) -> bool:
    """Big5 常用字集（A440–C67E）裡的字，例如 群、峰、秘：台灣也這樣寫，不能當成簡體的證據。"""
    try:
        b = c.encode("big5")
    except UnicodeEncodeError:
        return False
    return len(b) == 2 and 0xA440 <= int.from_bytes(b, "big") <= 0xC67E


@lru_cache(maxsize=1)
def _tools():
    """(轉換函式, 簡體專用字)。"""
    try:
        import opencc
        conv = opencc.OpenCC("s2tw")
        d = Path(opencc.__file__).parent / "dictionary"
        pairs = lambda f: [ln.split("\t") for ln in (d / f).read_text("utf-8").splitlines() if "\t" in ln]  # noqa: E731
        trad = {p[0] for p in pairs("TSCharacters.txt")}
        # 轉換後不包含自己、本身也不是繁體字的，才算「簡體專用」：后、里、只、台、干 這種兩邊都用的不算
        only = {k for k, v in pairs("STCharacters.txt") if len(k) == 1 and k not in v.split() and k not in trad}
        conv.convert("测试")
        return conv.convert, re.compile("[" + "".join(sorted(c for c in only if not _common_in_taiwan(c))) + "]")
    except Exception as e:  # noqa: BLE001
        logging.getLogger("ft.zhtw").warning("簡轉繁停用：%s", e)
        return None, None


def tw(text: str) -> str:
    if not isinstance(text, str) or text.isascii():
        return text
    conv, only = _tools()
    if not only or not only.search(text):
        return text

    def line(s: str) -> str:
        if not only.search(s) or _KANA.search(s):
            return s
        with _lock:
            t = conv(s)
        t = _WORDS.sub(lambda m: WORDS[m[0]], t)
        return _LOTS.sub(r"\1檔", _WEEK.sub(r"\1週", t))
    return "\n".join(line(s) for s in text.split("\n"))


def walk(o):
    """整份結果（dict／list）裡的文字；key 不動。"""
    if isinstance(o, str):
        return tw(o)
    if isinstance(o, dict):
        return {k: walk(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [walk(v) for v in o]
    return o


class Stream:
    """逐字串流：累積到一個完整的句子再轉，詞才不會被切斷。"""
    _END = re.compile(r"[。！？；，、：\n]")

    def __init__(self):
        self.buf = self.line = ""

    def feed(self, s: str) -> str:
        self.buf += s
        at = [m.end() for m in self._END.finditer(self.buf)]
        if at:
            i = at[-1]
        elif len(self.buf) > 80 or self.buf.isascii():            # 英文、很長沒有標點：不要卡住畫面
            i = len(self.buf)
        else:
            return ""
        out, self.buf = self.buf[:i], self.buf[i:]
        return tw(out)

    def flush(self) -> str:
        out, self.buf = self.buf, ""
        return tw(out)
