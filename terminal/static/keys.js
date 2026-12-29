/* 鍵盤操作：方向鍵選、Tab 換區、Enter 開、; 標字母、/ 搜尋、? 說明。
 *
 * 選到的東西就是瀏覽器的焦點，所以螢幕閱讀器和 Tab 也通用。自己做的可點元素（表格的一列、卡片）由 app.js 的 h() 加上 data-k。
 * 判斷按鍵用 e.code（鍵盤上的位置），中文輸入法開著也能用。
 * 依賴 app.js 的 $、$$、h、S、setPane、goBack、toggleSide、sideCovers。
 */
"use strict";

const KB = { el: null, edit: false, zone: "", idx: 0, label: "", page: "", alt: "", mem: {}, hints: null };
const KB_SEL = 'a[href],button,summary,input,select,textarea,[role="button"],[data-k],tr[data-code],g[data-n]';
const KB_DIR = { ArrowUp: "up", ArrowDown: "down", ArrowLeft: "left", ArrowRight: "right" };
const KB_KEYS = [
  ["↑ ↓ ← →", "選下一個，到底了會換到隔壁那一區"], ["Tab", "換到下一區：左邊選單、分頁、內容、AI。加 Shift 往回；填表單時是下一格"], ["Enter", "打開選到的東西；在輸入框上按，就開始輸入"], [";", "每個能點的地方標上字母，打字母就等於點它"],
  ["/", "搜尋股票、頁面或指令。直接打字也可以"], ["Tab（搜尋框）", "自動補完：選下一個建議，Enter 打開"], ["↑（搜尋框）", "叫出以前打過的指令"], ["[　]", "換上一個、下一個分頁（總覽、走勢、盤中……）"], [",　.", "走勢圖的期間縮短、拉長"],
  ["Space", "往下捲一頁，加 Shift 往上"], ["Home　End", "回到最上面、最下面"], ["Backspace", "回上一頁"], ["Ctrl + B", "開關 AI 助理"], ["Esc", "關掉選單、離開輸入框"], ["?", "顯示這張表"],
];

const kbField = (el) => !!el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
const kbText = (el) => el && (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && !/^(checkbox|radio|range|button|submit|color|date|month|file)$/.test(el.type)));
const kbZone = (el) => { const z = el.closest(".kc-menu,#termPop,#nav,#side,.pane-head,.pane-body"); return !z ? "" : z.id || (z.classList.contains("kc-menu") ? "menu" : z.classList.contains("pane-head") ? "head" : "body"); };
const kbPage = () => { const p = S.panes[0] || {}; return `${p.fn}|${p.sec}`; };
const kbLabel = (el) => el.tagName + ":" + String(el.getAttribute("aria-label") || (el.tagName === "TR" ? (el.cells[0] || el).textContent : el.textContent) || el.name || el.placeholder || "").replace(/[\d.,%+\-−\s✕✓›]+/g, (m) => (el.tagName === "TR" ? m : "")).slice(0, 40);
function kbItems(all) {
  return $$(KB_SEL).filter((el) => {
    if (el.disabled || el.id === "cmd" || el.type === "hidden" || el.closest("[inert],.nav-scrim,#kbHelp") || el.classList.contains("nav-scrim") || (!all && el.classList.contains("term"))) return false;
    if (!el.checkVisibility({ visibilityProperty: true })) return false;
    const r = el.getBoundingClientRect(); return r.width > 1 && r.height > 1 && !!kbZone(el);
  });
}
const kbScroller = (el) => { for (let p = el && el.parentElement; p; p = p.parentElement) if (p.scrollHeight > p.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(p).overflowY)) return p; return null; };
const kbMain = () => { const s = sideCovers() ? $("#sideBody") : $(".pane-body"); if (s && s.scrollHeight > s.clientHeight + 4) return s; return (s && [...s.querySelectorAll("*")].find((e) => e.scrollHeight > e.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(e).overflowY))) || s; };
/* 看得到的範圍：視窗和捲動區塊的交集 */
function kbView(el) {
  let t = 0, b = innerHeight, l = 0, r = innerWidth;
  for (let p = kbScroller(el); p; p = kbScroller(p)) { const q = p.getBoundingClientRect(); t = Math.max(t, q.top); b = Math.min(b, q.bottom); l = Math.max(l, q.left); r = Math.min(r, q.right); }
  return { t, b, l, r };
}
const kbSeen = (el) => { const q = el.getBoundingClientRect(), v = kbView(el); return q.bottom > v.t + 4 && q.top < v.b - 4 && q.right > v.l && q.left < v.r; };

function kbPick(el, quiet) {
  if (!el) return false;
  if (!el.matches("a[href],button,summary,input,select,textarea,[tabindex]")) el.setAttribute("tabindex", "-1");
  KB.el = el; KB.edit = false; KB.zone = kbZone(el); KB.label = kbLabel(el); KB.page = kbPage(); KB.mem[KB.zone] = el;
  const w = el.closest(".kc-wrap"); KB.alt = w ? kbLabel(w.querySelector("button")) : "";
  KB.idx = kbItems().filter((x) => kbZone(x) === KB.zone).indexOf(el);
  el.focus({ preventScroll: true });
  if (!quiet) el.scrollIntoView({ block: "nearest", inline: "nearest" });
  document.body.classList.add("kb");
  return true;
}
/* 目前選到的；頁面自動更新後，原本那個元素不見了，就找同一列（同名字）的新元素 */
function kbCur() {
  const a = document.activeElement;
  if (a && a !== document.body && a.matches(KB_SEL) && kbZone(a)) return a;
  if (KB.el && KB.el.isConnected && KB.el.checkVisibility() && !KB.el.closest("[inert]")) return KB.el;
  return KB.el ? kbFind() : null;
}
function kbFind() {
  const L = kbItems(), z = L.filter((x) => kbZone(x) === KB.zone);
  if (KB.page === kbPage()) return z.find((x) => kbLabel(x) === KB.label) || (KB.alt && L.find((x) => kbLabel(x) === KB.alt)) || z[Math.min(KB.idx, z.length - 1)] || null;
  return L.find((x) => kbZone(x) === "head" && x.classList.contains("on")) || z.find((x) => x.classList.contains("on")) || kbStart(L) || null;   // 換頁了：停在目前的分頁
}
function kbStart(L) {
  const on = (z) => L.filter((x) => kbZone(x) === z && kbSeen(x));
  return on("menu")[0] || (sideCovers() ? on("side")[0] : on("body")[0] || on("head").find((x) => x.classList.contains("on")) || on("nav").find((x) => x.classList.contains("on"))) || L.find(kbSeen);
}
function kbMove(dir) {
  const L = kbItems(), cur = kbCur();
  if (!cur) return kbPick(kbStart(L));
  const zone = kbZone(cur), vert = dir === "up" || dir === "down", sg = dir === "down" || dir === "right" ? 1 : -1, v = kbView(cur);
  let r = cur.getBoundingClientRect();
  if (vert && !kbSeen(cur)) { const y = sg > 0 ? v.t : v.b; r = { left: r.left, right: r.right, top: y, bottom: y }; }       // 已經捲出畫面：從畫面邊緣接著選
  const cx = (r.left + r.right) / 2, cy = (r.top + r.bottom) / 2, same = `${cur.tagName}.${cur.className}`;
  const best = (list, loose) => {
    let win = null, low = Infinity;
    for (const el of list) {
      if (el === cur) continue;
      const q = el.getBoundingClientRect(), x = (q.left + q.right) / 2, y = (q.top + q.bottom) / 2, inside = cur.contains(el) || el.contains(cur);
      const go = vert ? (y - cy) * sg : (x - cx) * sg; if (go < 3 || (vert && inside)) continue;
      const dy = Math.max(0, q.top - r.bottom, r.top - q.bottom), dx = Math.max(0, q.left - r.right, r.left - q.right);
      if (vert ? !dy && Math.min(q.bottom, r.bottom) - Math.max(q.top, r.top) > 0.5 * Math.min(q.height, r.bottom - r.top || q.height) : !inside && dy > (loose ? Infinity : 6)) continue;      // 上下移動不選同一排的；左右移動只選同一排的
      const s = (vert ? dy + dx * 3 + Math.abs(q.left - r.left) * 0.02 : dx + dy * 3 + (inside ? 0 : 0.5)) - (`${el.tagName}.${el.className}` === same ? 6 : 0);
      if (s < low) { low = s; win = el; }
    }
    return win;
  };
  const near = best(L.filter((x) => kbZone(x) === zone));
  if (near) {
    const q = near.getBoundingClientRect(), gap = sg > 0 ? q.top - r.bottom : r.top - q.bottom, sc = kbScroller(cur), H = v.b - v.t;
    if (vert && sc && gap > H * 0.6) { const y = sc.scrollTop; sc.scrollBy({ top: sg * H * 0.5 }); if (sc.scrollTop !== y) return true; }        // 中間是長文章或圖：先捲動，不要一下跳過去
    return kbPick(near);
  }
  if (vert) { const sc = zone === "nav" || zone === "menu" ? null : zone === "head" ? null : kbScroller(cur) || kbMain(); if (sc) { const y = sc.scrollTop; sc.scrollBy({ top: sg * sc.clientHeight * 0.5 }); if (sc.scrollTop !== y) return true; } }
  if (zone === "menu" || zone === "termPop") return true;
  const seen = L.filter((x) => kbZone(x) !== zone && kbSeen(x)), to = (z) => { const m = KB.mem[z], c = seen.filter((x) => kbZone(x) === z); return c.includes(m) ? m : c.find((x) => x.classList.contains("on")) || c[0]; };
  if (dir === "left" && zone !== "nav") return kbPick(zone === "side" && !sideCovers() ? to("body") || to("nav") : to("nav") || best(seen, true));
  if (dir === "right" && zone === "nav") return kbPick((sideCovers() ? to("side") : to("body") || to("head")) || best(seen, true));
  if (dir === "right" && zone !== "side") return kbPick(to("side"));
  if (dir === "up" && zone === "body") return kbPick(to("head"));
  if (dir === "down" && zone === "head") return kbPick(seen.find((x) => kbZone(x) === "body") || to("body"));
  return true;
}
/* Tab：左邊選單 → 分頁 → 內容 → AI，回到上次在那一區選的地方 */
function kbTab(back) {
  const L = kbItems(), cur = kbCur(), Z = ["nav", "head", "body", "side"].filter((z) => L.some((x) => kbZone(x) === z)), k = cur ? Z.indexOf(kbZone(cur)) : -1;
  const z = k < 0 ? (sideCovers() ? "side" : "body") : Z[(k + (back ? -1 : 1) + Z.length) % Z.length], c = L.filter((x) => kbZone(x) === z), m = KB.mem[z];
  return kbPick(c.includes(m) ? m : c.find((x) => x.classList.contains("on") && z !== "body") || c.find(kbSeen) || c[0] || kbStart(L));
}
function kbOpen(el) {
  if (kbText(el)) { KB.el = el; KB.edit = true; el.focus(); if (el.select && el.type !== "number") el.select(); return; }
  if (el.tagName === "SELECT") { KB.el = el; KB.edit = true; el.focus(); try { el.showPicker(); } catch (e) {} return; }
  if (/^(range|date|month|color|file)$/.test(el.type || "")) { KB.edit = true; el.focus(); try { el.showPicker(); } catch (e) {} return; }
  if (typeof el.click === "function") el.click(); else el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  if (el.getAttribute("aria-haspopup")) { const m = el.parentElement.querySelector(".kc-menu:not(.hidden)"); if (m) kbPick(m.querySelector(KB_SEL)); }
}

/* ---------- ; 標字母：畫面上每個能點的地方給一到兩個字母 */
function kbHints() {
  const L = kbItems(true).filter((x) => kbSeen(x) && (!$(".kc-menu:not(.hidden)") || kbZone(x) === "menu")), A = "ASDFGHJKLEWRUIOPQTYCVBNMZX", one = L.length <= A.length;
  if (!L.length) return;
  const box = h("div", { id: "kbHints", "aria-hidden": "true" }), map = new Map();
  L.slice(0, A.length ** 2).forEach((el, i) => { const k = one ? A[i] : A[Math.floor(i / A.length)] + A[i % A.length], r = el.getBoundingClientRect(), v = kbView(el);
    const t = h("kbd", { style: `left:${Math.max(v.l, 0, r.left - (r.width > 90 ? 16 : 10))}px;top:${Math.max(v.t, r.top - (r.width > 90 ? 0 : 11))}px` }, k); box.append(t); map.set(k, [el, t]); });
  document.body.append(box); KB.hints = { map, typed: "", box }; document.body.classList.add("kb");
}
function kbHintsOff() { if (KB.hints) { KB.hints.box.remove(); KB.hints = null; } }
function kbHintKey(e) {
  const H = KB.hints, m = /^Key([A-Z])$/.exec(e.code);
  if (e.code === "Backspace" && H.typed) H.typed = ""; else if (!m) return kbHintsOff(); else H.typed += m[1];
  const hit = H.map.get(H.typed); if (hit) { kbHintsOff(); kbPick(hit[0], true); kbOpen(hit[0]); return; }
  let left = 0; H.map.forEach(([, t], k) => { const ok = k.startsWith(H.typed); t.classList.toggle("off", !ok); left += ok; });
  if (!left) kbHintsOff();
}

function kbHelp() {
  let d = $("#kbHelp");
  if (!d) {
    d = h("dialog", { id: "kbHelp", "aria-label": "鍵盤操作" }, h("h3", {}, "鍵盤操作"), h("p", {}, "整個終端機都可以不用滑鼠。"), h("dl", {}, ...KB_KEYS.flatMap(([k, t]) => [h("dt", {}, ...k.split("　").map((x) => h("kbd", {}, x))), h("dd", {}, t)])),
      h("button", { class: "btn", type: "button", onclick: () => d.close() }, "知道了"));
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    document.body.append(d);
  }
  if (!d.open) d.showModal();
}
const kbStep = (sel, n) => { const L = $$(sel).filter((x) => x.checkVisibility()), k = L.findIndex((x) => x.classList.contains("on")); const t = L[k < 0 ? 0 : Math.max(0, Math.min(L.length - 1, k + n))]; if (t && k !== L.indexOf(t)) t.click(); };

function kbKey(e) {
  if (!$("#main") || e.isComposing || ($("#kbHelp") && $("#kbHelp").open)) return;
  const stop = () => { e.preventDefault(); e.stopPropagation(); };
  if (KB.hints) { if (/^(Shift|Control|Alt|Meta)/.test(e.key)) return; stop(); return kbHintKey(e); }
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.code === "KeyB") { stop(); return toggleSide(); }
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === "KeyK") { stop(); return $("#cmd").focus(); }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const a = document.activeElement, dir = KB_DIR[e.code];
  if (e.code === "Tab" && !(kbField(a) && (a !== KB.el || KB.edit)) && !(a && a.closest && a.closest(".kc-menu,#termPop"))) { stop(); return kbTab(e.shiftKey); }      // 正在填表單時，Tab 照舊是下一格
  if (kbField(a)) {
    if (e.code === "Escape") { if (a.closest(".kc-wrap") && KB.el === a && !KB.edit) return; KB.edit = false; if (a.id === "cmd") a.value = ""; const back = a.id === "cmd" ? KB.el : null; if (a.id !== "cmd") KB.el = a; a.blur(); if (back && back !== a && back.isConnected) kbPick(back, true); return; }
    if (dir && !e.shiftKey && (dir === "up" || dir === "down") && a.id !== "cmd" && a.tagName === "INPUT" && kbText(a) && a.type !== "number" && !a.getAttribute("list")) { stop(); return kbMove(dir); }      // 單行輸入框用不到上下鍵：直接離開
    if (a !== KB.el || KB.edit) return;                                // 正在輸入：按鍵都交給輸入框
    if (dir) { stop(); return kbMove(dir); }                           // 只是選到、還沒開始輸入
    if (e.code === "Enter" && !/^(checkbox|radio)$/.test(a.type)) { stop(); return kbOpen(a); }
    if (e.code === "Enter") { stop(); return a.click(); }
    if (kbText(a) && (/^(Key|Digit|Numpad)/.test(e.code) || e.key === "Process")) { KB.edit = true; return; }      // 打字母、數字就開始輸入；/ ; ? 這些仍是指令
    if (!kbText(a) && e.code === "Space") return;
  }
  if (dir) { if (e.shiftKey) return; stop(); return kbMove(dir); }
  if (e.code === "Enter" || (e.code === "Space" && a !== document.body)) {
    const el = kbCur(); if (!el) return;
    if (el.matches("[data-k],tr[data-code],g[data-n]") || el !== a || el.getAttribute("aria-haspopup")) { stop(); kbOpen(el); }
    return;                                                            // 一般按鈕、連結由瀏覽器自己處理
  }
  if (["Space", "PageDown", "PageUp", "Home", "End"].includes(e.code)) {
    const s = kbMain(); if (!s) return; stop(); const up = e.code === "PageUp" || (e.code === "Space" && e.shiftKey);
    return s.scrollTo({ top: e.code === "Home" ? 0 : e.code === "End" ? s.scrollHeight : s.scrollTop + (up ? -1 : 1) * s.clientHeight * 0.85 });
  }
  if (e.code === "Slash" && e.shiftKey) { stop(); return kbHelp(); }
  if (e.code === "Slash") { stop(); if (!$("#cmd").checkVisibility()) document.body.classList.add("nav-open"); return $("#cmd").focus(); }
  if (e.code === "Semicolon") { stop(); return kbHints(); }
  if (e.code === "BracketLeft" || e.code === "BracketRight") { stop(); return kbStep(sideCovers() ? ".side-strip button" : ".pane-fns button", e.code === "BracketLeft" ? -1 : 1); }
  if (e.code === "Comma" || e.code === "Period") { stop(); return kbStep(".gp-per button", e.code === "Comma" ? -1 : 1); }
  if (e.code === "Backspace") { stop(); return sideCovers() ? toggleSide(false) : goBack(); }
  if (e.code === "Escape") { if (a && a.closest && a.closest(".kc-wrap")) { setTimeout(() => { const b = document.activeElement; if (b && b.matches(KB_SEL)) kbPick(b, true); }); return; } if (sideCovers()) { stop(); toggleSide(false); } else { a && a.blur && a.blur(); KB.el = null; document.body.classList.remove("kb"); } return; }
  if (e.key.length === 1 && /^(Key|Digit|Numpad)/.test(e.code) || e.key === "Process") $("#cmd").focus();      // 直接打字就是搜尋
}

document.addEventListener("keydown", kbKey, true);
document.addEventListener("pointerdown", () => { kbHintsOff(); document.body.classList.remove("kb"); }, true);
document.addEventListener("focusin", (e) => { if (e.target !== KB.el && e.target.id !== "cmd" && e.target.matches && e.target.matches(KB_SEL) && kbZone(e.target)) { KB.el = e.target; KB.edit = kbField(e.target); KB.zone = kbZone(e.target); KB.label = kbLabel(e.target); KB.page = kbPage(); } });
document.addEventListener("scroll", kbHintsOff, true);
/* 報價每 15 秒會重畫整張表：把焦點放回同一列，不然選到一半會跳掉 */
let kbT = 0;
new MutationObserver(() => { clearTimeout(kbT); kbT = setTimeout(() => {
  if (!document.body.classList.contains("kb") || !KB.el || KB.el.isConnected || document.activeElement !== document.body) return;
  const el = kbFind(); if (el) { const pg = KB.page; kbPick(el, pg === kbPage()); }
}, 120); }).observe(document.getElementById("app"), { childList: true, subtree: true });
