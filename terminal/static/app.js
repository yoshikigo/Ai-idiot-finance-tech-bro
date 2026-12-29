/* FT Terminal — vanilla JS front end. */
"use strict";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const NATIVE_CLICK = new Set(["button", "a", "input", "select", "textarea", "summary", "label", "dialog"]);
const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  // icon-only buttons: their title becomes the accessible name for screen readers
  if (attrs && attrs.onclick && !NATIVE_CLICK.has(tag)) { el.dataset.k = ""; if (!attrs.tabindex) el.tabIndex = -1; }   // 鍵盤的方向鍵也選得到（keys.js）
  if ((tag === "button" || tag === "a") && attrs && attrs.title && !attrs["aria-label"]) el.setAttribute("aria-label", attrs.title);
  for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
  return el;
};
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

async function api(path, opts = {}) {
  const o = { ...opts, headers: { "x-ft": "1", ...(opts.headers || {}) } };
  if (o.json !== undefined) { o.body = JSON.stringify(o.json); o.headers["content-type"] = "application/json"; delete o.json; }
  const r = await fetch(path, o);
  const ct = r.headers.get("content-type") || "";
  const data = ct.includes("json") ? await r.json() : await r.text();
  if (!r.ok) throw new Error((data && data.detail) || data || r.statusText);
  return data;
}

/* ------------------------------------------------------------ formatting */
const nf = (x, d = 2) => (x == null || isNaN(x) ? "—" : Number(x).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }));
const pxd = (x) => (x == null ? 2 : Math.abs(x) >= 1000 ? 2 : Math.abs(x) >= 1 ? 2 : 4);
const big = (x) => {
  if (x == null || isNaN(x)) return "—";
  const a = Math.abs(x);
  for (const [d, s] of [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]]) if (a >= d) return (x / d).toFixed(2) + s;
  return nf(x);
};
const pct = (x, d = 2) => (x == null || isNaN(x) ? "—" : (x > 0 ? "+" : "") + Number(x).toFixed(d) + "%");
const ratio = (x) => (x == null ? "—" : (x * 100).toFixed(2) + "%");
const cls = (x) => (x > 0 ? "up" : x < 0 ? "down" : "flat");
const KIND = {};   // symbol -> "ETF" | "股票" (from quotes / resolve)
const NAMES = {};  // symbol -> Chinese / display name
const isTW = (s) => /\.TWO?$/.test(s || "");
const isFund = (s) => (s || "").startsWith("FUND:");
const isETF = (s) => isTW(s) && (KIND[s] === "ETF" || /^00\d{2,4}[A-Z]?\./.test(s));
const sector = (s) => (!s ? "" : isFund(s) ? "基金" : s.startsWith("^") ? "指數" : s.endsWith("=X") ? "外匯" : s.endsWith("=F") ? "商品" : /-USD$/.test(s) ? "加密" : isETF(s) ? "ETF" : "股票");
const showName = (s) => NAMES[s] ? `${s} ${NAMES[s]}` : s;
const timeAgo = (iso) => {
  if (!iso) return "";
  const d = new Date(iso); const m = (Date.now() - d) / 60000;
  if (m < 60) return Math.max(1, Math.round(m)) + "分前";
  if (m < 1440) return Math.round(m / 60) + "小時前";
  return d.toLocaleDateString("zh-TW", { month: "2-digit", day: "2-digit" });
};
const md = (s) => DOMPurify.sanitize(marked.parse(String(s || ""), { breaks: false, gfm: true }));

/* ------------------------------------------------------------ symbols / commands */
const EXCH = { TT: ".TW", TW: ".TW", TWO: ".TWO", US: "", JP: ".T", JT: ".T", HK: ".HK", LN: ".L", GR: ".DE", GY: ".DE", FP: ".PA", KS: ".KS", CN: ".TO", AU: ".AX" };
const PANE_FNS = ["OV", "GP", "GIP", "TIME", "DES", "N", "FA", "ETF", "LAYA", "KIT", "PATTERN"];
const STOCK_FNS = ["GP", "GIP", "DES", "N", "FA", "LAYA", "KIT", "PATTERN", "TIME"];
const ETF_FNS = ["GP", "GIP", "ETF", "N", "LAYA", "KIT", "PATTERN", "TIME"];
const FN_LABEL = { OV: "總覽", GP: "走勢", GIP: "盤中", DES: "概況", N: "新聞", FA: "財報", ETF: "ETF 資料", LAYA: "⚖ 判斷", KIT: "🧰 工具箱", TIME: "⏪ 時光機", PATTERN: "📅 歷史規律" };
const KIT_TABS = [["tech", "技術面"], ["options", "選擇權"], ["research", "評等籌碼"], ["earnings", "財報季"], ["value", "價值檢查"], ["intel", "市場情報"]];
const KIT_WORD = { "技術": "tech", "技術面": "tech", "技術分析": "tech", "選擇權": "options", "期權": "options", "評等": "research", "籌碼": "research", "目標價": "research", "法人": "research", "財報季": "earnings", "EPS": "earnings", "法說": "earnings", "價值": "value", "價值投資": "value", "情報": "intel", "類股輪動": "intel", "市場情報": "intel", "工具箱": "tech" };
const MON_FNS = ["WEI", "TW", "TWETF", "FX", "CMDTY", "CRYPTO", "RATES", "MAG7"];
const MON_TITLE = { UST: "美債比較", DIVERSE: "真的有分散嗎？", CRASH: "大跌有多常見？", BETSIM: "下注模擬器", CHAMP: "去年冠軍，今年呢？", MOMO: "動能輪動測試", TRACK: "策略追蹤", SECTOR: "產業分布", TWFX: "台幣匯率", MACRO: "美國總經（FRED）", TWMACRO: "台灣總經", LEDGER: "AI 預測追蹤", EVENTS: "重大事件", FOCUS: "今日焦點", SC: "供應鏈地圖", HOLD: "我的持股", WEI: "全球指數", TW: "台股焦點", TWETF: "熱門 ETF", FX: "外匯", CMDTY: "商品", CRYPTO: "加密貨幣", RATES: "利率／債券", MAG7: "美股科技", W: "自選清單", HELP: "說明", ETFM: "台股 ETF 總覽", FUNDS: "基金搜尋", WORLD: "世界事件（God's Eye View）", LAB: "策略研究", DATA: "資料庫目錄", COMPOUND: "定期定額複利預測", BREADTH: "市場健康度", TREND: "趨勢選股（Minervini）", DIGEST: "每日摘要", ETFCMP: "ETF 比較", ALERTS: "手機提醒", CAL: "財報與除息行事曆", HOME: "今天", EVOLVE: "策略進化", WHEN: "買賣時機測試", POSSIZE: "部位大小計算機", CHIPS: "籌碼溫度", WEATHER: "市場天氣", TERMS: "名詞小字典" };
const AI_CMDS = { TA: "tradingagents", HF: "hedgefund", QLIB: "qlib", QL: "qlib", RL: "finrl", FINRL: "finrl", FG: "fingpt", FINGPT: "fingpt", TFM: "timesfm", TIMESFM: "timesfm", KR: "kronos", KRONOS: "kronos", LY: "laya", ASK: "ask", SET: "settings", DCA: "dca" };
const ZH_CMD = { "美債": "UST", "美債比較": "UST", "公債": "UST", "美國公債": "UST", "分段": "SEG", "分段分價量": "SEG", "FRVP": "SEG", "KD交叉": "KD", "K值": "KD", "分散": "DIVERSE", "分散檢查": "DIVERSE", "有分散嗎": "DIVERSE", "大跌": "CRASH", "大跌機率": "CRASH", "崩盤": "CRASH", "下注": "BETSIM", "下注模擬": "BETSIM", "下注模擬器": "BETSIM", "去年冠軍": "CHAMP", "冠軍": "CHAMP", "開倉停損": "BOX", "開倉": "BOX", "開倉線": "BOX", "停損線": "BOX", "停損": "BOX", "動能輪動": "MOMO", "動能": "MOMO", "動能測試": "MOMO", "MACD交叉": "WHEN", "選擇權牆": "WALL", "期權牆": "WALL", "OI牆": "WALL", "時機": "WHEN", "買賣時機": "WHEN", "時機測試": "WHEN", "擇時": "WHEN", "均線交叉": "WHEN", "進化": "EVOLVE", "策略進化": "EVOLVE", "今天": "HOME", "首頁": "HOME", "總覽頁": "HOME", "一頁": "HOME", "一頁看完": "HOME", "行事曆": "CAL", "日曆": "CAL", "除息": "CAL", "除息日": "CAL", "財報日": "CAL", "配息日": "CAL", "到價提醒": "ALERTS", "到價": "ALERTS", "分價量": "VP", "價量分布": "VP", "成交分布": "VP", "支撐壓力": "VP", "疊圖": "CMP", "走勢疊圖": "CMP", "疊加": "CMP", "走勢比較": "CMP", "巨鯨": "WHALE", "巨鯨監控": "WHALE", "鯨魚": "WHALE", "大戶": "WHALE", "現貨流入": "SPOT", "現貨流向": "SPOT", "淨流入": "SPOT", "現貨流入流出": "SPOT", "名詞": "TERMS", "字典": "TERMS", "名詞小字典": "TERMS", "測驗": "QUIZ", "市場天氣": "WEATHER", "天氣": "WEATHER", "法人輪動": "FLOW", "資金輪動": "FLOW", "法人買賣": "FLOW", "資金流向": "FLOW", "歷史規律": "PATTERN", "規律": "PATTERN", "事件研究": "PATTERN", "月份規律": "PATTERN", "月份": "PATTERN", "五窮六絕": "PATTERN", "籌碼溫度": "CHIPS", "外資期貨": "CHIPS", "部位大小": "POSSIZE", "部位": "POSSIZE", "倉位": "POSSIZE", "買多少": "POSSIZE", "手機提醒": "ALERTS", "提醒": "ALERTS", "經濟溫度": "MACRO", "美國經濟": "MACRO", "台灣經濟": "TWMACRO", "ETF比較": "ETFCMP", "比較": "ETFCMP", "恐懼貪婪": "CRYPTO", "恐懼與貪婪": "CRYPTO", "資金費率": "CRYPTO", "每日摘要": "DIGEST", "摘要": "DIGEST", "新聞摘要": "DIGEST", "市場健康度": "BREADTH", "健康度": "BREADTH", "市場廣度": "BREADTH", "廣度": "BREADTH", "趨勢選股": "TREND", "MINERVINI": "TREND", "趨勢樣板": "TREND", "複利": "COMPOUND", "複利預測": "COMPOUND", "複利試算": "COMPOUND", "定期定額預測": "COMPOUND", "時光機": "TIME", "回放": "TIME", "回到過去": "TIME", "輪動": "ROT", "產業輪動": "ROT", "輪動圖": "ROT", "追蹤": "TRACK", "策略追蹤": "TRACK", "模擬追蹤": "TRACK", "產業": "SECTOR", "產業分布": "SECTOR", "類股": "SECTOR", "美股產業": "SECTOR", "台股產業": "SECTOR", "台灣總經": "TWMACRO", "台經": "TWMACRO", "國內總經": "TWMACRO", "景氣燈號": "TWMACRO", "燈號": "TWMACRO", "景氣": "TWMACRO", "總經": "MACRO", "經濟": "MACRO", "美國總經": "MACRO", "FRED": "MACRO", "紀錄": "LEDGER", "預測追蹤": "LEDGER", "AI預測追蹤": "LEDGER", "追蹤預測": "LEDGER", "預測回顧": "LEDGER", "分析紀錄": "LEDGER", "歷史紀錄": "LEDGER", "檢討": "LEDGER", "準確度": "LEDGER", "大事": "EVENTS", "重大事件": "EVENTS", "大事記": "EVENTS", "焦點": "FOCUS", "今日焦點": "FOCUS", "每日焦點": "FOCUS", "盤後": "FOCUS", "供應鏈": "SC", "產業鏈": "SC", "產業地圖": "SC", "供應鏈地圖": "SC",
  "持股": "HOLD", "我的持股": "HOLD", "庫存": "HOLD", "登入": "HOLD", "走勢": "GP", "K線": "GP", "線圖": "GP", "盤中": "GIP", "概況": "DES", "資料": "DES", "新聞": "N", "財報": "FA",
  "自選": "W", "台股": "TW", "全球": "WEI", "世界": "WORLD", "事件": "WORLD", "上帝視角": "WORLD", "地緣": "WORLD", "指數": "WEI", "美股": "MAG7", "外匯": "FX", "匯率": "TWFX", "台幣": "TWFX", "台幣匯率": "TWFX", "換匯": "TWFX", "商品": "CMDTY", "原物料": "CMDTY",
  "利率": "RATES", "加密": "CRYPTO", "說明": "HELP", "幫助": "HELP", "研究": "LAB", "策略": "LAB", "回測": "LAB", "選股": "LAB", "策略研究": "LAB", "資料庫": "DATA", "目錄": "DATA", "基金": "FUND", "熱門ETF": "TWETF", "ETF排行": "ETF",
  "分析": "TA", "多代理": "TA", "大師": "HF", "量化": "QLIB", "強化學習": "RL", "預測": "FG", "情緒": "FG", "趨勢": "TFM", "趨勢預測": "TFM", "K線預測": "KR", "k線預測": "KR", "Kronos": "KR", "判斷": "LAYA", "買賣": "LAYA", "多空": "LAYA", "LAYA": "LAYA", "問": "ASK", "設定": "SET", "定期定額": "DCA", "定額": "DCA" };
const alias = (w) => ZH_CMD[w] || ZH_CMD[(w || "").toUpperCase()] || (w || "").toUpperCase();

async function resolveSec(text) {
  const t = text.trim();
  if (!t) return null;
  if (isFund(t.toUpperCase())) return t.replace(/^fund:/i, "FUND:");
  try {
    const r = await api(`/api/resolve?q=${encodeURIComponent(t)}`);
    if (r.symbol) { if (r.kind) KIND[r.symbol] = r.kind; if (r.name) NAMES[r.symbol] = r.name; }
    return r.symbol;
  } catch (e) { return normSym(t.split(/\s+/)); }
}

function normSym(tokens) {
  let t = tokens.map((x) => x.toUpperCase());
  t = t.filter((x) => !["EQUITY", "<EQUITY>", "INDEX", "<INDEX>", "CURNCY", "CMDTY", "<GO>"].includes(x));
  if (!t.length) return "";
  let s = t[0];
  if (t[1] && EXCH[t[1]] !== undefined) s += EXCH[t[1]];
  if (/^\d{4,6}$/.test(s)) s += ".TW";
  return s;
}

/* ------------------------------------------------------------ state */
const S = {
  settings: null,
  panes: [],
  focus: 0,
  engines: [],
  sideTab: "tradingagents",
  jobs: {},       // engine -> [brief]
  selJob: {},     // engine -> id
  es: null,       // EventSource for selected job
  ask: [],
  charts: new Map(),
  lastPx: {},
  hist: [],       // 上一頁
};
try { localStorage.removeItem("ft.layout"); localStorage.removeItem("ft.panes"); localStorage.removeItem("ft.sideTab"); } catch (e) {}   // 以前經典版面留下的
const DEF_FN = () => "OV";

/* ------------------------------------------------------------ boot */
async function boot() {
  try {  // public URL (Cloudflare): nothing loads until you log in
    const me = await api("/api/auth/me");
    S.public = !!me.public;
    if (me.public && !me.user) { gateLogin(); return; }
  } catch (e) {}
  try { S.settings = await api("/api/settings"); } catch (e) { S.settings = { watchlist: [] }; }
  let c0 = null;
  try { c0 = JSON.parse(localStorage.getItem("ft.pane0c") || "null"); } catch (e) {}
  S.panes = [{ range: "1y", ...(c0 || { fn: "HOME", sec: "" }) }];      // 一次只看一頁
  try {   // 每天第一次打開先看「今天」這一頁，之後照常回到上次看的地方
    const t = twDay(Date.now());
    if (localStorage.getItem("ft.homeDay") !== t) { localStorage.setItem("ft.homeDay", t); if (!location.hash) S.panes[0] = { ...S.panes[0], fn: "HOME" }; }
  } catch (e) {}
  try { S.ask = JSON.parse(localStorage.getItem("ft.ask") || "[]").filter((m) => m && m.role && !(m.pending && !m.content)).map((m) => { delete m.pending; return m; }); } catch (e) { S.ask = []; }
  applyColors();
  await Promise.all([loadUser(), loadSC()]);
  // 每次打開都從「對話」開始（只在同一個分頁記住上次選的工具），讓右欄跟著目前的標的
  try { S.sideTab = sessionStorage.getItem("ft.sideTabC") || "ask"; } catch (e) {}
  try { const w = localStorage.getItem("ft.sideW"); if (w) document.documentElement.style.setProperty("--side-w", w); } catch (e) {}
  try {
    const sc = localStorage.getItem("ft.sideClosed");
    // 沒選過時：寬度不到 1600 先收起 AI 欄，把空間留給主內容
    if (sc === "1" || (sc === null && window.innerWidth < 1600)) $("#main").classList.add("side-closed");
  } catch (e) {}
  try { S.sideFull = localStorage.getItem("ft.sideFull") !== "0"; } catch (e) { S.sideFull = true; }
  document.body.classList.toggle("side-full", S.sideFull);
  if (S.sideFull || window.matchMedia("(max-width: 820px)").matches) $("#main").classList.add("side-closed");
  buildNav();
  buildPanes();
  setupCmd();
  setupResizer(); setupTerms();
  buildRail();
  // light / dark follows the system: charts draw with colours read at creation, so redraw them
  try { matchMedia("(prefers-color-scheme: light)").addEventListener("change", () => { if (themeMode() === "auto") repaintTheme(); }); } catch (e) {}
  navWatch(); setInterval(navWatch, 30000);
  setInterval(refreshLive, 15000);
  await loadEngines();
  renderSide();
  setInterval(pollJobs, 5000);
  setFocus(0);
  const m = /#job=([a-z]+):([\w-]+)/.exec(location.hash);
  if (m) { openSide(m[1]); setTimeout(() => showJob(m[1], m[2]), 400); }
}

function savePanes() {
  const p = S.panes[0];
  try { localStorage.setItem("ft.pane0c", JSON.stringify({ sec: p.sec, fn: p.fn, q: p.q, net: p.net, node: p.node, hl: p.hl, secMkt: p.secMkt, twmId: p.twmId, fredId: p.fredId, fxSel: p.fxSel, kit: p.kit, trk: p.trk, evo: p.evo, whS: p.whS, whR: p.whR, moS: p.moS, moN: p.moN, dvS: p.dvS, chS: p.chS, crS: p.crS, crN: p.crN })); } catch (e) {}
}

/* ------------------------------------------------------------ command line */
function setupCmd() {
  const inp = $("#cmd"), sug = $("#suggest");
  let timer, items = [], active = -1, seq = 0, back = -1;
  const hist = () => { try { return JSON.parse(localStorage.getItem("ft.cmdHist") || "[]"); } catch (e) { return []; } };
  const keep = (v) => { try { localStorage.setItem("ft.cmdHist", JSON.stringify([v, ...hist().filter((x) => x !== v)].slice(0, 30))); } catch (e) {} };
  const hideSug = () => { seq++; clearTimeout(timer); sug.classList.add("hidden"); items = []; active = -1; inp.setAttribute("aria-expanded", "false"); inp.removeAttribute("aria-activedescendant"); };
  $("#cmdform").addEventListener("submit", (e) => {
    e.preventDefault(); back = -1;
    if (active >= 0 && items[active]) { pick(items[active]); return; }
    const v = inp.value.trim(); if (!v) return;
    keep(v); run(v); inp.value = ""; hideSug(); inp.blur();
  });
  const pick = (it) => {
    if (it.page) { it.page === "DCA" ? openSide("dca") : run(it.page); }
    else {
      const sym = it.symbol, fn = S.panes[S.focus].fn;
      if (it.type === "ETF") KIND[sym] = "ETF";
      if (it.name) NAMES[sym] = it.name;
      if (isFund(sym)) setPane(S.focus, { sec: sym, fn: "FUNDD" });
      else run(`${sym} ${STOCK_FNS.includes(fn) || fn === "OV" ? fn : DEF_FN()}`);
    }
    inp.value = ""; hideSug(); inp.blur();
  };
  const show = (list) => {
    items = list; active = -1; sug.innerHTML = "";
    items.forEach((it, i) => sug.append(h("div", { role: "option", id: `sug${i}`, "aria-selected": "false", onmousedown: (e) => { e.preventDefault(); pick(it); } },
      ...(it.page ? [h("span", {}, it.name), h("span", { class: "s-ex" }, "頁面")] : [h("span", { class: "s-sym" }, it.symbol), h("span", {}, it.name || ""), h("span", { class: "s-ex" }, `${it.type || ""} ${it.exchange || ""}`)]))));
    sug.classList.toggle("hidden", !items.length); inp.setAttribute("aria-expanded", String(!!items.length));
  };
  // 頁面名稱：打「籌碼」「輪動」就能直接選那一頁
  const pages = (v) => NAV.flatMap(([, l]) => l).filter(([k, l]) => l.toUpperCase().includes(v) || (v.length > 1 && k.startsWith(v))).slice(0, 4).map(([page, name]) => ({ page, name }));
  inp.addEventListener("input", () => {
    hideSug(); back = -1;
    const v = inp.value.trim(), first = v.split(/\s+/)[0].toUpperCase(), cjk = /[\u4e00-\u9fff]/.test(v), my = seq;
    if (!v || v.includes(" ")) return;
    const pg = pages(first); if (pg.length) show(pg);
    if ((!cjk && v.length < 2) || AI_CMDS[alias(first)] || MON_FNS.includes(alias(first)) || ZH_CMD[first] || /^\d{1,3}$/.test(v)) return;
    timer = setTimeout(async () => {
      try {
        const got = (await api(`/api/search?q=${encodeURIComponent(v)}`)).filter((x) => x.symbol).slice(0, 8);
        if (my !== seq || document.activeElement !== inp) return;
        const was = active, sel = items[was]; show([...got, ...pg]);
        if (sel) go(items.findIndex((x) => x.page === sel.page && x.symbol === sel.symbol));
      } catch (e) {}
    }, 250);
  });
  const go = (n) => { active = n; [...sug.children].forEach((d, i) => { d.classList.toggle("active", i === n); d.setAttribute("aria-selected", String(i === n)); }); if (n >= 0) { inp.setAttribute("aria-activedescendant", `sug${n}`); sug.children[n].scrollIntoView({ block: "nearest" }); } };
  inp.addEventListener("keydown", (e) => {
    const tab = e.key === "Tab"; if (e.key !== "ArrowDown" && e.key !== "ArrowUp" && !tab) return;
    if (tab && !items.length && !inp.value) { e.preventDefault(); inp.blur(); return kbTab(e.shiftKey); }
    const d = e.key === "ArrowDown" || (tab && !e.shiftKey) ? 1 : -1; e.preventDefault();
    if (tab && !items.length) return;
    if (items.length) return go(active < 0 ? (d > 0 ? 0 : items.length - 1) : (active + d + items.length) % items.length);
    const H = hist();                                                  // 沒有建議時：上下鍵翻以前打過的指令，和終端機一樣
    if (inp.value && back < 0) return;
    back = Math.max(-1, Math.min(H.length - 1, back - d)); inp.value = back < 0 ? "" : H[back];
  });
  inp.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== inp) hideSug(); }, 150));
}

async function run(raw) {
  let t = raw.trim().split(/\s+/).filter(Boolean);
  if (!t.length) return;
  const target = 0;
  if (/^etf$/i.test(t[0]) && t[1] === "比較") t = ["ETFCMP", ...t.slice(2)];   // 「ETF 比較 0050 006208」中間有空格也可以
  if (["TERMS", "QUIZ"].includes(alias(t[0]))) return setPane(target, { fn: "TERMS", tmQ: t.slice(1).join(" "), tmQuiz: alias(t[0]) === "QUIZ" });   // 「名詞 籌碼」不能被工具箱搶走
  // 工具箱：「技術 2330」「NVDA 選擇權」「情報」
  const kw = KIT_WORD[t[0]] || KIT_WORD[t[0].toUpperCase()] || (t.length > 1 && (KIT_WORD[t[t.length - 1]] || KIT_WORD[t[t.length - 1].toUpperCase()]));
  if (kw) {
    if (kw === "intel") return setPane(target, { fn: "KIT", kit: "intel", sec: S.panes[target].sec || "2330.TW" });
    const words = KIT_WORD[t[0]] || KIT_WORD[t[0].toUpperCase()] ? t.slice(1) : t.slice(0, -1);
    const sec = words.length ? await resolveSec(words.join(" ")) : (S.panes[target].sec || "2330.TW");
    if (!sec) { flash(`找不到「${words.join(" ")}」`); return; }
    return setPane(target, { fn: "KIT", kit: kw, sec });
  }
  const head = alias(t[0]);
  const tail = t.slice(1);

  if (head === "CMP" || (t.length > 1 && alias(t[t.length - 1]) === "CMP")) {   // 「疊圖 2330 0050 大盤」：第一個是主角
    const secs = [];
    for (const x of (head === "CMP" ? tail : t.slice(0, -1)).join(" ").split(/[,，、\s]+/).filter(Boolean)) { const s = await resolveSec(x); if (!s || isFund(s)) { flash(`找不到「${x}」`); return; } if (!secs.includes(s)) secs.push(s); }
    if (secs.length > CMP_MAX) flash(`最多疊 ${CMP_MAX} 檔，後面的先不放`);
    const sec = secs[0] || S.panes[target].sec || "2330.TW";
    return setPane(target, { fn: "GP", sec, cmp: secs.length > 1 ? secs.slice(1, CMP_MAX).join(",") : cmpDef(sec) });
  }
  if (head === "VP" || (t.length > 1 && alias(t[t.length - 1]) === "VP")) {
    const w = (head === "VP" ? tail : t.slice(0, -1)).join(" ");
    const sec = w ? await resolveSec(w) : S.panes[target].sec || "2330.TW";
    if (!sec || isFund(sec)) { flash(`找不到「${w}」`); return; }
    return setPane(target, { fn: "GP", sec, vp: true, seg: false });
  }
  if (head === "WALL" || (t.length > 1 && alias(t[t.length - 1]) === "WALL")) {
    const w = (head === "WALL" ? tail : t.slice(0, -1)).join(" "), cur = S.panes[target].sec;
    const coin = /^(BTC|比特幣|XBT)$/i.test(w) ? "BTC-USD" : /^(ETH|以太幣|以太坊)$/i.test(w) ? "ETH-USD" : "";
    const sec = coin || (w ? await resolveSec(w) : wallOk(cur) ? cur : "SPY");
    if (!sec || isFund(sec)) { flash(`找不到「${w}」`); return; }
    if (!wallOk(sec)) flash("台股個股和 ETF 沒有這份資料，改看台股大盤");
    return setPane(target, { fn: "GP", sec: wallOk(sec) ? sec : "^TWII", wall: true, vp: false });
  }
  if (head === "KD" || (t.length > 1 && alias(t[t.length - 1]) === "KD")) {
    const w = (head === "KD" ? tail : t.slice(0, -1)).join(" ");
    const sec = w ? await resolveSec(w) : S.panes[target].sec || "2330.TW";
    if (!sec || isFund(sec)) { flash(`找不到「${w}」`); return; }
    const c = kcIndCfg(); if (!c.sub.includes("KDJ")) { c.sub.push("KDJ"); kcSaveIndCfg(c); }
    return setPane(target, { fn: "GP", sec, kd: true });
  }
  if (head === "SEG" || (t.length > 1 && alias(t[t.length - 1]) === "SEG")) {
    const w = (head === "SEG" ? tail : t.slice(0, -1)).join(" ");
    const sec = w ? await resolveSec(w) : S.panes[target].sec || "2330.TW";
    if (!sec || isFund(sec)) { flash(`找不到「${w}」`); return; }
    return setPane(target, { fn: "GP", sec, seg: true, vp: false, wall: false });
  }
  if (head === "BOX" || (t.length > 1 && alias(t[t.length - 1]) === "BOX")) {
    const w = (head === "BOX" ? tail : t.slice(0, -1)).join(" ");
    const sec = w ? await resolveSec(w) : S.panes[target].sec || "2330.TW";
    if (!sec || isFund(sec)) { flash(`找不到「${w}」`); return; }
    return setPane(target, { fn: "GP", sec, box: true });
  }
  if (head === "HELP" || head === "?") return setPane(target, { fn: "HELP" });
  if (head === "W" && !tail.length) return setPane(target, { fn: "W" });
  if (head === "WHALE") return setPane(target, { fn: "CRYPTO", cxV: "whale" });
  if (head === "SPOT") return setPane(target, { fn: "CRYPTO", cxV: "spot", ...(tail.length ? { cxC: tail[0].toUpperCase() } : {}) });
  if (MON_FNS.includes(head) && !tail.length) return setPane(target, { fn: head, ...(head === "CRYPTO" ? { cxV: "" } : {}) });
  if (head === "ETF" && !tail.length) return setPane(target, { fn: "ETFM" });
  if (head === "WORLD") return setPane(target, { fn: "WORLD" });
  if (head === "FOCUS") return setPane(target, { fn: "FOCUS" });
  if (head === "EVENTS" || head === "EV") return setPane(target, { fn: "EVENTS" });
  if (head === "LEDGER" || head === "LOG") return setPane(target, { fn: "LEDGER", lgQ: tail.join(" ") });
  if (head === "TWFX") return setPane(target, { fn: "TWFX", fxSel: tail.join(" ") || S.panes[target].fxSel || "" });
  if (head === "ROT") return setPane(target, { fn: "SECTOR", secView: "rot", secMkt: /台|TW/i.test(t.join(" ")) ? "tw" : /美|US/i.test(t.join(" ")) ? "us" : S.panes[target].secMkt || "us" });
  if (head === "FLOW") return setPane(target, { fn: "SECTOR", secView: "flow", secMkt: "tw" });
  if (head === "SECTOR") {
    const w = t.join(" ");
    const mkt = /台|TW/i.test(w) ? "tw" : /美|US/i.test(w) ? "us" : S.panes[target].secMkt || "us";
    return setPane(target, { fn: "SECTOR", secView: "", secMkt: mkt, secSel: "" });
  }
  if (head === "TWMACRO" || head === "TWM") return setPane(target, { fn: "TWMACRO", twmId: (tail[0] || "").toUpperCase() || S.panes[target].twmId || "" });
  if (head === "MACRO") return setPane(target, { fn: "MACRO", fredId: (tail[0] || "").toUpperCase() || S.panes[target].fredId || "" });
  if (head === "HOLD") return setPane(target, { fn: "HOLD" });
  if (head === "SC") {
    if (!tail.length) return setPane(target, { fn: "SC" });
    const q = tail.join(" ");
    const hit = await api(`/api/sc/find?q=${encodeURIComponent(q)}`).catch(() => ({}));
    if (!hit.node) { flash(`供應鏈地圖裡找不到「${q}」`); return setPane(target, { fn: "SC" }); }
    const cur = S.panes[target];
    const net = cur.fn === "SC" && cur.net && (S.scNets || []).some((n) => n.id === cur.net) && netHas(cur.net, hit.node) ? cur.net : "ai-datacenter";
    return setPane(target, { fn: "SC", net, node: hit.node, hl: hit.symbol || "" });
  }
  if (head === "DATA") return setPane(target, { fn: "DATA" });
  if (head === "DIGEST") return setPane(target, { fn: "DIGEST", dgDay: "" });
  if (head === "ETFCMP") return setPane(target, { fn: "ETFCMP", ecHi: "", ...(tail.length ? { ecS: [...new Set(tail.join(",").toUpperCase().split(/[,，、\s]+/).filter(Boolean))].join(",") } : {}) });
  if (head === "POSSIZE") return setPane(target, { fn: "POSSIZE", ...(tail.length ? { ps: { ...(S.panes[target].ps || {}), sym: tail.join(" ") } } : {}) });
  if (head === "WEATHER") return setPane(target, { fn: "WEATHER", weM: /美|US|SPY/i.test(tail.join(" ")) ? "us" : /加密|幣|BTC/i.test(tail.join(" ")) ? "crypto" : /台|TW|0050/i.test(tail.join(" ")) ? "tw" : S.panes[target].weM || "tw" });
  if (head === "CHIPS") return setPane(target, { fn: "CHIPS", chM: /美|US/i.test(tail.join(" ")) ? "us" : /加密|幣|BTC/i.test(tail.join(" ")) ? "crypto" : /台|TW/i.test(tail.join(" ")) ? "tw" : S.panes[target].chM || "tw" });
  if (head === "ALERTS") return setPane(target, { fn: "ALERTS", alS: tail[0] || "" });
  if (head === "EVOLVE") return setPane(target, { fn: "EVOLVE", evo: /^E\d+$/i.test(tail[0] || "") ? tail[0].toUpperCase() : "" });
  if (head === "BETSIM") return setPane(target, { fn: "BETSIM" });
  if (head === "UST") return setPane(target, { fn: "UST" });
  if (head === "CRASH") {
    const sec = tail.length ? await resolveSec(tail.join(" ")) : "";
    if (tail.length && (!sec || isFund(sec))) { flash(`找不到「${tail.join(" ")}」`); return; }
    return setPane(target, { fn: "CRASH", ...(sec ? { crS: sec } : {}) });
  }
  if (head === "DIVERSE" || head === "CHAMP") {
    const secs = [];
    for (const x of tail.join(" ").split(/[,，、\s]+/).filter(Boolean)) { const q = await resolveSec(x); if (!q || isFund(q)) { flash(`找不到「${x}」`); return; } if (!secs.includes(q)) secs.push(q); }
    return setPane(target, { fn: head, ...(head === "DIVERSE" ? { dvS: secs.join(",") } : secs.length ? { chS: secs.join(",") } : {}) });
  }
  if (head === "MOMO") {
    const secs = [];
    for (const x of tail.join(" ").split(/[,，、\s]+/).filter(Boolean)) { const s = await resolveSec(x); if (!s || isFund(s)) { flash(`找不到「${x}」`); return; } if (!secs.includes(s)) secs.push(s); }
    return setPane(target, { fn: "MOMO", ...(secs.length ? { moS: secs.join(",") } : {}) });
  }
  if (head === "WHEN") {
    const w = tail.join(" "), sec = w ? await resolveSec(w) : (S.panes[target].sec && !isFund(S.panes[target].sec) ? S.panes[target].sec : "0050.TW");
    if (!sec || isFund(sec)) { flash(`找不到「${w}」`); return; }
    return setPane(target, { fn: "WHEN", whS: sec });
  }
  if (head === "HOME") return setPane(target, { fn: "HOME" });
  if (head === "CAL") return setPane(target, { fn: "CAL", calS: tail.join(",") });
  if (head === "BREADTH") return setPane(target, { fn: "BREADTH" });
  if (head === "TREND") return setPane(target, { fn: "TREND", trQ: tail.join(" ") });
  if (head === "COMPOUND") return setPane(target, { fn: "COMPOUND" });
  if (head === "TRACK") return setPane(target, { fn: "TRACK", trk: "" });
  if (head === "LAB") { if (LAB[target]) LAB[target].aiRan = false; return setPane(target, { fn: "LAB", q: tail.join(" ") }); }
  if (head === "FUND") {  // 「基金」alone reopens the last search instead of a blank box
    let q = tail.join(" ");
    if (!q) { try { q = localStorage.getItem("ft.fundQ") || ""; } catch (e) {} }
    return setPane(target, { fn: "FUNDS", q });
  }
  if (AI_CMDS[head] !== undefined && !(PANE_FNS.includes(alias(tail[tail.length - 1] || "")))) {
    const tab = AI_CMDS[head];
    openSide(tab);
    if (tab === "ask") { if (tail.length) askSend(tail.join(" ")); else setTimeout(() => $("#askIn") && $("#askIn").focus(), 50); return; }
    if (tab === "dca") { if (tail.length) dcaPrefill({ symbols: tail.join(" ").replace(/[,，、\s]+/g, ", ").replace(/^, |, $/g, "") }, true); return; }
    if (tail.length) prefillEngine(tab, tail.join(" "));
    return;
  }
  if (PANE_FNS.includes(head) && tail.length) {   // 判斷 2330 / 走勢 台積電
    const sec = await resolveSec(tail.join(" "));
    if (!sec || isFund(sec)) { flash(`找不到「${tail.join(" ")}」`); return; }
    return setPane(target, { sec, fn: fixFn(sec, head) });
  }
  if (PANE_FNS.includes(head) && !tail.length) {
    const sec = S.panes[target].sec || (S.settings.watchlist || [])[0] || "2330.TW";
    return setPane(target, { sec, fn: fixFn(sec, head) });
  }
  // <security> [exchange] [function]   — security can be a Chinese name, a code, a Yahoo symbol or FUND:<id>
  let fn = DEF_FN();
  const last = alias(t[t.length - 1]);
  if (PANE_FNS.includes(last) && t.length > 1) { fn = last; t = t.slice(0, -1); }
  if (isFund(t[0].toUpperCase())) return setPane(target, { sec: t[0].replace(/^fund:/i, "FUND:"), fn: "FUNDD" });
  const sec = await resolveSec(t.join(" "));
  if (!sec) { flash(`找不到「${t.join(" ")}」`); return; }
  if (isFund(sec)) return setPane(target, { sec, fn: "FUNDD" });
  setPane(target, { sec, fn: fixFn(sec, fn) });
}

function fixFn(sec, fn) {
  if (isETF(sec) && (fn === "DES" || fn === "FA")) return "ETF";
  if (!isETF(sec) && fn === "ETF") return "DES";
  return fn;
}

function flash(msg) {                                                // 下方跳出的短訊息；同時念給螢幕閱讀器聽
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(flash.t); flash.t = setTimeout(() => t.classList.remove("show"), 2500 + Math.min(4000, String(msg).length * 60));
}

/* ------------------------------------------------------------ panes */
function buildPanes() {
  const root = $("#panes");
  root.innerHTML = "";
  if (S.rail) root.append(S.rail.el || h("div"));
  S.panes.forEach((p, i) => {
    const el = h("div", { class: "pane", "data-i": i, onmousedown: () => setFocus(i) },
      h("div", { class: "pane-head" },
        h("button", { class: "pane-menu", title: "選單", onclick: () => document.body.classList.toggle("nav-open") }, "☰"),
        h("button", { class: "pane-back", title: "上一頁", onclick: () => goBack() }, "‹"),
        h("span", { class: "pane-sec" }),
        h("span", { class: "pane-name" }),
        themeSwitch(),
        h("button", { class: "pane-ai", title: "AI 助理（Ctrl+B）", onclick: () => toggleSide() }, "AI"),
        h("span", { class: "pane-fns" })),
      h("div", { class: "pane-body" }));
    root.append(el);
    renderPane(i);
  });
}

function setFocus() {
  S.focus = 0;
  $$(".pane").forEach((el) => el.classList.add("focus"));
}

function setPane(i, patch) {
  // 一次只有一頁：都開在這裡，記住剛才看哪裡，按 ‹ 回去
  i = 0;
  const cur = S.panes[0];
  if ((patch.fn && patch.fn !== cur.fn) || (patch.sec && patch.sec !== cur.sec)) {
    S.hist.push({ ...cur });
    if (S.hist.length > 40) S.hist.shift();
  }
  document.body.classList.remove("nav-open");
  $("#suggest").classList.add("hidden");
  if (sideCovers()) toggleSide(false);              // AI 整頁開著時，去別的頁就把它收起來
  Object.assign(S.panes[i], patch);
  savePanes();
  setFocus(i);
  renderPane(i);
}

function paneEl(i) { return $(`.pane[data-i="${i}"]`); }

function renderPane(i) {
  const p = S.panes[i]; const el = paneEl(i); if (!el) return;
  if (S.paneTimers && S.paneTimers[i]) { clearInterval(S.paneTimers[i]); S.paneTimers[i] = null; }
  const body = $(".pane-body", el);
  const old = S.charts.get(i); if (old) { old.ro && old.ro.disconnect(); old.chart.remove(); S.charts.delete(i); }
  body.className = "pane-body"; body.innerHTML = "";
  const usesSec = PANE_FNS.includes(p.fn);
  $(".pane-sec", el).textContent = usesSec ? showName(p.sec) : p.fn === "FUNDD" ? "基金" : (MON_TITLE[p.fn] || p.fn);
  $(".pane-name", el).textContent = usesSec ? fnLabel(p.fn) : "";
  const fns = $(".pane-fns", el); fns.innerHTML = "";
  if (usesSec) {
    const list = isETF(p.sec) ? ETF_FNS : STOCK_FNS;
    for (const f of ["OV", ...list])
      fns.append(h("button", { class: f === p.fn ? "on" : "", title: f, onclick: (e) => { e.stopPropagation(); setPane(i, { fn: f }); } }, plain(FN_LABEL[f])));
    const chains = (S.scIndex || {})[p.sec];
    if (chains && chains.length)
      fns.append(h("button", { title: "所屬供應鏈：" + chains.map((c) => c.name).join("、"), onclick: (e) => { e.stopPropagation(); setPane(i, { fn: "SC", net: "ai-datacenter", node: chains[0].id, hl: p.sec }); } }, plain("⛓ 供應鏈")));
  }
  el.classList.toggle("has-back", S.hist.length > 0); el.classList.toggle("has-tabs", usesSec); navActive();
  const ai = $("#askIn");  // the AI panel follows the page (unless you are typing)
  if (S.sideTab === "ask" && ai && !ai.value && S.askSec !== (usesSec ? p.sec : "")) renderSide();
  const R = { OV: renderOV, TRACK: renderTrack, SECTOR: renderSector, KIT: renderKit, TIME: renderTime, PATTERN: renderPattern, TWFX: renderTWFX, MACRO: renderMacro, TWMACRO: renderTWMacro, LEDGER: renderLedger, EVENTS: renderEvents, FOCUS: renderFocus, SC: renderSC, HOLD: renderHold, GP: renderGP, GIP: renderGP, DES: renderDES, N: renderN, FA: renderFA, ETF: renderETF, W: renderW, HELP: renderHelp,
              ETFM: renderETFMon, FUNDS: renderFundSearch, FUNDD: renderFund, WORLD: renderWorld, LAYA: renderLaya, LAB: renderLab, DATA: renderData, COMPOUND: renderCompound, BREADTH: renderBreadth, TREND: renderTrend, DIGEST: renderDigest, ETFCMP: renderEtfCmp, ALERTS: renderAlerts, CAL: renderCal, HOME: renderHome, EVOLVE: renderEvolve, WHEN: renderWhen, MOMO: renderMomo, DIVERSE: renderDiverse, CRASH: renderCrash, UST: renderUst, BETSIM: renderBetsim, CHAMP: renderChamp, POSSIZE: renderPosSize, CHIPS: renderChips, WEATHER: renderWeather, TERMS: renderTerms };
  if (R[p.fn]) R[p.fn](i, body, p);
  else if (MON_FNS.includes(p.fn)) renderMon(i, body, p);
  else body.innerHTML = `<div class="empty">未知功能 ${esc(p.fn)}</div>`;
  if (usesSec) loadName(i, p.sec);
}

function fnLabel(f) { return { OV: "總覽", GP: "價格走勢", GIP: "盤中走勢", DES: "公司概況", N: "新聞", FA: "財務報表", ETF: "ETF 資料", LAYA: "Laya 交易判斷", KIT: "分析工具箱", TIME: "時光機", PATTERN: "歷史規律" }[f] || f; }

async function loadName(i, sec) {
  try {
    const q = (await api(`/api/quotes?s=${encodeURIComponent(sec)}`))[0];
    const el = paneEl(i); if (!el || S.panes[i].sec !== sec || !PANE_FNS.includes(S.panes[i].fn)) return;
    if (q && q.name) { NAMES[sec] = q.name; $(".pane-sec", el).textContent = showName(sec); }
    if (q && q.kind) KIND[sec] = q.kind;
    if (q && q.last != null && S.panes[i].fn !== "TIME") $(".pane-name", el).innerHTML =
      `<span class="pn-px">${nf(q.last, pxd(q.last))}</span> <span class="${cls(q.pct)}">${q.chg > 0 ? "+" : ""}${nf(q.chg, pxd(q.last))}（${pct(q.pct)}）</span>`;
  } catch (e) {}
}

/* ---------- LAYA 判斷 */
const ACT_ORDER = ["buy", "hold", "wait", "sell", "short"];
const ACT_COLOR = { buy: "var(--up)", hold: "var(--cyan)", wait: "var(--muted)", sell: "var(--amber)", short: "var(--down)" };
const pp = (x, d = 0) => (x == null || isNaN(x) ? "—" : (x * 100).toFixed(d) + "%");

function decisionCard(d, compact) {
  const a = d.action;
  const top = a.probabilities[a.choice];
  const card = h("div", { class: "dec" + (compact ? " compact" : "") });
  card.append(h("div", { class: "dec-head" },
    h("span", { class: "dec-big", style: `color:${ACT_COLOR[a.choice]}` }, `${a.label} ${pp(top)}`),
    h("span", { class: "dec-sub" }, `${d.symbol} ${d.name || ""} · 基準 ${d.as_of} · 未來 ${d.horizon} 個交易日`)));
  const net = d.net || 0;
  card.append(h("div", { class: "dec-net", title: "買進 − 賣出 − 放空" },
    h("span", {}, "多空淨值"),
    h("span", { class: "dec-netbar" }, h("i", { style: `left:${net < 0 ? 50 + net * 50 : 50}%;width:${Math.abs(net) * 50}%;background:${net >= 0 ? "var(--up)" : "var(--down)"}` })),
    h("b", { style: `color:${net >= 0 ? "var(--up)" : "var(--down)"}` }, (net >= 0 ? "+" : "") + pp(net))));
  const rows = h("div", { class: "dec-rows" });
  for (const k of ACT_ORDER) {
    const v = a.probabilities[k] || 0;
    rows.append(h("div", { class: "dec-row" + (k === a.choice ? " top" : "") },
      h("span", { class: "dec-lab" }, a.labels[k]),
      h("span", { class: "dec-bar" }, h("i", { style: `width:${(v * 100).toFixed(1)}%;background:${ACT_COLOR[k]}` })),
      h("span", { class: "dec-pct" }, pp(v, 1))));
  }
  card.append(rows);
  card.append(h("div", { class: "dec-gauges" },
    h("div", {}, h("small", {}, `${d.horizon} 日後收高`), h("b", { style: "color:var(--up)" }, pp(d.p_up))),
    h("div", {}, h("small", {}, `跌逾 ${d.drop_threshold}% 風險`), h("b", { style: "color:var(--down)" }, pp(d.p_drop))),
    h("div", {}, h("small", {}, "模型信心"), h("b", {}, pp(a.answer_confidence)))));
  const o = d.outlook;
  const hist = h("div", { class: "dec-hist" });
  const mx = Math.max(...o.probabilities, 0.01);
  o.probabilities.forEach((v, j) => hist.append(h("div", { class: "dec-col", title: `${o.labels[j]} ${o.bins[j]}：${pp(v, 1)}` },
    h("span", { class: "dec-colv" }, pp(v)),
    h("i", { style: `height:${(v / mx) * 100}%;background:${j < 2 ? "var(--down)" : j > 2 ? "var(--up)" : "var(--muted)"}` }),
    h("small", {}, o.labels[j]), h("small", { class: "muted" }, o.bins[j]))));
  card.append(h("div", { class: "dec-sec" }, `${d.horizon} 個交易日後的位置`), hist);
  if (!compact) return card;
  const f = d.facts || {};
  const used = [].concat(f.timesfm ? [f.timesfm] : [], f.kronos ? [f.kronos] : [], f.agents || [], (f.world || []).map((x) => "🌐 " + x), (f.ft || []).map((x) => "📊 " + x));
  if (used.length) card.append(h("details", { class: "dec-in" }, h("summary", {}, `帶入的訊號（${used.length}）`), h("ul", {}, ...used.map((x) => h("li", {}, x)))));
  card.append(h("div", { class: "dec-warn" }, "Laya 是通用決策模型，未用金融資料訓練；百分比是它對這份狀態的信心，不是統計漲跌機率。用「📝 記錄」累積後，Obsidian「AI 預測回顧」會算它的實際命中率。" + (d.model.includes("假模型") ? "（目前是測試用假模型）" : "")));
  return card;
}

async function renderLaya(i, body, p) {
  const hz = p.lh || 20;
  const bar = h("div", { class: "ranges" });
  [[5, "一週"], [20, "一個月"], [60, "一季"]].forEach(([v, l]) => bar.append(h("button", { class: v === hz ? "on" : "", onclick: () => { S.panes[i].lh = v; renderPane(i); } }, l)));
  const out = h("div", { class: "dec-wrap" }, h("div", { class: "loading" }, "Laya 推論中（第一次要載入模型）"));
  body.append(bar, out);
  let d;
  try { d = await api(`/api/decide?s=${encodeURIComponent(p.sec)}&h=${hz}`); }
  catch (e) {
    out.innerHTML = `<div class="errbox">${esc(e.message)}</div>`;
    if (/下載中|載入中/.test(e.message)) setTimeout(() => { if (S.panes[i].fn === "LAYA" && S.panes[i].sec === p.sec) renderPane(i); }, 15000);
    return;
  }
  if (S.panes[i].fn !== "LAYA" || S.panes[i].sec !== p.sec) return;
  out.innerHTML = "";
  out.append(decisionCard(d, true));
  bar.append(h("span", { class: "grow" }),
    h("button", { title: "建立一筆 Laya 工作：留下紀錄、寫 Obsidian 筆記、之後計算命中率", onclick: async (e) => {
      e.target.disabled = true;
      try { await api("/api/engines/laya/jobs", { method: "POST", json: { params: { ticker: p.sec, horizon: String(hz), date: "today", use_agents: true, use_timesfm: true, use_world: true, use_news: true } } }); e.target.textContent = "📝 已記錄 ✓"; }
      catch (x) { e.target.textContent = "記錄失敗"; }
    } }, "📝 記錄"),
    h("button", { title: "側欄看完整報告與送進模型的狀態", onclick: () => { openSide("laya"); prefillEngine("laya", p.sec, { horizon: String(hz) }); } }, "詳細 ▸"));
}

/* ---------- 策略研究 LAB ＋ 資料庫 DATA（FinLab 式研究流程） */
const LAB = {};          // pane index -> { spec, res, tab, ai, busy, err }
let CATALOG = null;
async function catalog(force) {
  if (!CATALOG || force || Date.now() - CATALOG._at > 60000) { CATALOG = await api("/api/research/catalog"); CATALOG._at = Date.now(); }
  return CATALOG;
}
const fmtp = (v, d = 1) => (v == null ? "—" : (v > 0 ? "+" : "") + Number(v).toFixed(d) + "%");
const fmtn = (v, d = 2) => (v == null ? "—" : Number(v).toFixed(d));
function labState(i) {
  if (!LAB[i]) {
    let spec = null;
    try { spec = JSON.parse(localStorage.getItem("ft.labSpec") || "null"); } catch (e) {}
    LAB[i] = { spec, res: null, tab: "spec", ai: "", busy: "", err: "", expl: "" };
  }
  return LAB[i];
}
function saveSpec(st) { try { localStorage.setItem("ft.labSpec", JSON.stringify(st.spec)); } catch (e) {} }

async function renderLab(i, body, p) {
  const st = labState(i);
  body.classList.add("lab");
  let cat;
  try { cat = await catalog(); } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (!st.spec) st.spec = { ...JSON.parse(JSON.stringify(cat.defaults)), ...cat.presets[0] };
  if (p.q && !st.aiRan) { st.ai = p.q; st.aiRan = true; S.panes[i].q = ""; savePanes(); setTimeout(() => labAI(i), 0); }
  const tabs = h("div", { class: "ranges lab-tabs" });
  const T = [["spec", "① 策略"], ["report", "② 績效報告"], ["valid", "③ 可信度檢查"], ["picks", "④ 選股名單"], ["trades", "⑤ 交易明細"]];
  T.forEach(([k, l]) => tabs.append(h("button", { class: st.tab === k ? "on" : "", disabled: k !== "spec" && !st.res ? true : null,
    onclick: () => { st.tab = k; renderPane(i); } }, l)));
  tabs.append(h("span", { class: "grow" }));
  if (st.busy) tabs.append(h("span", { class: "legend lab-busy" }, st.busy));
  tabs.append(h("button", { title: "在下一格開資料庫目錄", onclick: () => setPane((i + 1) % 4, { fn: "DATA" }) }, "📚 資料庫"));
  const box = h("div", { class: "lab-body" });
  body.append(tabs, box);
  if (st.err) box.append(h("div", { class: "errbox" }, st.err));
  if (st.tab === "spec") labSpec(i, box, st, cat);
  else if (st.tab === "report") labReport(i, box, st);
  else if (st.tab === "valid") labValidate(i, box, st);
  else if (st.tab === "picks") labPicks(i, box, st);
  else labTrades(i, box, st);
}

function labSpec(i, box, st, cat) {
  const s = st.spec;
  // AI
  const ta = h("textarea", { class: "lab-ai", rows: 2, placeholder: "用中文描述你的選股想法，例如：找營收連續三個月成長、本益比低於 20、投信最近在買的股票，每月換股" });
  ta.value = st.ai || "";
  ta.addEventListener("input", () => { st.ai = ta.value; });
  box.append(h("div", { class: "lab-sec" }, "🤖 用中文描述，AI 幫你建立策略（本機 Ollama）"),
    h("div", { class: "lab-airow" }, ta, h("button", { class: "btn", disabled: st.busy ? true : null, onclick: () => labAI(i) }, "建立策略")));
  if (st.expl) box.append(h("div", { class: "lab-expl" }, "AI：" + st.expl));
  // presets
  const pre = h("div", { class: "lab-presets" });
  for (const ps of cat.presets) pre.append(h("button", { class: "lab-preset" + (s.name === ps.name ? " on" : ""), title: ps.description,
    onclick: () => { st.spec = { ...JSON.parse(JSON.stringify(cat.defaults)), ...JSON.parse(JSON.stringify(ps)) }; st.expl = ""; saveSpec(st); renderPane(i); } },
    h("b", {}, ps.name), h("small", {}, ps.description)));
  box.append(h("div", { class: "lab-sec" }, "📦 內建策略（點一下載入，可再修改）"), pre);
  // editor
  const ed = h("div", { class: "lab-editor" });
  const nameIn = h("input", { value: s.name || "", class: "lab-name" });
  nameIn.addEventListener("change", () => { s.name = nameIn.value; saveSpec(st); });
  ed.append(h("div", { class: "lab-sec" }, "✏️ 條件（全部成立才入選；欄位與函數見下方）"), nameIn);
  const conds = h("div", { class: "lab-conds" });
  const condRow = (val, idx) => {
    const inp = h("input", { value: val, class: "lab-expr", spellcheck: "false" });
    const msg = h("span", { class: "lab-chk" });
    const check = async () => {
      s.conditions[idx] = inp.value.trim(); saveSpec(st);
      if (!inp.value.trim()) { msg.textContent = ""; return; }
      try { const r = await api("/api/research/check", { method: "POST", json: { expr: inp.value } });
        msg.textContent = r.ok ? "✓" : "✗ " + r.error; msg.className = "lab-chk " + (r.ok ? "ok" : "bad"); } catch (e) {}
    };
    inp.addEventListener("change", check);
    inp.addEventListener("focus", () => { LAB._focus = inp; });
    return h("div", { class: "lab-cond" }, inp, msg,
      h("button", { title: "刪除", onclick: () => { s.conditions.splice(idx, 1); saveSpec(st); renderPane(i); } }, "✕"));
  };
  (s.conditions || []).forEach((c, k) => conds.append(condRow(c, k)));
  ed.append(conds, h("button", { class: "btn ghost", onclick: () => { s.conditions.push(""); renderPane(i); } }, "＋ 新增條件"));
  const rank = h("input", { value: s.rank || "", class: "lab-expr", spellcheck: "false", placeholder: "排名依據（數值），例：營收年增率" });
  rank.addEventListener("change", () => { s.rank = rank.value.trim(); saveSpec(st); });
  rank.addEventListener("focus", () => { LAB._focus = rank; });
  const sel = (key, opts) => { const el = h("select", {}, ...opts.map(([v, l]) => h("option", { value: v, selected: String(s[key]) === String(v) ? true : null }, l)));
    el.addEventListener("change", () => { s[key] = el.value === "true" ? true : el.value === "false" ? false : el.value; saveSpec(st); }); return el; };
  const num = (key, scale = 1, step = "1") => { const el = h("input", { type: "number", step, value: s[key] == null ? "" : +(s[key] * scale).toFixed(4) });
    el.addEventListener("change", () => { s[key] = el.value === "" ? null : +el.value / scale; saveSpec(st); }); return el; };
  const u = s.universe || (s.universe = {});
  const uSel = h("select", {}, ...[["all", "上市＋上櫃"], ["上市", "只上市"], ["上櫃", "只上櫃"]].map(([v, l]) => h("option", { value: v, selected: (u.market || "all") === v ? true : null }, l)));
  uSel.addEventListener("change", () => { u.market = uSel.value; saveSpec(st); });
  const uMin = h("input", { type: "number", value: u.min_value ?? 20 }); uMin.addEventListener("change", () => { u.min_value = +uMin.value; saveSpec(st); });
  const uFin = h("input", { type: "checkbox", checked: u.exclude_finance ? true : null }); uFin.addEventListener("change", () => { u.exclude_finance = uFin.checked; saveSpec(st); });
  const uDis = h("input", { type: "checkbox", checked: u.exclude_disposal !== false ? true : null }); uDis.addEventListener("change", () => { u.exclude_disposal = uDis.checked; saveSpec(st); });
  const start = h("input", { type: "date", value: s.start || "2016-01-01" }); start.addEventListener("change", () => { s.start = start.value; saveSpec(st); });
  ed.append(h("div", { class: "lab-grid" },
    h("label", { class: "wide" }, "排名", rank),
    h("label", {}, "排序", sel("ascending", [[false, "由大到小"], [true, "由小到大"]])),
    h("label", {}, "持股數", num("top_n")),
    h("label", {}, "換股", sel("rebalance", Object.entries(CATALOG.rebalance)))),
    h("div", { class: "lab-grid" },
    h("label", {}, "停損 %", num("stop_loss", 100)),
    h("label", {}, "停利 %", num("take_profit", 100)),
    h("label", {}, "單檔上限 %", num("max_weight", 100)),
    h("label", { title: "選出的股票各放多少：等權重；反波動率＝波動大的少放；風險平價、HRP 用 skfolio 依過去 120 日的波動與相關性分配" }, "權重",
      sel("weighting", [["equal", "等權重"], ["inverse_vol", "反波動率"], ["risk_parity", "風險平價"], ["hrp", "階層風險平價 HRP"]])),
    h("label", {}, "回測起點", start)),
    h("div", { class: "lab-grid" },
    h("label", {}, "市場", uSel),
    h("label", {}, "20 日均成交 ≥（百萬）", uMin),
    h("label", { class: "chk" }, uFin, "排除金融股"),
    h("label", { class: "chk", title: "處置期間改分盤撮合、可能要預收款券，實際很難照回測價格買到" }, uDis, "排除處置股"),
    h("label", {}, "基準", sel("benchmark", [["0050", "0050 元大台灣50"], ["006208", "006208 富邦台50"], ["0056", "0056 高股息"]]))));
  ed.append(h("div", { class: "run-row" },
    h("button", { class: "btn", disabled: st.busy ? true : null, onclick: () => labRun(i, "backtest") }, "▶ 回測"),
    h("button", { class: "btn ghost", disabled: st.busy ? true : null, onclick: () => labRun(i, "screen") }, "只看今天的選股"),
    h("button", { class: "btn ghost", title: "建一筆工作：留紀錄並寫進 Obsidian finance/", onclick: () => labJob(i) }, "📝 存成工作")));
  box.append(ed);
  // reference
  const ref = h("details", { class: "lab-ref" }, h("summary", {}, `欄位（${CATALOG.fields}）與函數 — 點一下插入到游標所在的輸入框`));
  for (const d of CATALOG.datasets) {
    ref.append(h("div", { class: "lab-refds" }, h("b", {}, d.name), h("small", {}, ` ${d.freq} · ${d.first || "尚無資料"} ～ ${d.last || ""}`)));
    ref.append(h("div", { class: "chips" }, ...d.fields.map((f) => h("button", { class: "chip", title: `${f.desc}（${f.unit}，${f.freq}）`, onclick: () => labInsert(f.name) }, f.name))));
  }
  ref.append(h("div", { class: "lab-refds" }, h("b", {}, "函數")));
  ref.append(h("div", { class: "chips" }, ...CATALOG.functions.map((f) => h("button", { class: "chip fn", title: `${f.desc}　例：${f.example}`, onclick: () => labInsert(f.example) }, f.name))));
  box.append(ref);
}

function labInsert(text) {
  const el = LAB._focus;
  if (!el || !document.body.contains(el)) { flash("先點一下條件或排名輸入框"); return; }
  const a = el.selectionStart ?? el.value.length, b = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, a) + text + el.value.slice(b);
  el.focus(); el.dispatchEvent(new Event("change"));
}

async function labAI(i) {
  const st = labState(i);
  if (!(st.ai || "").trim()) { st.err = "請先輸入選股想法"; renderPane(i); return; }
  st.busy = "AI 建立策略中…（本機模型約 30 秒～2 分鐘）"; st.err = ""; renderPane(i);
  try {
    const r = await api("/api/research/ai", { method: "POST", json: { prompt: st.ai } });
    st.spec = r.spec; st.expl = r.explanation || ""; saveSpec(st);
    st.busy = ""; renderPane(i);
    await labRun(i, "backtest");
  } catch (e) { st.busy = ""; st.err = "AI：" + e.message; renderPane(i); }
}

async function labRun(i, what) {
  const st = labState(i);
  st.spec.conditions = (st.spec.conditions || []).filter((c) => c && c.trim());
  st.busy = what === "screen" ? "選股中…" : "回測中…（第一次要載入資料，約 10–60 秒）"; st.err = ""; renderPane(i);
  try {
    const r = await api(`/api/research/${what}`, { method: "POST", json: { spec: st.spec } });
    if (what === "screen") { st.res = { ...(st.res || {}), picks: r.picks, spec: r.spec, screenOnly: !st.res }; st.tab = "picks"; }
    else { st.res = r; st.tab = "report"; }
  } catch (e) { st.err = e.message; }
  st.busy = ""; renderPane(i);
}

async function labJob(i) {
  const st = labState(i);
  try {
    await api("/api/engines/research/jobs", { method: "POST", json: { params: { mode: "json", spec: JSON.stringify(st.spec), start: st.spec.start } } });
    flash("已建立回測工作，完成後會寫進 Obsidian"); openSide("research");
  } catch (e) { st.err = e.message; renderPane(i); }
}

function metricCard(label, v, sub, good, semantic) {
  // semantic=true: good/bad (green/red regardless of 紅漲綠跌); otherwise up/down market colours
  const c = good == null ? "" : semantic ? (good ? "ok" : "bad") : good ? "up" : "down";
  return h("div", { class: "mcard" }, h("small", {}, label), h("b", { class: c }, v), sub ? h("span", {}, sub) : null);
}

/* 期望值：勝率要和「賺多少、賠多少」一起看 */
function labExpect(e) {
  const a = (v) => nf(Math.abs(v), 1) + "%", ten = Math.round(e.win_rate / 10), few = e.n < 30, luck = e.t != null && Math.abs(e.t) < 2;
  const why = e.value > 0 ? (e.win_rate < 50 ? "錯的次數比較多，但賺的時候賺得夠多，所以整體還是賺。" : e.avg_win < e.avg_loss ? "每次賠的比賺的多，靠的是常常對；連錯幾次會很痛。" : "對的次數多，每次賺的也比賠的多。")
    : (e.win_rate >= 50 ? "雖然常常對，但賠的時候賠太多，整體還是賠。勝率高不等於會賺錢。" : "錯的次數多，賺的又不夠補，整體是賠的。");
  return h("section", { class: "val-mc" }, h("div", { class: "lab-sec" }, "期望值：平均每一筆交易賺還是賠？"),
    h("div", { class: "mcards" }, metricCard("期望值（每筆平均）", fmtp(e.value), "已扣手續費、稅、滑價", e.value > 0),
      metricCard("賺的時候", "+" + a(e.avg_win), `平均，${e.wins} 筆`, null), metricCard("賠的時候", "-" + a(e.avg_loss), `平均，${e.n - e.wins} 筆`, null),
      metricCard("扣成本後的勝率", nf(e.win_rate, 0) + "%", e.need == null ? "" : `至少要 ${nf(e.need, 0)}% 才不會賠`, null)),
    h("p", {}, `平均 10 次大約對 ${ten} 次。賺的時候平均賺 ${a(e.avg_win)}，賠的時候平均賠 ${a(e.avg_loss)}，合起來每一筆平均${e.value > 0 ? "賺" : "賠"} ${a(e.value)}。${why}`),
    e.ex_top == null ? null : h("p", { class: e.value > 0 && e.ex_top <= 0 ? "five-vd" : "muted" }, `拿掉賺最多的 ${e.top} 筆，每筆平均變成 ${fmtp(e.ex_top)}。${e.value > 0 && e.ex_top <= 0 ? "也就是說，全部的獲利都靠這少數幾筆，錯過就沒了。" : ""}`),
    h("p", { class: "muted" }, `${few ? "交易不到 30 筆，太少了，這個數字很不準。" : luck ? "賺賠的起伏很大，這個平均值有可能只是運氣。" : ""}只算已經賣出的交易；同一段時間買的股票常一起漲跌，實際的不確定性比筆數看起來大。過去的期望值不代表以後。`));
}

function labWeather(w) {
  return h("section", { class: "val-mc" }, h("div", { class: "lab-sec" }, "這個策略怕什麼天氣？"), h("p", {}, w.text, " ", h("span", { class: "muted" }, `台股現在是「${w.now_label}」。`)),
    h("div", { class: "hold-scroll" }, h("table", { class: "five-tb we-tb" }, h("thead", {}, h("tr", {}, ...["市場天氣", "占多少日子", "策略每 20 天平均", "0050 同期", "結論"].map((t) => h("th", {}, t)))),
      h("tbody", {}, ...w.rows.map((r) => h("tr", { class: r.key === w.now ? "on" : "" }, h("td", {}, h("i", { class: "we-dot " + r.key }), h("b", {}, r.name)), h("td", {}, Math.round(r.share * 100) + "%"),
        h("td", { class: r.ret == null ? "" : cls(r.ret) }, r.ret == null ? "—" : pct(r.ret, 1)), h("td", {}, r.bench == null ? "—" : pct(r.bench, 1)), h("td", { class: "muted" }, r.note)))))),
    h("p", {}, h("b", {}, "壞天氣就停手呢？"), w.stop_text),
    h("p", { class: "muted" }, "天氣用 0050 判斷，每天的賺賠算在前一天收盤看到的天氣上，沒有偷看。停手的規則是事先定好的（混亂、趨勢往下），不是從結果裡挑出來的。"));
}

function labReport(i, box, st) {
  const r = st.res; if (!r || !r.metrics) { box.append(h("div", { class: "empty" }, "還沒有回測結果")); return; }
  const m = r.metrics, s = r.spec;
  if (st.expl) box.append(h("div", { class: "lab-expl", style: "margin-bottom:6px" }, "AI 轉換說明：" + st.expl));
  box.append(h("div", { class: "lab-title" }, h("b", {}, s.name), h("span", {}, ` ${m.start} ～ ${m.end} · ${CATALOG.rebalance[s.rebalance]} · 前 ${s.top_n} 檔${s.weighting && s.weighting !== "equal" ? ` · ${{ inverse_vol: "反波動率", risk_parity: "風險平價", hrp: "HRP" }[s.weighting]}` : ""} · 基準 ${s.benchmark}${r.ms != null ? ` · ${(r.ms / 1000).toFixed(1)} 秒` : ""}`),
    h("span", { class: "grow" }),
    h("button", { class: "btn ghost", title: "回測好看不代表上線會一樣：檢查是不是運氣、是不是參數調太細", onclick: () => { st.tab = "valid"; renderPane(i); if (!st.val) labValidateRun(i); } }, "可信度檢查"),
    h("button", { class: "btn ghost", title: "AI 一次改一個小地方，用考試決定留不留；每一代都要你同意", onclick: () => evoStart(i, s) }, "🧬 讓它進化"),
    h("button", { class: "btn ghost", title: "從今天開始每天用最新資料算一次這個策略會買賣什麼（不花真錢），和回測預期比較；記錄寫進 Obsidian", onclick: () => trackStart(i, s) }, "📡 開始模擬追蹤")));
  if (r.disposal) box.append(h("div", { class: "hint", style: "margin:2px 0 6px" }, r.disposal));
  box.append(h("div", { class: "mcards" },
    metricCard("年化報酬", fmtp(m.cagr), `基準 ${fmtp(m.bench_cagr)}`, m.cagr > (m.bench_cagr ?? 0)),
    metricCard("最大回撤", fmtp(m.mdd), `基準 ${fmtp(m.bench_mdd)}`, m.mdd > (m.bench_mdd ?? -100)),
    metricCard("夏普比率", fmtn(m.sharpe), `基準 ${fmtn(m.bench_sharpe)}`, m.sharpe > (m.bench_sharpe ?? 0)),
    metricCard("總報酬", fmtp(m.total_return, 0), `基準 ${fmtp(m.bench_total, 0)}`, null),
    metricCard("勝率", m.win_rate == null ? "—" : m.win_rate.toFixed(0) + "%", `${m.trades} 筆 · 平均 ${fmtp(m.avg_trade)}`, null),
    metricCard("Alpha／Beta", fmtp(m.alpha), `Beta ${fmtn(m.beta)}`, null),
    metricCard("年化波動", fmtp(m.vol).replace("+", ""), `Sortino ${fmtn(m.sortino)}`, null),
    metricCard("年週轉", m.turnover == null ? "—" : (m.turnover * 100).toFixed(0) + "%", `平均持有 ${fmtn(m.avg_days, 0)} 天`, null)));
  if (m.expectancy) box.append(labExpect(m.expectancy));
  if (r.weather) box.append(labWeather(r.weather));
  const cbox = h("div", { class: "lab-chart" }), dbox = h("div", { class: "lab-dd" });
  box.append(h("div", { class: "lab-sec" }, "淨值曲線（含成本）", h("span", { class: "lab-leg" }, h("i", { style: "background:var(--amber)" }), "策略 ", h("i", { style: "background:#4ba3ff" }), s.benchmark)), cbox,
    h("div", { class: "lab-sec" }, `回撤（最深 ${fmtp(m.mdd)}：${m.mdd_peak} → ${m.mdd_trough}${m.mdd_recover ? `，${m.mdd_recover} 回到高點` : "，尚未回到高點"}）`), dbox);
  requestAnimationFrame(() => {
    const ch = LightweightCharts.createChart(cbox, { ...chartTheme(), autoSize: true, rightPriceScale: { mode: 1, borderColor: cssVar("--line") } });
    const a = ch.addLineSeries({ color: "#ffa028", lineWidth: 2, priceLineVisible: false, title: "策略" });
    a.setData(r.curve.map((x) => ({ time: x.t, value: x.v })));
    const bpts = r.curve.filter((x) => x.b != null).map((x) => ({ time: x.t, value: x.b }));
    if (bpts.length) { const b = ch.addLineSeries({ color: "#4ba3ff", lineWidth: 1, priceLineVisible: false, title: s.benchmark }); b.setData(bpts); }
    ch.timeScale().fitContent();
    const dc = LightweightCharts.createChart(dbox, { ...chartTheme(), autoSize: true });
    const d = dc.addAreaSeries({ lineColor: "#ff4d4d", topColor: "#ff4d4d22", bottomColor: "#ff4d4d55", lineWidth: 1, priceLineVisible: false });
    d.setData(r.curve.map((x) => ({ time: x.t, value: x.dd })));
    dc.timeScale().fitContent();
    ch.timeScale().subscribeVisibleLogicalRangeChange((rg) => rg && dc.timeScale().setVisibleLogicalRange(rg));
    S.charts.set(i, { chart: { remove: () => { ch.remove(); dc.remove(); } } });
  });
  // yearly
  const yt = h("table", { class: "grid lab-year" });
  const ymax = Math.max(1, ...r.yearly.map((y) => Math.max(Math.abs(y.ret), Math.abs(y.bench || 0))));
  yt.innerHTML = `<thead><tr><th>年度</th><th>策略</th><th></th><th>基準</th><th>超額</th></tr></thead>`;
  const tb = h("tbody");
  for (const y of r.yearly) {
    const w = Math.abs(y.ret) / ymax * 50;
    tb.append(h("tr", {}, h("td", {}, y.year), h("td", { class: cls(y.ret) }, fmtp(y.ret)),
      h("td", { class: "ybar" }, h("i", { style: `left:${y.ret >= 0 ? 50 : 50 - w}%;width:${w}%;background:${y.ret >= 0 ? "var(--up)" : "var(--down)"}` })),
      h("td", { class: cls(y.bench) }, fmtp(y.bench)), h("td", { class: cls(y.ret - (y.bench ?? 0)) }, y.bench == null ? "—" : fmtp(y.ret - y.bench))));
  }
  yt.append(tb);
  // monthly heatmap
  const byY = {};
  for (const x of r.monthly) { const [yy, mm] = x.m.split("-"); (byY[yy] = byY[yy] || {})[+mm] = x.r; }
  const hm = h("table", { class: "grid lab-heat" });
  hm.innerHTML = `<thead><tr><th>年</th>${[...Array(12)].map((_, k) => `<th>${k + 1}</th>`).join("")}</tr></thead>`;
  const hb = h("tbody");
  for (const yy of Object.keys(byY).sort()) {
    hb.append(h("tr", {}, h("td", {}, yy), ...[...Array(12)].map((_, k) => {
      const v = byY[yy][k + 1];
      if (v == null) return h("td", {}, "");
      const a = Math.min(Math.abs(v) / 10, 1);
      return h("td", { style: `background:${v >= 0 ? `rgba(var(--up-rgb),${0.12 + a * 0.6})` : `rgba(var(--down-rgb),${0.12 + a * 0.6})`}`, title: `${yy}-${k + 1}：${fmtp(v)}` }, v.toFixed(1));
    })));
  }
  hm.append(hb);
  box.append(h("div", { class: "lab-two" }, h("div", {}, h("div", { class: "lab-sec" }, "每年報酬"), yt), h("div", {}, h("div", { class: "lab-sec" }, "每月報酬（%）"), hm)));
  const notes = [...(r.warnings || []), ...(r.notes || [])];
  box.append(h("div", { class: "lab-sec" }, "策略內容"), h("pre", { class: "lab-spec" },
    (s.conditions || []).map((c) => "條件  " + c).join("\n") + (s.rank ? `\n排名  ${s.rank}（${s.ascending ? "由小到大" : "由大到小"}）` : "")));
  box.append(h("ul", { class: "lab-notes" }, ...notes.map((n) => h("li", {}, n))));
}

function labPicks(i, box, st) {
  const pk = st.res && st.res.picks;
  if (!pk) { box.append(h("div", { class: "empty" }, "還沒有選股結果")); return; }
  box.append(h("div", { class: "lab-title" }, h("b", {}, `${pk.date} 選股名單`), h("span", {}, ` 符合全部條件 ${pk.n_match} 檔，取前 ${pk.rows.length} 檔。點一下在下一格開走勢圖。`)));
  const keys = pk.rows.length ? Object.keys(pk.rows[0].values || {}) : [];
  const t = h("table", { class: "grid" });
  t.innerHTML = `<thead><tr><th>代號</th><th>名稱</th><th>產業</th><th>收盤</th>${pk.rows.some((r) => r.score != null) ? "<th>排名分數</th>" : ""}${keys.map((k) => `<th>${esc(k)}</th>`).join("")}</tr></thead>`;
  const tb = h("tbody");
  const hasScore = pk.rows.some((r) => r.score != null);
  for (const r of pk.rows) {
    const sym = `${r.code}.${r.market === "上櫃" ? "TWO" : "TW"}`;
    tb.append(h("tr", { class: "clk", onclick: () => setPane((i + 1) % 4, { sec: sym, fn: "GP" }) },
      h("td", { class: "sym" }, r.code), h("td", {}, r.name), h("td", { class: "muted" }, r.industry || ""), h("td", {}, nf(r.close)),
      hasScore ? h("td", {}, fmtn(r.score, 3)) : null, ...keys.map((k) => h("td", {}, r.values[k] == null ? "—" : nf(r.values[k], 2)))));
  }
  t.append(tb);
  box.append(t);
}

function labTrades(i, box, st) {
  const tr = (st.res && st.res.trades) || [];
  box.append(h("div", { class: "lab-title" }, h("b", {}, "交易明細"), h("span", {}, ` 共 ${st.res.n_trades_total} 筆（顯示最近 ${tr.length} 筆）`)));
  const t = h("table", { class: "grid" });
  t.innerHTML = `<thead><tr><th>代號</th><th>名稱</th><th>買進</th><th>賣出</th><th>天數</th><th>報酬</th><th>原因</th></tr></thead>`;
  const tb = h("tbody");
  for (const x of [...tr].reverse()) tb.append(h("tr", {}, h("td", { class: "sym" }, x.code), h("td", {}, x.name), h("td", {}, x.entry), h("td", {}, x.exit),
    h("td", {}, x.days), h("td", { class: cls(x.ret) }, fmtp(x.ret)), h("td", { class: "muted" }, x.reason)));
  t.append(tb);
  box.append(t);
}

async function renderData(i, body, p) {
  body.classList.add("lab");
  body.innerHTML = `<div class="loading">讀取資料庫目錄</div>`;
  let cat;
  try { cat = await catalog(true); } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  body.innerHTML = "";
  const c = cat.collector || {};
  const box = h("div", { class: "lab-body" });
  body.append(box);
  box.append(h("div", { class: "data-hero" },
    h("div", {}, h("b", {}, cat.fields), h("small", {}, "個欄位")),
    h("div", {}, h("b", {}, big(cat.rows)), h("small", {}, "筆資料")),
    h("div", {}, h("b", {}, (cat.datasets.find((d) => d.id === "prices") || {}).first?.slice(0, 4) || "—"), h("small", {}, "起始年")),
    cat.fake ? h("div", {}, h("b", {}, "示範"), h("small", {}, "FT_FAKE_DATA=1：合成資料，不是真實行情"))
      : h("div", {}, h("b", {}, "官方"), h("small", {}, "證交所・櫃買・公開資訊觀測站"))));
  box.append(h("div", { class: "data-coll" },
    h("span", { class: "dot " + (c.running ? (c.paused ? "off" : "busy") : "off") }),
    `背景收集：${c.paused ? "已暫停" : c.task || "—"}${c.prices_task ? `　｜${c.prices_task}` : ""}　已完成 ${c.done || 0} 次　股價更新 ${(c.prices_at || "—").replace("T", " ").slice(0, 16)}`,
    c.last_error ? h("span", { class: "down" }, `　最近錯誤：${c.last_error.slice(0, 120)}`) : null,
    h("span", { class: "grow" }),
    h("button", { onclick: async () => { await api("/api/research/collector", { method: "POST", json: { action: c.paused ? "resume" : "pause" } }); renderPane(i); } }, c.paused ? "▶ 繼續" : "⏸ 暫停"),
    h("button", { title: "重新下載全部股價（還原股價有變動時）", onclick: async () => { await api("/api/research/collector", { method: "POST", json: { action: "prices_full" } }); flash("已開始重新下載股價"); } }, "重抓股價"),
    h("button", { onclick: () => renderPane(i) }, "↻")));
  box.append(h("div", { class: "data-cfg muted" }, `回補設定：月營收／財報從 ${cat.config.start} 起，日資料（估值、法人、融資券）回補 ${cat.config.daily_years} 年；每個來源間隔 2.5–4.5 秒，避免被證交所封鎖。`));
  const grid = h("div", { class: "data-grid" });
  for (const d of cat.datasets) {
    const f = d.fetch || {};
    const ok = Object.entries(f).filter(([k]) => k.endsWith("ok")).reduce((a, [, v]) => a + v.n, 0);
    const err = Object.entries(f).filter(([k]) => k.endsWith("error")).reduce((a, [, v]) => a + v.n, 0);
    grid.append(h("div", { class: "data-card" },
      h("div", { class: "dc-head" }, h("b", {}, d.name), h("span", { class: "chip" }, d.freq)),
      h("div", { class: "dc-src" }, d.source),
      h("div", { class: "dc-cov" }, d.rows ? `${d.first} ～ ${d.last}　${nf(d.codes, 0)} 檔　${nf(d.rows, 0)} 筆` : "尚無資料（背景下載中）"),
      d.id !== "prices" ? h("div", { class: "dc-log" }, `已抓 ${ok} 批`, err ? h("span", { class: "down" }, `　失敗 ${err}（會自動重試）`) : null) : null,
      d.note ? h("div", { class: "dc-note" }, d.note) : null,
      h("div", { class: "chips" }, ...d.fields.map((x) => h("button", { class: "chip", title: `${x.desc}（${x.unit}）`, onclick: () => { S.panes[i].df = x.name; renderPane(i); } }, x.name)))));
  }
  box.append(grid);
  // explorer
  const fld = p.df || "月營收";
  const code = p.dc || "2330";
  const fi = h("select", {}, ...cat.datasets.flatMap((d) => d.fields).map((x) => h("option", { value: x.name, selected: x.name === fld ? true : null }, x.name)));
  const ci = h("input", { value: code, class: "tick", style: "width:90px" });
  const go = () => { S.panes[i].df = fi.value; S.panes[i].dc = ci.value.trim().replace(/\.TWO?$/i, ""); renderPane(i); };
  fi.addEventListener("change", go); ci.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  const ex = h("div", { class: "data-ex" });
  const chartBox = h("div", { class: "lab-dd", style: "height:180px" });
  box.append(h("div", { class: "lab-sec" }, "🔎 欄位瀏覽"), h("div", { class: "ranges" }, fi, ci, h("button", { onclick: go }, "查詢"),
    h("span", { class: "legend" }, `在策略條件裡直接寫：${fld} > …、ma(${fld}, 3)、rank(${fld})`)), chartBox, ex);
  try {
    const sr = await api(`/api/research/series?field=${encodeURIComponent(fld)}&code=${encodeURIComponent(S.panes[i].dc || code)}&n=500`);
    if (!sr.points.length) chartBox.innerHTML = `<div class="empty">${esc(code)} 沒有「${esc(fld)}」資料</div>`;
    else requestAnimationFrame(() => {
      const ch = LightweightCharts.createChart(chartBox, { ...chartTheme(), autoSize: true });
      const ser = sr.freq === "D" ? ch.addLineSeries({ color: "#ffa028", lineWidth: 1, priceLineVisible: false }) : ch.addHistogramSeries({ color: "#ffa028" });
      ser.setData(sr.points.map((x) => ({ time: x.t, value: x.v })));
      ch.timeScale().fitContent();
      S.charts.set(i, { chart: ch });
      const last = sr.points[sr.points.length - 1];
      ex.textContent = `最新 ${last.t}：${nf(last.v, 2)} ${sr.unit}　（${sr.freq === "D" ? "交易日" : sr.freq === "M" ? "以公布期限日期標示的月資料" : "以公布期限日期標示的季資料"}）`;
    });
  } catch (e) { chartBox.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
  if (cat.errors && cat.errors.length) {
    box.append(h("details", { class: "lab-ref" }, h("summary", {}, `最近的抓取錯誤（${cat.errors.length}）`),
      h("ul", { class: "lab-notes" }, ...cat.errors.map((e) => h("li", {}, `${e.ts.slice(5, 16)} ${e.dataset} ${e.market} ${e.key}：${e.error}`)))));
  }
  box.append(h("div", { class: "lab-sec" }, "研究方法"), h("ul", { class: "lab-notes" },
    h("li", {}, "公布日對齊：月營收用次月 10 日、財報用法定期限（5/15、8/14、11/14、3/31）當作「可以用的日期」，回測不會偷看到還沒公布的數字。"),
    h("li", {}, "還原股價：報酬用除權息還原後的價格計算，避免除息缺口被當成下跌。"),
    h("li", {}, "執行時點：條件在換股日收盤後判斷，隔一個交易日開盤成交；含手續費（可設折扣）、證交稅、滑價。"),
    h("li", {}, "限制：股票池只含目前仍上市櫃的公司（已下市的抓不到）→ 存活者偏差，回測會偏樂觀。")));
}

/* ---------- GP / GIP */
const RANGES = { GP: [["1月", "1mo", "1d"], ["3月", "3mo", "1d"], ["6月", "6mo", "1d"], ["今年", "ytd", "1d"], ["1年", "1y", "1d"], ["2年", "2y", "1d"], ["5年", "5y", "1wk"], ["10年", "10y", "1mo"]],
                 GIP: [["1日", "1d", "5m"], ["5日", "5d", "15m"], ["1月", "1mo", "60m"]] };
const cssVar = (n) => getComputedStyle(document.body || document.documentElement).getPropertyValue(n).trim();  // body: the clean layout and its light appearance define their tokens there
function applyColors() {
  const tw = ((S.settings || {}).color_mode || "tw") === "tw";
  document.documentElement.classList.toggle("tw-colors", tw);
}

/* ---------- 五指標判讀卡（規則計算＋回測；AI 註解要按按鈕才跑，寫過的當天會記住） */
const fiveOn = (p) => (p.five == null ? true : !!p.five);
function fiveCard(sec) {
  const card = h("section", { class: "five", "aria-label": "五指標判讀" }, h("div", { class: "loading" }, "計算五指標"));
  api(`/api/five?s=${encodeURIComponent(sec)}`).then((d) => drawFive(card, d)).catch((e) => { card.innerHTML = `<div class="hint">五指標判讀：${esc(e.message)}</div>`; });
  return card;
}
const fiveCls = (dir) => (dir == null ? "na" : dir > 0 ? "up" : dir < 0 ? "down" : "mid");
const aiNote = (t) => (t ? h("p", { class: "five-ai" }, h("span", { class: "five-tag" }, "AI"), t) : null);
const cardRow = (it, note) => h("div", { class: "five-item" }, h("details", { class: "five-row" },
  h("summary", {}, h("span", { class: "five-n" }, it.name), it.label ? h("span", { class: "five-d " + fiveCls(it.dir) }, it.label) : null, h("span", { class: "five-t" }, it.text), h("span", { class: "five-v" }, it.value)),
  h("p", {}, h("b", {}, "這是什麼："), it.what), it.pitfall ? h("p", {}, h("b", {}, "容易誤會："), it.pitfall) : null), aiNote(note));
/* 「請 AI 用白話解釋」按鈕：kind＝five／ema／beta；寫完重新讀一次卡片 */
function cardAsk(kind, d, card, draw) {
  const q = d.q ? d.q : d.periods ? { s: d.symbol, n: d.periods.join(",") } : { s: d.symbol };
  const err = h("span", { class: "five-err", role: "status" });
  const btn = h("button", { class: "btn ghost", type: "button" }, d.ai ? "重新解釋" : "請 AI 用白話解釋");
  btn.addEventListener("click", async () => {
    btn.disabled = true; btn.textContent = "本機 AI 解釋中…"; err.textContent = "";
    try { const a = await api(`/api/${kind}/ai`, { method: "POST", json: q });
      draw(card, await api(`/api/${kind}?${new URLSearchParams(q)}`).catch(() => ({ ...d, ai: a }))); }
    catch (e) { btn.disabled = false; btn.textContent = "再試一次"; err.textContent = e.message; }
  });
  return [err, btn];
}
const aiFoot = (ai) => (ai ? h("p", { class: "five-ft" }, `AI 註解：${ai.model || "本機模型"} · ${String(ai.at || "").replace("T", " ").slice(0, 16)}${ai.dropped ? ` · 有 ${ai.dropped} 段沒通過檢查，已略過` : ""}${ai.stale ? " · 之後數字有變動，可以重新解釋" : ""}`) : null);
function backtestBox(b) {
  const sg = (v) => (v > 0 ? "+" : "") + v.toFixed(1) + "%";
  const bt = h("div", { class: "five-bt" }, h("h5", {}, "以前這樣的時候，後來怎麼了？"));
  if (b.ok) bt.append(
    h("p", { class: "muted" }, `${b.since} 以來，${b.what}的情況出現過 ${b.episodes} 次。之後 ${b.horizon} 個交易日（約 1 個月）：`),
    h("table", { class: "five-tb" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "這種狀況"), h("th", {}, "平常"))),
      h("tbody", {}, h("tr", {}, h("td", {}, "上漲的比例"), h("td", {}, Math.round(b.up_rate * 100) + "%"), h("td", {}, Math.round(b.base_up_rate * 100) + "%")),
        h("tr", {}, h("td", {}, "漲跌幅中位數"), h("td", {}, sg(b.median)), h("td", {}, sg(b.base_median))),
        h("tr", {}, h("td", {}, "八成落在"), h("td", {}, `${sg(b.p10)}～${sg(b.p90)}`), h("td", {}, "—")))));
  bt.append(h("p", { class: "five-vd" }, b.text));
  return bt;
}
function drawFive(card, d) {
  const s = d.summary, n = (d.ai && d.ai.notes) || {};
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "五指標判讀"), h("span", { class: "five-d " + fiveCls(Math.abs(s.net) >= 3 ? Math.sign(s.net) : 0) }, s.label), h("span", { class: "muted" }, s.text), h("span", { class: "grow" }), ...cardAsk("five", d, card, drawFive)),
    ...s.notes.map((t) => h("p", { class: "five-note" }, t)),
    aiNote(n.summary),
    h("div", { class: "five-list" }, ...d.items.map((it) => cardRow(it, n[it.key]))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai), backtestBox(d.backtest),
    h("p", { class: "five-ft" }, `資料到 ${d.as_of}（日線；盤中時今天的數字還會變）。五個指標大多由同一個收盤價算出來，常會一起偏多或偏空，不是五個獨立的證據。這張卡描述現況，不是買賣建議。`)].filter(Boolean));
}

/* ---------- EMA 現象卡：天數跟著圖上「指標 ▾」選的走 */
const emaOn = (p) => (p.ema == null ? kcIndCfg().main.includes("EMA") : !!p.ema);
function emaCard(sec) {
  const card = h("section", { class: "five plain", "aria-label": "EMA 現象" }, h("div", { class: "loading" }, "計算 EMA"));
  api(`/api/ema?s=${encodeURIComponent(sec)}&n=${kcEmaDays().join(",")}`).then((d) => drawEma(card, d)).catch((e) => { card.innerHTML = `<div class="hint">EMA 現象：${esc(e.message)}</div>`; });
  return card;
}
function drawEma(card, d) {
  const n = (d.ai && d.ai.notes) || {};
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "EMA 現象"), h("span", { class: "five-d " + fiveCls(d.dir) }, d.label),
      h("span", { class: "muted" }, d.lines.map((x) => `EMA${x.n} ${nf(x.value, pxd(x.value))}`).join("　")), h("span", { class: "grow" }), ...cardAsk("ema", d, card, drawEma)),
    aiNote(n.summary),
    h("div", { class: "five-list" }, ...d.items.map((it) => cardRow(it, n[it.key]))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai), backtestBox(d.backtest),
    h("p", { class: "five-ft" }, `資料到 ${d.as_of}（日線）。EMA 是把過去的價格平均出來的，只會跟在股價後面，不會提前知道。要換天數：圖上方「指標 ▾」→ EMA。不是買賣建議。`)].filter(Boolean));
}
/* 圖上改了 EMA 天數或開關時，下面的卡片跟著更新 */
function refreshEma(i) {
  const el = paneEl(i), p = S.panes[i]; if (!el || p.fn !== "GP") return;
  const slot = $(".ema-slot", el); if (!slot) return;
  const on = emaOn(p);
  slot.replaceChildren(...(on ? [emaCard(p.sec)] : []));
  const b = $$(".gp-it", el).find((x) => $("b", x).textContent === "EMA"); if (b) { b.setAttribute("aria-checked", String(on)); $("i", b).textContent = on ? "✓" : ""; }
  if (on) $(".pane-body", el).classList.add("with-five");
}

/* ---------- K 值說明卡：在哪一區、以前各區之後怎樣、等 K 值掉下來再買有沒有比較好 */
const kdOn = (p) => (p.kd == null ? true : !!p.kd);
function kdCard(sec) {
  const card = h("section", { class: "five plain", "aria-label": "K 值說明" }, h("div", { class: "loading" }, "計算 K 值"));
  api(`/api/kd?s=${encodeURIComponent(sec)}`).then((d) => drawKd(card, d)).catch((e) => { card.innerHTML = `<div class="hint">K 值說明：${esc(e.message)}</div>`; });
  return card;
}
function drawKd(card, d) {
  const n = (d.ai && d.ai.notes) || {}, sg = (v) => (v > 0 ? "+" : "") + v.toFixed(1) + "%";
  const bar = h("div", { class: "kd-bar", role: "img", "aria-label": `K 值 ${d.k.toFixed(1)}，在${d.label}` },
    h("div", { class: "kd-pin", style: `left:${d.k}%` }, h("b", {}, `K ${d.k.toFixed(1)}`)),
    h("div", { class: "kd-zs" }, ...d.zones.map((z, q) => h("div", { class: q === d.zone ? "on" : "" }, h("span", {}, z.name)))),
    h("div", { class: "kd-ax" }, ...[0, 20, 40, 60, 80, 100].map((v) => h("span", {}, v))));
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "K 值在哪一區"), h("span", { class: "five-d" }, d.label), h("span", { class: "muted" }, `K ${d.k.toFixed(1)}　D ${d.d.toFixed(1)}`), h("span", { class: "grow" }), ...cardAsk("kd", d, card, drawKd)),
    bar, aiNote(n.summary),
    h("div", { class: "five-list" }, ...d.items.map((it) => cardRow(it, n[it.key]))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    d.rule ? h("div", { class: "five-bt" }, h("h5", {}, "黃金交叉買、死亡交叉賣，有用嗎？"), h("p", { class: "five-vd" }, d.rule.text),
      h("p", { class: "muted" }, "交叉的位置標在上面走勢圖的 KD 副圖（選 5 年、10 年時圖是週線或月線，下面的統計一律用日線）：小點是一般的交叉（太擠時只留點、不寫字），有光圈的是低檔黃金交叉（D 在 20 以下）和高檔死亡交叉（D 在 80 以上）。"),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb kd-tb" }, h("thead", {}, h("tr", {}, ...["照著交叉做", "每年", "最多跌"].map((x) => h("th", {}, x)))), h("tbody", {}, ...[["交叉買賣", d.rule.me], ["一直抱著", d.rule.hold]].map(([a, x]) => h("tr", {}, h("td", {}, h("b", {}, a)), h("td", { class: cls(x.cagr) }, sg(x.cagr)), h("td", {}, sg(x.mdd))))))),
      h("p", { class: "muted" }, `每次交叉之後 ${d.horizon} 個交易日（約 1 個月）：`),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb kd-tb" }, h("thead", {}, h("tr", {}, ...["交叉", "次數", "上漲比例", "漲跌中位數", "和平常比"].map((x) => h("th", {}, x)))),
        h("tbody", {}, ...d.crosses.map((r) => h("tr", {}, h("td", {}, h("b", {}, r.name)), h("td", {}, r.n), h("td", {}, r.up_rate == null ? "—" : Math.round(r.up_rate * 100) + "%"), h("td", {}, r.median == null ? "—" : sg(r.median)), h("td", { class: "muted" }, r.note || "—"))),
          h("tr", {}, h("td", {}, "平常（所有日子）"), h("td", {}, ""), h("td", {}, Math.round(d.base.up_rate * 100) + "%"), h("td", {}, sg(d.base.median)), h("td", {}, ""))))),
      h("p", { class: "muted" }, `收盤看到交叉，隔天開盤買賣。成本：${d.rule.cost}。`)) : null,
    d.history.length ? h("div", { class: "five-bt" }, h("h5", {}, "以前在每一區，後來怎麼了？"), h("p", { class: "muted" }, `${d.since} 以來，之後 ${d.horizon} 個交易日（約 1 個月）：`),
      h("table", { class: "five-tb kd-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "K 值"), h("th", {}, "上漲比例"), h("th", {}, "漲跌中位數"), h("th", {}, "和平常比"))),
        h("tbody", {}, ...d.history.map((r) => h("tr", { class: r.now ? "on" : "" }, h("td", {}, h("b", {}, r.name), ` ${r.lo}～${r.hi}`, r.now ? "　← 現在" : ""),
          h("td", {}, r.up_rate == null ? "—" : Math.round(r.up_rate * 100) + "%"), h("td", {}, r.median == null ? "—" : sg(r.median)), h("td", { class: "muted" }, r.note || "—"))),
          h("tr", {}, h("td", {}, "平常（所有日子）"), h("td", {}, Math.round(d.base.up_rate * 100) + "%"), h("td", {}, sg(d.base.median)), h("td", {}, "")))))
      : h("p", { class: "five-ft" }, "歷史不夠長，還不能統計各區之後的表現。"),
    h("p", { class: "five-ft" }, `資料到 ${d.as_of}（日線，KD 9,3,3；盤中時今天的數字還會變）。價格已還原配息，配息前後會和券商 App 差一點。「等待」的比較不含手續費，閒置的現金當作沒有利息。不是買賣建議。`)].filter(Boolean));
}

/* ---------- Beta 估計卡（公式移植自 pybeta） */
function betaCard(sec) {
  const card = h("section", { class: "five plain", "aria-label": "Beta 估計" }, h("div", { class: "loading" }, "估計 beta"));
  api(`/api/beta?s=${encodeURIComponent(sec)}`).then((d) => drawBeta(card, d)).catch((e) => { card.innerHTML = `<div class="hint">Beta 估計：${esc(e.message)}</div>`; });
  return card;
}
function drawBeta(card, d) {
  const n = (d.ai && d.ai.notes) || {}, f1 = (v) => Math.abs(v).toFixed(1);
  const mv = (v) => `${v >= 0 ? "漲" : "跌"}約 ${f1(v)}%`;
  const box = h("div", { class: "beta-chart" });
  const best = d.record ? Math.min(...d.methods.map((m) => m.err)) : null;
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "Beta 估計"), h("b", { class: "beta-v" }, (d.beta.toFixed(2) === "-0.00" ? "0.00" : d.beta.toFixed(2))), h("span", { class: "five-d" }, d.label), h("span", { class: "muted" }, `和${d.bench_name}比`), h("span", { class: "grow" }), ...cardAsk("beta", d, card, drawBeta)),
    h("p", { class: "five-note" }, d.text + (d.example.length ? `用過去的平均來看：大盤漲 1%，它${mv(d.example[0].s)}；大盤跌 10%，它${mv(d.example[1].s)}。` : "")),
    aiNote(n.summary),
    h("div", { class: "five-list" }, ...d.items.map((it) => cardRow(it, n[it.key]))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    d.curve.length > 20 ? h("div", { class: "five-bt" }, h("h5", {}, "beta 一直在變"), h("p", { class: "muted" }, "每一點是當時往前一年的 beta；虛線是 1（和大盤一樣）。"), box) : null,
    d.record ? h("div", { class: "five-bt" }, h("h5", {}, "這個估計以前準嗎？"), h("p", {}, d.record.text)) : null,
    h("details", { class: "jr-list" }, h("summary", {}, `比較 ${d.methods.length} 種算法`),
      h("table", { class: "five-tb beta-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "算法"), h("th", {}, "beta"), h("th", { title: "和之後半年實際 beta 的平均差距，越小越準" }, "過去平均差"))),
        h("tbody", {}, ...d.methods.map((m) => h("tr", {}, h("td", {}, h("b", {}, m.name), h("div", { class: "muted" }, m.note)), h("td", {}, m.beta.toFixed(2)),
          h("td", {}, m.err == null ? "—" : m.err.toFixed(2) + (m.err === best ? " ★" : ""))))))),
    h("p", { class: "five-ft" }, `資料到 ${d.as_of}，日報酬。beta 只描述「跟著大盤動多少」，不含公司自己出事的風險。算法移植自開源專案 pybeta（MIT）。不是買賣建議。`)].filter(Boolean));
  if (d.curve.length > 20) requestAnimationFrame(() => {
    if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false, localization: { priceFormatter: (v) => v.toFixed(2) } });
    const l = ch.addLineSeries({ color: kcSeriesColors()[0], lineWidth: 2, priceLineVisible: false });
    l.setData(d.curve);
    l.createPriceLine({ price: 1, color: cssVar("--muted"), lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    ch.timeScale().fitContent();
  });
}

/* ---------- 分價量：成交量集中在哪些價位（橫條畫在走勢圖右側，下面是說明） */
function drawVp(card, d) {
  const n = (d.ai && d.ai.notes) || {}, r = d.record, sg = (v) => (v > 0 ? "+" : "") + v.toFixed(1) + "%";
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "分價量"), h("span", { class: "five-d" }, d.label), h("span", { class: "muted" }, `${d.range_name}，${d.from} 到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("vprofile", d, card, drawVp)),
    h("p", {}, "圖右邊的橫條，越長代表那個價位成交越多。顏色比較深的是成交密集區，虛線是成交最多的價位。"),
    aiNote(n.summary),
    h("div", { class: "five-list" }, ...d.items.map((it) => cardRow(it, n[it.key]))),
    r ? h("div", { class: "five-bt" }, h("h5", {}, "真的會撐住、會壓住嗎？"), h("p", { class: "five-vd" }, r.text), aiNote(n.record),
      h("p", { class: "muted" }, `${r.since} 以來，每天只用當時往前一年的分價量，看之後 ${r.horizon} 個交易日（約 1 個月）：`),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb kd-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "當時的位置"), h("th", {}, "上漲比例"), h("th", {}, "漲跌中位數"), h("th", {}, "和平常比"))),
        h("tbody", {}, ...r.rows.map((x) => h("tr", {}, h("td", {}, h("b", {}, x.name)), h("td", {}, x.up_rate == null ? "—" : Math.round(x.up_rate * 100) + "%"), h("td", {}, x.median == null ? "—" : sg(x.median)), h("td", { class: "muted" }, x.note))),
          h("tr", {}, h("td", {}, "平常（所有日子）"), h("td", {}, Math.round(r.base.up_rate * 100) + "%"), h("td", {}, sg(r.base.median)), h("td", {}, "")))))) : h("p", { class: "five-ft" }, "歷史不夠長，沒辦法檢查以前有沒有用。"),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, "這是估計值：日線沒有每一筆的成交價，所以把每天的成交量平均分給當天最低到最高之間。價格已還原配息，會和券商 App 差一點。換一個期間，結果就會不同。不是買賣建議。")].filter(Boolean));
}

/* ---------- 分段分價量：每一段漲、每一段跌，各自成交最多的價位 */
function drawSeg(card, d, i) {
  const n = (d.ai && d.ai.notes) || {}, r = d.record, sg = (v) => (v > 0 ? "+" : "") + v.toFixed(1) + "%", px = (v) => nf(v, pxd(v)), md = (t) => t.slice(2).replaceAll("-", "/");
  const redraw = (c, x) => drawSeg(c, x, i);
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "分段分價量"), h("span", { class: "five-d" }, d.label), h("span", { class: "muted" }, `${d.range_name}，到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("segvol", d, card, redraw)),
    h("p", {}, "圖上每個淡色框是一段漲或一段跌。框裡的橫條越長，代表那個價位成交越多；橫線是那段成交最多的價位。"),
    h("p", { class: "muted" }, "想自己挑一段：按圖上方的「畫線」，選「框一段分價量」，在圖上點起點和終點。"),
    aiNote(n.summary), h("div", { class: "five-list" }, ...d.items.map((it) => cardRow(it, n[it.key]))),
    r ? h("div", { class: "five-bt" }, h("h5", {}, "回到大量價位，真的會撐住、會壓住嗎？"), h("p", { class: "five-vd" }, r.text), aiNote(n.record),
      h("p", { class: "muted" }, `${r.since} 以來共 ${r.n} 段。轉折確認以後才開始看，離開過再第一次回來的，之後 ${r.horizon} 個交易日（約 1 個月）：`),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb kd-tb" }, h("thead", {}, h("tr", {}, ...["", "次數", "上漲比例", "漲跌中位數", "和平常比"].map((x) => h("th", {}, x)))),
        h("tbody", {}, ...r.rows.map((x) => h("tr", {}, h("td", {}, h("b", {}, x.name)), h("td", {}, x.n), h("td", {}, x.up_rate == null ? "—" : Math.round(x.up_rate * 100) + "%"), h("td", {}, x.median == null ? "—" : sg(x.median)), h("td", { class: "muted" }, x.note))),
          h("tr", {}, h("td", {}, "平常（所有日子）"), h("td", {}, ""), h("td", {}, Math.round(r.base.up_rate * 100) + "%"), h("td", {}, sg(r.base.median)), h("td", {}, ""))))),
      h("button", { class: "btn", type: "button", onclick: () => setPane(i, { fn: "WHEN", whS: d.symbol, whR: "pull" }) }, "照這個方法買賣，會比一直抱著好嗎？")) : h("p", { class: "five-ft" }, "歷史不夠長，沒辦法檢查以前有沒有用。"),
    h("div", { class: "five-bt" }, h("h5", {}, "每一段"), d.total > d.legs.length ? h("p", { class: "muted" }, `這段期間共 ${d.total} 段，只列最近 ${d.legs.length} 段。`) : null,
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb kd-tb" }, h("thead", {}, h("tr", {}, ...["期間", "漲跌", "天數", "成交最多"].map((x) => h("th", {}, x)))),
        h("tbody", {}, ...d.legs.slice().reverse().map((g) => h("tr", { class: g.live ? "on" : "" }, h("td", {}, `${md(g.from)}～${g.live ? "現在" : md(g.to)}`), h("td", { class: cls(g.ret) }, sg(g.ret)), h("td", {}, g.days), h("td", {}, px(g.poc)))))))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, "轉折點都是事後才確認的，看圖時會覺得比實際上好用。日線沒有每一筆的成交價，所以把每天的量平均分給當天最低到最高之間，是估計值。價格已還原配息。不是買賣建議。")].filter(Boolean));
}

/* ---------- 選擇權牆：未平倉量集中在哪些履約價（畫在走勢圖右側，下面是說明） */
const wallOk = (s) => s === "^TWII" || s === "BTC-USD" || s === "ETH-USD" || /^[A-Z]{1,5}(-[A-Z])?$/.test(s || "");
function drawWall(card, d) {
  const n = (d.ai && d.ai.notes) || {}, r = d.record, pc = (v) => (v == null ? "—" : Math.round(v) + "%"), [cc, pcol] = kcWallColors();
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "選擇權牆"), h("span", { class: "five-d" }, d.label), h("span", { class: "muted" }, `${d.name}，資料到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("walls", d, card, drawWall)),
    h("p", {}, "圖右邊的橫條，越長代表那個價位還沒結清的選擇權越多。虛線是上下最大的牆。"),
    h("p", { class: "wall-lg" }, h("i", { class: "dca-dot", style: `background:${cc}` }), "Call（約定價買進的權利）　", h("i", { class: "dca-dot", style: `background:${pcol}` }), "Put（約定價賣出的權利）"),
    aiNote(n.summary),
    h("div", { class: "five-list" }, ...d.items.map((it) => cardRow(it, n[it.key]))),
    h("div", { class: "five-bt" }, h("h5", {}, "牆真的擋得住嗎？"), h("p", { class: "five-vd" }, r.text), aiNote(n.record),
      r.ready ? h("p", { class: "muted" }, `${r.since} 以來，每隔 ${r.horizon} 個交易日看一次，之後 ${r.horizon} 個交易日有沒有突破：`) : null,
      r.ready ? h("div", { class: "hold-scroll" }, h("table", { class: "five-tb kd-tb" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "次數"), h("th", {}, "被突破"), h("th", { title: "以前波動差不多的時候，走到同樣遠的比例" }, "同樣遠平常會走到"), h("th", {}, "結果"))),
        h("tbody", {}, ...r.rows.map((x) => h("tr", {}, h("td", {}, h("b", {}, x.name)), h("td", {}, x.n), h("td", {}, pc(x.broke)), h("td", {}, pc(x.usual)), h("td", { class: "muted" }, x.note)))))) : null),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, `資料來源：${d.source}，每天更新，不是即時。只算 ${d.within} 天內到期、離現價 ${d.span}% 以內的。整數價位本來就比較多人選，牆也常被突破。這裡只數張數，沒有估計造市商會怎麼避險（GEX）。不是買賣建議。`)].filter(Boolean));
}

/* ---------- 開倉線與停損線：規則算的兩個價位，可以改成自己的；金額和改過的價位只留在瀏覽器 */
function drawBox(card, d, i, lines) {
  const K = "ft.box." + d.symbol, get = () => { try { return JSON.parse(localStorage.getItem(K)) || {}; } catch (e) { return {}; } }, my = get();
  const n = (d.ai && d.ai.notes) || {}, r = d.record, dp = d.close >= 10 ? 2 : 4, fx = (v) => String(+(+v).toFixed(dp)), c1 = (v) => pct(v, 1), again = (c, x) => drawBox(c, x, i, lines);
  let loss = "5000"; try { loss = localStorage.getItem("ft.boxLoss") || loss; } catch (e) {}
  const num = (label, v) => { const el = h("input", { type: "text", inputmode: "decimal", value: v }); return [el, h("label", { class: "cp-f" }, h("span", {}, label), h("span", { class: "cp-i" }, el))]; };
  const [e1, f1] = num("開倉價", fx(my.entry || d.entry)), [e2, f2] = num("停損價", fx(my.stop || d.stop)), [e3, f3] = num("最多願意賠（台幣）", loss);
  const out = h("div", { "aria-live": "polite" }), val = (el) => +el.value.replace(/,/g, "");
  const alarm = (kind, label, el) => h("button", { class: "btn ghost", type: "button", onclick: async (ev) => { const b = ev.target; b.disabled = true;
    try { const x = await api("/api/alerts/price", { method: "POST", json: { s: d.symbol, kind, v: val(el) } }); b.textContent = "已設定 ✓"; if (x.already) flash("現在已經符合條件，要先離開、再碰到才會提醒"); } catch (e) { flash(e.message); b.disabled = false; } } }, label);
  const calc = (save) => {
    const a = val(e1), b = val(e2), m = val(e3);
    if (!(a > 0 && b > 0 && b < a)) { out.replaceChildren(h("p", { class: "five-err" }, "停損價要比開倉價低，而且都要大於 0。")); return; }
    const own = e1.value !== fx(d.entry) || e2.value !== fx(d.stop);
    if (save) try { if (own) localStorage.setItem(K, JSON.stringify({ entry: a, stop: b })); else localStorage.removeItem(K); if (m > 0) localStorage.setItem("ft.boxLoss", String(m)); } catch (e) {}
    lines(a, b);
    const risk = (1 - b / a) * 100 + d.fee, one = d.rate ? a * d.rate : null, sh = one && m > 0 ? Math.floor(m / (risk / 100) / one / d.unit + 1e-9) * d.unit : 0;
    out.replaceChildren(...[own ? h("p", { class: "muted" }, "現在是你自己改的價位。") : null,
      h("p", {}, "買在開倉價、賣在停損價，連手續費和稅大約賠 ", h("b", {}, `${nf(risk, 1)}%`), "。"),
      d.index ? h("p", { class: "muted" }, "指數不能直接買，只能當參考。") : !d.rate ? h("p", { class: "muted" }, "現在抓不到匯率，沒辦法換算台幣。")
        : !(m > 0) ? null : sh > 0 ? h("p", { class: "ps-big" }, "最多買 ", h("b", {}, `${nf(sh, d.unit < 1 ? 6 : 0)} ${d.unit < 1 ? "顆" : "股"}`), h("span", { class: "muted" }, `　約 ${nf(sh * one, 0)} 元，錯了大約賠 ${nf(sh * one * risk / 100, 0)} 元`))
          : h("p", { class: "five-vd" }, `一股約 ${nf(one, 0)} 元，照這兩個價位，賠到 ${nf(m, 0)} 元以內買不到 1 股。`)].filter(Boolean));
  };
  let tid = 0; [e1, e2, e3].forEach((el) => el.addEventListener("input", () => { clearTimeout(tid); tid = setTimeout(() => calc(true), 400); }));
  const L = d.last;
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "開倉線與停損線"), h("span", { class: "five-d" }, d.label), h("span", { class: "muted" }, `資料到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("boxline", d, card, again)),
    h("div", { class: "ranges" }, h("span", { class: "muted" }, "看最近幾天的高低點："), ...[20, 60, 120].map((k) => h("button", { class: k === d.n ? "on" : "", onclick: () => { S.panes[i].boxN = k; savePanes(); renderPane(i); } }, `${k} 天`))),
    h("p", { class: "five-vd" }, d.text), d.low ? h("p", { class: "muted" }, "現在的價格已經在停損線下面，這套規則不會在這裡進場。") : null, aiNote(n.summary),
    h("div", { class: "five-list" }, ...d.items.map((it) => cardRow(it, n[it.key]))),
    h("div", { class: "five-bt" }, h("h5", {}, "改成你自己的數字"), h("div", { class: "cp-g" }, f1, f2, f3), out,
      h("div", { class: "al-act" }, alarm("above", "漲到開倉價提醒我", e1), alarm("below", "跌到停損價提醒我", e2), h("button", { class: "btn ghost", type: "button", onclick: () => { e1.value = fx(d.entry); e2.value = fx(d.stop); calc(true); } }, "用規則算的")),
      h("p", { class: "muted" }, "價位和金額只存在這個瀏覽器，不會給 AI。提醒每天收盤後檢查一次，不會幫你下單，也不是即時停損。")),
    h("div", { class: "five-bt" }, h("h5", {}, "以前這樣做有用嗎？"), r ? h("p", { class: "five-vd" }, r.text) : h("p", {}, "這檔突破的次數太少，還不能下結論。"), aiNote(n.record),
      r ? h("div", { class: "hold-scroll" }, h("table", { class: "five-tb" }, h("tbody", {}, ...[["突破次數", `${r.n} 次（${r.since} 以來）`], ["賺錢的比例", `${nf(r.win, 0)}%`], ["碰到停損", `${nf(r.hit, 0)}%`], [`假突破（${d.back} 天內跌回去）`, `${nf(r.fake, 0)}%`], ["賺的時候平均", r.avg_win == null ? "—" : c1(r.avg_win)], ["賠的時候平均", r.avg_loss == null ? "—" : c1(r.avg_loss)], ["最慘的一次", c1(r.worst)]].map(([a, b]) => h("tr", {}, h("td", {}, a), h("td", {}, b)))))) : null,
      L ? h("p", { class: "muted" }, `最近一次突破是 ${L.day}（開倉線 ${nf(L.entry, dp)}、停損線 ${nf(L.stop, dp)}），` + (L.open ? `到現在 ${c1(L.r)}，還沒碰到停損。` : `${L.hit ? `${L.end} 碰到停損` : `抱滿 ${d.hold} 天到 ${L.end}`}，結果 ${c1(L.r)}。`)) : null),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, `檢查方式：收盤站上開倉線，隔天開盤買；碰到停損線就賣，沒碰到就抱 ${d.hold} 個交易日。和隨便挑日子買、用一樣遠的停損比 500 次。成本：${d.cost}。定期定額是跌了照樣買，不需要這兩條線。這是固定規則算出來的價位，不是叫你買賣。`)].filter(Boolean));
  calc(false);
}

/* ---------- 走勢疊圖：其他標的從同一天、同一個起點畫在走勢圖上 */
const CMP_MAX = 5;                                   // 主角＋最多 4 檔
function cmpDef(sec) {
  const tw = /\.TWO?$/.test(sec) || /^\^TWO?II/.test(sec), cr = /-(USD|TWD|USDT)(\.BITO)?$/.test(sec);
  return (tw ? ["0050.TW", "^TWII-TR"] : cr ? ["BTC-USD", "ETH-USD"] : ["SPY", "QQQ"]).filter((x) => x !== sec).join(",");
}
const cmpList = (p) => (p.cmp || "").split(",").filter((x) => x && x !== p.sec).slice(0, CMP_MAX - 1);
const cmpCol = (k) => kcEmaColors()[k % 5];         // 不能用均線那組，會分不出來
function cmpChips(i, bar, p) {
  const list = cmpList(p), go = (v) => { S.panes[i].cmp = v.join(","); savePanes(); renderPane(i); };
  const msg = h("span", { class: "five-err", role: "status" });
  const inp = h("input", { type: "text", placeholder: "加一檔：0050、大盤、NVDA", "aria-label": "加一檔疊上來比" });
  const form = h("form", { onsubmit: async (e) => { e.preventDefault(); msg.textContent = "";
    if (!inp.value.trim()) return;
    if (list.length >= CMP_MAX - 1) { msg.textContent = "最多疊 4 檔，先拿掉一檔"; return; }
    const s = await resolveSec(inp.value);
    if (!s || isFund(s)) { msg.textContent = `找不到「${inp.value}」`; return; }
    if (s === p.sec || list.includes(s)) { msg.textContent = "已經在圖上了"; return; }
    go([...list, s]); } }, inp, h("button", { class: "btn ghost", type: "submit" }, "加入"));
  bar.append(...list.map((s, k) => h("button", { type: "button", class: "ec-chip", "data-s": s, title: "拿掉這一檔", "aria-label": `拿掉 ${s}`, onclick: () => go(list.filter((x) => x !== s)) },
    h("i", { class: "dca-dot", style: `background:${cmpCol(k)}` }), h("b", {}, ecCode(s)), h("em", {}), h("span", { "aria-hidden": "true" }, " ✕"))), form, msg);
}
function cmpPaint(st, bar, d) {
  const main = d.rows[0].symbol;
  const byT = new Set(st.data.map((b) => b.timestamp));
  d.q.s.split(",").slice(1).forEach((s, k) => {
    const r = d.rows.find((x) => x.symbol === s); if (!r || s === main) return;
    const pts = d.t.map((t, q) => ({ time: t, close: d.base * (1 + d.ret[s][q] / 100) })).filter((x) => byT.has(kcTs(x.time)));
    if (pts.length > 1) kcPeer(st, pts, cmpCol(k), pct(r.ret, 1), "cmp");
    const chip = [...bar.querySelectorAll(".ec-chip")].find((c) => c.dataset.s === s);
    if (chip) { chip.querySelector("b").textContent = r.name; const em = chip.querySelector("em"); em.textContent = pct(r.ret, 1); em.className = cls(r.ret); }
  });
}
function drawOverlay(card, d) {
  const n = (d.ai && d.ai.notes) || {}, m = d.rows[0], ord = d.q.s.split(","), pp = (v) => (v > 0 ? "+" : "") + v.toFixed(1);
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "從同一天開始比"), h("span", { class: "muted" }, `${d.range_name}，${d.from} 到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("overlay", d, card, drawOverlay)),
    h("p", {}, `圖上的線都從 ${m.name} 的起點出發。線在上面，代表這段期間漲得比較多；右邊的數字是漲跌幅，不是股價。`),
    ...d.points.slice(0, d.rows.length > 2 ? 1 : 2).map((x) => h("p", { class: "five-note" }, x)), aiNote(n.summary),
    ...d.late.map((x) => h("p", { class: "five-vd" }, `${x.name} 到 ${x.from} 才有價格，所以大家都從那天開始比。`)),
    d.missing.length ? h("p", { class: "five-vd" }, `抓不到價格，沒有放進來：${d.missing.join("、")}`) : null,
    h("div", { class: "hold-scroll" }, h("table", { class: "five-tb pt-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "標的"), h("th", {}, "漲跌幅"), h("th", { title: "主角減掉它，單位是百分點" }, `${m.name}多漲`), h("th", { title: "主角的線在它上面的時間比例" }, "主角領先時間"), h("th", { title: "這段期間從高點到低點最多跌多少" }, "最大跌幅"), h("th", { title: "近一年每天（跨市場用每週）漲跌的相關係數，1 代表完全一起漲跌" }, "同步程度"))),
      h("tbody", {}, ...d.rows.map((r) => h("tr", { class: r.main ? "on" : "" }, h("td", {}, r.main ? null : h("i", { class: "dca-dot", style: `background:${cmpCol(ord.indexOf(r.symbol) - 1)}` }), h("b", {}, r.name), r.main ? "（主角，K 線）" : ""),
        h("td", { class: cls(r.ret) }, pct(r.ret, 1)), h("td", { class: r.main ? "" : cls(r.gap) }, r.main ? "—" : pp(r.gap)), h("td", {}, r.main ? "—" : Math.round(r.ahead) + "%"), h("td", {}, pct(r.mdd, 1)),
        h("td", {}, r.main ? "—" : r.corr == null ? "資料太少" : `${r.corr.toFixed(2)} ${r.sync}`)))))),
    aiNote(n.gap), aiNote(n.sync), ...d.hint.map((x) => h("p", { class: "muted" }, x)),
    d.record ? h("div", { class: "five-bt" }, h("h5", {}, "現在領先，接下來會繼續領先嗎？"), h("p", { class: "five-vd" }, d.record.text), aiNote(n.record)) : null,
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, "換一個期間，起點就不同，名次也常常會換。股票和 ETF 的價格已還原配息，沒有扣稅和手續費。想比殖利率、中途跌多深，用「ETF比較」。不是買賣建議。")].filter(Boolean));
}

async function renderGP(i, body, p) {
  body.classList.add("chart");
  const intraday = p.fn === "GIP";
  const rs = RANGES[p.fn];
  let cur = rs.find((r) => r[1] === p.range) || rs[intraday ? 0 : 4];
  const head = h("div", { class: "qhead" }, h("span", { class: "loading" }, "載入中"));
  const per = h("div", { class: "gp-per", role: "group", "aria-label": "期間" }), legend = h("span", { class: "legend" });
  rs.forEach((r) => per.append(h("button", { type: "button", class: r === cur ? "on" : "", "aria-pressed": String(r === cur), onclick: () => { S.panes[i].range = r[1]; renderPane(i); } }, r[0])));
  const ranges = h("div", { class: "gp-strip" });                       // 只有開了預測、比價時才有東西
  const go = (o, save) => () => { Object.assign(S.panes[i], o); if (save) savePanes(); renderPane(i); };
  const days = (label, key, last, list) => ranges.append(h("span", { class: "fc-bar" }, label, ...list.map((d) => h("button", { type: "button", class: p[key] === d ? "on" : "", onclick: go({ [key]: d, [last]: d }) }, d + "日"))));
  if (!intraday && p.fc) days("預測", "fc", "fcH", [10, 30, 60, 120]);
  if (!intraday && p.kr) days("Kronos", "kr", "krH", [10, 20, 60]);
  ranges.append(legend);
  // 分析選單：名稱、一句白話、開或關
  const A = intraday ? [] : [
    ["看懂走勢", [["五指標", "RSI、EMA、MACD、VWAP、布林通道現在各說什麼", fiveOn(p), go({ five: !fiveOn(p) })],
      ["K 值", "KD 在哪一區、照交叉買賣有沒有用", kdOn(p), go({ kd: !kdOn(p) })],
      ["EMA", "幾條平均線的排列和方向", emaOn(p), go({ ema: !emaOn(p) })],
      ["Beta", "大盤漲跌 1%，這檔通常跟著動多少", !!p.beta, go({ beta: !p.beta })]]],
    ["支撐與壓力", [["分段分價量", "每一段漲跌，哪個價位成交最多", !!p.seg, go({ seg: !p.seg, vp: false, wall: false }, 1)],
      ["分價量", "整段期間，哪個價位成交最多", !!p.vp, go({ vp: !p.vp, wall: false, seg: false }, 1)],
      ...(wallOk(p.sec) ? [["選擇權牆", "還沒結清的選擇權集中在哪裡", !!p.wall, go({ wall: !p.wall, vp: false, seg: false }, 1)]] : []),
      ["開倉停損", "突破哪裡才開倉、跌到哪裡就認錯", !!p.box, go({ box: !p.box }, 1)]]],
    ["疊在圖上", [["疊圖", "和大盤或其他標的比漲跌幅", !!p.cmp, go({ cmp: p.cmp ? "" : cmpDef(p.sec) }, 1)],
      ["大事", "大漲大跌、Fed 決策、你自己加的事件", majorOn(p), go({ mev: !majorOn(p) })],
      ["世界事件", "和這檔有關的地區發生了什麼", !!p.ev, go({ ev: !p.ev })],
      ["預測", "TimesFM 只看過去價格猜的範圍", !!p.fc, go({ fc: p.fc ? 0 : (p.fcH || 30) })],
      ["Kronos", "用 K 線模型猜的範圍", !!p.kr, go({ kr: p.kr ? 0 : (p.krH || 20) })]]],
    ["去別頁", [["設提醒", "漲到、跌到或穿過均線時，傳到手機", null, () => setPane(i, { fn: "ALERTS", alS: ecCode(p.sec) })],
      ["測時機", "用均線、KD 等規則買賣，真的比一直抱著好嗎", null, () => setPane(i, { fn: "WHEN", whS: p.sec })]]]];
  if (XPEER[p.sec]) (A.length ? A[2][1] : (A.push(["疊在圖上", []]), A[0][1])).push([XPEER[p.sec][1], "另一家台灣交易所的價格，看價差", p.peer !== false, go({ peer: p.peer === false })]);
  const on = A.flatMap(([, l]) => l).filter((x) => x[2]);
  const menu = h("div", { class: "kc-menu gp-menu hidden" }, ...A.flatMap(([t, l]) => [h("div", { class: "kc-mh" }, t), ...l.map(([nm, tx, o, f]) => h("button", { type: "button", class: "gp-it", ...(o == null ? {} : { role: "switch", "aria-checked": String(o) }), onclick: f }, h("span", {}, h("b", {}, nm), h("small", {}, tx)), h("i", { "aria-hidden": "true" }, o == null ? "›" : o ? "✓" : "")))]));
  const tb = kcToolbar(i, () => (S.charts.get(i) || {}).kc), gpEl = h("div", { class: "gp" });
  const railOn = () => { try { const v = localStorage.getItem("ft.rail"); return v == null ? innerWidth > 820 : v === "1"; } catch (e) { return innerWidth > 820; } };
  const railBtn = h("button", { class: "kc-btn", type: "button", title: "顯示或收起左邊的畫線工具", "aria-pressed": String(railOn()), onclick: () => { const v = gpEl.classList.toggle("no-rail"); railBtn.setAttribute("aria-pressed", String(!v)); try { localStorage.setItem("ft.rail", v ? "0" : "1"); } catch (e) {} } }, "畫線");
  const tools = h("div", { class: "gp-top" }, tb.ind, A.length ? kcDrop("分析", "把說明卡或標記打開、關掉", menu) : null, railBtn, h("span", { class: "gp-on" }, ...on.map(([nm, , , f]) => h("button", { type: "button", class: "gp-chip", title: `關掉${nm}`, "aria-label": `關掉${nm}`, onclick: f }, nm, h("span", { "aria-hidden": "true" }, "✕")))));
  const box = h("div", { class: "chart-box kc-box" });
  if (!railOn()) gpEl.classList.add("no-rail");
  gpEl.append(tools, ranges, h("div", { class: "gp-mid" }, tb.rail, box), per);
  body.append(head, gpEl);
  const cmpBar = !intraday && p.cmp ? h("div", { class: "cmp-bar" }) : null;
  if (cmpBar) { gpEl.insertBefore(cmpBar, ranges); cmpChips(i, cmpBar, p); }
  let vpData = null, segData = null, cmpData = null, wallData = null, boxPx = null, boxSt = null;
  const wall = p.wall && wallOk(p.sec);
  if (!intraday) {
    if (emaOn(p) || kdOn(p) || p.beta || p.vp || p.seg || wall || p.box || p.cmp || fiveOn(p)) body.classList.add("with-five");
    if (p.cmp) { const c = h("section", { class: "five plain", "aria-label": "走勢疊圖" }, h("div", { class: "loading" }, "計算漲跌幅"));
      cmpData = api(`/api/overlay?${new URLSearchParams({ s: [p.sec, ...cmpList(p)].join(","), n: cur[1] })}`); body.append(c);
      cmpData.then((d) => drawOverlay(c, d)).catch((e) => { c.innerHTML = `<div class="hint">疊圖：${esc(e.message)}</div>`; }); }
    if (p.seg) { const c = h("section", { class: "five plain", "aria-label": "分段分價量" }, h("div", { class: "loading" }, "把走勢切成一段一段"));
      segData = api(`/api/segvol?${new URLSearchParams({ s: p.sec, n: cur[1] })}`); body.append(c);
      segData.then((d) => drawSeg(c, d, i)).catch((e) => { c.innerHTML = `<div class="hint">分段分價量：${esc(e.message)}</div>`; }); }
    if (p.vp) { const c = h("section", { class: "five plain", "aria-label": "分價量" }, h("div", { class: "loading" }, "計算分價量"));
      vpData = api(`/api/vprofile?${new URLSearchParams({ s: p.sec, n: cur[1] })}`); body.append(c);
      vpData.then((d) => drawVp(c, d)).catch((e) => { c.innerHTML = `<div class="hint">分價量：${esc(e.message)}</div>`; }); }
    if (p.box) { const c = h("section", { class: "five plain", "aria-label": "開倉線與停損線" }, h("div", { class: "loading" }, "計算開倉線和停損線")); body.append(c);
      const lines = (a, b) => { boxPx = [a, b]; if (boxSt && (S.charts.get(i) || {}).kc === boxSt) kcBox(boxSt, a, b); };
      api(`/api/boxline?${new URLSearchParams({ s: p.sec, n: p.boxN || 20 })}`).then((d) => { if (c.isConnected) drawBox(c, d, i, lines); }).catch((e) => { c.innerHTML = `<div class="hint">開倉線與停損線：${esc(e.message)}</div>`; }); }
    if (wall) { const c = h("section", { class: "five plain", "aria-label": "選擇權牆" }, h("div", { class: "loading" }, "整理選擇權資料，第一次約十幾秒"));
      wallData = api(`/api/walls?${new URLSearchParams({ s: p.sec })}`); body.append(c);
      wallData.then((d) => drawWall(c, d)).catch((e) => { c.innerHTML = `<div class="hint">選擇權牆：${esc(e.message)}</div>`; }); }
    body.append(h("div", { class: "ema-slot" }, emaOn(p) ? emaCard(p.sec) : null));
    if (kdOn(p)) body.append(kdCard(p.sec));
    if (p.beta) body.append(betaCard(p.sec));
    if (fiveOn(p)) body.append(fiveCard(p.sec));
  }
  try {
    const [rows, q] = await Promise.all([api(`/api/history?s=${encodeURIComponent(p.sec)}&range=${cur[1]}&interval=${cur[2]}`),
                                         api(`/api/quotes?s=${encodeURIComponent(p.sec)}`).then((x) => x[0]).catch(() => null)]);
    if (S.panes[i].sec !== p.sec || S.panes[i].fn !== p.fn) return;
    if (!rows.length) { box.innerHTML = `<div class="empty">${esc(p.sec)} 沒有資料（代號可能錯誤？台股可直接輸入 2330 或「台積電」）</div>`; head.innerHTML = ""; return; }
    const lastBar = rows[rows.length - 1]; const first = rows[0];
    const last = q && q.last != null ? q.last : lastBar.close;
    const rchg = (last / first.close - 1) * 100;
    head.innerHTML = `<span class="px">${nf(last, pxd(last))}</span>
      <span class="chg ${cls(q && q.pct)}">${q ? (q.chg > 0 ? "+" : "") + nf(q.chg, pxd(last)) + " (" + pct(q.pct) + ")" : ""}</span>
      <span class="meta">區間 <span class="${cls(rchg)}">${pct(rchg)}</span> · 高 ${nf(Math.max(...rows.map((r) => r.high)), pxd(last))} · 低 ${nf(Math.min(...rows.map((r) => r.low)), pxd(last))}${q && q.lots != null ? " · 量 " + nf(q.lots, 0) + " 張" : ""}${q && q.currency ? " · " + q.currency : ""}${q && q.indicative ? " · 試算價" : ""}</span>`;
    kcCreate(i, box, rows, { sec: p.sec, interval: cur[2], intraday });
    const st0 = (S.charts.get(i) || {}).kc, live = () => st0 && (S.charts.get(i) || {}).kc === st0;
    if (segData) segData.then((d) => { if (live()) kcLegs(st0, d); }).catch(() => {});
    if (vpData) vpData.then((d) => { if (live()) kcVolume(st0, d); }).catch(() => {});
    if (p.box) { boxSt = st0; if (boxPx && live()) kcBox(st0, ...boxPx); }
    if (wallData) wallData.then((d) => { if (live()) kcWalls(st0, d); }).catch(() => {});
    if (cmpData) cmpData.then((d) => { if (live()) cmpPaint(st0, cmpBar, d); }).catch(() => {});
    if (p.fc && !intraday) overlayForecast(i, p.sec, p.fc, legend);
    if (p.kr && !intraday) { const kl = h("span", { class: "legend kr-legend" }); ranges.append(kl); overlayKronos(i, p.sec, p.kr, kl); }
    if (XPEER[p.sec] && p.peer !== false) { const pl = h("span", { class: "legend peer-legend" }); ranges.append(pl); overlayPeer(i, p.sec, cur, rows, pl); }
    if (p.ev && !intraday) overlayEvents(i, p.sec, rows);
    if (majorOn(p) && !intraday) overlayMajor(i, p.sec, rows);
    if (p.focusDate && !intraday) { focusChartOn(i, p.focusDate); S.panes[i].focusDate = null; }
  } catch (e) { box.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; head.innerHTML = ""; }
}

/* ---------- 外觀：自動（跟系統）／淺色／深色三個按鈕，記在這個瀏覽器（ft.theme） */
const THEME_LABEL = { auto: "自動", light: "淺色", dark: "深色" };
const THEME_ICON = {
  auto: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 4v16" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor"/></svg>',
  light: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  dark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
};
const themeMode = () => document.documentElement.dataset.theme || "auto";
const isLight = () => (themeMode() === "light" || (themeMode() === "auto" && matchMedia("(prefers-color-scheme: light)").matches));
function setTheme(m) {
  const root = document.documentElement;
  if (m === "auto") delete root.dataset.theme; else root.dataset.theme = m;
  try { m === "auto" ? localStorage.removeItem("ft.theme") : localStorage.setItem("ft.theme", m); } catch (e) {}
  $$(".theme-seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.m === m)));
  repaintTheme();
}
function themeSwitch() {
  return h("div", { class: "theme-seg", role: "group", "aria-label": "外觀" }, ...Object.keys(THEME_LABEL).map((m) => {
    const b = h("button", { type: "button", "data-m": m, title: m === "auto" ? "外觀：跟隨系統" : `外觀：${THEME_LABEL[m]}`, "aria-pressed": String(themeMode() === m), onclick: () => setTheme(m) });
    b.innerHTML = `${THEME_ICON[m]}<span>${THEME_LABEL[m]}</span>`;
    return b;
  }));
}
function repaintTheme() { renderPane(0); renderSide(); drawRail(); }

/* ---------- 交易時段軸：台股、美股現在開沒開，以及你下一次定期定額扣款（只在這個瀏覽器顯示） */
const RAIL_MKTS = [
  { k: "tw", name: "台股", tz: "Asia/Taipei", open: [9, 0], close: [13, 30] },
  { k: "us", name: "美股", tz: "America/New_York", open: [9, 30], close: [16, 0] },
];
function tzParts(date, tz) {
  const f = new Intl.DateTimeFormat("en-US", { timeZone: tz, hour12: false, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  const o = {}; for (const x of f.formatToParts(date)) o[x.type] = x.value;
  return { y: +o.year, m: +o.month, d: +o.day, h: +o.hour % 24, mi: +o.minute };
}
// the instant of a wall-clock time in a zone (corrected twice, so DST days come out right)
function zonedInstant(y, m, d, hh, mm, tz) {
  let t = Date.UTC(y, m - 1, d, hh, mm);
  for (let k = 0; k < 2; k++) { const p = tzParts(new Date(t), tz); t += Date.UTC(y, m - 1, d, hh, mm) - Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi); }
  return t;
}
function marketWindows(mk, now) {
  const out = [];  // weekday sessions around now; exchange holidays are not known here
  for (let k = -1; k <= 3; k++) {
    const p = tzParts(new Date(now + k * 864e5), mk.tz);
    const wd = new Date(Date.UTC(p.y, p.m - 1, p.d)).getUTCDay();
    if (wd === 0 || wd === 6) continue;
    out.push([zonedInstant(p.y, p.m, p.d, ...mk.open, mk.tz), zonedInstant(p.y, p.m, p.d, ...mk.close, mk.tz)]);
  }
  return out;
}
const twHM = (t) => new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(t);
const twDay = (t) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(t);
async function buildRail() {
  if (!S.rail) S.rail = { dca: [], el: h("div", { id: "rail", role: "status" }) };
  if (!S.rail.el.isConnected) $("#panes").prepend(S.rail.el);
  if (S.user && !S.rail.loaded) {
    S.rail.loaded = true;
    try { S.rail.dca = ((await api("/api/me/dca")).plans || []).filter((x) => x.next).map((x) => ({ sym: x.symbol.replace(/\.TWO?$/, ""), next: x.next })); } catch (e) { S.rail.dca = []; }
  }
  drawRail();
  clearInterval(S.rail.timer); S.rail.timer = setInterval(drawRail, 60000);
}
function drawRail() {
  const rail = S.rail && S.rail.el; if (!rail) return;
  if (!rail.isConnected && $("#panes")) $("#panes").prepend(rail);
  const now = Date.now();
  const tp = tzParts(new Date(now), "Asia/Taipei");
  const day0 = zonedInstant(tp.y, tp.m, tp.d, 0, 0, "Asia/Taipei"), span = 864e5;
  const x = (t) => Math.max(0, Math.min(100, (t - day0) / span * 100));
  const track = h("div", { class: "rail-track", "aria-hidden": "true" });
  const labels = [];
  for (const mk of RAIL_MKTS) {
    const wins = marketWindows(mk, now);
    for (const [a, b] of wins) if (b > day0 && a < day0 + span) track.append(h("span", { class: `rail-seg ${mk.k}`, style: `left:${x(a)}%;width:${x(b) - x(a)}%`, title: `${mk.name} ${twHM(a)}–${twHM(b)}（台北時間）` }));
    const cur = wins.find(([a, b]) => a <= now && now < b);
    const nxt = wins.find(([a]) => a > now);
    const when = (t) => { const dd = (Date.parse(twDay(t)) - Date.parse(twDay(now))) / 864e5; return (dd === 0 ? "" : dd === 1 ? "明 " : `${new Intl.DateTimeFormat("zh-TW", { timeZone: "Asia/Taipei", weekday: "short" }).format(t)} `) + twHM(t); };
    labels.push(h("span", { class: `rail-mk ${mk.k}${cur ? " open" : ""}` }, h("i", { "aria-hidden": "true" }), h("b", {}, mk.name),
      cur ? ` 交易中 · ${twHM(cur[1])} 收盤` : nxt ? ` 休市 · ${when(nxt[0])} 開盤` : " 休市"));
  }
  track.append(h("span", { class: "rail-now", style: `left:${x(now)}%` }));
  const dca = (S.rail.dca || []).slice().sort((a, b) => a.next.localeCompare(b.next)).slice(0, 3)
    .map((p) => h("span", { class: "rail-dca", title: `定期定額下一次扣款：${p.next}` }, `${p.sym} ${+p.next.slice(5, 7)}/${+p.next.slice(8, 10)}`));
  rail.replaceChildren(...[h("span", { class: "rail-now-t" }, `台北 ${twHM(now)}`), ...labels, track,
    dca.length ? h("span", { class: "rail-dcas" }, h("span", { class: "rail-dl" }, "下次扣款"), ...dca) : null].filter(Boolean));
  rail.setAttribute("aria-label", "交易時段：" + labels.map((l) => l.textContent).join("；"));
}

/* ---------- 台灣交易所比價：MAX（XXX-TWD）vs BitoPro（XXX-TWD.BITO） */
const XPEER = {};
for (const a of ["USDT", "BTC", "ETH"]) { XPEER[a + "-TWD"] = [a + "-TWD.BITO", "BitoPro"]; XPEER[a + "-TWD.BITO"] = [a + "-TWD", "MAX"]; }
async function overlayPeer(i, sec, cur, rows, legend) {
  const [peer, label] = XPEER[sec];
  let pr;
  try { pr = await api(`/api/history?s=${encodeURIComponent(peer)}&range=${cur[1]}&interval=${cur[2]}`); } catch (e) { legend.textContent = label + " 抓不到"; return; }
  const ch = S.charts.get(i);
  if (!ch || !ch.kc || S.panes[i].sec !== sec || !pr.length) { if (!pr || !pr.length) legend.textContent = label + " 沒有資料"; return; }
  const col = "#4ba3ff";
  kcPeer(ch.kc, pr, col);
  const a = rows[rows.length - 1].close, b = pr[pr.length - 1].close, d = a - b;
  const me = sec.endsWith(".BITO") ? "BitoPro" : "MAX";
  legend.innerHTML = `<span style="color:${col}">━ ${esc(label)} ${nf(b, pxd(b))}</span> · 價差 ${esc(me)}−${esc(label)} <span class="${cls(d)}">${d > 0 ? "+" : ""}${nf(d, pxd(b))}（${pct(b ? d / b * 100 : 0)}）</span>`;
}

function chartTheme() {
  return {
    layout: { background: { color: "transparent" }, textColor: cssVar("--muted"), fontFamily: getComputedStyle(document.body).fontFamily, fontSize: 11 },
    grid: { vertLines: { visible: false }, horzLines: { color: cssVar("--row-line") } },
    rightPriceScale: { borderVisible: false }, timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false },
    crosshair: { mode: 0, vertLine: { color: cssVar("--line-3"), labelBackgroundColor: cssVar("--text-2") }, horzLine: { color: cssVar("--line-3"), labelBackgroundColor: cssVar("--text-2") } },
    localization: { locale: "zh-TW" },
  };
}

const EV_STYLE = { quake: ["#ff8a3d", "地震"], military: ["#ff4dd2", "軍機"], shipping: ["#3ad6d6", "航運"], cyclone: ["#4ba3ff", "氣旋"], fires: ["#ffa028", "野火"] };

/* hover tip shared by the event markers on the main chart */
function chartTip(i) {
  const box = paneEl(i) && $(".chart-box", paneEl(i));
  if (!box) return null;
  let tip = $(".ev-tip", box);
  if (!tip) { tip = h("div", { class: "ev-tip hidden" }); box.append(tip); }
  return { box, tip };
}
function showTip(i, html, ev) {
  const t = chartTip(i); if (!t) return;
  if (!html) { t.tip.classList.add("hidden"); return; }
  t.tip.innerHTML = html; t.tip.classList.remove("hidden");
  const x = ev && ev.x != null ? ev.x : 40, y = ev && ev.y != null ? ev.y : 40;
  t.tip.style.left = Math.min(Math.max(8, x + 14), t.box.clientWidth - 300) + "px";
  t.tip.style.top = Math.max(8, y - 20) + "px";
}

async function overlayEvents(i, sec, rows) {
  let evs;
  try { evs = await api(`/api/world/events?symbol=${encodeURIComponent(sec)}&since=${rows[0].time}`); } catch (e) { return; }
  const c = S.charts.get(i);
  if (!c || !c.kc || S.panes[i].sec !== sec || !evs.length) return;
  const times = rows.map((r) => r.time);
  const byTime = new Map();
  for (const e of evs) {
    const t = times.find((x) => x >= e.date) || times[times.length - 1];
    if (!byTime.has(t)) byTime.set(t, []);
    byTime.get(t).push(e);
  }
  const markers = [...byTime.entries()].map(([t, es]) => {
    const [color, label] = EV_STYLE[es[0].kind] || ["#e6e6e6", "事件"];
    return { time: t, position: "aboveBar", color, shape: "arrowDown", text: es.length > 1 ? `${label}+${es.length - 1}` : label, evs: es };
  });
  kcMarkers(i, c.kc, markers, (m, ev) => showTip(i, m && m.evs.map((e) => `<div><b>${esc(e.date)} ${esc(e.title)}</b></div>`).join(""), ev));
}

/* ---------- 重大事件 on the chart */
const majorOn = (p) => (p.mev === undefined || p.mev === null ? (p.sec || "").startsWith("^") : !!p.mev);
const tStr = (t) => (typeof t === "string" ? t : t && t.year ? `${t.year}-${String(t.month).padStart(2, "0")}-${String(t.day).padStart(2, "0")}` : typeof t === "number" ? new Date(t * 1000).toISOString().slice(0, 10) : "");

async function overlayMajor(i, sec, rows) {
  let evs;
  try { evs = await api(`/api/events/markers?since=${rows[0].time}&s=${encodeURIComponent(sec)}`); } catch (e) { return; }
  const c = S.charts.get(i);
  if (!c || !c.kc || S.panes[i].sec !== sec || !evs.length) return;
  const times = rows.map((r) => r.time);
  const byTime = new Map();
  for (const e of evs) {
    const t = times.find((x) => x >= e.date);
    if (!t) continue;
    if (!byTime.has(t)) byTime.set(t, []);
    byTime.get(t).push(e);
  }
  const UP = cssVar("--up"), DN = cssVar("--down");
  const mk = [];
  for (const [t, es] of byTime) {
    const e = es.find((x) => x.kind === "history") || es.find((x) => x.kind === "move") || es[0];
    const short = e.label ? clip(e.title.replace(/（.*?）/g, ""), 7) + (es.length > 1 ? ` +${es.length - 1}` : "") : "";
    let m;
    if (e.kind === "move") m = { position: e.dir > 0 ? "belowBar" : "aboveBar", color: e.dir > 0 ? UP : DN, shape: e.dir > 0 ? "arrowUp" : "arrowDown", text: short };
    else if (e.kind === "fomc") m = { position: "belowBar", color: "#b48cff", shape: "square", text: "Fed" };
    else if (e.kind === "cbc") m = { position: "belowBar", color: "#3ad6d6", shape: "square", text: "央行" };
    else if (e.kind === "uscn") m = { position: "aboveBar", color: "#7bd88f", shape: "circle", text: "中美" };
    else if (e.kind === "drill") m = { position: "aboveBar", color: "#ff6b6b", shape: "square", text: "軍演" };
    else if (e.kind === "macro") m = { position: "belowBar", color: "#ff9f43", shape: "square", text: /CPI/.test(e.title) ? "CPI" : /非農/.test(e.title) ? "非農" : "PCE" };
    else if (e.kind === "history") m = { position: e.dir > 0 ? "belowBar" : "aboveBar", color: "#e6e6e6", shape: "circle", text: short };
    else m = { position: "aboveBar", color: "#ffd166", shape: "circle", text: short };
    mk.push({ time: t, ...m, evs: es });
  }
  const tipHtml = (es) => es.map((e) => `<div><b>${esc(e.date)} ${esc(e.title)}</b>` +
      (Object.values(e.moves || {}).length ? `<div class="ev-mv">${Object.values(e.moves).map((m) => `<span class="${cls(m.pct)}">${esc(m.name)} ${pct(m.pct, 1)}${m.kind === "week" ? "（5日）" : ""}</span>`).join(" ")}</div>` : "") +
      (e.summary ? `<div class="muted">${esc(e.summary)}</div>` : "") + `</div>`).join("") + `<div class="ev-hint">點一下看「大事」頁</div>`;
  kcMarkers(i, c.kc, mk, (m, ev) => showTip(i, m && tipHtml(m.evs), ev), (m) => {
    const el = paneEl(i);
    setPane(0, { fn: "EVENTS", evFocus: m.evs[0].id });
  });
}

function focusChartOn(i, date) {
  const c = S.charts.get(i);
  if (!c) return;
  if (c.kc) { kcFocus(c.kc, date); return; }
  const d = new Date(date + "T00:00:00Z");
  const f = (k) => new Date(d.getTime() + k * 86400000).toISOString().slice(0, 10);
  try { c.chart.timeScale().setVisibleRange({ from: f(-60), to: f(45) }); } catch (e) {}
}

/* ---------- TimesFM overlay（走勢主圖用 KLineChart；基金頁的面積圖仍是 Lightweight Charts） */
async function overlayForecast(i, sec, horizon, legend) {
  legend.textContent = "TimesFM 預測中…（第一次要載入模型）";
  let d;
  try { d = await api(`/api/forecast?s=${encodeURIComponent(sec)}&h=${horizon}`); }
  catch (e) { legend.innerHTML = `<span class="down">預測失敗：${esc(e.message).slice(0, 80)}</span>`; return; }
  const c = S.charts.get(i);
  if (!c || S.panes[i].sec !== sec) return;
  if (c.kc) kcBand(c.kc, d, "#4ba3ff"); else drawForecast(c.chart, d);
  const sm = d.summary;
  legend.innerHTML = `<span style="color:#4ba3ff">▒</span> ${esc(d.model)} ${d.horizon}日：中位數 <b class="${cls(sm.change_pct)}">${nf(sm.median_end, pxd(sm.median_end))}（${pct(sm.change_pct)}）</b>
    · 80% ${nf(sm.p10_end, pxd(sm.p10_end))}–${nf(sm.p90_end, pxd(sm.p90_end))} · 收高機率 ${Math.round(sm.p_up * 100)}%`;
  legend.title = "TimesFM 只根據過去價格做統計預測，不含新聞與基本面；色帶是 P10–P90（80%）區間，橘色虛線是中位數";
}

function drawForecast(chart, d) {
  const bg = cssVar("--panel-2"), band = "#4ba3ff";
  const start = { time: d.last_date, value: d.last };
  const hi = chart.addAreaSeries({ lineColor: band + "99", topColor: band + "38", bottomColor: band + "38", lineWidth: 1,
    priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
  hi.setData([start, ...d.forecast.map((x) => ({ time: x.date, value: x.p90 }))]);
  const lo = chart.addAreaSeries({ lineColor: band + "99", topColor: bg, bottomColor: bg, lineWidth: 1,
    priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false });
  lo.setData([start, ...d.forecast.map((x) => ({ time: x.date, value: x.p10 }))]);
  const med = chart.addLineSeries({ color: "#ffa028", lineWidth: 2, lineStyle: 2, priceLineVisible: false, title: "TimesFM" });
  med.setData([start, ...d.forecast.map((x) => ({ time: x.date, value: x.median }))]);
  chart.timeScale().fitContent();
}

/* ---------- Kronos overlay：中位路徑的 K 棒（半透明）＋ 收盤 P10–P90 */
async function overlayKronos(i, sec, horizon, legend) {
  legend.textContent = "Kronos 抽樣中…（第一次要載入模型）";
  let d;
  try { d = await api(`/api/kronos?s=${encodeURIComponent(sec)}&h=${horizon}`); }
  catch (e) { legend.innerHTML = `<span class="down">Kronos 失敗：${esc(e.message).slice(0, 80)}</span>`; return; }
  const c = S.charts.get(i);
  if (!c || !c.kc || S.panes[i].sec !== sec) return;
  kcKronos(c.kc, d);
  const sm = d.summary;
  legend.innerHTML = `${esc(d.model)} ${d.horizon}日：收盤中位數 <b class="${cls(sm.change_pct)}">${nf(sm.median_end, pxd(sm.median_end))}（${pct(sm.change_pct)}）</b>
    · 80% ${nf(sm.p10_end, pxd(sm.p10_end))}–${nf(sm.p90_end, pxd(sm.p90_end))} · ${Math.round(sm.p_up * 100)}% 路徑收高`;
  legend.title = `Kronos 抽樣 ${d.samples} 條路徑：半透明 K 棒是中位路徑，紫色虛線是收盤 P10／P90。只看過去 K 線，不含新聞與基本面。`;
}

/* ---------- DES */
async function renderDES(i, body, p) {
  body.innerHTML = `<div class="loading">載入 ${esc(p.sec)} 概況</div>`;
  try {
    const [d, q] = await Promise.all([api(`/api/des?s=${encodeURIComponent(p.sec)}`), api(`/api/quotes?s=${encodeURIComponent(p.sec)}`).then((x) => x[0])]);
    if (S.panes[i].sec !== p.sec) return;
    const kv = (k, v) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`;
    body.innerHTML = `<div class="des">
      <h3>${d.zhName ? esc(d.zhName) + " " : ""}<span style="${d.zhName ? "color:var(--muted);font-weight:400" : ""}">${esc(d.longName || d.shortName || p.sec)}</span></h3>
      <div class="sub">${esc(p.sec)} · ${esc(d.exchange || "")} · ${esc(d.sector || "")} / ${esc(d.industry || "")} · ${esc(d.country || "")}</div>
      <div>
        <div class="sec-title">價格</div>
        ${kv("現價", `<span class="${cls(q.pct)}">${nf(q.last, pxd(q.last))} ${pct(q.pct)}</span>`)}
        ${kv("52 週高 / 低", `${nf(d.fiftyTwoWeekHigh)} / ${nf(d.fiftyTwoWeekLow)}`)}
        ${kv("50 / 200 日均", `${nf(d.fiftyDayAverage)} / ${nf(d.twoHundredDayAverage)}`)}
        ${kv("Beta", nf(d.beta))}
        ${kv("平均量", big(d.averageVolume))}
        ${kv("分析師目標價", `${nf(d.targetMeanPrice)} (${d.numberOfAnalystOpinions ?? "—"} 位 · ${esc(d.recommendationKey || "—")})`)}
      </div>
      <div>
        <div class="sec-title">估值</div>
        ${kv("市值", big(d.marketCap) + " " + esc(d.currency || ""))}
        ${kv("企業價值", big(d.enterpriseValue))}
        ${kv("本益比 TTM / 預估", `${nf(d.trailingPE)} / ${nf(d.forwardPE)}`)}
        ${kv("股價淨值比", nf(d.priceToBook))}
        ${kv("股價營收比", nf(d.priceToSalesTrailing12Months))}
        ${kv("殖利率", d.dividendYield != null ? nf(d.dividendYield) + "%" : "—")}
        ${kv("EPS TTM / 預估", `${nf(d.trailingEps)} / ${nf(d.forwardEps)}`)}
      </div>
      <div>
        <div class="sec-title">獲利與體質</div>
        ${kv("毛利率", ratio(d.grossMargins))}
        ${kv("營益率", ratio(d.operatingMargins))}
        ${kv("淨利率", ratio(d.profitMargins))}
        ${kv("ROE / ROA", `${ratio(d.returnOnEquity)} / ${ratio(d.returnOnAssets)}`)}
        ${kv("營收成長", ratio(d.revenueGrowth))}
        ${kv("負債權益比", nf(d.debtToEquity))}
        ${kv("流動比", nf(d.currentRatio))}
        ${kv("自由現金流", big(d.freeCashflow))}
      </div>
      ${twProfileHtml(d.twProfile)}
      ${d.longBusinessSummary ? `<div class="summary"><div class="sec-title" style="margin:0 0 6px">公司簡介 <button class="mini-btn" data-tr="1">AI 翻成中文</button></div><div class="sum-text">${esc(d.longBusinessSummary)}</div></div>` : ""}
      ${d.website ? `<div><a href="${esc(d.website)}" target="_blank" rel="noopener">${esc(d.website)}</a> · 員工 ${big(d.fullTimeEmployees)}</div>` : ""}
    </div>`;
    const tb = $("[data-tr]", body);
    if (tb) tb.addEventListener("click", async () => {
      tb.disabled = true; tb.textContent = "翻譯中…";
      try { const r = await api("/api/translate", { method: "POST", json: { text: d.longBusinessSummary } }); $(".sum-text", body).textContent = r.text; tb.remove(); }
      catch (e) { tb.textContent = "翻譯失敗"; }
    });
    if (isUSStock(p.sec)) secFilings(i, $(".des", body), p.sec);
  } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}

const isUSStock = (s) => !!s && !isTW(s) && !isFund(s) && !/^\^|=X$|=F$|-USD$|\.[A-Z]{1,3}$/.test(s);

async function secFilings(i, box, sec) {
  const wrap = h("div", { class: "sec-box" }, h("div", { class: "sec-title" }, "SEC 最近申報（EDGAR 官方）"), h("div", { class: "loading" }, "讀取"));
  box.append(wrap);
  let d;
  try { d = await api(`/api/sec/filings?s=${encodeURIComponent(sec)}&limit=15`); } catch (e) { wrap.lastChild.replaceWith(h("div", { class: "muted" }, e.message)); return; }
  if (S.panes[i].sec !== sec) return;
  if (!d.enabled) { wrap.lastChild.replaceWith(h("div", { class: "muted" }, d.message)); return; }
  if (!d.filings.length) { wrap.lastChild.replaceWith(h("div", { class: "muted" }, "SEC 沒有這家公司的申報（可能不是在美國申報）")); return; }
  const t = h("table", { class: "grid" });
  t.innerHTML = `<thead><tr><th>申報日</th><th style="text-align:left">表單</th><th style="text-align:left">內容</th></tr></thead>`;
  const tb = h("tbody");
  for (const f of d.filings)
    tb.append(h("tr", {}, h("td", {}, f.date), h("td", { class: "nm" }, h("a", { href: f.url, target: "_blank", rel: "noopener noreferrer" }, f.form), " ", h("span", { class: "muted" }, f.form_zh)),
      h("td", { class: "nm" }, f.items.length ? f.items.map((x) => `${x.code} ${x.zh}`).join("；") : (f.report_date ? `期間 ${f.report_date}` : f.desc))));
  t.append(tb);
  wrap.lastChild.replaceWith(t);
}

function twProfileHtml(p) {
  if (!p) return "";
  const keys = [["公司名稱", "公司名稱"], ["產業別", "產業別"], ["市場", "市場"], ["董事長", "董事長"], ["總經理", "總經理"], ["發言人", "發言人"],
    ["成立日期", "成立日期"], ["上市日期", "上市日期"], ["上櫃日期", "上櫃日期"], ["實收資本額", "實收資本額"], ["營利事業統一編號", "統一編號"],
    ["住址", "地址"], ["網址", "網址"], ["ISIN", "ISIN"]];
  const rows = keys.filter(([k]) => p[k]).map(([k, l]) => {
    let v = String(p[k]);
    if (k === "實收資本額" && /^\d+$/.test(v)) v = big(+v) + " 元";
    if (k === "網址") v = `<a href="${esc(/^https?:/.test(v) ? v : "https://" + v)}" target="_blank" rel="noopener">${esc(v)}</a>`; else v = esc(v);
    return `<div class="kv"><span>${l}</span><span>${v}</span></div>`;
  });
  if (!rows.length) return "";
  return `<div class="tw-prof"><div class="sec-title">公司基本資料（證交所／櫃買中心）</div><div class="tw-grid">${rows.join("")}</div></div>`;
}

/* ---------- N */
async function renderN(i, body, p) {
  const lang = p.newsLang || (isTW(p.sec) ? "zh" : "en");
  body.innerHTML = `<div class="loading">載入 ${esc(showName(p.sec))} 新聞</div>`;
  try {
    const items = await api(`/api/news?s=${encodeURIComponent(p.sec)}&lang=${lang}`);
    if (S.panes[i].sec !== p.sec) return;
    body.innerHTML = "";
    const tools = h("div", { class: "ranges" },
      ...[["zh", "中文新聞"], ["en", "英文（Yahoo／Google）"]].map(([l, t]) => h("button", { class: l === lang ? "on" : "", onclick: () => { S.panes[i].newsLang = l; renderPane(i); } }, t)),
      h("span", { class: "legend" }),
      h("button", { onclick: () => { openSide("fingpt"); prefillEngine("fingpt", p.sec, { mode: "sentiment" }); } }, "FinGPT 情緒分析 ▸"));
    body.append(tools);
    if (!items.length) { body.append(h("div", { class: "empty" }, "沒有新聞")); return; }
    for (const n of items) {
      body.append(h("div", { class: "news-item" },
        h("span", { class: "t" }, timeAgo(n.time)),
        h("span", { class: "h" }, n.link ? h("a", { href: n.link, target: "_blank", rel: "noopener" }, n.title) : n.title),
        n.summary ? h("span", { class: "sum" }, n.summary) : null,
        h("span", { class: "src" }, n.publisher || "")));
    }
  } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}

/* ---------- FA */
async function renderFA(i, body, p) {
  const freq = p.faFreq || "yearly";
  if (isUSStock(p.sec) && p.faSrc === "sec") return renderFASec(i, body, p, freq);
  body.innerHTML = `<div class="loading">載入財報</div>`;
  try {
    const d = await api(`/api/fa?s=${encodeURIComponent(p.sec)}&freq=${freq}`);
    if (S.panes[i].sec !== p.sec) return;
    body.innerHTML = "";
    body.append(faBar(i, p, freq));
    const names = { income: "損益表", balance: "資產負債表", cashflow: "現金流量表" };
    const ZH = { "Total Revenue": "營業收入", "Gross Profit": "營業毛利", "Operating Income": "營業利益", "Net Income": "稅後淨利",
      "Diluted EPS": "稀釋每股盈餘", "EBITDA": "EBITDA", "Total Assets": "資產總額", "Total Liabilities Net Minority Interest": "負債總額",
      "Stockholders Equity": "股東權益", "Total Debt": "有息負債", "Cash And Cash Equivalents": "現金及約當現金",
      "Ordinary Shares Number": "流通在外股數", "Operating Cash Flow": "營業現金流", "Capital Expenditure": "資本支出",
      "Free Cash Flow": "自由現金流", "Repurchase Of Capital Stock": "買回庫藏股", "Cash Dividends Paid": "發放現金股利" };
    let any = false;
    for (const k of ["income", "balance", "cashflow"]) {
      const t = d[k]; if (!t || !t.rows || !t.rows.length) continue;
      any = true;
      const tbl = h("table", { class: "grid" });
      tbl.innerHTML = `<thead><tr><th>${names[k]}</th>${t.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
        <tbody>${t.rows.map((r) => `<tr><td class="nm" title="${esc(r[0])}">${esc(ZH[r[0]] || r[0])}</td>${r.slice(1).map((v) => `<td>${/EPS/.test(r[0]) ? nf(v) : big(v)}</td>`).join("")}</tr>`).join("")}</tbody>`;
      body.append(tbl);
    }
    if (!any) body.append(h("div", { class: "empty" }, "此標的沒有財報資料（指數／匯率／商品／ETF）"));
    body.append(h("div", { class: "hint", style: "padding:6px 10px" }, "資料來源：Yahoo Finance（依公司申報幣別）"));
  } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}

function faBar(i, p, freq) {
  const bar = h("div", { class: "ranges" }, ...[["yearly", "年度"], ["quarterly", "季度"]].map(([f, l]) =>
    h("button", { class: f === freq ? "on" : "", onclick: () => { S.panes[i].faFreq = f; renderPane(i); } }, l)));
  if (isUSStock(p.sec)) {
    bar.append(h("span", { class: "sep-s" }));
    [["yahoo", "Yahoo"], ["sec", "SEC 官方（含申報日）"]].forEach(([k, l]) =>
      bar.append(h("button", { class: (p.faSrc || "yahoo") === k ? "on" : "", onclick: () => { S.panes[i].faSrc = k; renderPane(i); } }, l)));
  }
  return bar;
}

async function renderFASec(i, body, p, freq) {
  body.innerHTML = `<div class="loading">讀取 SEC EDGAR XBRL 財報</div>`;
  let d;
  try { d = await api(`/api/sec/financials?s=${encodeURIComponent(p.sec)}&freq=${freq === "quarterly" ? "quarterly" : "annual"}`); }
  catch (e) { body.innerHTML = ""; body.append(faBar(i, p, freq), h("div", { class: "errbox" }, e.message)); return; }
  if (S.panes[i].sec !== p.sec) return;
  body.innerHTML = "";
  body.append(faBar(i, p, freq));
  if (d.error) { body.append(h("div", { class: "empty" }, d.error)); return; }
  const t = h("table", { class: "grid" });
  t.innerHTML = `<thead><tr><th>${esc(d.name || p.sec)}（${freq === "quarterly" ? "單季" : "年度"}）</th>${d.periods.map((x) => `<th title="${esc(x.form)} ${esc(x.fp || "")}">${esc(x.end)}<br><small style="color:var(--muted);font-weight:400">${esc(x.form)} · ${esc(x.filed)} 申報</small></th>`).join("")}</tr></thead>
    <tbody>${d.rows.map((r) => `<tr><td class="nm">${esc(r.label)}</td>${r.values.map((v) => `<td>${/每股/.test(r.label) ? nf(v) : big(v)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  body.append(h("div", { class: "hold-scroll" }, t),
    h("div", { class: "hint", style: "padding:6px 10px" }, "資料來源：SEC EDGAR XBRL（公司原始申報，美元）。每一期取「第一次申報」的數字與日期，可避免回測用到當時還沒公布的資料；季度欄只列單季（Q4 包含在年報）。"));
}

/* ---------- quote tables (monitors + watchlist) */
function volCell(r) {
  if (r.lots != null && isTW(r.symbol)) return nf(r.lots, 0) + "<small> 張</small>";
  return big(r.volume);
}

function quoteTable(rows, onRemove) {
  const tbl = h("table", { class: "grid" });
  tbl.innerHTML = `<thead><tr><th>代號</th><th style="text-align:left">名稱</th><th>成交</th><th>漲跌</th><th>漲跌幅</th><th>最高</th><th>最低</th><th>成交量</th>${onRemove ? "<th></th>" : ""}</tr></thead>`;
  const tb = h("tbody");
  for (const r of rows) {
    if (r.name) NAMES[r.symbol] = r.name;
    if (r.kind) KIND[r.symbol] = r.kind;
    const prev = S.lastPx[r.symbol]; S.lastPx[r.symbol] = r.last;
    const flash = prev != null && r.last != null && prev !== r.last ? (r.last > prev ? "flash-up" : "flash-down") : "";
    const tr = h("tr", { class: "click", ondblclick: () => run(`${r.symbol} GP`), onclick: () => quickOpen(r.symbol) });
    tr.innerHTML = `<td class="sym">${esc(r.symbol.replace(/\.TWO?$/, ""))}</td><td class="nm">${esc(r.name || "")}${r.kind === "ETF" ? ' <span class="tag">ETF</span>' : ""}</td>` +
      (r.error ? `<td colspan="6" class="down" style="text-align:left">${esc(r.error)}</td>` :
      `<td class="${flash}">${nf(r.last, pxd(r.last))}${r.indicative ? "<small>*</small>" : ""}</td><td class="${cls(r.chg)}">${r.chg > 0 ? "+" : ""}${nf(r.chg, pxd(r.last))}</td>
       <td class="${cls(r.pct)}">${pct(r.pct)}</td><td>${nf(r.high, pxd(r.last))}</td><td>${nf(r.low, pxd(r.last))}</td><td>${volCell(r)}</td>`);
    if (onRemove) tr.append(h("td", {}, h("span", { class: "x", title: "移除", onclick: (e) => { e.stopPropagation(); onRemove(r.symbol); } }, "✕")));
    tb.append(tr);
  }
  tbl.append(tb);
  return tbl;
}

function quickOpen(sym, fn) {
  if (isFund(sym)) fn = "FUNDD";
  setPane(0, { sec: sym, fn: fn || DEF_FN() });
}

async function renderMon(i, body, p) {
  if (p.fn === "CRYPTO" && p.cxV) return renderCx(i, body, p);
  body.innerHTML = `<div class="loading">載入 ${esc(MON_TITLE[p.fn] || p.fn)}</div>`;
  try {
    const d = await api(`/api/monitor/${p.fn}`);
    if (S.panes[i].fn !== p.fn) return;
    $(".pane-name", paneEl(i)).textContent = "";
    body.innerHTML = "";
    if (p.fn === "MAG7" || p.fn === "TW") body.append(h("div", { class: "ranges" }, h("span", { class: "grow" }),
      h("button", { onclick: () => setPane(i, { fn: "SECTOR", secMkt: p.fn === "TW" ? "tw" : "us", secSel: "" }) }, `🥧 ${p.fn === "TW" ? "台股" : "美股"}產業分布 ▸`)));
    if (p.fn === "CRYPTO") body.append(cxTabs(i, ""));
    body.append(quoteTable(d.rows));
    if (p.fn === "CRYPTO") body.append(moodCard());
    if (d.rows.some((r) => r.indicative)) body.append(h("div", { class: "hint", style: "padding:4px 10px" }, "* 試算價：該時點無成交，以最佳買賣價中間值顯示"));
  } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}

async function renderW(i, body) {
  const wl = S.settings.watchlist || [];
  const inp = h("input", { placeholder: "加入：2330、台積電、0056、AAPL、BTC-USD…" });
  const add = async () => {
    const s = await resolveSec(inp.value); if (!s) { flash("找不到這個標的"); return; }
    if (isFund(s)) { flash("自選清單目前只放股票／ETF／指數，基金請用 基金 指令"); return; }
    if (!wl.includes(s)) wl.push(s);
    S.settings = await api("/api/settings", { method: "PUT", json: { watchlist: wl } });
    renderPane(i); navWatch();
  };
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") add(); });
  body.innerHTML = "";
  body.append(h("div", { class: "wl-add" }, inp, h("button", { class: "btn ghost", onclick: add }, "＋ 加入")));
  if (!wl.length) { body.append(h("div", { class: "empty" }, "自選清單是空的")); return; }
  const holder = h("div", {}, h("div", { class: "loading" }, "報價"));
  body.append(holder);
  try {
    const rows = await api(`/api/quotes?s=${encodeURIComponent(wl.join(","))}`);
    holder.innerHTML = "";
    holder.append(quoteTable(rows, async (sym) => {
      S.settings = await api("/api/settings", { method: "PUT", json: { watchlist: wl.filter((x) => x !== sym) } });
      renderPane(i); navWatch();
    }));
    $(".pane-name", paneEl(i)).textContent = "";
  } catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}

/* ---------- ETF 總覽 */
const ETF_CATS = ["", "股票型", "高股息", "債券", "主動式", "槓桿/反向", "期貨/商品"];
const ETF_SORTS = [["scale", "規模"], ["premium", "溢價"], ["discount", "折價"], ["creation", "淨申購"], ["redemption", "淨買回"], ["code", "代號"]];

async function renderETFMon(i, body, p) {
  const st = p.etf || (p.etf = { sort: "scale", cat: "", q: "" });
  body.innerHTML = "";
  const bar = h("div", { class: "ranges" });
  ETF_CATS.forEach((c) => bar.append(h("button", { class: st.cat === c ? "on" : "", onclick: () => { st.cat = c; renderPane(i); } }, c || "全部")));
  bar.append(h("span", { class: "legend" }, "排序"));
  ETF_SORTS.forEach(([k, l]) => bar.append(h("button", { class: st.sort === k ? "on" : "", onclick: () => { st.sort = k; renderPane(i); } }, l)));
  const q = h("input", { class: "mini-input", placeholder: "代號／名稱篩選", value: st.q });
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { st.q = q.value.trim(); renderPane(i); } });
  bar.append(q, h("button", { onclick: () => setPane(i, { fn: "ETFCMP" }) }, "比較幾檔 ▸"));
  body.append(bar);
  const holder = h("div", {}, h("div", { class: "loading" }, "載入證交所 ETF 淨值揭露"));
  body.append(holder);
  try {
    const d = await api(`/api/tw/etfs?sort=${st.sort}&category=${encodeURIComponent(st.cat)}&q=${encodeURIComponent(st.q)}`);
    if (S.panes[i].fn !== "ETFM") return;
    const dt = d.date ? `${d.date.slice(0, 4)}-${d.date.slice(4, 6)}-${d.date.slice(6)}` : "";
    $(".pane-name", paneEl(i)).textContent = `${d.count} 檔 · ${dt} · 單擊看 ETF 資料`;
    const tbl = h("table", { class: "grid" });
    tbl.innerHTML = `<thead><tr><th>代號</th><th style="text-align:left">名稱</th><th>市價</th><th>預估淨值</th><th>折溢價</th><th>前日淨值</th><th>規模(億)</th><th>單位數增減</th><th style="text-align:left">類別</th><th>時間</th></tr></thead>`;
    const tb = h("tbody");
    for (const r of d.rows) {
      NAMES[r.symbol] = r.name; KIND[r.symbol] = "ETF";
      const prem = r.premium == null ? "" : Math.abs(r.premium) >= 1 ? "warn" : "";
      const tr = h("tr", { class: "click", onclick: () => quickOpen(r.symbol, "ETF"), ondblclick: () => setPane(i, { sec: r.symbol, fn: "ETF" }) });
      tr.innerHTML = `<td class="sym">${esc(r.code)}</td><td class="nm">${esc(r.name)}</td><td>${nf(r.price)}</td><td>${nf(r.est_nav)}</td>
        <td class="${cls(r.premium)} ${prem}">${pct(r.premium)}</td><td>${r.prior_nav != null ? nf(r.prior_nav, 2) : esc(r.prior_nav_text || "—")}</td>
        <td>${r.scale ? nf(r.scale / 1e8, 0) : "—"}</td><td class="${cls(r.units_chg)}">${r.units_chg != null ? (r.units_chg > 0 ? "+" : "") + nf(r.units_chg / 1000, 0) + "<small>千</small>" : "—"}</td>
        <td class="nm">${esc(r.category)}</td><td>${esc(r.time || "")}</td>`;
      tb.append(tr);
    }
    tbl.append(tb);
    holder.innerHTML = "";
    holder.append(tbl);
    holder.append(h("div", { class: "hint", style: "padding:6px 10px" }, "預估淨值與折溢價：各投信揭露（證交所 ETF 淨值揭露專區，約 15 秒更新）。折溢價 ±1% 以上標示；單位數增減 ＝ 淨申購／淨買回。"));
  } catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}

/* ---------- ETF 資料 */
async function renderETF(i, body, p) {
  const code = p.sec.replace(/\.TWO?$/, "");
  body.innerHTML = `<div class="loading">載入 ${esc(code)} ETF 資料</div>`;
  try {
    const d = await api(`/api/tw/etf?code=${encodeURIComponent(code)}`);
    if (S.panes[i].sec !== p.sec) return;
    const q = d.quote || {}, n = d.nav || {}, inf = d.info || {}, dv = d.dividends || {};
    NAMES[p.sec] = d.name || NAMES[p.sec]; KIND[p.sec] = "ETF";
    const kv = (k, v) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`;
    const premCls = n.premium == null ? "" : Math.abs(n.premium) >= 1 ? "warn" : cls(n.premium);
    body.innerHTML = `<div class="des">
      <h3>${esc(code)} ${esc(d.name || "")} <span class="tag">${esc(d.category || "ETF")}</span></h3>
      <div class="sub">${esc(inf["基金名稱"] || "")}${inf["經理公司"] ? " · " + esc(inf["經理公司"]) : ""}</div>
      <div class="etf-hero">
        <div><div class="lbl">市價</div><div class="big ${cls(q.pct)}">${nf(q.last)}</div><div class="${cls(q.pct)}">${q.chg > 0 ? "+" : ""}${nf(q.chg)}（${pct(q.pct)}）</div></div>
        <div><div class="lbl">預估淨值</div><div class="big">${nf(n.est_nav, 2)}</div><div class="muted">前日 ${n.prior_nav != null ? nf(n.prior_nav, 2) : esc(n.prior_nav_text || "—")}</div></div>
        <div><div class="lbl">折溢價</div><div class="big ${premCls}">${pct(n.premium)}</div><div class="muted">${n.premium == null ? "" : n.premium >= 1 ? "溢價偏高，留意追價" : n.premium <= -1 ? "折價" : "接近淨值"}</div></div>
        <div><div class="lbl">規模</div><div class="big">${n.scale ? nf(n.scale / 1e8, 0) + "<small> 億</small>" : "—"}</div><div class="${cls(n.units_chg)}">單位 ${n.units_chg != null ? (n.units_chg > 0 ? "+" : "") + big(n.units_chg) : "—"}</div></div>
        <div><div class="lbl">近一年配息</div><div class="big">${dv.ttm ? nf(dv.ttm, 3) : "—"}</div><div class="muted">${esc(dv.frequency || "")}${dv.yield_ttm != null ? " · 殖利率 " + nf(dv.yield_ttm) + "%" : ""}</div></div>
      </div>
      <div>
        <div class="sec-title">基本資料</div>
        ${kv("經理公司", esc(inf["經理公司"] || "—"))}
        ${kv("成立日期", esc(inf["基金成立日期"] || inf["成立日期"] || "—"))}
        ${kv("分類", esc(inf["分類"] || inf["基金類型"] || "—"))}
        ${kv("追蹤指數", esc(inf["追蹤指數"] || inf["標的指數/追蹤指數名稱"] || "—"))}
        ${kv("配息", esc(inf["配息"] || dv.frequency || "—"))}
        ${inf["經理人"] ? kv("經理人", esc(inf["經理人"])) : ""}
        ${inf["保管機構"] ? kv("保管機構", esc(inf["保管機構"])) : ""}
        ${kv("成交量", q.lots != null ? nf(q.lots, 0) + " 張" : "—")}
        ${kv("淨值資料時間", esc(`${n.date || ""} ${n.time || ""}`))}
      </div>
      <div>
        <div class="sec-title">配息紀錄（除息日・每單位）</div>
        <div class="div-list">${(dv.items || []).slice(0, 12).map((x) => `<div class="kv"><span>${esc(x.date)}</span><span>${nf(x.amount, 3)}</span></div>`).join("") || '<div class="muted">無配息紀錄</div>'}</div>
      </div>
      <div class="hold-wrap" style="grid-column:1/-1"><div class="sec-title">成分股 <span class="muted" id="holdMeta"></span>
        <button class="mini-btn" data-q="0">每月前十大</button><button class="mini-btn" data-q="1">每季全部（&gt;1%）</button></div>
        <div class="holdings"><div class="loading">查詢投信投顧公會基金投資明細（第一次較慢）</div></div></div>
      <div style="grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap">
        <button class="btn ghost" data-act="gp">走勢圖</button><button class="btn ghost" data-act="n">新聞</button>
        <button class="btn ghost" data-act="ask">問 AI 這檔 ETF</button><button class="btn ghost" data-act="fg">FinGPT 新聞情緒</button>
        <button class="btn ghost" data-act="w">加入自選</button>
      </div>
    </div>`;
    const acts = { gp: () => quickOpen(p.sec, "GP"), n: () => quickOpen(p.sec, "N"),
      ask: () => { setFocus(i); askSend(`請分析 ${code} ${d.name || ""} 這檔 ETF：折溢價、規模與申贖趨勢、配息與殖利率、成分股集中度，適合什麼樣的投資人？`); },
      fg: () => { openSide("fingpt"); prefillEngine("fingpt", p.sec, { mode: "sentiment" }); },
      w: async () => { const wl = S.settings.watchlist || []; if (!wl.includes(p.sec)) { wl.push(p.sec); S.settings = await api("/api/settings", { method: "PUT", json: { watchlist: wl } }); navWatch(); flash("已加入自選"); } } };
    $$("[data-act]", body).forEach((b) => b.addEventListener("click", acts[b.dataset.act]));
    const loadHold = async (quarterly) => {
      const box = $(".holdings", body);
      box.innerHTML = `<div class="loading">查詢成分股</div>`;
      try {
        const hd = await api(`/api/tw/etf/holdings?code=${encodeURIComponent(code)}&quarterly=${quarterly}`);
        if (hd.error && !hd.items) { box.innerHTML = `<div class="muted" style="padding:6px 0">${esc(hd.error)}</div>`; return; }
        $("#holdMeta", body).textContent = `${hd.scope} · ${hd.period.slice(0, 4)}-${hd.period.slice(4)} · 合計 ${nf(hd.total_pct)}%`;
        const max = Math.max(...hd.items.map((x) => x.pct || 0), 1);
        box.innerHTML = `<table class="grid"><thead><tr><th>#</th><th style="text-align:left">標的</th><th style="text-align:left">種類</th><th>占淨值</th><th style="text-align:left;width:30%"></th><th>金額</th></tr></thead><tbody>${
          hd.items.map((x) => `<tr class="${/^\d{4,6}$/.test(x.code) ? "click" : ""}" data-code="${esc(x.code)}"><td>${x.rank}</td><td class="nm">${esc(x.name)} <small>${esc(x.code)}</small></td><td class="nm">${esc(x.kind)}</td><td>${nf(x.pct)}%</td>
            <td style="text-align:left"><div class="bar" style="width:${(x.pct || 0) / max * 100}%"></div></td><td>${x.amount ? nf(x.amount / 1e8, 1) + " 億" : "—"}</td></tr>`).join("")}</tbody></table>`;
        $$("tr[data-code]", box).forEach((tr) => /^\d{4,6}$/.test(tr.dataset.code) && tr.addEventListener("click", () => run(`${tr.dataset.code} GP`).catch(() => {})));
      } catch (e) { box.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
    };
    $$("[data-q]", body).forEach((b) => b.addEventListener("click", () => loadHold(b.dataset.q === "1")));
    loadHold(false);
  } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}

/* ---------- 基金搜尋 */
async function renderFundSearch(i, body, p) {
  const st = p.fund || (p.fund = { region: "" });
  body.innerHTML = "";
  const inp = h("input", { placeholder: "基金名稱、公司或 ISIN，例如：安聯 台灣科技、貝萊德 世界科技、PIMCO", value: p.q || "" });
  const go = () => { S.panes[i].q = inp.value.trim(); try { localStorage.setItem("ft.fundQ", S.panes[i].q); } catch (e) {} savePanes(); renderPane(i); };
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  body.append(h("div", { class: "wl-add" }, inp, h("button", { class: "btn ghost", onclick: go }, "搜尋")));
  const bar = h("div", { class: "ranges" });
  [["", "全部"], ["境內", "境內基金"], ["境外", "境外基金"], ["期信", "期貨信託"]].forEach(([r, l]) =>
    bar.append(h("button", { class: st.region === r ? "on" : "", onclick: () => { st.region = r; renderPane(i); } }, l)));
  const stat = h("span", { class: "legend" });
  bar.append(stat);
  body.append(bar);
  api("/api/funds/status").then((s) => { stat.textContent = `${nf(s.funds, 0)} 檔 · 淨值 ${s.nav_span && s.nav_span[1] ? s.nav_span[1] : "—"} · 更新 ${(s.refreshed || "—").replace("T", " ")}`; }).catch(() => {});
  if (!p.q) {
    body.append(h("div", { class: "empty" }, "輸入關鍵字搜尋境內、境外、期貨信託基金（資料：投信投顧公會、集保結算所，每日更新）。"));
    setTimeout(() => inp.focus(), 30);
    return;
  }
  try { localStorage.setItem("ft.fundQ", p.q); } catch (e) {}
  const holder = h("div", {}, h("div", { class: "loading" }, "搜尋中"));
  body.append(holder);
  try {
    const rows = await api(`/api/funds/search?q=${encodeURIComponent(p.q)}&region=${encodeURIComponent(st.region)}`);
    $(".pane-name", paneEl(i)).textContent = `「${p.q}」${rows.length} 筆 · 單擊看淨值走勢`;
    holder.innerHTML = "";
    if (!rows.length) { holder.append(h("div", { class: "empty" }, "找不到符合的基金")); return; }
    const tbl = h("table", { class: "grid" });
    tbl.innerHTML = `<thead><tr><th style="text-align:left">基金名稱</th><th>淨值</th><th>日漲跌</th><th>1月</th><th>1年</th><th>日期</th></tr></thead>`;
    const tb = h("tbody");
    for (const f of rows) {
      const sym = "FUND:" + f.id; NAMES[sym] = f.name;
      const tr = h("tr", { class: "click", onclick: () => quickOpen(sym, "FUNDD"), ondblclick: () => setPane(i, { sec: sym, fn: "FUNDD" }) });
      tr.innerHTML = `<td class="nm wrapname">${esc(f.name)}<br><small class="muted">${esc(f.region)} · ${esc(f.company || "")} · ${esc(f.currency || "")}</small></td>
        <td>${nf(f.nav, 4)}</td><td class="${cls(f.pct)}">${pct(f.pct)}</td><td class="${cls(f.r1m)}">${f.r1m != null ? pct(f.r1m) : "…"}</td>
        <td class="${cls(f.r1y)}">${f.r1y != null ? pct(f.r1y) : "…"}</td><td>${esc(f.date || "")}</td>`;
      tb.append(tr);
    }
    tbl.append(tb);
    holder.append(tbl);
    if (rows.some((f) => (f.n_navs || 0) < 60)) {
      holder.append(h("div", { class: "legend", style: "padding:6px 8px" },
        "「…」＝本機還沒有這檔的歷史淨值：已在背景從 Yahoo／Morningstar 補（依 ISIN），約 1 分鐘後按「搜尋」重新整理；點進去看單檔也會立刻補。"));
      if (!p.fundRetry) { S.panes[i].fundRetry = true; setTimeout(() => { if (S.panes[i].fn === "FUNDS" && S.panes[i].q === p.q) renderPane(i); }, 45000); }
    }
  } catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}

/* ---------- 基金資料 */
async function renderFund(i, body, p) {
  const id = p.sec.replace(/^FUND:/, "");
  body.classList.add("chart");
  body.innerHTML = `<div class="loading">載入基金</div>`;
  try {
    const f = await api(`/api/funds/detail?id=${encodeURIComponent(id)}`);
    if (S.panes[i].sec !== p.sec) return;
    NAMES[p.sec] = f.name;
    $(".pane-sec", paneEl(i)).textContent = "基金";
    $(".pane-name", paneEl(i)).textContent = f.name;
    const r = f.returns || {};
    body.innerHTML = "";
    body.append(h("div", { class: "qhead", html: `<span class="px">${nf(f.nav, 4)}</span><span class="chg ${cls(f.pct)}">${pct(f.pct)}</span>
      <span class="meta">${esc(f.currency || "")} · 淨值日 ${esc(f.date || "—")} · ${esc(f.region)} · ${esc(f.company || "")} · ${esc(f.code || "")} ${esc(f.isin || "")}</span>` }));
    body.append(h("div", { class: "ret-row", html: ["1週", "1月", "3月", "6月", "今年", "1年", "3年"].map((k) =>
      `<div><span>${k}</span><b class="${cls(r[k])}">${r[k] != null ? pct(r[k]) : "—"}</b></div>`).join("") }));
    const box = h("div", { class: "chart-box" });
    body.append(box);
    let lastQ = ""; try { lastQ = localStorage.getItem("ft.fundQ") || ""; } catch (e) {}
    body.append(h("div", { class: "ranges" },
      lastQ ? h("button", { title: "回到基金搜尋結果", onclick: () => setPane(i, { fn: "FUNDS", q: lastQ }) }, `← 「${lastQ}」搜尋結果`) : null,
      h("span", { class: "legend", style: "margin-left:0" }, `資料：${f.source || "—"}；共 ${f.history.length} 筆${f.history.length < 60 ? `（Yahoo／Morningstar 找不到這檔的歷史${f.isin ? `（ISIN ${f.isin}）` : ""}；官方開放資料只有近期淨值，本機每天累積）` : ""}`),
      h("span", { class: "legend fc-legend" }),
      h("button", { class: p.fc ? "on" : "", onclick: () => { S.panes[i].fc = p.fc ? 0 : 30; renderPane(i); } }, "🔮 預測 30 日"),
      h("button", { onclick: () => { setFocus(i); askSend(`請分析這檔基金：${f.name}。依淨值走勢與各期間報酬說明表現、波動與目前位置，並提醒該注意的地方。`); } }, "問 AI 這檔基金 ▸")));
    if (f.history.length === 1) {
      box.innerHTML = `<div class="empty">目前只有 ${esc(f.history[0][0])} 一筆淨值，還畫不出走勢。<br>${f.isin ? `已用 ISIN ${esc(f.isin)} 向 Yahoo／Morningstar 查詢，找不到歷史；` : ""}本機會每天累積官方淨值。</div>`;
    } else if (f.history.length) {
      requestAnimationFrame(() => {
        const chart = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true });
        const up = (f.history[f.history.length - 1][1] >= f.history[0][1]);
        const s = chart.addAreaSeries({ lineColor: cssVar(up ? "--up" : "--down"), topColor: cssVar(up ? "--up" : "--down") + "40", bottomColor: "#00000000", lineWidth: 2, priceFormat: { type: "price", precision: 4, minMove: 0.0001 } });
        s.setData(f.history.map(([t, v]) => ({ time: t, value: v })));
        chart.timeScale().fitContent();
        S.charts.set(i, { chart, fit: () => chart.timeScale().fitContent() });
        if (p.fc) {
          if (f.history.length < 64) $(".fc-legend", body).textContent = "淨值歷史少於 64 筆，還不能預測";
          else overlayForecast(i, p.sec, p.fc, $(".fc-legend", body));
        }
      });
    } else box.innerHTML = `<div class="empty">尚無淨值歷史</div>`;
  } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}

/* ---------- 世界事件（God's Eye View） */
async function renderWorld(i, body, p) {
  body.innerHTML = `<div class="loading">讀取 God's Eye View 世界訊號</div>`;
  let st, lt, evs;
  try {
    [st, lt, evs] = await Promise.all([api("/api/world/status"), api("/api/world/latest"), api("/api/world/events?days=30")]);
  } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "WORLD") return;
  S.panes[i].worldAt = Date.now();
  const g = st.gev || {};
  const pub = lt.public_url || g.public_url;
  body.innerHTML = "";
  const bar = h("div", { class: "ranges" },
    h("span", { class: "legend", style: "margin-left:0" }, g.ok ? `● God's Eye View 已連線（${g.tools} 個工具）` : `● 連不到 God's Eye View：${g.error || ""}`),
    h("span", { class: "legend" }, `快照 ${nf(st.snapshots, 0)} 筆 · ${st.days} 天 · 最近 ${(st.last || "—").slice(0, 16).replace("T", " ")} UTC（成功 ${st.last_ok || "—"}）· 每 ${st.interval_min} 分鐘`),
    h("button", { onclick: async (e) => { e.target.disabled = true; e.target.textContent = "更新中…"; try { await api("/api/world/refresh", { method: "POST" }); } catch (x) {} renderPane(i); } }, "立即更新"),
    pub ? h("button", { onclick: () => window.open(pub, "_blank", "noopener") }, "開啟上帝視角 ↗") : null,
    pub ? h("button", { class: p.globe ? "on" : "", onclick: () => { S.panes[i].globe = !p.globe; renderPane(i); } }, "🌍 視窗內顯示") : null);
  bar.firstChild.style.color = g.ok ? "var(--ok)" : "var(--bad)";
  body.append(bar);
  if (p.globe && pub) {
    body.append(h("iframe", { class: "gev-frame", src: `${pub}/?embed=1`, allow: "fullscreen", loading: "lazy" }));
  }
  const tbl = h("table", { class: "grid world" });
  tbl.innerHTML = `<thead><tr><th style="text-align:left">區域</th><th style="text-align:left">為什麼重要</th><th style="text-align:left">最新訊號</th></tr></thead>`;
  const tb = h("tbody");
  const regions = await api("/api/world/regions").catch(() => []);
  for (const rg of regions) {
    const checks = (lt.latest || {})[rg.id] || {};
    const cells = rg.checks.map((c) => {
      const d = checks[c.id];
      if (!d) return `<div class="wl-line muted">${esc(c.label)}：尚無資料</div>`;
      if (!d.ok) return `<div class="wl-line muted">${esc(c.label)}：無法取得（${esc((d.summary || "").slice(0, 60))}）</div>`;
      const base = d.base != null && d.base_n >= 6 ? d.base : null;
      const hot = base != null && ((d.metric >= Math.max(4, 1.8 * base)) || (base >= 6 && d.metric <= 0.5 * base));
      const big = c.id.startsWith("quake") && d.metric >= 6;
      const link = d.view_url ? ` <a href="${esc(d.view_url)}" target="_blank" rel="noopener" title="在上帝視角看">🌐</a>` : "";
      return `<div class="wl-line ${hot || big ? "warn" : ""}"><b>${esc(c.label)}</b>　${esc(d.summary)}${base != null ? `<small>（平常約 ${nf(base, 0)}）</small>` : ""}${link}</div>`;
    }).join("");
    const tr = h("tr");
    tr.innerHTML = `<td class="nm" style="color:var(--amber)">${esc(rg.name)}</td><td class="nm wrap">${esc(rg.why)}</td><td class="wrap">${cells}</td>`;
    tb.append(tr);
  }
  tbl.append(tb);
  body.append(tbl);
  body.append(h("div", { class: "sec-title", style: "margin:10px 10px 4px" }, "近 30 天值得注意的事件"));
  if (!evs.length) body.append(h("div", { class: "empty" }, "沒有超過門檻的事件（M6+ 地震、氣旋、軍機或航運量明顯偏離平常）。剛裝好時需要先累積約一天的歷史才能判斷「異常」。"));
  for (const e of evs.slice(0, 40)) {
    const [color, label] = EV_STYLE[e.kind] || ["#e6e6e6", "事件"];
    body.append(h("div", { class: "news-item" }, h("span", { class: "t" }, e.date),
      h("span", { class: "h" }, h("b", { style: `color:${color}` }, `[${label}] `), e.title),
      e.detail ? h("span", { class: "sum" }, e.detail) : null, h("span", { class: "src" }, e.region_name)));
  }
  body.append(h("div", { class: "hint", style: "padding:8px 10px" },
    "資料：God's Eye View（USGS、adsb.lol、adsb.fi、AISStream、NOAA NHC、WFIGS、Launch Library 2）。這些是感測資料，不是新聞；TradingAgents 與 TimesFM 分析時會自動帶入相關區域。西太平洋颱風不在 NHC 資料內；船舶需要 AISStream 金鑰。",
    " 備援軍機資料：", h("a", { href: "https://adsb.fi", target: "_blank", rel: "noopener" }, "adsb.fi"), "。"));
}

function renderHelp(i, body) {
  body.innerHTML = `<div class="help">
  <h4>指令（直接打字進入指令列，Enter 或 GO 執行；中文名稱、代號都可以）</h4>
  <table>
    <tr><td>產業分布（SECTOR）· 產業 美股 · 產業 台股</td><td>美股（Nasdaq 產業分類，另獨立出運輸航運、農業）與台股（證交所產業別）各產業的市值占比圓餅圖、今日漲跌；點產業看成分股（市值、產業內與市場占比），單擊成分股在下一格看圖</td></tr>
    <tr><td>台灣總經（TWMACRO）· 台經 · 景氣燈號</td><td>國發會景氣對策信號（分數與燈號）、領先／同時指標、經濟成長率、CPI／核心 CPI、失業率、央行重貼現率、隔夜拆款利率、M1B／M2 年增率（含黃金／死亡交叉）；點一列看長期走勢，可疊加權指數</td></tr>
    <tr><td>總經（MACRO）· 總經 DGS10</td><td>美國總經（FRED 官方）：Fed 利率、美債殖利率與利差、CPI／PCE、失業率、非農、GDP、信心、衰退機率、信用利差、VIX、美元、M2、油價；點一列看長期走勢（可加上 Fed 決策標記）</td></tr>
    <tr><td>紀錄（LEDGER）· 紀錄 2330</td><td>AI 預測追蹤（以前叫「分析紀錄」）：每次 AI 分析的時間、Agent／模型、標的、結論；5／20／60 個交易日後自動用實際股價核對對錯與超額報酬；各 Agent 命中率；「🤖 AI 檢討」整理成給該 Agent 的提醒，下次分析自動帶入（可關）</td></tr>
    <tr><td>大事（EVENTS）</td><td>重大事件：近一年指數大漲大跌（自動偵測）、Fed 利率決策日、你自己加的事件，附當時新聞與 AI 摘要；指數走勢圖預設顯示「📌 大事」標記（滑過看說明、點一下跳到這頁）</td></tr>
    <tr><td>焦點（FOCUS）</td><td>今日焦點：主要指數、供應鏈題材漲跌排行、強弱勢股、三大法人、自動標上題材的新聞、我的持股今日損益、AI 今日重點</td></tr>
    <tr><td>供應鏈 · 供應鏈 CoWoS · 供應鏈 奇鋐（SC）</td><td>供應鏈地圖：AI 資料中心／半導體／記憶體／高速網路／電力散熱，上游 → 下游，色塊是成分股今日平均漲跌；點環節看公司與上下游。個股視窗的「⛓ 供應鏈」直接跳到它所在的環節</td></tr>
    <tr><td>持股（HOLD）或右上 👤</td><td>我的持股：要登入，每個帳號只看得到自己的；損益、今日損益、權重、供應鏈曝險、匯出 CSV</td></tr>
    <tr><td>台積電 · 2330 · 2330 走勢 · NVDA</td><td>價格走勢（K 線＋月線、季線）。台股可打中文名稱或代號</td></tr>
    <tr><td>&lt;標的&gt; 盤中 · 概況 · 新聞 · 財報</td><td>盤中走勢／公司概況（台股含證交所公司資料）／中文新聞／財報（中文科目）</td></tr>
    <tr><td>ETF</td><td>台股 ETF 總覽：預估淨值、折溢價、規模、淨申購／買回，可依類別與排序篩選</td></tr>
    <tr><td>0056 · 00878 · 00679B</td><td>ETF 走勢；「概況」會顯示 ETF 資料（淨值、配息、成分股）</td></tr>
    <tr><td>基金 安聯 台灣科技</td><td>搜尋境內／境外／期信基金，點選看淨值走勢與報酬</td></tr>
    <tr><td>台股 · 熱門ETF · 全球 · 美股 · 外匯 · 商品 · 利率 · 加密</td><td>市場監控表（英文代碼 TW、TWETF、WEI、MAG7、FX、CMDTY、RATES、CRYPTO 也可以）</td></tr>
    <tr><td>自選</td><td>自選清單（可新增／刪除，同步跑馬燈）</td></tr>
    <tr><td>判斷 2330（或視窗的 ⚖ 判斷）</td><td>Laya 決策模型：買進／持有／觀望／賣出／放空 各自的百分比、多空淨值、收高機率、大跌風險、未來區間分布（一週／一個月／一季）</td></tr>
    <tr><td>每日摘要</td><td>一天一次：證交所重大訊息、聯準會、SEC、CNBC、Google 新聞、Epoch AI，標上官方／媒體／社群，本機 AI 整理重點並附出處</td></tr>
    <tr><td>名詞 殖利率、測驗</td><td>名詞小字典：白話解釋、例子、新手常誤會什麼；考 5 題看懂了沒</td></tr>
    <tr><td>市場天氣（市場天氣 美股、市場天氣 加密）</td><td>現在是趨勢、盤整還是混亂；看天氣停手有沒有用</td></tr>
    <tr><td>巨鯨</td><td>Hyperliquid 上部位超過 100 萬美元的錢包，合起來做多還是做空、最近的大動作、誰快被強平</td></tr>
    <tr><td>現貨流入（現貨流入 ETH）</td><td>各幣急著買和急著賣的差額（幣安現貨），附「流入多就會漲嗎」歷史檢查</td></tr>
    <tr><td>籌碼溫度（籌碼溫度 美股、籌碼溫度 加密）</td><td>期貨大戶押哪一邊、選擇權 Put/Call 比，附歷史檢查</td></tr>
    <tr><td>部位大小 2330</td><td>最多願意賠多少、跌多少認賠 → 最多買多少</td></tr>
    <tr><td>時機 0050</td><td>買賣時機測試：均線交叉、突破、KD、RSI、布林、MACD、爆量突破、突破大量價位、順勢回到大量價位，一次試幾千組數字，和一直抱著比，並檢查是不是碰巧；也能七種一起比</td></tr>
    <tr><td>動能輪動 META AAPL AMZN</td><td>每月換到最近漲最多的 1～3 檔，真的比平均抱著好嗎？檢查是不是碰巧、名單有沒有偷看答案</td></tr>
    <tr><td>分散（分散 2330 0050 VT）</td><td>看起來好幾檔，其實像幾檔？用自己的持股檢查時只在本機計算，不給 AI</td></tr>
    <tr><td>大跌 0050</td><td>一天或一週跌這麼多，大約幾年一次，和一般公式差多少</td></tr>
    <tr><td>去年冠軍</td><td>每年漲最多的那檔，隔年還強嗎</td></tr>
    <tr><td>下注</td><td>下注模擬器：為什麼平均會賺，大多數人卻賠；賠了就加倍會怎樣</td></tr>
    <tr><td>策略進化</td><td>AI 一次改一個小地方，考試過了才問你要不要採用；最近的資料封存，最後只考一次</td></tr>
    <tr><td>今天（首頁）</td><td>每天要看的放在同一頁：要注意的事、你的風險、大盤、接下來的日子、提醒、策略追蹤、新聞</td></tr>
    <tr><td>到價提醒 0050</td><td>漲到、跌到、一天漲跌幾 %、站上或跌破均線、創一年新高新低，每天收盤後檢查，傳到手機</td></tr>
    <tr><td>行事曆（行事曆 2330 NVDA）</td><td>自選清單接下來 45 天的除息日、財報日和經濟大事</td></tr>
    <tr><td>手機提醒</td><td>從高點跌很多、景氣燈號變色、ETF 溢價過高時，透過 Hermes 傳到 LINE／Signal</td></tr>
    <tr><td>美債</td><td>5、10、20、30 年期殖利率放在一起比：曲線形狀、利率變動時價格差多少、對應的 ETF</td></tr>
    <tr><td>分段 2330（FRVP 2330）</td><td>把走勢切成一段漲、一段跌，標出每段成交最多的價位；也可以用畫線工具自己框一段</td></tr>
    <tr><td>分價量 2330</td><td>成交量集中在哪些價位，常被當成支撐、壓力；附「真的會撐住嗎」歷史檢查</td></tr>
    <tr><td>KD 2330</td><td>走勢圖加上 KD 兩條線，標出黃金交叉和死亡交叉，附「照著交叉買賣」以前有沒有用</td></tr>
    <tr><td>開倉 2330（停損 2330）</td><td>突破哪裡才算開倉、跌到哪裡就認錯：兩條線畫在走勢圖上，可以改成自己的數字、算最多買幾股、設手機提醒，附以前有沒有用</td></tr>
    <tr><td>選擇權牆 SPY（NVDA、BTC、大盤）</td><td>還沒結清的選擇權集中在哪些價位，常被說成比較難突破；每天存檔，累積夠了檢查是不是真的</td></tr>
    <tr><td>疊圖 2330 0050 大盤</td><td>把最多 4 檔疊在同一張走勢圖，從同一天開始比漲跌幅</td></tr>
    <tr><td>ETF比較 0050 0056 VOO</td><td>2～12 檔從同一天開始比：總報酬、只看股價、殖利率、中途最大跌幅</td></tr>
    <tr><td>市場健康度、趨勢選股（趨勢選股 2330）</td><td>全部上市櫃股票有多少站上均線、創新高；Minervini 八條件選股，可查單一股票、和隨機選股比</td></tr>
    <tr><td>策略研究（LAB）、選股 營收連續成長…</td><td>FinLab 式研究：用中文描述想法讓 AI 建策略，或用內建策略／自己寫條件（例 營收年增率 &gt; 20、new_high(ma(月營收, 3), 12)），回測年化報酬、夏普、最大回撤、每年／每月報酬、今天的選股名單</td></tr>
    <tr><td>資料庫（DATA）</td><td>官方資料目錄：股價、本益比殖利率、三大法人、融資融券、月營收、季財報；涵蓋期間、背景下載進度、欄位瀏覽</td></tr>
    <tr><td>世界（WORLD）</td><td>God's Eye View 現實世界訊號：台海／南海軍機、荷莫茲／紅海／麻六甲／巴拿馬船舶、地震、氣旋；走勢圖的 🌐 事件 會把事件標在 K 線上</td></tr>
  </table>
  <h4>AI（右側欄，全部走本機 Ollama）</h4>
  <table>
    <tr><td>分析 台積電（TA）</td><td>TradingAgents 多代理人交易公司</td></tr>
    <tr><td>大師 AAPL 2330（HF）</td><td>ai-hedge-fund 投資大師（巴菲特、蒙格…）</td></tr>
    <tr><td>量化（QLIB）</td><td>Qlib 選股與回測：台灣 50、熱門 ETF 輪動、美股 50</td></tr>
    <tr><td>強化學習 2330 2317（RL）</td><td>FinRL 強化學習交易</td></tr>
    <tr><td>預測 NVDA（FG）</td><td>FinGPT 下週預測／新聞情緒</td></tr>
    <tr><td>走勢圖的 🔮 預測（或 趨勢 2330）</td><td>TimesFM 時間序列預測：圖上畫中位數與 80% 區間；側欄分頁有回測與解讀</td></tr>
    <tr><td>走勢圖的 🕯 Kronos（或 K線預測 2330、KR 2330）</td><td>Kronos K 線基礎模型：抽樣多條未來的開高低收路徑，圖上畫中位路徑 K 棒與收盤 80% 區間；側欄 Kronos 分頁有回測與解讀</td></tr>
    <tr><td>問 台積電毛利率怎麼看？（ASK）</td><td>帶著目前視窗的標的（股票、ETF、基金）資料問 AI</td></tr>
    <tr><td>設定（SET）</td><td>Ollama、模型、漲跌顏色</td></tr>
    <tr><td>鍵盤：↑↓←→、Tab、Enter、;、/、?</td><td>方向鍵選、Tab 換區、Enter 開；按 ; 每個能點的地方會標字母；/ 搜尋；? 看全部按鍵。Ctrl+B 開關 AI</td></tr>
  </table>
  <h4>資料來源</h4>
  <p style="color:var(--muted)">台股即時報價：證交所 MIS；ETF 淨值／折溢價：證交所 ETF 淨值揭露；ETF 成分股：投信投顧公會；基金淨值：投信投顧公會、集保結算所；
  公司資料：證交所／櫃買中心 OpenAPI；中文新聞：Google 新聞；其他市場、K 線、財報：Yahoo Finance（延遲報價）。AI 輸出僅供研究，不構成投資建議。</p>
  </div>`;
}

/* ------------------------------------------------------------ live refresh */
function refreshLive() {
  if (document.hidden) return;
  S.panes.forEach((p, i) => {
    if (p.fn === "W" || MON_FNS.includes(p.fn) || p.fn === "ETFM") renderPane(i);
    else if (p.fn === "HOLD" && S.user && !p.editing) refreshHold(i);
    else if (p.fn === "WORLD" && !p.globe && Date.now() - (p.worldAt || 0) > 300000) renderPane(i);
    else if (PANE_FNS.includes(p.fn)) loadName(i, p.sec);
  });
}

/* 左邊「自選股」的報價 */
async function navWatch() {
  if (document.hidden) return;
  const wl = (S.settings && S.settings.watchlist) || [];
  if (!wl.length) return;
  try {
    const rows = await api(`/api/quotes?s=${encodeURIComponent(wl.join(","))}`);
    for (const r of rows) if (r.last != null && r.name) NAMES[r.symbol] = r.name;
    renderNavWatch(rows);
  } catch (e) {}
}

/* ------------------------------------------------------------ side panel */
const sideCovers = () => !!S.sideFull && !$("#main").classList.contains("side-closed");
/* 整頁：AI 蓋住中間的頁面（下面那頁還在，返回時不用重新載入）；並排：放在右側 */
function setSideFull(on) {
  S.sideFull = on; document.body.classList.toggle("side-full", on);
  try { localStorage.setItem("ft.sideFull", on ? "1" : "0"); } catch (e) {}
  toggleSide(true); renderTabs();
}
function toggleSide(force) {
  const m = $("#main");
  const closed = force === undefined ? !m.classList.contains("side-closed") : !force;
  m.classList.toggle("side-closed", closed);
  document.body.classList.toggle("side-shut", closed);
  $("#panes").inert = sideCovers(); navActive(); renderNavEngines();
  if (!S.sideFull) try { localStorage.setItem("ft.sideClosed", closed ? "1" : "0"); } catch (e) {}
  setTimeout(() => S.charts.forEach((c) => c.fit && c.fit()), 50);
}

function openSide(tab) {
  toggleSide(true);
  if (tab && tab !== S.sideTab) { S.sideTab = tab; try { sessionStorage.setItem("ft.sideTabC", tab); } catch (e) {} renderSide(); }
}

function setupResizer() {
  const r = $("#resizer"); let x0, w0;
  r.addEventListener("mousedown", (e) => {
    x0 = e.clientX; w0 = $("#side").getBoundingClientRect().width; r.classList.add("drag");
    const move = (ev) => { const w = Math.max(320, Math.min(window.innerWidth * 0.7, w0 + (x0 - ev.clientX))); document.documentElement.style.setProperty("--side-w", w + "px"); };
    const up = () => { r.classList.remove("drag"); document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up);
      try { localStorage.setItem("ft.sideW", getComputedStyle(document.documentElement).getPropertyValue("--side-w")); } catch (e) {}
      S.charts.forEach((c) => c.fit && c.fit()); };
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  });
}

const SHORT = { research: "策略回測", tradingagents: "TradingAgents", hedgefund: "大師基金", qlib: "Qlib", finrl: "FinRL", fingpt: "FinGPT", timesfm: "TimesFM", kronos: "Kronos", laya: "Laya 判斷" };

async function loadEngines() {
  try { S.engines = await api("/api/engines"); } catch (e) { S.engines = []; }
  updateStatus();
}

function updateStatus() {
  const s = S.settings || {};
  const on = S.engines.filter((e) => e.online).length;
  const ns = $("#navStatus"); if (ns) ns.innerHTML = `<span class="dot ${on ? "on" : "off"}"></span>${esc(s.model || "?")} · 引擎 ${on}/${S.engines.length}`;
}

function renderTabs() {
  const tabs = $("#sideTabs"); tabs.innerHTML = "";
  const busy = (n) => (S.jobs[n] || []).some((j) => j.status === "running" || j.status === "queued");
  renderSideHead(tabs, busy);
}

function renderSide() {
  renderTabs();
  renderNavEngines();
  const body = $("#sideBody");
  if (S.es) { S.es.close(); S.es = null; }
  body.innerHTML = "";
  $("#side").classList.toggle("eng", !["ask", "settings", "dca"].includes(S.sideTab)); $("#side").classList.toggle("dca", S.sideTab === "dca");
  if (S.sideTab === "ask") return renderAsk(body);
  if (S.sideTab === "settings") return renderSettings(body);
  if (S.sideTab === "dca") return renderDCA(body);
  const eng = S.engines.find((e) => e.name === S.sideTab) || S.engines[0];
  if (!eng) { body.innerHTML = `<div class="empty">沒有引擎</div>`; return; }
  S.sideTab = eng.name;
  renderEngine(body, eng);
}

function engineModel(name) {
  const s = S.settings || {}; const m = s.models || {};
  if (name === "laya") return "ONNX Runtime · CPU（不用 Ollama）";
  if (name === "tradingagents") return `deep <b>${esc(m.tradingagents_deep || s.model)}</b> · quick <b>${esc(m.tradingagents_quick || s.model)}</b>`;
  return `model <b>${esc(m[name] || s.model)}</b>`;
}

function fieldDefault(f) {
  if (f.default === "today") return new Date().toLocaleDateString("sv-SE");
  if (f.type === "ticker" || f.type === "tickers") {
    if (f.default) return f.default;
    return f.required ? S.panes[S.focus].sec || "" : "";
  }
  if (f.name === "language") return (S.settings || {}).language || f.default;
  return f.default;
}

function renderEngine(body, eng) {
  body.append(h("div", { class: "eng-head" },
    h("h2", {}, h("span", { class: "dot " + (eng.online ? "on" : "off") }), eng.title || eng.name,
      eng.repo ? h("a", { href: eng.repo, target: "_blank", rel: "noopener" }, "GitHub ↗") : null),
    h("p", {}, eng.online ? eng.description : `引擎離線：${eng.error || ""}（systemctl --user status ft-${eng.name}）`),
    h("div", { class: "model", html: engineModel(eng.name) + (eng.version ? ` · ${esc(eng.version.slice(0, 7))}` : "") })));
  lgStrip(body.lastElementChild, eng.name);
  if (!eng.online) return;

  const form = h("form", { class: "form", id: "engForm" });
  const pre = (S.prefill && S.prefill.engine === eng.name) ? S.prefill : null;
  for (const f of eng.schema || []) {
    let v = pre && pre.values[f.name] !== undefined ? pre.values[f.name] : fieldDefault(f);
    const wrap = h("div", { class: "f" + (["multi", "textarea", "tickers"].includes(f.type) ? " wide" : "") });
    let input;
    if (f.type === "select") {
      input = h("select", { name: f.name }, ...(f.options || []).map((o) => h("option", { value: o.value, selected: o.value === v }, o.label)));
    } else if (f.type === "multi") {
      const vv = Array.isArray(v) ? v : [];
      input = h("div", { class: "chips", "data-name": f.name }, ...(f.options || []).map((o) =>
        h("label", {}, h("input", { type: "checkbox", value: o.value, checked: vv.includes(o.value) }), o.label)));
    } else if (f.type === "bool") {
      wrap.append(h("label", { class: "bool" }, h("input", { type: "checkbox", name: f.name, checked: !!v }), f.label));
      form.append(wrap); continue;
    } else if (f.type === "textarea") {
      input = h("textarea", { name: f.name, placeholder: f.placeholder || "" }); input.value = v || "";
    } else {
      input = h("input", { name: f.name, type: f.type === "int" ? "number" : f.type === "date" ? "date" : "text",
        class: f.type === "ticker" || f.type === "tickers" ? "tick" : "", placeholder: f.placeholder || "",
        min: f.min, max: f.max, value: v ?? "" });
    }
    wrap.append(h("label", {}, f.label + (f.required ? " *" : "")), input);
    form.append(wrap);
  }
  S.prefill = null;
  const runBtn = h("button", { class: "btn", type: "submit" }, "▶ 執行");
  form.append(h("div", { class: "run-row" }, runBtn, h("span", { class: "hint" }, "一次跑一個工作，其他會排隊；本機 27B 模型可能需數分鐘")));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const params = {};
    for (const f of eng.schema || []) {
      if (f.type === "multi") params[f.name] = $$(`[data-name="${f.name}"] input:checked`, form).map((x) => x.value);
      else if (f.type === "bool") params[f.name] = form.elements[f.name].checked;
      else if (f.type === "int") params[f.name] = form.elements[f.name].value === "" ? null : +form.elements[f.name].value;
      else params[f.name] = form.elements[f.name].value;
    }
    runBtn.disabled = true;
    try {
      const j = await api(`/api/engines/${eng.name}/jobs`, { method: "POST", json: { params } });
      S.selJob[eng.name] = j.id;
      addJobCard(eng.name, j.id, jobTitle(eng, params), true);
      await refreshJobs(eng.name);
      showJob(eng.name, j.id);
    } catch (err) { alertBox(err.message); }
    runBtn.disabled = false;
  });
  body.append(form);
  body.append(h("div", { class: "jobs", id: "jobList" }));
  body.append(h("div", { class: "jobview", id: "jobView" }));
  refreshJobs(eng.name).then(() => {
    const id = S.selJob[eng.name] || ((S.jobs[eng.name] || [])[0] || {}).id;
    if (id) showJob(eng.name, id);
  });
}

function alertBox(msg) {
  const v = $("#jobView"); if (v) v.prepend(h("div", { class: "errbox" }, msg));
}

async function prefillEngine(name, text, extra = {}) {
  const eng = S.engines.find((e) => e.name === name);
  const values = { ...extra };
  if (eng && text) {
    const f = (eng.schema || []).find((f) => f.type === "ticker" || f.type === "tickers");
    if (f) {
      const parts = /\.TWO?$|^[A-Z0-9^=.\-]+$/i.test(text.trim()) && !/[\s,，、]/.test(text.trim()) ? [text.trim()] : text.split(/[\s,，、]+/).filter(Boolean);
      const syms = (await Promise.all(parts.map((t) => resolveSec(t)))).filter((x) => x && (name === "timesfm" || !isFund(x)));
      values[f.name] = f.type === "tickers" ? syms.join(", ") : (syms[0] || "");
    }
  }
  S.prefill = { engine: name, values };
  S.sideTab = name;
  renderSide();
}

async function refreshJobs(name) {
  try { S.jobs[name] = await api(`/api/engines/${name}/jobs`); } catch (e) { return; }
  const list = $("#jobList"); if (!list || S.sideTab !== name) return;
  list.innerHTML = "";
  const jobs = S.jobs[name];
  if (!jobs.length) { list.append(h("div", { class: "empty" }, "尚無紀錄")); return; }
  for (const j of jobs) {
    list.append(h("div", { class: "job" + (S.selJob[name] === j.id ? " sel" : ""), onclick: () => showJob(name, j.id) },
      h("span", { class: "st " + j.status }, { done: "完成", running: `${Math.round(j.progress)}%`, queued: "排隊", error: "錯誤", cancelled: "取消" }[j.status] || j.status),
      h("span", { class: "tt" }, j.title || j.id),
      h("span", { class: "tm" }, (j.created || "").slice(5, 16).replace("T", " ")),
      h("span", { class: "sm" }, j.summary || j.error || j.stage || "")));
  }
}

async function pollJobs() {
  if (document.hidden) return;
  const name = S.sideTab;
  if (S.engines.find((e) => e.name === name)) await refreshJobs(name);
  const live = (n) => (S.jobs[n] || []).some((j) => j.status === "running" || j.status === "queued");
  const cards = new Set(S.ask.filter((m) => m.role === "job" && !["done", "error", "cancelled"].includes(m.st)).map((m) => m.engine));
  for (const e of S.engines)
    if (e.online && e.name !== name && (live(e.name) || cards.has(e.name))) await refreshJobs(e.name);
  renderTabs();
  updateJobCards(); renderNavEngines();
}

function sigClass(s) {
  s = String(s || "").toLowerCase();
  if (/buy|overweight|bull|看多|跑贏|up|買進/.test(s)) return "bull";
  if (/sell|underweight|bear|看空|落後|down|賣出|放空/.test(s)) return "bear";
  return "neu";
}

async function showJob(name, id) {
  S.selJob[name] = id;
  $$(".job").forEach((el) => el.classList.remove("sel"));
  refreshJobs(name);
  const view = $("#jobView"); if (!view) return;
  if (S.es) { S.es.close(); S.es = null; }
  view.innerHTML = `<div class="loading">載入</div>`;
  let j;
  try { j = await api(`/api/engines/${name}/jobs/${id}`); } catch (e) { view.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  view.innerHTML = "";
  const stage = h("div", { class: "stage" }, h("span", { class: "grow" }), null);
  const bar = h("div", { class: "progress" }, h("div", { style: `width:${j.progress}%` }));
  const logPre = h("pre");
  const log = h("details", { class: "log", open: j.status === "running" || j.status === "queued" || j.status === "error" }, h("summary", {}, `執行紀錄（${j.log.length} 行）`), logPre);
  const res = h("div", { class: "result" });
  const actions = h("div", { style: "display:flex;gap:6px;margin-top:4px" });
  const pipeBox = h("div", { class: "pipe-wrap" });
  const clBox = h("div");
  view.append(stage, bar, pipeBox, actions, clBox, log, res);

  const setStatus = (b) => {
    if (b.pipeline) renderPipe(pipeBox, b.pipeline, b.status);
    stage.firstChild.innerHTML = `<span class="st ${b.status}">${esc(b.status.toUpperCase())}</span> ${esc(b.stage || "")} ${b.error ? `<span class="down">${esc(b.error)}</span>` : ""}`;
    bar.firstChild.style.width = (b.status === "done" ? 100 : b.progress || 0) + "%";
    actions.innerHTML = "";
    if (b.status === "running" || b.status === "queued")
      actions.append(h("button", { class: "btn danger", onclick: async () => { await api(`/api/engines/${name}/jobs/${id}`, { method: "DELETE" }); } }, "■ 取消"));
    else {
      actions.append(h("button", { class: "btn ghost", onclick: () => { prefillEngine(name, ""); S.prefill = { engine: name, values: j.params }; renderSide(); } }, "↻ 用相同參數"));
      if (b.status === "done") {
        const note = ((j.result || {}).meta || {}).note;
        actions.append(h("button", { class: "btn ghost", title: note ? `已排入 Obsidian：${note}` : "寫一篇筆記到 Obsidian vault 的 finance/",
          onclick: async (ev) => { ev.target.disabled = true; try { const r = await api(`/api/engines/${name}/jobs/${id}/note`, { method: "POST" }); ev.target.textContent = "📝 已存 ✓"; ev.target.title = r.note; } catch (e) { ev.target.textContent = "存檔失敗"; } } },
          note ? "📝 已存 Obsidian ✓" : "📝 存到 Obsidian"));
      }
      actions.append(h("button", { class: "btn ghost", onclick: async () => { if (!confirmDel(id)) return; await api(`/api/engines/${name}/jobs/${id}`, { method: "DELETE" }); S.selJob[name] = null; renderSide(); } }, "刪除"));
    }
  };
  const appendLog = (lines) => {
    const atBottom = logPre.scrollTop + logPre.clientHeight >= logPre.scrollHeight - 30;
    logPre.textContent += lines.join("\n") + "\n";
    if (logPre.textContent.length > 400000) logPre.textContent = logPre.textContent.slice(-300000);
    log.firstChild.textContent = `執行紀錄（${logPre.textContent.split("\n").length - 1} 行）`;
    if (atBottom) logPre.scrollTop = logPre.scrollHeight;
  };
  setStatus(j);
  appendLog(j.log);
  if (j.result) renderResult(res, j.result);
  if (j.status === "done" && LG_LLM.includes(name)) claudeBox(clBox, name, id);

  if (j.status === "running" || j.status === "queued") {
    logPre.textContent = "";
    const es = new EventSource(`/api/engines/${name}/jobs/${id}/events`);
    S.es = es;
    es.onmessage = async (ev) => {
      const d = JSON.parse(ev.data);
      if (d.type === "log") appendLog(d.lines);
      else if (d.type === "status") setStatus(d);
      else if (d.type === "end") {
        es.close(); S.es = null;
        const full = await api(`/api/engines/${name}/jobs/${id}`);
        j = full; setStatus(full);
        if (full.result) { res.innerHTML = ""; renderResult(res, full.result); log.open = false; if (LG_LLM.includes(name)) claudeBox(clBox, name, id); }
        refreshJobs(name);
      }
    };
    es.onerror = () => { /* browser retries automatically */ };
  }
}

/* ---------- 多代理人流程儀表板（誰在跑、跑多久、是模型還是工具） */
const fmtDur = (s) => (s < 60 ? `${Math.floor(s)} 秒` : s < 3600 ? `${Math.floor(s / 60)} 分 ${Math.floor(s % 60)} 秒` : `${Math.floor(s / 3600)} 時 ${Math.floor((s % 3600) / 60)} 分`);
const fmtTok = (n) => (n >= 1000 ? (n / 1000).toFixed(1) + "k" : String(n || 0));
function renderPipe(box, pipe, status) {
  if (S.pipeTimer) { clearInterval(S.pipeTimer); S.pipeTimer = null; }
  box.innerHTML = "";
  const live = status === "running" || status === "queued";
  const row = h("div", { class: "pipe" });
  pipe.forEach((st, k) => {
    const ns = st.nodes || [];
    const sst = ns.some((n) => n.status === "error") ? "error" : ns.some((n) => n.status === "running") ? "running"
      : ns.length && ns.every((n) => ["done", "cut"].includes(n.status)) ? "done" : "pending";
    const nodesBox = h("div", { class: "pipe-nodes" });
    const col = h("div", { class: `pipe-stage ${sst}` }, h("div", { class: "pipe-title" }, h("span", { class: "pipe-no" }, k + 1), st.stage), nodesBox);
    for (const n of ns) {
      const icon = n.reused ? "↺" : { pending: "○", running: "◉", done: "✓", cut: "✂", error: "✗" }[n.status] || "○";
      const sub = h("div", { class: "pipe-sub" });
      if (n.status === "running") {
        const gen = n.inflight > 0;
        sub.append(h("span", { class: "pipe-what " + (gen ? "gen" : "tool") }, gen ? "LLM 生成中" : "工具／資料抓取中"),
          h("span", { class: "pipe-live", "data-since": gen ? n.call_started : (n.waiting_since || n.started) }, ""),
          h("span", { class: "pipe-tot", "data-since": n.started, "data-prefix": "共 " }, ""));
      } else if (n.started && !n.reused) {
        const dur = (n.ended || Date.now() / 1000) - n.started;
        sub.append(h("span", {}, fmtDur(dur)));
      }
      if (n.calls) sub.append(h("span", { class: "muted" }, `${n.calls} 次・${fmtTok(n.out)} tok`));
      if (n.cut) sub.append(h("span", { class: "pipe-cutnote", title: "達到輸出上限被截斷（內容保留）" }, "達上限"));
      if (n.note) sub.append(h("span", { class: n.reused ? "muted" : "down", title: n.reused ? "上次失敗前已完成，這次沒有再呼叫模型" : "" }, n.note));
      nodesBox.append(h("div", { class: `pipe-node ${n.status}`, title: n.label }, h("span", { class: "pipe-icon" }, icon), h("span", { class: "pipe-label" }, n.label), sub));
    }
    row.append(col);
    if (k < pipe.length - 1) row.append(h("div", { class: "pipe-arrow" }, "→"));
  });
  box.append(row);
  const tick = () => {
    const now = Date.now() / 1000;
    $$(".pipe-live, .pipe-tot", box).forEach((el) => {
      const since = +el.dataset.since; if (!since) return;
      const sec = now - since;
      el.textContent = (el.dataset.prefix || "") + fmtDur(sec);
      if (el.classList.contains("pipe-live")) el.classList.toggle("slow", sec > 300), el.classList.toggle("stuck", sec > 600);
    });
  };
  tick();
  if (live) S.pipeTimer = setInterval(() => { if (!document.body.contains(box)) { clearInterval(S.pipeTimer); S.pipeTimer = null; return; } tick(); }, 1000);
}

function confirmDel(id) { return window.confirm ? window.confirm(`刪除紀錄 ${id}？`) : true; }

const cellColor = (s) => (/看多|正面|^\+/.test(s) ? "up" : /看空|負面|^-\d/.test(s) ? "down" : "");
/* 最後一欄是長文字的表（例如大師的理由）：擠在窄窄的一欄會把每列撐得很高，改成一筆一段，短欄位排一行、長文字放下面 */
function longTable(t) {
  const L = t.columns.length - 1, txt = (v) => String(v ?? "").trim();
  if (L < 2 || !t.rows.some((r) => txt(r[L]).length > 80)) return null;
  const many = new Set(t.rows.map((r) => txt(r[0]))).size > 1;          // 只有一檔就不用每段都寫代號
  let prev = null;
  return h("div", { class: "res-notes" }, ...t.rows.flatMap((r) => {
    const why = txt(r[L]), hd = many && r[0] !== prev ? h("h5", {}, txt(r[0])) : null; prev = r[0];
    const p = h("p", { class: "rn-why" }, why);
    const btn = why.length > 110 ? h("button", { type: "button", class: "rn-more", "aria-expanded": "false", onclick: () => {
      const on = p.classList.toggle("open"); btn.textContent = on ? "收起" : "看全文"; btn.setAttribute("aria-expanded", String(on)); } }, "看全文") : null;
    if (!btn) p.classList.add("open");
    else new ResizeObserver(() => { if (!p.classList.contains("open")) btn.hidden = p.scrollHeight <= p.clientHeight + 1; }).observe(p);   // 夠寬、三行就放得下時不用按鈕
    return [hd, h("div", { class: "rn" },
      h("div", { class: "rn-hd" }, h("b", {}, txt(r[1])), ...r.slice(2, L).map((v, k) => (txt(v) && txt(v) !== "—" ? h("span", { class: k ? "muted" : "rn-sig " + cellColor(txt(v)) }, k ? `${t.columns[k + 2]} ` : "", k ? h("em", {}, txt(v)) : txt(v)) : null))),
      why && why !== "—" ? p : null, btn)];
  }).filter(Boolean));
}

function renderResult(el, r) {
  if (r.decision) el.append(decisionCard(r.decision, false));
  if (r.signal) el.append(h("div", { style: "margin:6px 0" }, "結論", h("span", { class: "signal " + sigClass(r.signal) }, r.signal)));
  if (r.markdown) el.append(h("div", { class: "md", html: md(r.markdown) }));
  for (const c of r.charts || []) {
    const box = h("div", { class: "res-chart" });
    el.append(h("div", { class: "res-block" }, h("h4", {}, c.title), box));
    requestAnimationFrame(() => {
      const chart = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true });
      const colors = ["#ffa028", "#4ba3ff", "#2ad46f", "#ff4d4d", "#3ad6d6"];
      (c.series || []).forEach((s, k) => {
        const style = { dashed: 2, dotted: 1 }[s.style] || 0;
        const ls = chart.addLineSeries({ color: s.color || colors[k % colors.length], lineWidth: s.style === "dotted" ? 1 : 2, lineStyle: style,
          title: s.name, priceLineVisible: false, lastValueVisible: s.style !== "dotted" });
        ls.setData(s.data.filter((p) => p[1] != null && isFinite(p[1])).map((p) => ({ time: String(p[0]).slice(0, 10), value: p[1] })));
      });
      chart.timeScale().fitContent();
    });
  }
  for (const t of r.tables || []) {
    const notes = longTable(t);
    if (notes) { el.append(h("div", { class: "res-block" }, h("h4", {}, t.title), notes)); continue; }
    const tbl = h("table", { class: "grid" });
    tbl.innerHTML = `<thead><tr>${t.columns.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead><tbody>${
      t.rows.map((row) => `<tr>${row.map((v, k) => {
        const s = String(v ?? "");
        const long = s.length > 40;
        const color = cellColor(s);
        return `<td class="${long ? "wrap" : ""} ${k === 0 ? "sym" : ""} ${color}">${esc(s)}</td>`;
      }).join("")}</tr>`).join("")}</tbody>`;
    el.append(h("div", { class: "res-block" }, h("h4", {}, t.title), h("div", { class: "res-table" }, tbl)));
  }
}

/* ---------- ASK */
function bandScore(b) {
  const better = b.base_winkler != null && b.winkler < b.base_winkler;
  const rg = Object.entries(b.regimes || {}).map(([k, x]) => `${k} ${Math.round(x.rate)}%（${x.n}）`).join("、");
  return h("div", { class: "lg-band" },
    h("div", { class: "lg-h" }, h("span", { class: "muted", title: "區間寬度＋落在區間外的距離×10，占分析當天價格的 %；越低越好" }, "Winkler"),
      h("b", { class: b.base_winkler == null ? "" : better ? "sem-ok" : "sem-bad" }, nf(b.winkler, 1)),
      h("span", { class: "muted", title: "今天價格 ± 1.28σ√天數（σ＝前 60 日波動），完全不靠模型" }, b.base_winkler != null ? `基準 ${nf(b.base_winkler, 1)}` : "基準 —"),
      h("span", { class: "muted", title: "跌破區間下緣／漲過上緣的次數" }, `↓${b.below} ↑${b.above}`)),
    rg ? h("div", { class: "muted lg-note", title: "到期前這段期間的實際波動 vs 分析前 60 日波動" }, "依波動：" + rg) : null,
    ...(b.notes || []).map((x) => h("div", { class: "lg-note " + (/太窄|太寬|不如/.test(x) ? "warn" : "") }, x)));
}

function msgEl(m) {
  if (m.role === "job") return jobCard(m);
  const b = h("div", { class: "body " + (m.role === "assistant" ? "md" : "") });
  if (m.role === "assistant") b.innerHTML = m.content ? md(m.content) : m.pending ? waitHtml(m) : ""; else b.textContent = m.content;
  return h("div", { class: "msg " + m.role, "data-mid": m.id || "" }, h("div", { class: "who" }, m.role === "user" ? "YOU" : "OLLAMA"), b);
}

async function askSend(text) {
  if (S.sideTab !== "ask") openSide("ask");
  S.ask.push({ role: "user", content: text });
  const reply = { role: "assistant", content: "", id: "a" + Date.now(), pending: true, t0: Date.now(), stage: "整理市場資料" };
  S.ask.push(reply);
  renderSide();
  // 側欄可能在回覆途中重畫（工作卡片更新、切換頁面），所以每次都依 id 找目前畫面上的那則訊息
  const paint = () => {
    const n = document.querySelector(`[data-mid="${reply.id}"] .body`);
    if (!n) return;
    n.innerHTML = reply.content ? md(reply.content) : waitHtml(reply);
    const log = $("#askLog"); if (log && reply.content) log.scrollTop = log.scrollHeight;
  };
  const tick = setInterval(() => { if (!reply.content) paint(); }, 1000);
  try {
    const r = await fetch("/api/ask", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: S.ask.filter((m) => m !== reply && (m.role === "user" || m.role === "assistant")).map((m) => ({ role: m.role, content: m.content })), security: S.panes[S.focus].sec || null }) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    reply.stage = "AI 思考中（本機模型，常要一兩分鐘）"; paint();
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = "";
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let k;
      while ((k = buf.indexOf("\n\n")) >= 0) {
        const line = buf.slice(0, k); buf = buf.slice(k + 2);
        if (!line.startsWith("data:")) continue;
        const d = JSON.parse(line.slice(5));
        if (d.t) { reply.content += d.t; paint(); }
        if (d.error) { reply.content += `\n\n**錯誤**：${d.error}`; paint(); }
      }
    }
  } catch (e) { reply.content += `\n\n**錯誤**：${e.message}`; }
  clearInterval(tick);
  delete reply.pending;
  if (!reply.content.trim()) reply.content = "（AI 沒有回覆內容，請再試一次）";
  paint();
  saveAsk();
}

function waitHtml(m) {
  return `<span class="loading ask-wait">${esc(m.stage || "AI 思考中")} · ${Math.round((Date.now() - (m.t0 || Date.now())) / 1000)} 秒</span>`;
}

/* ---------- settings */
async function renderSettings(body) {
  const s = S.settings;
  const wrap = h("div", { class: "set" });
  body.append(wrap);
  wrap.innerHTML = `<div class="loading">讀取 Ollama 模型清單</div>`;
  const info = await api("/api/ollama/models");
  const names = info.models.map((m) => m.name);
  const canon = (v) => (v && !names.includes(v) && names.includes(v + ":latest") ? v + ":latest" : v);
  const sel = (name, val, allowEmpty) => {
    val = canon(val);
    const opts = (allowEmpty ? [["", `（沿用預設：${s.model}）`]] : []).concat(names.map((n) => [n, n]));
    if (val && !names.includes(val)) opts.push([val, `${val}（未安裝？）`]);
    return `<select name="${name}">${opts.map(([v, l]) => `<option value="${esc(v)}" ${v === val ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  };
  const m = s.models || {};
  wrap.innerHTML = `
    <h3>Ollama 連線</h3>
    <div class="row"><label>Ollama URL</label><input name="ollama_url" value="${esc(s.ollama_url)}"></div>
    <div class="row"><label>狀態</label><span class="${info.ok ? "ok" : "bad"}">${info.ok ? `● 已連線 · ${names.length} 個模型` : "● 無法連線：" + esc(info.error || "")}</span></div>
    <div class="row"><label>預設模型</label>${sel("model", s.model, false)}</div>
    <div class="row"><label>num_ctx（空=模型預設）</label><input name="num_ctx" type="number" placeholder="例如 65536" value="${s.num_ctx ?? ""}"></div>
    <div class="row"><label>temperature</label><input name="temperature" type="number" step="0.05" min="0" max="2" value="${s.temperature ?? 0.2}"></div>
    <div class="row"><label>thinking（Qwen3）</label><select name="think"><option value="false" ${!s.think ? "selected" : ""}>關閉（較快）</option><option value="true" ${s.think ? "selected" : ""}>開啟</option></select></div>
    <div class="row"><label>AI 結果存到 Obsidian</label><select name="obsidian_auto"><option value="true" ${s.obsidian_auto !== false ? "selected" : ""}>自動（每次分析完成）</option><option value="false" ${s.obsidian_auto === false ? "selected" : ""}>只在按「📝 存到 Obsidian」時</option></select></div>
    <div class="row"><label>漲跌顏色</label><select name="color_mode"><option value="tw" ${(s.color_mode || "tw") === "tw" ? "selected" : ""}>台灣：紅漲綠跌</option><option value="intl" ${s.color_mode === "intl" ? "selected" : ""}>國際：綠漲紅跌</option></select></div>
    <div class="row"><label>輸出語言</label><select name="language"><option value="Traditional Chinese" ${s.language === "Traditional Chinese" ? "selected" : ""}>繁體中文</option><option value="English" ${s.language === "English" ? "selected" : ""}>English</option></select></div>
    <h3>各引擎模型（覆寫預設）</h3>
    <div class="row"><label>TradingAgents deep</label>${sel("m_tradingagents_deep", m.tradingagents_deep, true)}</div>
    <div class="row"><label>TradingAgents quick</label>${sel("m_tradingagents_quick", m.tradingagents_quick, true)}</div>
    <div class="row"><label>AI Hedge Fund</label>${sel("m_hedgefund", m.hedgefund, true)}</div>
    <div class="row"><label>FinGPT</label>${sel("m_fingpt", m.fingpt, true)}</div>
    <div class="row"><label>Qlib 解讀</label>${sel("m_qlib", m.qlib, true)}</div>
    <div class="row"><label>FinRL 解讀</label>${sel("m_finrl", m.finrl, true)}</div>
    <div class="row"><label>TimesFM 解讀</label>${sel("m_timesfm", m.timesfm, true)}</div>
    <div class="row"><label>Kronos 解讀</label>${sel("m_kronos", m.kronos, true)}</div>
    <div class="row"><label>策略研究 AI</label>${sel("m_research", m.research, true)}</div>
    <div class="row"><label>TimesFM 模型</label><select name="timesfm_model"><option value="2.5" ${(s.timesfm_model || "2.5") === "2.5" ? "selected" : ""}>TimesFM 2.5（200M，Apache-2.0）</option><option value="3.0" ${s.timesfm_model === "3.0" ? "selected" : ""}>TimesFM 3.0（330M，權重限非商業用途）</option></select></div>
    <div class="row"><label>Kronos 模型</label><select name="kronos_model">${[["mini", "Kronos-mini（4.1M，最快）"], ["small", "Kronos-small（24.7M）"], ["base", "Kronos-base（102.3M，較準較慢）"]].map(([v, l]) => `<option value="${v}" ${(s.kronos_model || "small") === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
    <div class="row"><label>ASK 對話</label>${sel("m_ask", m.ask, true)}</div>
    <div class="run-row" style="margin-top:10px;display:flex;gap:8px;align-items:center"><button class="btn" id="saveSet">儲存</button><span class="hint" id="setMsg"></span></div>
    <p class="hint" style="margin-top:10px">TradingAgents 需要支援 tool calling 且 context ≥ 32K 的模型（例如 qwen3:32b，或其他 ≥ 32K context 的模型）。一張 24 GB 顯卡通常只放得下一個 27–32B 模型，引擎之間用不同模型會互相換載，第一次會變慢。</p>
    <h3>已安裝模型</h3>
    <div class="mlist">${info.models.map((x) => `<div><b>${esc(x.name)}</b><span>${esc(x.params || "")} ${esc(x.quant || "")} · ${big(x.size)}</span></div>`).join("") || "—"}</div>`;
  $("#saveSet", wrap).addEventListener("click", async () => {
    const g = (n) => $(`[name="${n}"]`, wrap).value;
    const models = {};
    for (const k of ["tradingagents_deep", "tradingagents_quick", "hedgefund", "fingpt", "qlib", "finrl", "timesfm", "kronos", "research", "ask"]) models[k] = g("m_" + k);
    try {
      S.settings = await api("/api/settings", { method: "PUT", json: {
        ollama_url: g("ollama_url").trim(), model: g("model"), num_ctx: g("num_ctx") ? +g("num_ctx") : null,
        temperature: +g("temperature"), think: g("think") === "true", language: g("language"), color_mode: g("color_mode"), timesfm_model: g("timesfm_model"), kronos_model: g("kronos_model"), obsidian_auto: g("obsidian_auto") === "true", models } });
      applyColors(); S.panes.forEach((_, i) => renderPane(i)); navWatch();
      $("#setMsg", wrap).textContent = "已儲存 ✓";
      updateStatus();
    } catch (e) { $("#setMsg", wrap).textContent = "失敗：" + e.message; }
  });
}

/* ============================================================ 供應鏈地圖 · 今日焦點 · 我的持股 */
const SC_LAYOUT = {};   // network id -> layout
const SC_NODE = {};     // node id -> detail
const MKT_ZH = { TW: "台", US: "美", JP: "日", KR: "韓" };

async function loadSC() {
  try {
    const [nets, idx] = await Promise.all([api("/api/sc/networks"), api("/api/sc/index")]);
    S.scNets = nets; S.scIndex = idx;
  } catch (e) { S.scNets = S.scNets || []; S.scIndex = S.scIndex || {}; }
}
function netHas(net, node) {
  const L = SC_LAYOUT[net];
  if (L) return L.nodes.some((n) => n.id === node);
  return net === "ai-datacenter";
}
function openSC(fromPane, node, hl) { setPane(0, { fn: "SC", net: "ai-datacenter", node, hl: hl || "" }); }
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

/* ---------- 供應鏈地圖 */
async function renderSC(i, body, p) {
  const net = p.net || "ai-datacenter";
  body.classList.add("sc-body");
  const chips = h("div", { class: "sc-nets" });
  for (const n of S.scNets || [])
    chips.append(h("button", { class: n.id === net ? "on" : "", title: n.desc,
      onclick: () => setPane(i, { net: n.id, node: netHas(n.id, p.node) ? p.node : "", hl: "" }) }, n.name));
  const inp = h("input", { placeholder: "找環節或個股：CoWoS、散熱、2330、奇鋐…", spellcheck: "false" });
  inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && inp.value.trim()) run(`供應鏈 ${inp.value.trim()}`); });
  const graph = h("div", { class: "sc-graph" }, h("div", { class: "loading" }, "載入供應鏈"));
  const detail = h("div", { class: "sc-detail" });
  const cmpBtn = h("button", { class: "sc-cmp" + (p.cmp ? " on" : ""), title: "每個環節同時顯示台股平均與美國同類公司平均（例：台灣散熱 vs Vertiv、Modine）",
    onclick: () => setPane(i, { cmp: !p.cmp }) }, "🇺🇸 美國對照");
  body.append(h("div", { class: "sc-top" }, chips, cmpBtn, h("div", { class: "sc-find" }, inp)), graph,
    h("div", { class: "sc-legend" }, h("span", {}, "箭頭：上游 → 下游"), h("span", {}, "色塊：成分股今日平均漲跌"),
      h("span", {}, "點環節：看公司、上下游；再點一次取消")), detail);
  let L;
  try { L = SC_LAYOUT[net] || (SC_LAYOUT[net] = await api(`/api/sc/network?id=${encodeURIComponent(net)}`)); }
  catch (e) { graph.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "SC") return;
  if (p.node && !L.nodes.some((n) => n.id === p.node)) p.node = "";
  const nodeName = p.node ? (L.nodes.find((n) => n.id === p.node) || {}).name : "";
  $(".pane-name", paneEl(i)).textContent = L.name + (nodeName ? ` › ${nodeName}` : "");
  let st = S.scStats && S.scStats[net];
  const draw = () => {
    const sl = graph.scrollLeft, stp = graph.scrollTop, first = !graph.querySelector("svg");
    graph.innerHTML = scSvg(L, p, st);
    if (first && p.node) {
      const g = graph.querySelector(`[data-node="${p.node}"]`);
      if (g) { graph.scrollLeft = Math.max(0, +g.dataset.x + 86 - graph.clientWidth / 2); graph.scrollTop = Math.max(0, +g.dataset.y - 40); }
    } else { graph.scrollLeft = sl; graph.scrollTop = stp; }
  };
  draw();
  graph.addEventListener("click", (e) => {
    const g = e.target.closest("[data-node]");
    if (g) setPane(i, { node: p.node === g.dataset.node ? "" : g.dataset.node, hl: "" });
  });
  scDetail(i, detail, p, L, st);
  const load = async () => {
    try { st = await api(`/api/sc/stats?net=${encodeURIComponent(net)}`); } catch (e) { return; }
    S.scStats = { ...(S.scStats || {}), [net]: st };
    if (S.panes[i].fn !== "SC" || (S.panes[i].net || "ai-datacenter") !== net || !body.isConnected) return;
    draw();
    scDetail(i, detail, p, L, st);
  };
  load();
  S.paneTimers = S.paneTimers || {};
  S.paneTimers[i] = setInterval(() => { if (!document.hidden) load(); }, 30000);
}

function scSvg(L, p, st) {
  const W = 172, H = 56, GX = 54, GY = 12, P = 10;
  const pos = {};
  for (const n of L.nodes) pos[n.id] = { x: P + n.col * (W + GX), y: P + n.row * (H + GY), n };
  const width = P * 2 + L.cols * (W + GX) - GX, height = P * 2 + L.rows * (H + GY) - GY;
  const sel = p.node, nb = new Set();
  if (sel) for (const [a, b] of L.edges) { if (a === sel) nb.add(b); if (b === sel) nb.add(a); }
  let s = `<svg class="sc-svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg">
    <defs><marker id="scA" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L8,4L0,8z" class="sc-ah"/></marker>
    <marker id="scAh" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L8,4L0,8z" class="sc-ah hl"/></marker></defs>`;
  for (const [a, b] of L.edges) {
    const A = pos[a], B = pos[b];
    const x1 = A.x + W, y1 = A.y + H / 2, x2 = B.x - 2, y2 = B.y + H / 2, dx = Math.max(24, (x2 - x1) / 2);
    const on = sel && (a === sel || b === sel);
    s += `<path class="sc-edge${on ? " hl" : sel ? " dim" : ""}" d="M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}" marker-end="url(#${on ? "scAh" : "scA"})"/>`;
  }
  for (const n of L.nodes) {
    const { x, y } = pos[n.id];
    const ns = st && st.nodes[n.id];
    const v = ns ? ns.pct : null;
    const tone = v == null ? "" : v > 0 ? "up" : v < 0 ? "down" : "";
    const alpha = v == null ? 0 : Math.min(Math.abs(v) / 4, 1) * 0.38 + 0.06;
    const state = n.id === sel ? " sel" : sel ? (nb.has(n.id) ? " nb" : " dim") : "";
    const up = ns ? `${ns.up}↑ ${ns.down}↓` : `${n.n} 檔`;
    if (p.cmp && ns) {   // 台／美 side by side
      const tw = ns.tw_pct, us = ns.us_pct;
      const ttone = (x) => (x == null ? "" : x > 0 ? "up" : x < 0 ? "down" : "");
      s += `<g class="sc-node${state}" data-node="${esc(n.id)}" data-x="${x}" data-y="${y}" transform="translate(${x},${y})">
        <title>${esc(n.name)}：台股平均 ${tw == null ? "—" : pct(tw)}／美國同類 ${us == null ? "—" : pct(us)}</title>
        <rect class="sc-box" width="${W}" height="${H}" rx="3"/>
        ${tone ? `<rect class="sc-tint ${tone}" width="${W}" height="${H}" rx="3" style="fill-opacity:${alpha.toFixed(2)}"/>` : ""}
        <rect class="sc-mk" x="0" y="0" width="3" height="${H}"/>
        <text class="sc-name" x="10" y="20">${esc(clip(n.name, 12))}</text>
        <text class="sc-meta" x="10" y="41"><tspan class="sc-mkt">台</tspan> <tspan class="sc-cv ${ttone(tw)}">${tw == null ? "—" : pct(tw)}</tspan></text>
        <text class="sc-meta" x="${W - 8}" y="41" text-anchor="end"><tspan class="sc-usl">美</tspan> <tspan class="sc-cv ${ttone(us)}">${us == null ? "—" : pct(us)}</tspan></text>
      </g>`;
      continue;
    }
    s += `<g class="sc-node${state}" data-node="${esc(n.id)}" data-x="${x}" data-y="${y}" transform="translate(${x},${y})">
      <title>${esc(n.name)}</title>
      <rect class="sc-box" width="${W}" height="${H}" rx="3"/>
      ${tone ? `<rect class="sc-tint ${tone}" width="${W}" height="${H}" rx="3" style="fill-opacity:${alpha.toFixed(2)}"/>` : ""}
      <rect class="sc-mk" x="0" y="0" width="3" height="${H}"/>
      <text class="sc-name" x="10" y="20">${esc(clip(n.name, 12))}</text>
      <text class="sc-meta" x="10" y="41"><tspan class="sc-mkt">${MKT_ZH[n.mkt] || n.mkt}</tspan> ${esc(up)}</text>
      <text class="sc-pct ${tone}" x="${W - 8}" y="41" text-anchor="end">${v == null ? "" : pct(v)}</text>
    </g>`;
  }
  return s + "</svg>";
}

async function scDetail(i, box, p, L, st) {
  if (!p.node) {
    const rows = L.nodes.map((n) => ({ ...n, ...((st && st.nodes[n.id]) || {}) }))
      .sort((a, b) => (b.pct ?? -1e9) - (a.pct ?? -1e9));
    box.innerHTML = "";
    box.dataset.node = "";
    box.append(h("div", { class: "sc-title" }, h("b", {}, L.name), h("span", { class: "muted" }, L.desc)));
    const tbl = h("table", { class: "grid" });
    tbl.innerHTML = `<thead><tr><th>環節</th><th>市場</th><th>平均漲跌</th><th>台股平均</th><th>美國同類</th><th>台−美</th><th>漲／跌</th><th>檔數</th></tr></thead>`;
    const tb = h("tbody");
    for (const r of rows)
      tb.append(h("tr", { class: "click", onclick: () => setPane(i, { node: r.id, hl: "" }) },
        h("td", {}, r.name), h("td", {}, MKT_ZH[r.mkt] || r.mkt), h("td", { class: cls(r.pct) }, pct(r.pct)),
        h("td", { class: cls(r.tw_pct) }, pct(r.tw_pct)), h("td", { class: cls(r.us_pct) }, pct(r.us_pct)),
        h("td", { class: cls(r.tw_pct != null && r.us_pct != null ? r.tw_pct - r.us_pct : null) }, r.tw_pct != null && r.us_pct != null ? pct(r.tw_pct - r.us_pct) : "—"),
        h("td", {}, r.up != null ? `${r.up}／${r.down}` : "—"), h("td", {}, r.n)));
    tbl.append(tb);
    box.append(tbl);
    return;
  }
  let d = SC_NODE[p.node];
  if (!d) {
    try { d = SC_NODE[p.node] = await api(`/api/sc/node?id=${encodeURIComponent(p.node)}`); }
    catch (e) { box.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  }
  if (S.panes[i].node !== d.id) return;
  const live = st && st.nodes[d.id] ? st.nodes[d.id].companies : d.companies;
  if (box.dataset.node !== d.id) {   // build once; later refreshes only replace the price table
    box.dataset.node = d.id;
    box.innerHTML = "";
    const chipRow = (label, items, onPick) => h("div", { class: "sc-rel" }, h("span", { class: "sc-rel-l" }, label),
      items.length ? items.map((x) => h("button", { class: "chip", onclick: () => onPick(x) }, `${x.name}${x.mkt ? `（${MKT_ZH[x.mkt] || x.mkt}）` : ""}`)) : h("span", { class: "muted" }, "—"));
    const pick = (x) => setPane(i, { net: netHas(S.panes[i].net || "ai-datacenter", x.id) ? S.panes[i].net : "ai-datacenter", node: x.id, hl: "" });
    const nets = (S.scNets || []).filter((n) => d.networks.includes(n.id));
    box.append(
      h("div", { class: "sc-title" }, h("b", {}, d.name), h("span", { class: "tag" }, MKT_ZH[d.mkt] || d.mkt), h("span", { class: "muted" }, d.desc)),
      chipRow("上游", d.upstream, pick),
      chipRow("下游", d.downstream, pick),
      chipRow("所在地圖", nets.map((n) => ({ id: n.id, name: n.name })), (x) => setPane(i, { net: x.id })),
      h("div", { class: "sc-tbl" }),
      h("div", { class: "sc-us" }),
      h("div", { class: "ranges sc-actions" },
        h("button", { onclick: (e) => scNews(d, e.target, box) }, "📰 相關新聞"),
        h("button", { onclick: () => { setFocus(i); askSend(scPrompt(d, (S.scStats && S.scStats[S.panes[i].net || "ai-datacenter"]) || null)); } }, "問 AI 這個環節 ▸"),
        h("span", { class: "legend" }, "點公司開走勢（開在旁邊的視窗）")),
      h("div", { class: "sc-news" }));
  }
  const holder = $(".sc-tbl", box);
  const tbl = h("table", { class: "grid" });
  tbl.innerHTML = `<thead><tr><th>代號</th><th style="text-align:left">公司</th><th style="text-align:left">在這個環節做什麼</th><th>價格</th><th>漲跌</th><th>成交量</th></tr></thead>`;
  const tb = h("tbody");
  for (const c of live) {
    NAMES[c.symbol] = c.name;
    tb.append(h("tr", { class: "click" + (c.symbol === p.hl ? " hl" : ""), onclick: () => quickOpen(c.symbol, "GP") },
      h("td", {}, c.mkt === "TW" ? c.code : c.symbol),
      h("td", { class: "nm" }, c.name, c.mkt !== "TW" ? h("span", { class: "tag" }, MKT_ZH[c.mkt] || c.mkt) : null),
      h("td", { class: "nm muted" }, c.role),
      h("td", {}, c.last != null ? nf(c.last, pxd(c.last)) : "—"),
      h("td", { class: cls(c.pct) }, pct(c.pct)),
      h("td", {}, c.lots != null ? `${nf(c.lots, 0)} 張` : c.volume ? big(c.volume) : "—")));
  }
  tbl.append(tb);
  holder.innerHTML = "";
  holder.append(tbl);
  // 美國同類（對照）
  const usBox = $(".sc-us", box);
  const nst = st && st.nodes[d.id];
  const usRows = nst ? nst.us_companies : (d.us_peers || []);
  usBox.innerHTML = "";
  if (usRows && usRows.length) {
    const twp = nst ? nst.tw_pct : null, usp = nst ? nst.us_pct : null;
    usBox.append(h("div", { class: "sc-us-h" }, h("b", {}, "🇺🇸 美國同類（對照）"),
      twp != null || usp != null ? h("span", {}, "台股平均 ", h("b", { class: cls(twp) }, pct(twp)), "　美國平均 ", h("b", { class: cls(usp) }, pct(usp)),
        twp != null && usp != null ? h("span", { class: "muted" }, `　差 ${pct(twp - usp)}`) : null) : null));
    const t2 = h("table", { class: "grid" });
    t2.innerHTML = `<thead><tr><th>代號</th><th style="text-align:left">公司</th><th style="text-align:left">做什麼</th><th>價格</th><th>漲跌</th></tr></thead>`;
    const tb2 = h("tbody");
    for (const c of usRows) {
      NAMES[c.symbol] = c.name;
      tb2.append(h("tr", { class: "click", onclick: () => quickOpen(c.symbol, "GP") },
        h("td", {}, c.symbol), h("td", { class: "nm" }, c.name, c.peer ? h("span", { class: "tag", title: "不在這個環節的供應鏈裡，是美股同類公司，用來對照" }, "同類") : null),
        h("td", { class: "nm muted" }, c.role), h("td", {}, c.last != null ? nf(c.last, pxd(c.last)) : "—"), h("td", { class: cls(c.pct) }, pct(c.pct))));
    }
    t2.append(tb2);
    usBox.append(t2);
  }
}

async function scNews(d, btn, box) {
  const out = $(".sc-news", box);
  if (out.childElementCount) { out.innerHTML = ""; return; }
  out.innerHTML = `<div class="loading">搜尋「${esc(d.kw.slice(0, 3).join("、"))}」新聞</div>`;
  try {
    const rows = await api(`/api/sc/news?id=${encodeURIComponent(d.id)}`);
    out.innerHTML = "";
    if (!rows.length) { out.append(h("div", { class: "empty" }, "近 7 天沒有相關新聞")); return; }
    for (const n of rows) out.append(newsItem(n));
  } catch (e) { out.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}

function newsItem(n, onTheme) {
  return h("div", { class: "fx-news" },
    h("span", { class: "muted fx-t" }, timeAgo(n.time)),
    h("div", {},
      n.link ? h("a", { href: n.link, target: "_blank", rel: "noopener noreferrer" }, n.title) : h("span", {}, n.title),
      h("span", { class: "muted" }, n.publisher ? `　${n.publisher}` : ""),
      onTheme && n.nodes && n.nodes.length ? h("div", { class: "fx-tags" }, n.nodes.map((k, j) =>
        h("button", { class: "chip", onclick: () => onTheme(k) }, n.node_names[j]))) : null));
}

function scPrompt(d, st) {
  const live = st && st.nodes[d.id] ? st.nodes[d.id].companies : d.companies;
  const lines = live.map((c) => `${c.mkt === "TW" ? c.code : c.symbol} ${c.name}（${c.role}）${c.pct != null ? ` 今日 ${pct(c.pct)}` : ""}`);
  return `請分析供應鏈環節「${d.name}」。\n說明：${d.desc}\n上游：${d.upstream.map((x) => x.name).join("、") || "—"}；下游：${d.downstream.map((x) => x.name).join("、") || "—"}\n` +
    `成分股：\n${lines.join("\n")}\n\n請說明這個環節在 AI／半導體供應鏈的位置、今天成分股的表現有沒有一致性、上下游怎麼連動，以及接下來要觀察的指標。數字只用上面提供的，不要編造。`;
}

/* ---------- 今日焦點 */
/* one sentence that says what the page shows, computed from the data already loaded (charting-data.md) */
function focusSummary(d) {
  const tw = d.indices.find((q) => q.symbol === "^TWII");
  const th = (d.themes || []).filter((t) => t.pct != null);
  const parts = [];
  if (tw && tw.pct != null) parts.push(h("span", {}, "加權指數 ", h("b", { class: cls(tw.pct) }, pct(tw.pct))));
  if (th.length) {
    const up = th.filter((t) => t.pct > 0).length, dn = th.filter((t) => t.pct < 0).length;
    const best = th.reduce((a, b) => (b.pct > a.pct ? b : a)), worst = th.reduce((a, b) => (b.pct < a.pct ? b : a));
    parts.push(h("span", {}, `${th.length} 個題材 ${up} 漲 ${dn} 跌，最強 ${best.name} `, h("b", { class: cls(best.pct) }, pct(best.pct)),
      `、最弱 ${worst.name} `, h("b", { class: cls(worst.pct) }, pct(worst.pct))));
  }
  const tot = d.institutional && (d.institutional.rows || []).find((r) => r.name === "合計");
  if (tot && tot.net != null) parts.push(h("span", {}, `三大法人${tot.net >= 0 ? "買超" : "賣超"} `, h("b", { class: cls(tot.net) }, nf(Math.abs(tot.net), 1) + " 億")));
  const out = h("p", { class: "fx-summary" });
  parts.forEach((x, k) => { if (k) out.append("；"); out.append(x); });
  if (parts.length) out.append("。");
  return out;
}

async function renderFocus(i, body, p) {
  body.classList.add("fx-body");
  body.innerHTML = `<div class="loading">整理今日焦點（指數、供應鏈題材、法人、新聞）</div>`;
  let d;
  try { d = await api("/api/focus"); } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "FOCUS") return;
  body.innerHTML = "";
  body.append(h("div", { class: "ranges" },
    h("span", { class: "legend", style: "margin-left:0" }, `更新 ${d.at}　題材＝供應鏈環節（成分股等權平均漲跌）`),
    h("span", { class: "grow" }),
    h("button", { onclick: () => renderPane(i) }, "↻ 重新整理")));
  const idx = h("div", { class: "fx-idx" });
  for (const q of d.indices) {
    if (q.last == null) continue;
    idx.append(h("div", { class: "fx-card click", onclick: () => quickOpen(q.symbol, "GP") },
      h("span", { class: "muted" }, q.name || q.symbol), h("b", {}, nf(q.last, pxd(q.last))),
      h("span", { class: cls(q.pct) }, `${q.chg != null ? (q.chg > 0 ? "+" : "") + nf(q.chg, pxd(q.last)) : ""} ${pct(q.pct)}`)));
  }
  body.append(flowBrief(i), focusSummary(d), idx);
  const grid = h("div", { class: "fx-grid" });
  body.append(grid);
  const card = (title, ...kids) => h("section", { class: "fx-sec" }, h("h4", {}, title), ...kids);

  // 題材漲跌
  const mx = Math.max(1, ...d.themes.map((t) => Math.abs(t.pct)));
  const themes = h("div", { class: "fx-bars" });
  for (const t of d.themes) {
    const w = Math.abs(t.pct) / mx * 50;
    themes.append(h("div", { class: "fx-bar click", title: `${t.name}：漲 ${t.up}／跌 ${t.down}，點開供應鏈`, onclick: () => openSC(i, t.id) },
      h("span", { class: "fx-bar-n" }, t.name),
      h("span", { class: "fx-bar-t" }, h("i", { class: t.pct >= 0 ? "pos" : "neg", style: `${t.pct >= 0 ? "left:50%" : `left:${50 - w}%`};width:${w}%` })),
      h("b", { class: cls(t.pct) }, pct(t.pct))));
  }
  grid.append(card("題材漲跌（點開供應鏈地圖）", themes));

  // 強勢／弱勢
  const moverTbl = (rows) => {
    const t = h("table", { class: "grid" });
    t.innerHTML = `<thead><tr><th>股票</th><th style="text-align:left">環節</th><th>價格</th><th>漲跌</th></tr></thead>`;
    const tb = h("tbody");
    for (const m of rows) {
      NAMES[m.symbol] = m.name;
      tb.append(h("tr", { class: "click", onclick: () => quickOpen(m.symbol, "GP") },
        h("td", {}, `${m.code} ${m.name}`), h("td", { class: "nm muted" }, m.node_name),
        h("td", {}, nf(m.last, pxd(m.last))), h("td", { class: cls(m.pct) }, pct(m.pct))));
    }
    t.append(tb);
    return t;
  };
  grid.append(card("供應鏈強勢股", moverTbl(d.gainers)), card("供應鏈弱勢股", moverTbl(d.losers)));

  // 三大法人
  const inst = d.institutional;
  if (inst) {
    const t = h("table", { class: "grid" });
    t.innerHTML = `<thead><tr><th>法人</th><th>買進</th><th>賣出</th><th>買賣超</th></tr></thead>`;
    const tb = h("tbody");
    for (const r of inst.rows)
      tb.append(h("tr", { class: r.name === "合計" ? "fx-total" : "" }, h("td", {}, r.name), h("td", {}, nf(r.buy, 1)), h("td", {}, nf(r.sell, 1)),
        h("td", { class: cls(r.net) }, (r.net > 0 ? "+" : "") + nf(r.net, 1))));
    t.append(tb);
    grid.append(card(`三大法人 ${inst.date}（上市，億元）${inst.demo ? "　示範資料" : ""}`, t));
  } else grid.append(card("三大法人", h("div", { class: "empty" }, "證交所還沒公布（約 15:00 後）或暫時連不到")));

  // 我的持股今日（只有登入者自己看得到）
  const mine = card("我的持股今日", h("div", { class: "loading" }, "載入"));
  grid.append(mine);
  focusHoldings(i, mine);

  // 新聞
  const hot = h("div", { class: "fx-hot" }, h("span", { class: "muted" }, "新聞熱門題材："),
    d.news_themes.length ? d.news_themes.map((t) => h("button", { class: "chip", onclick: () => openSC(i, t.id) }, `${t.name} ${t.count}`)) : h("span", { class: "muted" }, "—"));
  const news = h("div", { class: "fx-newslist" });
  for (const n of d.news) news.append(newsItem(n, (k) => openSC(i, k)));
  if (!d.news.length) news.append(h("div", { class: "empty" }, "今天還沒有新聞（或連不到 Google 新聞）"));
  grid.append(h("section", { class: "fx-sec wide" }, h("h4", {}, "焦點新聞（自動標上相關供應鏈環節）"), hot, news));

  // AI 今日重點
  const ai = h("div", { class: "fx-ai" });
  grid.append(h("section", { class: "fx-sec wide" }, h("h4", {}, "🤖 AI 今日重點（本機 Ollama，依上面的資料撰寫）"), ai));
  focusAI(ai, false);
}

async function focusAI(box, generate) {
  if (generate) box.innerHTML = `<div class="loading">AI 撰寫中（約 1–2 分鐘）</div>`;
  let r;
  try { r = generate ? await api("/api/focus/ai", { method: "POST", json: { refresh: generate === "refresh" } }) : await api("/api/focus/ai"); }
  catch (e) { box.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  box.innerHTML = "";
  if (r && r.text) {
    box.append(h("div", { class: "md", html: md(r.text) }),
      h("div", { class: "ranges" }, h("span", { class: "legend", style: "margin-left:0" }, `${r.date} · ${r.model || ""} · ${String(r.at || "").replace("T", " ")}`),
        h("span", { class: "grow" }), h("button", { onclick: () => focusAI(box, "refresh") }, "用最新資料重寫")));
  } else {
    box.append(h("button", { class: "btn", onclick: () => focusAI(box, true) }, "請 AI 寫今日重點"),
      h("span", { class: "muted", style: "margin-left:8px" }, "每天存一份，之後打開直接看；不會用到任何人的持股"));
  }
}

async function focusHoldings(i, sec) {
  const body = sec.lastChild;
  if (!S.user) {
    body.replaceWith(h("div", { class: "fx-mine" }, h("span", { class: "muted" }, "登入後，這裡會顯示你的持股今日損益（只有你看得到）。"),
      h("button", { class: "btn ghost", onclick: () => setPane(0, { fn: "HOLD" }) }, "登入／註冊")));
    return;
  }
  let d;
  try { d = await api("/api/me/holdings"); } catch (e) { body.replaceWith(h("div", { class: "errbox" }, e.message)); return; }
  const t = d.total;
  const box = h("div", { class: "fx-mine" });
  if (!d.rows.length) box.append(h("span", { class: "muted" }, "還沒有持股。"));
  else {
    box.append(h("div", { class: "fx-kpis" },
      h("div", {}, h("span", { class: "muted" }, "今日損益"), h("b", { class: cls(t.day) }, `${t.day > 0 ? "+" : ""}${nf(t.day, 0)}`), h("span", { class: cls(t.day_pct) }, pct(t.day_pct))),
      h("div", {}, h("span", { class: "muted" }, "總市值"), h("b", {}, nf(t.value, 0)), h("span", { class: "muted" }, "台幣")),
      h("div", {}, h("span", { class: "muted" }, "未實現"), h("b", { class: cls(t.pnl) }, `${t.pnl > 0 ? "+" : ""}${nf(t.pnl, 0)}`), h("span", { class: cls(t.ret) }, pct(t.ret)))));
    const top = [...d.rows].filter((r) => r.pct != null).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, 4);
    for (const r of top)
      box.append(h("div", { class: "fx-mrow click", onclick: () => quickOpen(r.symbol, "GP") },
        h("span", {}, `${r.symbol.replace(/\.TWO?$/, "")} ${r.name || ""}`), h("span", { class: cls(r.pct) }, pct(r.pct)),
        h("span", { class: cls(r.day) }, r.day != null ? `${r.day > 0 ? "+" : ""}${nf(r.day, 0)} ${r.currency !== "TWD" ? r.currency : ""}` : "")));
  }
  box.append(h("button", { class: "btn ghost", onclick: () => setPane(0, { fn: "HOLD" }) }, "開啟我的持股"));
  body.replaceWith(box);
}

/* ---------- 我的持股（登入） */
async function loadUser() {
  try { const r = await api("/api/auth/me"); S.user = r.user; S.signup = r.signup; } catch (e) { S.user = null; }
  updateUserBtn();
}
function updateUserBtn() {
  paintNavUser();
}
function afterAuthChange() {
  if (S.public && !S.user) { location.reload(); return; }  // public URL: back to the login gate
  updateUserBtn();
  S.panes.forEach((q, j) => { if (q.fn === "HOLD" || q.fn === "FOCUS") { q.editing = null; renderPane(j); } });
}

function renderHold(i, body, p) {
  body.classList.add("hold-body");
  if (!S.user) return holdLogin(i, body);
  body.innerHTML = `<div class="loading">載入持股</div>`;
  refreshHold(i, true);
}

function gateLogin() {
  const user = h("input", { autocomplete: "username", placeholder: "帳號", spellcheck: "false" });
  const pw = h("input", { type: "password", autocomplete: "current-password", placeholder: "密碼" });
  const code = h("input", { class: "hidden", inputmode: "numeric", autocomplete: "one-time-code", placeholder: "6 位數驗證碼（或救援碼）" });
  const msg = h("div", { class: "hold-msg" });
  const go = h("button", { class: "btn", type: "submit" }, "登入");
  const form = h("form", { class: "hold-login gate-login" }, h("h3", {}, "FT 金融終端"), user, pw, code, go, msg,
    h("p", { class: "muted" }, "這是公開網址，需要登入才能使用。帳號請在本機或 tailnet 建立。"));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    go.disabled = true;
    try { await api("/api/auth/login", { method: "POST", json: { username: user.value.trim(), password: pw.value, code: code.value.trim() } }); location.reload(); }
    catch (err) {
      msg.textContent = err.message; go.disabled = false;
      if (/驗證碼/.test(err.message)) { code.classList.remove("hidden"); code.value = ""; code.focus(); }
    }
  });
  document.body.innerHTML = "";
  document.body.append(h("div", { class: "gate" }, form));
  setTimeout(() => user.focus(), 30);
}

function holdLogin(i, body) {
  let mode = "login";
  const user = h("input", { autocomplete: "username", placeholder: "帳號", spellcheck: "false" });
  const pw = h("input", { type: "password", autocomplete: "current-password", placeholder: "密碼（至少 8 字）" });
  const pw2 = h("input", { type: "password", autocomplete: "new-password", placeholder: "再輸入一次密碼", class: "hidden" });
  const code = h("input", { class: "hidden", inputmode: "numeric", autocomplete: "one-time-code", placeholder: "6 位數驗證碼（或救援碼）" });
  const msg = h("div", { class: "hold-msg" });
  const go = h("button", { class: "btn", type: "submit" }, "登入");
  const tabs = h("div", { class: "hold-tabs" });
  const setMode = (m) => {
    mode = m;
    $$("button", tabs).forEach((b) => b.classList.toggle("on", b.dataset.m === m));
    pw2.classList.toggle("hidden", m !== "register");
    pw.autocomplete = m === "register" ? "new-password" : "current-password";
    go.textContent = m === "register" ? "建立帳號" : "登入";
    msg.textContent = "";
  };
  tabs.append(h("button", { type: "button", "data-m": "login", class: "on", onclick: () => setMode("login") }, "登入"));
  if (S.signup) tabs.append(h("button", { type: "button", "data-m": "register", onclick: () => setMode("register") }, "註冊"));
  const form = h("form", { class: "hold-login" }, h("h3", {}, "我的持股"), tabs, user, pw, pw2, code, go, msg,
    h("p", { class: "muted" }, "持股存在這台主機的 fin-terminal 資料庫，每個帳號只看得到自己的；密碼以 scrypt 雜湊保存。持股不會寫進 Obsidian、Hermes、Open WebUI 或 AI 工作紀錄。"),
    S.signup ? null : h("p", { class: "muted" }, "這台已關閉註冊，請管理者建立帳號。"));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (mode === "register" && pw.value !== pw2.value) { msg.textContent = "兩次密碼不一樣"; return; }
    go.disabled = true;
    try {
      await api(mode === "register" ? "/api/auth/register" : "/api/auth/login", { method: "POST", json: { username: user.value.trim(), password: pw.value, code: code.value.trim() } });
      await loadUser();
      afterAuthChange();
    } catch (err) {
      msg.textContent = err.message; go.disabled = false;
      if (/驗證碼/.test(err.message)) { code.classList.remove("hidden"); code.value = ""; code.focus(); }
    }
  });
  body.innerHTML = "";
  body.append(form);
  setTimeout(() => user.focus(), 30);
}

async function refreshHold(i, first) {
  const el = paneEl(i); if (!el) return;
  const body = $(".pane-body", el);
  const p = S.panes[i];
  if (p.fn !== "HOLD") return;
  const ae = document.activeElement;
  if (!first && (p.editing || (ae && body.contains(ae) && /INPUT|SELECT|TEXTAREA/.test(ae.tagName)))) return;  // don't wipe what you're typing
  let d, dd;
  try { [d, dd] = await Promise.all([api("/api/me/holdings"), api("/api/me/dca").catch((e) => ({ error: e.message, plans: [] }))]); }
  catch (e) {
    if (/登入/.test(e.message)) { S.user = null; afterAuthChange(); return; }
    body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return;
  }
  if (S.panes[i].fn !== "HOLD") return;
  const ae2 = document.activeElement;
  if (!first && (S.panes[i].editing || S.panes[i].dcaEditing || S.panes[i].rbDirty || S.panes[i].jrOpen || S.panes[i].dvOpen || (ae2 && body.contains(ae2) && /INPUT|SELECT|TEXTAREA/.test(ae2.tagName)))) return;
  const scroll = body.scrollTop;
  body.innerHTML = "";
  holdView(i, body, d, dd);
  body.scrollTop = scroll;
}

function holdView(i, body, d, dd) {
  const p = S.panes[i];
  const t = d.total;
  $(".pane-name", paneEl(i)).textContent = `👤 ${d.user} · 只有你看得到`;
  body.append(h("div", { class: "ranges" },
    h("span", { class: "legend", style: "margin-left:0" }, `更新 ${String(d.at).replace("T", " ")} · 每 15 秒更新報價`),
    h("span", { class: "grow" }),
    d.rows.length ? h("button", { title: "把持股表交給本機 Ollama 分析（不會存檔）", onclick: () => { setFocus(i); askSend(holdPrompt(d)); } }, "問 AI 我的持股 ▸") : null,
    h("button", { onclick: () => { location.href = "/api/me/holdings.csv"; } }, "匯出 CSV"),
    h("button", { onclick: (e) => { const a = $(".hold-acct", body); a.classList.toggle("hidden"); } }, "帳號"),
    h("button", { onclick: async () => { try { await api("/api/auth/logout", { method: "POST" }); } catch (e) {} S.user = null; afterAuthChange(); } }, "登出")));
  body.append(holdAccount(i));
  if (d.rows.length) {
    body.append(h("div", { class: "fx-kpis hold-kpis" },
      h("div", {}, h("span", { class: "muted" }, "總市值（台幣）"), h("b", {}, nf(t.value, 0)), h("span", { class: "muted" }, `成本 ${nf(t.basis, 0)}`)),
      h("div", {}, h("span", { class: "muted" }, "未實現損益"), h("b", { class: cls(t.pnl) }, `${t.pnl > 0 ? "+" : ""}${nf(t.pnl, 0)}`), h("span", { class: cls(t.ret) }, pct(t.ret))),
      h("div", {}, h("span", { class: "muted" }, "今日損益"), h("b", { class: cls(t.day) }, `${t.day > 0 ? "+" : ""}${nf(t.day, 0)}`), h("span", { class: cls(t.day_pct) }, pct(t.day_pct))),
      h("div", {}, h("span", { class: "muted" }, "檔數"), h("b", {}, d.rows.length), h("span", { class: "muted" }, d.missing_fx.length ? `${d.missing_fx.join("、")} 未換算` : ""))));
  }
  body.append(holdForm(i, d));
  if (!d.rows.length) {
    body.append(h("div", { class: "empty" }, "還沒有持股：在上面輸入代號或名稱、股數、每股成本後按「新增」。"));
    body.append(journalSection(i));
    body.append(dcaSection(i, dd));
    return;
  }
  const tbl = h("table", { class: "grid hold-tbl" });
  tbl.innerHTML = `<thead><tr><th>標的</th><th>股數</th><th>成本</th><th>現價</th><th>漲跌</th><th>市值</th><th>損益</th><th>報酬</th><th>今日</th><th>權重</th><th style="text-align:left">供應鏈</th><th></th></tr></thead>`;
  const tb = h("tbody");
  for (const r of d.rows) {
    if (r.name) NAMES[r.symbol] = r.name;
    const cur = r.currency && r.currency !== "TWD" ? ` ${r.currency}` : "";
    const del = h("button", { class: "mini danger", onclick: async (e) => {
      e.stopPropagation();
      if (!del.dataset.armed) { del.dataset.armed = "1"; del.textContent = "確定？"; setTimeout(() => { delete del.dataset.armed; del.textContent = "刪除"; }, 3000); return; }
      try { await api(`/api/me/holdings/${r.id}`, { method: "DELETE" }); } catch (err) { flash(err.message); }
      refreshHold(i, true);
    } }, "刪除");
    tb.append(h("tr", { class: p.editing === r.id ? "hl" : "" },
      h("td", { class: "nm click", title: r.note || "", onclick: () => quickOpen(r.symbol, isFund(r.symbol) ? "FUNDD" : "GP") },
        h("b", {}, r.symbol.replace(/\.TWO?$/, "")), " ", r.name || "", r.note ? h("span", { class: "muted" }, ` · ${r.note}`) : null),
      h("td", {}, nf(r.shares, r.shares % 1 ? 3 : 0)), h("td", {}, nf(r.cost, pxd(r.cost)) + cur),
      h("td", {}, r.last != null ? nf(r.last, pxd(r.last)) : "—"), h("td", { class: cls(r.pct) }, pct(r.pct)),
      h("td", {}, r.value != null ? nf(r.value, 0) + cur : "—"),
      h("td", { class: cls(r.pnl) }, r.pnl != null ? `${r.pnl > 0 ? "+" : ""}${nf(r.pnl, 0)}` : "—"),
      h("td", { class: cls(r.ret) }, pct(r.ret)),
      h("td", { class: cls(r.day) }, r.day != null ? `${r.day > 0 ? "+" : ""}${nf(r.day, 0)}` : "—"),
      h("td", {}, r.weight != null ? nf(r.weight, 1) + "%" : "—"),
      h("td", { class: "nm" }, r.chains.length ? r.chains.slice(0, 2).map((c) => h("button", { class: "chip", onclick: () => openSC(i, scIdByName(c), r.symbol) }, c)) : h("span", { class: "muted" }, "—")),
      h("td", { class: "nm" }, h("button", { class: "mini", onclick: () => { S.panes[i].editing = r.id; S.panes[i].editRow = r; renderPane(i); } }, "編輯"), del)));
  }
  tbl.append(tb);
  body.append(h("div", { class: "hold-scroll" }, tbl));
  if (d.exposure.length) {
    const ex = h("div", { class: "fx-bars" });
    for (const x of d.exposure)
      ex.append(h("div", { class: "fx-bar click", onclick: () => openSC(i, scIdByName(x.chain)) },
        h("span", { class: "fx-bar-n" }, x.chain), h("span", { class: "fx-bar-t" }, h("i", { class: "pos amber", style: `left:0;width:${Math.min(100, x.weight)}%` })),
        h("b", {}, nf(x.weight, 1) + "%")));
    const covered = d.exposure.reduce((a, x) => a + x.weight, 0);
    body.append(h("section", { class: "fx-sec" }, h("h4", {}, `供應鏈曝險（佔總市值；地圖外 ${nf(Math.max(0, 100 - covered), 1)}%）`), ex));
  }
  body.append(journalSection(i));
  body.append(rebalSection(i));
  body.append(navSection(i));
  if (d.rows.filter((r) => r.value_twd).length >= 2) body.append(healthSection(i));
  body.append(dcaSection(i, dd));
}

/* ---------- 交易日誌：我的買賣 vs 定期定額（只在本機計算，不送給 AI） */
function journalSection(i) {
  const sec = h("section", { class: "fx-sec jr-sec" });
  const out = h("div", {}, h("div", { class: "loading" }, "計算交易日誌"));
  sec.append(h("h4", {}, "交易日誌", h("span", { class: "muted", style: "font-weight:400" }, "　我自己挑時間買賣，有比定期定額好嗎？")), out);
  const load = () => api("/api/me/trades").then((d) => drawJournal(i, out, d, load)).catch((e) => { out.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; });
  load();
  return sec;
}

function journalForm(i, load) {
  const p = S.panes[i];
  const today = new Date().toLocaleDateString("sv-SE");
  const sym = h("input", { placeholder: "代號或名稱：0050、台積電、VOO", spellcheck: "false" });
  const side = h("select", { "aria-label": "買進或賣出" }, h("option", { value: "buy" }, "買進"), h("option", { value: "sell" }, "賣出"));
  const date = h("input", { type: "date", value: today, max: today, "aria-label": "成交日期" });
  const shares = h("input", { type: "number", step: "any", min: "0", placeholder: "股數" });
  const price = h("input", { type: "number", step: "any", min: "0", placeholder: "成交價" });
  const fee = h("input", { type: "number", step: "any", min: "0", placeholder: "手續費＋稅", title: "用成交的幣別：台股填台幣、美股填美元" });
  const msg = h("span", { class: "hold-msg", role: "status" });
  const save = h("button", { class: "btn", type: "submit" }, "新增交易");
  const box = h("div", { class: "jr-imp hidden" });
  const imp = h("button", { class: "btn ghost", type: "button", onclick: () => { p.jrOpen = box.classList.toggle("hidden") ? null : true; } }, "匯入");
  const form = h("form", { class: "hold-form jr-form" }, sym, side, date, shares, price, fee, save, imp, msg);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.textContent = "";
    let s = sym.value.trim();
    if (!s) { msg.textContent = "請輸入標的"; return; }
    if (!isFund(s.toUpperCase()) && (/[一-鿿]/.test(s) || /^\d{4,6}[A-Z]?$/i.test(s) || !/[.=^-]/.test(s))) {
      const r = await resolveSec(s);
      if (!r) { msg.textContent = `找不到「${s}」`; return; }
      s = r;
    }
    save.disabled = true;
    try { await api("/api/me/trades", { method: "POST", json: { symbol: s, side: side.value, date: date.value, shares: shares.value, price: price.value, fee: fee.value } }); await load(); }
    catch (err) { msg.textContent = err.message; save.disabled = false; }
  });
  const ta = h("textarea", { rows: "6", spellcheck: "false", "aria-label": "要匯入的交易", placeholder: "日期,代號,買賣,股數,價格,手續費,稅\n2026-03-05,0050,買,100,185.5,20,0\n115/06/10,台積電,賣,10,1050,20,31" });
  const res = h("div", { class: "hold-msg", role: "status" });
  const file = h("input", { type: "file", accept: ".csv,.txt,text/csv", "aria-label": "選擇 CSV 檔" });
  file.addEventListener("change", async () => {
    const f = file.files[0]; if (!f) return;
    const buf = await f.arrayBuffer();
    try { ta.value = new TextDecoder("utf-8", { fatal: true }).decode(buf); } catch (e) { ta.value = new TextDecoder("big5").decode(buf); }  // 券商檔常是 Big5
  });
  const go = h("button", { class: "btn", type: "button", onclick: async () => {
    if (!ta.value.trim()) { res.textContent = "先貼上內容或選檔案"; return; }
    go.disabled = true; res.textContent = "匯入中…";
    try {
      const r = await api("/api/me/trades/import", { method: "POST", json: { text: ta.value } });
      const t = `新增 ${r.added} 筆${r.skipped ? `，${r.skipped} 筆已經有了` : ""}${r.n_errors ? `，${r.n_errors} 列有問題` : ""}`;
      if (r.n_errors) { res.textContent = [t, ...r.errors].join("\n"); go.disabled = false; }
      else { p.jrOpen = null; flash(t); await load(); }
    } catch (e) { res.textContent = e.message; go.disabled = false; }
  } }, "匯入這些交易");
  box.append(h("p", { class: "muted" }, "貼上券商匯出的交易明細，或選 CSV 檔。第一列有標題會自動對欄位；沒有標題就依「日期、代號、買賣、股數、價格、手續費、稅」的順序。同一份檔案重複匯入不會重複新增。"), ta, h("div", { class: "health-bar" }, file, go), res);
  return h("div", {}, form, box);
}

function drawJournal(i, out, d, load) {
  const p = S.panes[i];
  p.jrOpen = null;
  const nm = (r) => [h("b", {}, r.symbol.replace(/\.TWO?$/, "").replace(/^FUND:/, "")), " ", r.name || ""];
  const kids = [journalForm(i, load)];
  const t = d.total;
  if (!d.trades.length) kids.push(h("div", { class: "empty" }, "還沒有交易紀錄。把每次買進、賣出記下來（同一檔至少買 3 次、前後超過 60 天），就能看出自己挑時間買有沒有比較好。"));
  if (d.rows.length) {
    const kpi = (l, v, sub, c) => h("div", {}, h("span", { class: "muted" }, l), h("b", { class: c || "" }, v), h("span", { class: "muted" }, sub));
    kids.push(h("div", { class: "fx-kpis hold-kpis" },
      kpi("我的損益", signed0(t.pnl), `投入 ${nf(t.cost, 0)}・報酬 ${pct(t.ret)}`, cls(t.pnl)),
      kpi("挑買點的影響", t.timing == null ? "還不能比" : signed0(t.timing), t.timing == null ? "買進次數太少" : `和每月定期買比（${t.timing_n} 檔）`, cls(t.timing)),
      kpi("賣出的影響", t.sell == null ? "沒有賣過" : signed0(t.sell), t.sell == null ? "" : `和沒賣比・${t.n_sell} 次中 ${t.sell_up} 次賣掉後又漲`, cls(t.sell)),
      kpi("平均買在", t.pos60 == null ? "—" : `${Math.round(t.pos60 * 100)}%`, "近 60 天高低區間；越高越像追高")));
    const say = [];
    if (t.timing != null) say.push(`挑時間買，比每月固定買${t.timing >= 0 ? "多賺" : "少賺"} ${nf(Math.abs(t.timing), 0)} 元。` +
      (t.good || t.bad ? `${t.timing_n} 檔裡有 ${t.good} 檔明顯比隨便挑日子好、${t.bad} 檔明顯比較差。` : "但和隨便挑日子買比，沒有明顯差別，所以這個差距可能只是運氣。"));
    if (t.sell != null) say.push(`賣出的決定，和一直抱著比${t.sell >= 0 ? "多賺" : "少賺"} ${nf(Math.abs(t.sell), 0)} 元（賣掉後的錢當作放著沒動）。`);
    if (say.length) kids.push(h("p", { class: "jr-say" }, say.join("")));
    const tb = h("tbody");
    const V = { good: ["比亂挑好", "up"], bad: ["比亂挑差", "down"], same: ["差不多", "muted"] };
    for (const r of d.rows) {
      const m = r.timing;
      tb.append(h("tr", {},
        h("td", { class: "nm click", onclick: () => quickOpen(r.symbol, isFund(r.symbol) ? "FUNDD" : "GP") }, ...nm(r)),
        h("td", {}, `${r.n_buy}／${r.n_sell}`), h("td", {}, nf(r.cost, 0)), h("td", { class: cls(r.pnl) }, signed0(r.pnl)), h("td", { class: cls(r.ret) }, pct(r.ret)),
        ...(m ? [h("td", { class: cls(-(m.avg / m.dca_avg - 1)), title: `還原權息後的台幣單價：我 ${nf(m.avg, 2)}，定期買 ${nf(m.dca_avg, 2)}（${m.from}～${m.to}）` }, `${m.avg <= m.dca_avg ? "便宜" : "貴"} ${nf(Math.abs(m.avg / m.dca_avg - 1) * 100, 1)}%`),
          h("td", { class: cls(m.effect) }, signed0(m.effect)),
          h("td", { title: "把每次買進換成同期間的隨機日子，重複 4000 次" }, `贏過 ${Math.round(m.beat)}%　`, h("span", { class: V[m.verdict][1] }, V[m.verdict][0]))]
          : [h("td", { colspan: "3", class: "muted", style: "text-align:left;white-space:normal" }, r.timing_note || "—")]),
        h("td", { class: cls(r.sell_effect) }, r.sell_effect == null ? "—" : signed0(r.sell_effect))));
    }
    const tbl = h("table", { class: "grid hold-tbl" });
    tbl.innerHTML = "<thead><tr><th>標的</th><th>買／賣次數</th><th>投入</th><th>損益</th><th>報酬</th><th>平均買價比定期買</th><th>挑買點</th><th>和隨便挑日子比</th><th>賣出</th></tr></thead>";
    tbl.append(tb);
    kids.push(h("div", { class: "hold-scroll" }, tbl));
  }
  for (const e of d.errors) kids.push(h("div", { class: "jr-err" }, ...nm(e), `：${e.error}（沒有算進上面的合計）`));
  if (d.trades.length) {
    const tb = h("tbody");
    for (const r of d.trades) {
      const del = h("button", { class: "mini danger", onclick: async () => {
        if (!del.dataset.armed) { del.dataset.armed = "1"; del.textContent = "確定？"; setTimeout(() => { delete del.dataset.armed; del.textContent = "刪除"; }, 3000); return; }
        try { await api(`/api/me/trades/${r.id}`, { method: "DELETE" }); await load(); } catch (err) { flash(err.message); }
      } }, "刪除");
      tb.append(h("tr", {}, h("td", { class: "nm" }, r.date), h("td", { class: "nm" }, ...nm(r)), h("td", { class: "nm" }, r.side === "buy" ? "買進" : "賣出"),
        h("td", {}, nf(r.shares, r.shares % 1 ? 4 : 0)), h("td", {}, nf(r.price, pxd(r.price))), h("td", {}, r.fee ? nf(r.fee, r.fee % 1 ? 2 : 0) : "—"), h("td", { class: "nm" }, del)));
    }
    const tbl = h("table", { class: "grid hold-tbl" });
    tbl.innerHTML = `<thead><tr><th style="text-align:left">日期</th><th style="text-align:left">標的</th><th style="text-align:left">買賣</th><th>股數</th><th>成交價</th><th>費用</th><th></th></tr></thead>`;
    tbl.append(tb);
    kids.push(h("details", { class: "jr-list", ...(p.jrList ? { open: "" } : {}), ontoggle: (e) => { p.jrList = e.target.open; } }, h("summary", {}, `全部交易（${d.trades.length} 筆）`), h("div", { class: "hold-scroll" }, tbl)));
    kids.push(h("ul", { class: "lab-notes" },
      h("li", {}, "定期買＝同樣的錢，在你第一次到最後一次買進之間，每月固定一天平均買；1～28 號各算一次取平均。手續費用你實際付的，兩邊相同。"),
      h("li", {}, "「贏過 95% 以上」才算明顯比隨便挑好；標的很多時，偶爾有一檔達標也可能是碰巧。"),
      h("li", {}, "價格用還原權息（股利再投入）、已調整分割，外幣以當天匯率換台幣，所以損益會和券商 App 有些不同。"),
      h("li", {}, "只存在這台主機，不會送給 AI、Obsidian、Hermes 或 Open WebUI。記錄過去、不是買賣建議。")));
  }
  out.replaceChildren(...kids);
}

/* ---------- 目標配置與再平衡（整股、依市場交易單位；只在本機計算） */
function rebalSection(i) {
  const p = S.panes[i];
  const sec = h("section", { class: "fx-sec rb-sec" });
  const out = h("div", {}, h("div", { class: "loading" }, "計算再平衡"));
  sec.append(h("h4", {}, "目標配置與再平衡", h("span", { class: "muted", style: "font-weight:400" }, "　每檔設目標比重，偏離太多時算出要買賣幾股（整股、依市場交易單位，不含手續費與稅）")), out);
  api("/api/me/rebalance").then((d) => drawRebal(i, out, d)).catch((e) => { out.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; });
  return sec;
}

function drawRebal(i, out, d) {
  const p = S.panes[i];
  const st = d.settings;
  out.innerHTML = "";
  const dirty = () => { p.rbDirty = true; save.disabled = false; };
  const gap = h("select", { onchange: dirty }, ...[2, 3, 5, 10].map((v) => h("option", { value: v, selected: +st.gap_pp === v ? true : null }, `偏離 ≥ ${v} 個百分點才建議`)));
  const lot = h("select", { onchange: dirty, title: "台股（上市、上櫃）建議股數的單位" }, h("option", { value: 1, selected: st.lot_tw === 1 ? true : null }, "台股以零股（1 股）計"), h("option", { value: 1000, selected: st.lot_tw === 1000 ? true : null }, "台股以整張（1000 股）計"));
  const cashIn = {};
  for (const c of ["TWD", "USD", "JPY"]) cashIn[c] = h("input", { type: "number", min: "0", step: "any", value: st.cash[c] ?? "", placeholder: "0", oninput: dirty, class: "rb-num" });
  const tIn = {};
  const save = h("button", { class: "btn", disabled: true, onclick: async () => {
    const targets = {};
    for (const [k, el] of Object.entries(tIn)) if (el.value !== "") targets[k] = +el.value;
    const cash = {}; for (const [c, el] of Object.entries(cashIn)) if (el.value !== "") cash[c] = +el.value;
    save.disabled = true;
    try { await api("/api/me/rebalance", { method: "PUT", json: { targets, cash, gap_pp: +gap.value, lot_tw: +lot.value } }); p.rbDirty = false; drawRebal(i, out, await api("/api/me/rebalance")); flash("已儲存目標配置"); }
    catch (e) { flash(e.message); save.disabled = false; }
  } }, "儲存");
  const eq = h("button", { class: "btn ghost", title: "把現金以外的目標設成平均分配", onclick: () => {
    const ks = Object.keys(tIn).filter((k) => k !== "CASH"); const cashT = +(tIn.CASH.value || 0);
    ks.forEach((k) => { tIn[k].value = Math.floor(((100 - cashT) / ks.length) * 10) / 10; }); dirty(); } }, "平均分配");
  const cur = h("button", { class: "btn ghost", title: "把目標設成目前比重（之後只在偏離時提醒）", onclick: () => {
    for (const it of d.items) if (tIn[it.key] && it.current != null) tIn[it.key].value = Math.round(it.current * 10) / 10; dirty(); } }, "以目前比重為目標");
  out.append(h("div", { class: "health-bar rb-bar" }, h("span", { class: "muted" }, "現金"),
    h("label", {}, "台幣 ", cashIn.TWD), h("label", {}, "美元 ", cashIn.USD), h("label", {}, "日圓 ", cashIn.JPY)),
    h("div", { class: "health-bar rb-bar" }, gap, lot, eq, cur, save));
  const ACT = { buy: "買進", sell: "賣出" };
  const t = h("table", { class: "grid rb-tbl" });
  t.innerHTML = "<thead><tr><th>標的</th><th>市值（台幣）</th><th>現在</th><th>目標 %</th><th>偏離</th><th style=\"text-align:left\">建議</th></tr></thead>";
  const tb = h("tbody");
  for (const it of d.items) {
    const isCash = it.key === "CASH";
    tIn[it.key] = h("input", { type: "number", min: "0", max: "100", step: "0.1", class: "rb-num", value: isCash ? (it.target_auto ? "" : it.target) : (it.target ?? ""),
      placeholder: isCash ? `自動 ${nf(it.target, 1)}` : "—", oninput: dirty });
    let adv;
    if (isCash) adv = h("span", { class: "muted" }, `照建議買賣後剩 ${nf(it.after_twd, 0)} 元`);
    else if (it.action === "buy" || it.action === "sell") {
      const u = it.lot === 1000 ? `${nf(it.units / 1000, 0)} 張` : `${nf(it.units, it.units % 1 ? 4 : 0)} ${it.key.startsWith("FUND:") ? "單位" : "股"}`;
      adv = h("b", { class: it.action === "buy" ? "up" : "down" }, `${ACT[it.action]} ${u}`, h("span", { class: "muted", style: "font-weight:400" }, `　約 ${nf(it.amount_twd, 0)} 元`));
    } else adv = h("span", { class: "muted" }, { none: "不動", too_small: "偏離了，但金額不足一個交易單位", no_target: "未設目標", no_price: "沒有報價" }[it.action] || "");
    const off = it.drift != null && Math.abs(it.drift) >= d.gap_pp;
    tb.append(h("tr", { class: isCash ? "rb-cash" : "" },
      h("td", { class: "nm" }, isCash ? "現金" : h("span", {}, h("b", {}, it.key.replace(/\.TWO?$/, "").replace(/^FUND:/, "")), " ", it.name || "")),
      h("td", {}, it.value_twd != null ? nf(it.value_twd, 0) : "—"),
      h("td", {}, it.current != null ? nf(it.current, 1) + "%" : "—"),
      h("td", {}, tIn[it.key]),
      h("td", { class: off ? (it.drift > 0 ? "up" : "down") : "muted" }, it.drift != null ? `${it.drift > 0 ? "+" : ""}${nf(it.drift, 1)}` : "—"),
      h("td", { class: "nm" }, adv)));
  }
  t.append(tb);
  out.append(h("div", { class: "hold-scroll" }, t));
  const sum = Object.entries(tIn).filter(([k]) => k !== "CASH").reduce((a, [, el]) => a + (+el.value || 0), 0);
  out.append(h("ul", { class: "lab-notes" },
    h("li", {}, `總資產 ${nf(d.total, 0)} 元（含現金 ${nf(d.cash_twd, 0)}）；目標合計 ${nf(d.targets_sum, 1)}%＋現金 ${nf(d.cash_target, 1)}%${d.cash_target_auto ? "（現金沒填＝剩下的）" : ""}。`),
    d.buy_twd || d.sell_twd ? h("li", {}, `建議買進合計 ${nf(d.buy_twd, 0)} 元、賣出 ${nf(d.sell_twd, 0)} 元。`) : null,
    ...d.notes.map((x) => h("li", { class: "warn" }, x)),
    h("li", {}, "偏離＝現在比重 − 目標（百分點）。股數往下取整到交易單位（台股依設定、日股 100 股、基金與加密貨幣可為小數），所以不會買過頭；不含手續費、稅與匯差。")));
}

/* ---------- 每日淨值（總資產走勢） */
function navSection(i) {
  const sec = h("section", { class: "fx-sec nav-sec" });
  const out = h("div", {});
  sec.append(h("h4", {}, "每日淨值", h("span", { class: "muted", style: "font-weight:400" }, "　總資產（持股＋現金，台幣）每天記一筆；打開持股頁或每 3 小時背景更新")), out);
  api("/api/me/nav").then((d) => drawNav(i, out, d.rows)).catch((e) => { out.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; });
  return sec;
}

function drawNav(i, out, rows) {
  out.innerHTML = "";
  if (rows.length < 2) { out.append(h("div", { class: "empty" }, rows.length ? `已記錄 ${rows[0].date} 這一天，明天起就能看到走勢。` : "還沒有紀錄（所有持股都有報價與匯率時才會記錄）。")); return; }
  const last = rows[rows.length - 1];
  const back = (days) => { const t = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10); let r = null; for (const x of rows) { if (x.date <= t) r = x; else break; } return r; };
  const ytd = rows.find((x) => x.date >= `${last.date.slice(0, 4)}-01-01`);
  let peak = -Infinity, mdd = 0; for (const x of rows) { peak = Math.max(peak, x.total); mdd = Math.min(mdd, x.total / peak - 1); }
  const chg = (r) => (r ? (last.total / r.total - 1) * 100 : null);
  out.append(h("div", { class: "fx-kpis hold-kpis" },
    h("div", {}, h("span", { class: "muted" }, `總資產 ${last.date}`), h("b", {}, nf(last.total, 0)), h("span", { class: "muted" }, `現金 ${nf(last.cash, 0)}`)),
    ...[["近 1 個月", 30], ["近 3 個月", 91], ["近 1 年", 365]].map(([l, n]) => { const v = chg(back(n)); return h("div", {}, h("span", { class: "muted" }, l), h("b", { class: cls(v) }, v == null ? "—" : pct(v)), h("span", { class: "muted" }, "含加減碼")); }),
    h("div", {}, h("span", { class: "muted" }, "今年以來"), h("b", { class: cls(chg(ytd)) }, pct(chg(ytd))), h("span", { class: "muted" }, `最大回落 ${pct(mdd * 100)}`))));
  const box = h("div", { class: "nav-chart" });
  out.append(box, h("div", { class: "muted lg-note" }, "總資產的變化包含你自己加碼、減碼與存入現金，不等於投資報酬率；虛線是持股成本＋現金。"));
  requestAnimationFrame(() => {
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, localization: { priceFormatter: (v) => nf(v, 0) } });
    const a = ch.addAreaSeries({ lineColor: "#ff9960", topColor: "rgba(255,153,96,.25)", bottomColor: "rgba(255,153,96,0)", lineWidth: 2, priceLineVisible: false });
    a.setData(rows.map((x) => ({ time: x.date, value: x.total })));
    if (rows.some((x) => x.basis)) { const b = ch.addLineSeries({ color: cssVar("--muted"), lineWidth: 1, lineStyle: 2, priceLineVisible: false, lastValueVisible: false });
      b.setData(rows.filter((x) => x.basis).map((x) => ({ time: x.date, value: x.basis + (x.cash || 0) }))); }
    ch.timeScale().fitContent();
  });
}

/* ---------- 分析工具箱（技術／選擇權／評等籌碼／財報季／價值／市場情報） */
async function renderKit(i, body, p) {
  const tab = p.kit || "tech";
  body.classList.add("kit-body");
  const bar = h("div", { class: "ranges" }, ...KIT_TABS.map(([k, l]) => h("button", { class: tab === k ? "on" : "", onclick: () => setPane(i, { kit: k }) }, l)),
    h("span", { class: "grow" }),
    h("button", { title: "把這份資料交給本機 Ollama 解讀", onclick: () => { const txt = S.kitText && S.kitText[i]; if (txt) { setFocus(i); askSend(`根據下面的資料，用重點條列解讀現在的狀況與要注意的風險（不要給買賣建議）：\n\n${txt}`); } } }, "問 AI 解讀 ▸"));
  const holder = h("div", { class: "kit-out" }, h("div", { class: "loading" }, "計算中"));
  body.append(bar, holder);
  let d;
  try {
    const q = tab === "intel" ? "/api/kit/intel?market=all" : `/api/kit/${tab}?s=${encodeURIComponent(p.sec)}${p.kitExp ? `&expiry=${p.kitExp}` : ""}`;
    d = await api(q);
  } catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  const cur = S.panes[i];
  if (cur.fn !== "KIT" || (cur.kit || "tech") !== tab || (tab !== "intel" && cur.sec !== p.sec)) return;
  (S.kitText = S.kitText || {})[i] = d.text;
  holder.innerHTML = `<div class="md">${md(d.text)}</div>`;
  if (tab === "options" && d.data && d.data.expiries) {
    const sel = h("select", {}, ...d.data.expiries.slice(0, 16).map((e) => h("option", { value: e, ...(e === d.data.expiry ? { selected: "" } : {}) }, e)));
    sel.addEventListener("change", () => setPane(i, { kitExp: sel.value }));
    holder.prepend(h("div", { class: "kit-exp" }, h("span", { class: "muted" }, "到期日 "), sel));
  }
}

/* ---------- 側欄：定期定額回測＋AI 評估 */
const DCA_DEF = () => ({ symbols: S.panes[S.focus] && S.panes[S.focus].sec ? S.panes[S.focus].sec : "0050, VOO, BTC-USD", amount: 5000, freq: "monthly", days: "6",
  start: (() => { const d = new Date(); d.setFullYear(d.getFullYear() - 5); return d.toLocaleDateString("sv-SE"); })(), end: "", fee_pct: 0.1425 });

function dcaPrefill(v, run) {
  S.dcaForm = { ...(S.dcaForm || DCA_DEF()), ...v };
  S.dcaResult = null;
  if (S.sideTab === "dca") renderSide();
  if (run !== false) setTimeout(() => { const f = $("#dcaForm"); if (f) f.requestSubmit(); }, 50);
}

function renderDCA(body) {
  const v = S.dcaForm || (S.dcaForm = DCA_DEF());
  body.append(h("div", { class: "eng-head" },
    h("h2", {}, h("span", { class: "dot on" }), "定期定額回測＋AI 評估"),
    h("p", {}, "過去每期固定金額買進台股、美股、ETF、基金或比特幣，現在值多少？和同一筆錢第一天全部買進（單筆）比較，算年化報酬（XIRR）與最大回撤，再請本機 Ollama 評估。"),
    h("div", { class: "model", html: engineModel("ask") })));
  const inp = (name, attrs) => h("input", { name, value: v[name] ?? "", ...attrs });
  const freq = h("select", { name: "freq" }, ...Object.entries({ monthly: "每月", weekly: "每週", daily: "每個交易日" }).map(([k, l]) => h("option", { value: k, ...(v.freq === k ? { selected: "" } : {}) }, l)));
  const days = inp("days", { placeholder: "6,16,26" });
  const syncDays = () => { days.disabled = freq.value === "daily"; days.placeholder = freq.value === "weekly" ? "星期 1–5" : "6,16,26"; };
  freq.addEventListener("change", () => { days.value = freq.value === "weekly" ? "1" : freq.value === "monthly" ? "6" : ""; syncDays(); });
  syncDays();
  const row = (label, el, wide) => h("div", { class: "f" + (wide ? " wide" : "") }, h("label", {}, label), el);
  const go = h("button", { class: "btn run", type: "submit" }, "▶ 回測");
  const form = h("form", { class: "form", id: "dcaForm" },
    row("標的（逗號分隔，最多 6 個；可用中文名、FUND:代號）", inp("symbols", { placeholder: "0050, 台積電, VOO, BTC-USD, 安聯台灣科技", spellcheck: "false", class: "tick" }), true),
    row("每期金額（台幣）", inp("amount", { type: "number", min: "1", step: "1" })), row("頻率", freq),
    row("扣款日（每月幾號／每週星期幾）", days), row("手續費 %（最低 1 元）", inp("fee_pct", { type: "number", min: "0", step: "0.0001" })),
    row("開始", inp("start", { type: "date" })), row("結束（空白＝今天）", inp("end", { type: "date" })),
    h("div", { class: "f wide dca-quick" }, ...[[1, "近 1 年"], [3, "3 年"], [5, "5 年"], [10, "10 年"], [20, "20 年"]].map(([y, l]) =>
      h("button", { type: "button", class: "chip", onclick: () => { const d = new Date(); d.setFullYear(d.getFullYear() - y); form.start.value = d.toLocaleDateString("sv-SE"); form.end.value = ""; } }, l))),
    h("div", { class: "run-row f wide" }, go, h("span", { class: "hint" }, "用歷史收盤價計算，幾秒內完成；AI 評估另外按")));
  const out = h("div", { class: "dca-out" });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(form).entries());
    b.freq = freq.value;
    S.dcaForm = b;
    go.disabled = true; out.innerHTML = `<div class="loading">回測中</div>`;
    try { S.dcaResult = await api("/api/dca/backtest", { method: "POST", json: b }); dcaResults(out, S.dcaResult); }
    catch (err) { out.innerHTML = `<div class="errbox">${esc(err.message)}</div>`; }
    go.disabled = false;
  });
  body.append(form, out);
  if (S.dcaResult) dcaResults(out, S.dcaResult);
}

const DCA_COLORS = ["#ffa028", "#4ba3ff", "#3ad6d6", "#b48cff", "#ff6b9a", "#9be564"];

function dcaResults(out, d) {
  out.innerHTML = "";
  const ok = d.results.filter((r) => !r.error);
  for (const r of d.results.filter((x) => x.error)) out.append(h("div", { class: "errbox" }, `${r.symbol}：${r.error}`));
  if (!ok.length) return;
  const tbl = h("table", { class: "grid dca-res" });
  tbl.innerHTML = `<thead><tr><th>標的</th><th>期數</th><th>投入</th><th>市值</th><th>報酬</th><th title="XIRR：考慮每筆投入時間">年化</th><th title="持有期間「市值／累積投入」從高點的最大跌幅">最大回撤</th><th title="同一筆總金額在第一期全部買進">單筆報酬</th><th>單筆年化</th></tr></thead>`;
  const tb = h("tbody");
  ok.forEach((r, k) => tb.append(h("tr", { title: `${r.plan}，${r.start}～${r.end}；手續費合計 ${nf(r.fees, 0)} 元；${r.price_note}` },
    h("td", { class: "nm" }, h("i", { class: "dca-dot", style: `background:${DCA_COLORS[k % 6]}` }), h("b", {}, r.symbol.replace(/\.TWO?$/, "")), " ", r.name || ""),
    h("td", {}, r.n), h("td", {}, nf(r.invested, 0)), h("td", {}, nf(r.value, 0)),
    h("td", { class: cls(r.ret) }, pct(r.ret)), h("td", { class: cls(r.xirr) }, pct(r.xirr)), h("td", { class: "down" }, pct(r.mdd)),
    h("td", { class: cls(r.lump.ret) }, pct(r.lump.ret)), h("td", { class: cls(r.lump.xirr) }, pct(r.lump.xirr)))));
  tbl.append(tb);
  const chart = h("div", { class: "dca-chart" });
  const ai = h("div", { class: "dca-ai" });
  const aiBtn = h("button", { class: "btn ghost", onclick: async () => {
    aiBtn.disabled = true; ai.innerHTML = `<div class="loading">本機 Ollama 評估中（約 1–2 分鐘）</div>`;
    try { const r = await api("/api/dca/ai", { method: "POST", json: { text: d.text } }); ai.innerHTML = `<div class="md">${md(r.text)}</div>`; }
    catch (err) { ai.innerHTML = `<div class="errbox">${esc(err.message)}</div>`; }
    aiBtn.disabled = false;
  } }, "🤖 AI 評估這次回測");
  out.append(h("div", { class: "muted dca-sum" }, `${ok[0].plan}・${ok[0].start} 起`), h("div", { class: "hold-scroll" }, tbl), chart,
    h("div", { class: "run-row" }, aiBtn, h("button", { class: "btn ghost", onclick: () => { navigator.clipboard && navigator.clipboard.writeText(d.text); flash("已複製"); } }, "複製文字")), ai);
  requestAnimationFrame(() => {
    const c = LightweightCharts.createChart(chart, { ...chartTheme(), autoSize: true });
    ok.forEach((r, k) => {
      const s2 = c.addLineSeries({ color: DCA_COLORS[k % 6], lineWidth: 2, priceLineVisible: false, title: r.symbol.replace(/\.TWO?$/, "") });
      s2.setData(r.curve.map((x) => ({ time: x.time, value: x.value })));
    });
    const longest = ok.reduce((a, r) => (r.curve.length > a.curve.length ? r : a), ok[0]);
    const inv = c.addLineSeries({ color: "#8a929a", lineWidth: 1, lineStyle: 2, priceLineVisible: false, title: "累積投入" });
    inv.setData(longest.curve.map((x) => ({ time: x.time, value: x.invested })));
    c.timeScale().fitContent();
  });
}

/* ---------- 我的持股：定期定額 */
const signed0 = (v) => (v == null ? "—" : `${v > 0 ? "+" : ""}${nf(v, 0)}`);

function dcaSection(i, dd) {
  dd = dd || { plans: [] };
  const p = S.panes[i];
  const sec = h("section", { class: "fx-sec dca-sec" });
  const t = dd.total || {};
  sec.append(h("h4", {}, "定期定額",
    h("span", { class: "muted", style: "font-weight:400" }, dd.plans.length ? `　${dd.plans.length} 個計畫・每月約 ${nf(t.monthly || 0, 0)} 元` : "　每期自動買進台股、美股、ETF、基金、比特幣，用歷史收盤價算出累積單位")));
  sec.append(h("div", { class: "cp-link" }, h("button", { class: "btn ghost", type: "button", onclick: () => setPane(i, { fn: "COMPOUND", cp: { ...CP_DEF, ...cpFromPlans(dd) } }) }, dd.plans.length ? "用這些計畫做複利預測" : "複利預測")));
  if (dd.error) sec.append(h("div", { class: "errbox" }, dd.error));
  if (dd.plans.length && t.invested) {
    sec.append(h("div", { class: "fx-kpis hold-kpis" },
      h("div", {}, h("span", { class: "muted" }, "累積投入"), h("b", {}, nf(t.invested, 0))),
      h("div", {}, h("span", { class: "muted" }, "目前市值"), h("b", {}, nf(t.value, 0))),
      h("div", {}, h("span", { class: "muted" }, "損益"), h("b", { class: cls(t.pnl) }, signed0(t.pnl)), h("span", { class: cls(t.ret) }, pct(t.ret)))));
  }
  sec.append(dcaForm(i));
  const dv = dividendBox(i, dd);
  if (!dd.plans.length) { sec.append(dv); return sec; }
  const tbl = h("table", { class: "grid hold-tbl dca-tbl" });
  tbl.innerHTML = `<thead><tr><th>標的</th><th style="text-align:left">設定</th><th>期數</th><th>投入</th><th>累積單位</th><th>平均成本</th><th>市值</th><th>損益</th><th>報酬</th><th title="考慮每筆投入時間的年化報酬（XIRR）">年化</th><th>下次扣款</th><th></th></tr></thead>`;
  const tb = h("tbody");
  for (const r of dd.plans) {
    const cur = r.currency && r.currency !== "TWD" ? ` ${r.currency}` : "";
    const del = h("button", { class: "mini danger", onclick: async (e) => {
      e.stopPropagation();
      if (!del.dataset.armed) { del.dataset.armed = "1"; del.textContent = "確定？"; setTimeout(() => { delete del.dataset.armed; del.textContent = "刪除"; }, 3000); return; }
      try { await api(`/api/me/dca/${r.id}`, { method: "DELETE" }); } catch (err) { flash(err.message); }
      refreshHold(i, true);
    } }, "刪除");
    const lots = (r.lots || []).map((x) => `${x.date}  ${nf(x.amount, 0)} 元 → ${nf(x.units, 4)} 單位 @ ${nf(x.price, pxd(x.price))}`).join("\n");
    tb.append(h("tr", { class: p.dcaEditing === r.id ? "hl" : "", title: lots ? `最近扣款：\n${lots}` : "" },
      h("td", { class: "nm click", onclick: () => quickOpen(r.symbol, isFund(r.symbol) ? "FUNDD" : "GP") },
        h("b", {}, r.symbol.replace(/\.TWO?$/, "")), " ", r.name || "", r.note ? h("span", { class: "muted" }, ` · ${r.note}`) : null),
      h("td", { class: "nm" }, r.plan, h("span", { class: "muted" }, `　${r.start} 起${r.end ? `～${r.end}` : ""}${r.fee_pct ? `・手續費 ${r.fee_pct}%` : ""}`)),
      ...(r.error ? [h("td", { colspan: "8", class: "muted" }, r.error)] : [
        h("td", {}, r.n), h("td", {}, nf(r.invested, 0)), h("td", {}, nf(r.units, r.units >= 100 ? 2 : 4)),
        h("td", {}, r.avg_cost != null ? nf(r.avg_cost, pxd(r.avg_cost)) + cur : "—"),
        h("td", {}, nf(r.value, 0)), h("td", { class: cls(r.pnl) }, signed0(r.pnl)), h("td", { class: cls(r.ret) }, pct(r.ret)),
        h("td", { class: cls(r.xirr) }, pct(r.xirr))]),
      h("td", { class: "muted" }, r.next || (r.end ? "已結束" : "—")),
      h("td", { class: "nm" },
        h("button", { class: "mini", title: "用同樣設定在側欄回測、比較單筆投入", onclick: () => { openSide("dca"); dcaPrefill({ symbols: r.symbol, amount: r.amount, freq: r.freq, days: r.days, start: r.start, end: r.end || "", fee_pct: r.fee_pct }); } }, "回測"),
        h("button", { class: "mini", onclick: () => { S.panes[i].dcaEditing = r.id; S.panes[i].dcaRow = r; renderPane(i); } }, "編輯"), del)));
  }
  tbl.append(tb);
  if (dd.plans.filter((r) => !r.error).length >= 2) sec.append(dcaSplitBox(i, dd));
  sec.append(h("div", { class: "hold-scroll" }, tbl),
    h("div", { class: "muted dca-note" }, "依每期扣款日（遇假日順延到下一個交易日）的收盤價計算；台股與 ETF 用還原權息價（股利再投入），基金用淨值（配息型不含配息），美元資產以當天匯率換算台幣。不含稅，實際成交以券商為準。"), dv);
  return sec;
}

/* ---------- 配息紀錄：券商通知書上實際入帳的現金（只存在本機） */
function dividendBox(i, dd) {
  const box = h("div", { class: "dv-box" });
  const load = () => api("/api/me/dividends").then((d) => drawDividends(i, box, dd, d, load)).catch((e) => { box.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; });
  load();
  return box;
}

function drawDividends(i, box, dd, d, load) {
  const p = S.panes[i];
  const kids = [h("h4", {}, "配息紀錄", h("span", { class: "muted", style: "font-weight:400" }, "　券商通知書上實際入帳的配息")),
    h("div", { class: "cp-link" }, h("button", { class: "btn ghost", type: "button", onclick: () => { p.dvOpen = !p.dvOpen; drawDividends(i, box, dd, d, load); } }, p.dvOpen ? "收起" : "新增配息"))];
  if (d.rows.length) {
    const tax = Object.entries(d.tax).map(([c, v]) => `${nf(v, 2)} ${c}`).join("、");
    kids.push(h("div", { class: "fx-kpis hold-kpis" },
      h("div", {}, h("span", { class: "muted" }, "累計入帳（台幣）"), h("b", {}, nf(d.total_twd, 0))),
      h("div", {}, h("span", { class: "muted" }, "今年入帳（台幣）"), h("b", {}, nf(d.year_twd, 0))),
      tax ? h("div", {}, h("span", { class: "muted" }, "累計扣稅"), h("b", {}, tax)) : null));
  }
  if (p.dvOpen) kids.push(dividendForm(i, dd, load));
  if (d.rows.length) {
    const tb = h("tbody");
    for (const r of d.rows) {
      const del = h("button", { class: "mini danger", onclick: async () => {
        if (!del.dataset.armed) { del.dataset.armed = "1"; del.textContent = "確定？"; setTimeout(() => { delete del.dataset.armed; del.textContent = "刪除"; }, 3000); return; }
        try { await api(`/api/me/dividends/${r.id}`, { method: "DELETE" }); } catch (err) { flash(err.message); }
        load();
      } }, "刪除");
      tb.append(h("tr", {}, h("td", { style: "text-align:left" }, r.date),
        h("td", { class: "nm" }, h("b", {}, r.symbol.replace(/\.TWO?$/, "")), " ", r.name || "", r.note ? h("span", { class: "muted" }, ` · ${r.note}`) : null),
        h("td", {}, r.shares != null ? nf(r.shares, r.shares % 1 ? 4 : 0) : "—"),
        h("td", {}, `${nf(r.gross, 2)} ${r.currency}`), h("td", {}, r.tax ? `${nf(r.tax, 2)}（${nf((r.tax / r.gross) * 100, 0)}%）` : "—"),
        h("td", {}, h("b", {}, nf(r.net_twd, 0))), h("td", {}, del)));
    }
    kids.push(h("div", { class: "hold-scroll" }, h("table", { class: "grid hold-tbl" },
      h("thead", {}, h("tr", {}, h("th", { style: "text-align:left" }, "入帳日"), h("th", { style: "text-align:left" }, "標的"), ...["參與股數", "配息", "扣稅", "入帳（台幣）", ""].map((x) => h("th", {}, x)))), tb)));
  }
  kids.push(h("div", { class: "muted dca-note" }, "配息不會再加進上面的損益：上面用還原權息價，已經假設配息全部再投入，再加一次會重複計算。美股配息通常先扣 30% 稅，所以你實際拿到的會比上面估的少一點。"));
  box.replaceChildren(...kids);
}

function dividendForm(i, dd, load) {
  const p = S.panes[i];
  const syms = [...new Set((dd.plans || []).map((x) => x.symbol))];
  const sym = h("input", { placeholder: "標的：VT、0056", list: `dvSyms${i}`, spellcheck: "false", "aria-label": "標的" });
  const num = (ph) => h("input", { type: "number", step: "any", min: "0", placeholder: ph, "aria-label": ph });
  const date = h("input", { type: "date", value: new Date().toLocaleDateString("sv-SE"), title: "入帳日（款項收付日）", "aria-label": "入帳日" });
  const shares = num("參與股數（選填）"), gross = num("配息（原幣）"), tax = num("扣稅（原幣）"), net = num("入帳（台幣）");
  const note = h("input", { placeholder: "備註", class: "dca-note-in" });
  const msg = h("span", { class: "hold-msg", role: "status" });
  const save = h("button", { class: "btn", type: "submit" }, "記下配息");
  const form = h("form", { class: "hold-form dv-form" }, sym, h("datalist", { id: `dvSyms${i}` }, ...syms.map((x) => h("option", { value: x }))), date, shares, gross, tax, net, note, save, msg);
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); msg.textContent = "";
    let s2 = sym.value.trim();
    if (!s2) { msg.textContent = "請輸入標的"; return; }
    save.disabled = true;
    try {
      if (!syms.includes(s2)) {
        s2 = syms.find((x) => x.replace(/\.TWO?$/, "") === s2.toUpperCase()) || await resolveSec(s2);
        if (!s2) throw new Error(`找不到「${sym.value.trim()}」`);
      }
      await api("/api/me/dividends", { method: "POST", json: { symbol: s2, date: date.value, shares: shares.value, gross: gross.value, tax: tax.value, net_twd: net.value, note: note.value } });
      p.dvOpen = false; load();
    } catch (err) { msg.textContent = err.message; save.disabled = false; }
  });
  return form;
}

function dcaForm(i) {
  const p = S.panes[i];
  const r = p.dcaEditing ? p.dcaRow || {} : {};
  const sym = h("input", { placeholder: "定期定額標的：0050、VOO、BTC-USD、基金名稱", value: r.symbol || "", spellcheck: "false" });
  const amount = h("input", { type: "number", step: "1", min: "1", placeholder: "每期金額（台幣）", value: r.amount ?? "" });
  const freq = h("select", {}, ...Object.entries({ monthly: "每月", weekly: "每週", daily: "每個交易日" }).map(([k, l]) => h("option", { value: k, ...((r.freq || "monthly") === k ? { selected: "" } : {}) }, l)));
  const days = h("input", { class: "dca-days", placeholder: "扣款日 6,16,26", value: r.days || "6" });
  const start = h("input", { type: "date", value: r.start || new Date().toLocaleDateString("sv-SE"), title: "開始扣款日（可填過去日期，系統會補算已經扣過的每一期）" });
  const end = h("input", { type: "date", value: r.end || "", title: "停扣日（選填）" });
  const fee = h("input", { type: "number", step: "0.0001", min: "0", class: "dca-fee", value: r.fee_pct ?? 0.1425, title: "手續費 %（台股券商定期定額常見 0.1425% 打折、最低 1 元；美股複委託請自填）" });
  const note = h("input", { placeholder: "備註", value: r.note || "", class: "dca-note-in" });
  const msg = h("span", { class: "hold-msg" });
  const syncDays = () => { days.placeholder = freq.value === "weekly" ? "星期 1–5，例 1" : freq.value === "monthly" ? "扣款日 6,16,26" : "—"; days.disabled = freq.value === "daily"; };
  freq.addEventListener("change", () => { if (freq.value === "weekly") days.value = "1"; else if (freq.value === "monthly") days.value = "6"; syncDays(); });
  syncDays();
  const save = h("button", { class: "btn", type: "submit" }, p.dcaEditing ? "儲存定期定額" : "新增定期定額");
  const form = h("form", { class: "hold-form dca-form" }, sym, amount, freq, days, start, end, h("span", { class: "muted" }, "手續費%"), fee, note, save,
    p.dcaEditing ? h("button", { class: "btn ghost", type: "button", onclick: () => { S.panes[i].dcaEditing = null; renderPane(i); } }, "取消") : null, msg);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.textContent = "";
    let s2 = sym.value.trim();
    if (!s2) { msg.textContent = "請輸入標的"; return; }
    if (!isFund(s2.toUpperCase()) && (/[一-鿿]/.test(s2) || /^\d{4,6}[A-Z]?$/i.test(s2) || !/[.=^-]/.test(s2))) {
      const r2 = await resolveSec(s2);
      if (!r2) { msg.textContent = `找不到「${s2}」`; return; }
      s2 = r2;
    }
    save.disabled = true;
    try {
      const b = { symbol: s2, amount: amount.value, freq: freq.value, days: days.value, start: start.value, end: end.value, fee_pct: fee.value, min_fee: 1, note: note.value };
      if (S.panes[i].dcaEditing) await api(`/api/me/dca/${S.panes[i].dcaEditing}`, { method: "PUT", json: b });
      else await api("/api/me/dca", { method: "POST", json: b });
      S.panes[i].dcaEditing = null;
      renderPane(i);
    } catch (err) { msg.textContent = err.message; save.disabled = false; }
  });
  return form;
}

function scIdByName(name) {
  for (const list of Object.values(S.scIndex || {})) for (const x of list) if (x.name === name) return x.id;
  return "";
}

function holdForm(i, d) {
  const p = S.panes[i];
  const r = p.editing ? p.editRow || {} : {};
  const sym = h("input", { placeholder: "代號或名稱：2330、台積電、NVDA、0056", value: r.symbol || "", spellcheck: "false" });
  const shares = h("input", { type: "number", step: "any", min: "0", placeholder: "股數", value: r.shares ?? "" });
  const cost = h("input", { type: "number", step: "any", min: "0", placeholder: "每股成本", value: r.cost ?? "" });
  const opened = h("input", { type: "date", value: r.opened || "" });
  const note = h("input", { placeholder: "備註（選填）", value: r.note || "" });
  const msg = h("span", { class: "hold-msg" });
  const save = h("button", { class: "btn", type: "submit" }, p.editing ? "儲存修改" : "新增");
  const form = h("form", { class: "hold-form" }, sym, shares, cost, opened, note, save,
    p.editing ? h("button", { class: "btn ghost", type: "button", onclick: () => { S.panes[i].editing = null; renderPane(i); } }, "取消") : null, msg,
    h("div", { class: "muted hold-hint" }, "台股以「股」計：1 張 = 1,000 股，零股照實際股數。成本填每股平均成本（要含手續費就自己加進去）。基金可輸入「基金名稱」或 FUND: 代號。"));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    msg.textContent = "";
    let s = sym.value.trim();
    if (!s) { msg.textContent = "請輸入標的"; return; }
    if (!isFund(s.toUpperCase()) && (/[一-鿿]/.test(s) || /^\d{4,6}[A-Z]?$/i.test(s) || !/[.=^-]/.test(s))) {
      const r2 = await resolveSec(s);
      if (!r2) { msg.textContent = `找不到「${s}」`; return; }
      s = r2;
    }
    save.disabled = true;
    try {
      const body = { symbol: s, shares: shares.value, cost: cost.value, opened: opened.value, note: note.value };
      if (S.panes[i].editing) await api(`/api/me/holdings/${S.panes[i].editing}`, { method: "PUT", json: body });
      else await api("/api/me/holdings", { method: "POST", json: body });
      S.panes[i].editing = null;
      renderPane(i);
    } catch (err) { msg.textContent = err.message; save.disabled = false; }
  });
  return form;
}

function holdAccount(i) {
  const old = h("input", { type: "password", autocomplete: "current-password", placeholder: "目前密碼" });
  const nw = h("input", { type: "password", autocomplete: "new-password", placeholder: "新密碼（至少 8 字）" });
  const msg = h("span", { class: "hold-msg" });
  const delPw = h("input", { type: "password", autocomplete: "current-password", placeholder: "輸入密碼確認刪除" });
  const f1 = h("form", { class: "hold-form" }, h("b", {}, "改密碼"), old, nw, h("button", { class: "btn ghost", type: "submit" }, "更新"), msg);
  f1.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { await api("/api/auth/password", { method: "POST", json: { old: old.value, new: nw.value } }); msg.textContent = "已更新，其他裝置已登出"; old.value = nw.value = ""; }
    catch (err) { msg.textContent = err.message; }
  });
  const f2 = h("form", { class: "hold-form" }, h("b", { class: "down" }, "刪除帳號"), delPw,
    h("button", { class: "btn danger", type: "submit" }, "永久刪除帳號與全部持股"));
  f2.addEventListener("submit", async (e) => {
    e.preventDefault();
    try { await api("/api/auth/delete", { method: "POST", json: { password: delPw.value } }); S.user = null; afterAuthChange(); }
    catch (err) { msg.textContent = err.message; }
  });
  return h("div", { class: "hold-acct hidden" }, f1, totpBox(), f2);
}

/* 兩步驟驗證（TOTP）：設定 → 掃 QR → 輸入驗證碼啟用 → 顯示救援碼一次 */
function totpBox() {
  const box = h("div", { class: "hold-form totp-box" });
  const draw = () => {
    box.innerHTML = "";
    const on = S.user && S.user.totp;
    box.append(h("b", {}, "兩步驟驗證（TOTP）"), h("span", { class: on ? "up" : "muted" }, on ? `● 已啟用（剩 ${S.user.recovery_left ?? "?"} 組救援碼）` : "未啟用"));
    const pw = h("input", { type: "password", autocomplete: "current-password", placeholder: "目前密碼" });
    const msg = h("span", { class: "hold-msg" });
    if (!on) {
      const f = h("form", {}, pw, h("button", { class: "btn ghost", type: "submit" }, "開始設定"), msg);
      f.addEventListener("submit", async (e) => {
        e.preventDefault();
        try { setup(await api("/api/auth/totp/setup", { method: "POST", json: { password: pw.value } })); } catch (err) { msg.textContent = err.message; }
      });
      box.append(f, h("p", { class: "muted" }, "用 Google Authenticator、1Password、Aegis、Microsoft Authenticator 等 App。啟用後登入要再輸入 6 位數驗證碼。"));
    } else {
      const code = h("input", { inputmode: "numeric", autocomplete: "one-time-code", placeholder: "驗證碼或救援碼" });
      const re = h("button", { class: "btn ghost", type: "button", onclick: async () => {
        try { setup(await api("/api/auth/totp/setup", { method: "POST", json: { password: pw.value } })); } catch (err) { msg.textContent = err.message; } } }, "換手機／重產救援碼");
      const f = h("form", {}, pw, code, h("button", { class: "btn danger", type: "submit" }, "關閉"), re, msg);
      f.addEventListener("submit", async (e) => {
        e.preventDefault();
        try { await api("/api/auth/totp/disable", { method: "POST", json: { password: pw.value, code: code.value } }); await loadUser(); draw(); }
        catch (err) { msg.textContent = err.message; }
      });
      box.append(f);
    }
  };
  const setup = (t) => {
    box.innerHTML = "";
    const code = h("input", { inputmode: "numeric", autocomplete: "one-time-code", placeholder: "App 上的 6 位數", maxlength: "6" });
    const msg = h("span", { class: "hold-msg" });
    const f = h("form", {}, code, h("button", { class: "btn", type: "submit" }, "啟用"), h("button", { class: "btn ghost", type: "button", onclick: draw }, "取消"), msg);
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      try {
        const r = await api("/api/auth/totp/enable", { method: "POST", json: { code: code.value } });
        await loadUser();
        box.innerHTML = "";
        box.append(h("b", { class: "up" }, "✓ 已啟用兩步驟驗證"),
          h("p", {}, "救援碼（手機遺失時代替驗證碼，每組只能用一次）。現在就存到密碼管理器，之後不會再顯示："),
          h("pre", { class: "totp-codes" }, r.recovery_codes.join("\n")),
          h("button", { class: "btn ghost", type: "button", onclick: draw }, "我已存好"));
      } catch (err) { msg.textContent = err.message; }
    });
    box.append(h("b", {}, "用驗證器 App 掃描"),
      t.qr_svg ? h("div", { class: "totp-qr", html: t.qr_svg }) : null,
      h("div", { class: "muted" }, "無法掃描時手動輸入：", h("code", { class: "totp-secret" }, t.secret.replace(/(.{4})/g, "$1 ").trim())),
      f);
    setTimeout(() => code.focus(), 30);
  };
  draw();
  return box;
}

function holdPrompt(d) {
  const lines = d.rows.map((r) => `${r.symbol} ${r.name || ""}：${r.shares} 股，成本 ${r.cost}，現價 ${r.last ?? "—"}（今日 ${pct(r.pct)}），` +
    `報酬 ${pct(r.ret)}，權重 ${r.weight != null ? r.weight.toFixed(1) + "%" : "—"}，幣別 ${r.currency}，供應鏈：${r.chains.join("、") || "—"}`);
  const t = d.total;
  return `這是我的持股（台幣總市值 ${nf(t.value, 0)}，未實現 ${pct(t.ret)}，今日 ${pct(t.day_pct)}）：\n${lines.join("\n")}\n\n` +
    `供應鏈曝險：${d.exposure.map((x) => `${x.chain} ${x.weight.toFixed(1)}%`).join("、") || "—"}\n\n` +
    "請檢查：集中度與單一供應鏈環節的曝險、今天表現最好／最差的部位與可能原因、有沒有上下游重複押注，以及接下來要觀察的風險。只用上面的數字，不要編造價格；不構成投資建議。";
}


/* ---------- 重大事件 */
const EV_KIND_STYLE = { move: "ev-move", history: "ev-hist", fomc: "ev-fomc", cbc: "ev-cbc", macro: "ev-macro", drill: "ev-drill", uscn: "ev-uscn", manual: "ev-manual", world: "ev-world" };
const WEEKDAY = "日一二三四五六";

async function renderEvents(i, body, p) {
  body.classList.add("ev-body");
  const kind = p.evKind || "";
  const days = p.evDays || 365;
  const bar = h("div", { class: "ranges" });
  [["", "全部"], ["history", "歷史大事"], ["move", "指數大波動"], ["fomc", "Fed 決策"], ["cbc", "台灣央行"], ["macro", "美國數據"], ["uscn", "中美談判"], ["drill", "軍演"], ["manual", "自訂"], ["world", "世界事件"]].forEach(([k, l]) =>
    bar.append(h("button", { class: kind === k ? "on" : "", onclick: () => setPane(i, { evKind: k }) }, l)));
  bar.append(h("span", { class: "sep-s" }));
  [[183, "半年"], [365, "1 年"], [730, "2 年"], [1826, "5 年"], [3653, "10 年"]].forEach(([d, l]) =>
    bar.append(h("button", { class: days === d ? "on" : "", onclick: () => setPane(i, { evDays: d }) }, l)));
  const stat = h("span", { class: "legend" });
  bar.append(stat, h("span", { class: "grow" }),
    h("button", { onclick: () => { const f = $(".ev-add", body); f.classList.toggle("hidden"); if (!f.classList.contains("hidden")) $("input", f).focus(); } }, "＋ 新增事件"),
    h("button", { class: "ev-load", title: "用近 10 年的指數歷史偵測大漲大跌，並載入 2020 年起的歷史大事（疫情股災、升降息、SVB、日圓套利平倉、DeepSeek、對等關稅…）；新聞與 AI 摘要會在背景慢慢補",
      onclick: async (e) => { e.target.disabled = true; e.target.textContent = "載入中（約 10–30 秒）…";
        try { const r = await api("/api/events/refresh?years=10", { method: "POST" }); flash(`已載入：偵測 ${r.detected} 件大波動、${r.history} 件歷史大事（${r.since || ""} 起）`); } catch (x) { flash(x.message); }
        setPane(i, { evDays: 3653 }); } }, "⤓ 載入近年大事"),
    h("button", { title: "用最新的指數資料重新偵測大漲大跌", onclick: async (e) => { e.target.disabled = true; e.target.textContent = "偵測中…"; try { await api("/api/events/refresh", { method: "POST" }); } catch (x) { flash(x.message); } renderPane(i); } }, "↻ 重新偵測"));
  body.append(bar, evAddForm(i));
  const list = h("div", { class: "ev-list" }, h("div", { class: "loading" }, "載入重大事件"));
  body.append(list);
  const since = new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
  let d;
  try { d = await api(`/api/events?since=${since}${kind ? `&kinds=${kind}` : ""}`); }
  catch (e) { list.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "EVENTS") return;
  const st = d.stats;
  stat.textContent = `指數大波動 ${st.moves} 件 · AI 已命名 ${st.ai_named}${st.pending ? ` · 背景處理中 ${st.pending}` : ""}${st.ai_enabled ? "" : " · AI 命名已關閉"}`;
  list.innerHTML = "";
  const up = d.events.filter((e) => e.upcoming).reverse();
  const past = d.events.filter((e) => !e.upcoming);
  if (up.length) {
    const box = h("section", { class: "ev-up" }, h("h4", {}, "即將到來"));
    for (const e of up) {
      const days2 = Math.round((new Date(e.date) - new Date(new Date().toISOString().slice(0, 10))) / 86400000);
      box.append(h("div", { class: "ev-up-row" }, h("b", {}, e.date), h("span", { class: `ev-tag ${EV_KIND_STYLE[e.kind] || ""}` }, e.kind_name),
        h("span", {}, e.title_final), h("span", { class: "muted" }, `${days2} 天後`)));
    }
    list.append(box);
  }
  if (!past.length) {
    list.append(h("div", { class: "empty" }, st.moves ? "這個篩選下沒有事件（看更早的事件：上方選 5 年／10 年，或按「⤓ 載入近年大事」）" : "還沒有偵測結果：服務啟動約 2 分鐘後會自動偵測，或按「⤓ 載入近年大事」。"));
    return;
  }
  let month = "";
  for (const e of past) {
    const m = e.date.slice(0, 7);
    if (m !== month) { month = m; list.append(h("div", { class: "ev-month" }, `${m.slice(0, 4)} 年 ${+m.slice(5)} 月`)); }
    list.append(evCard(i, e, p));
  }
  if (p.evFocus) {
    const el = list.querySelector(`[data-ev="${CSS.escape(p.evFocus)}"]`);
    if (el) { el.classList.add("focus"); el.scrollIntoView({ block: "center" }); }
    S.panes[i].evFocus = null;
  }
}

function evCard(i, e, p) {
  const dd = new Date(e.date + "T00:00:00");
  const card = h("article", { class: `ev-card ${e.kind === "move" || e.kind === "history" ? (e.dir > 0 ? "rise" : "fall") : ""}`, "data-ev": e.id });
  const mv = Object.entries(e.moves || {}).sort((a, b) => Math.abs(b[1].pct) - Math.abs(a[1].pct));
  card.append(h("div", { class: "ev-date" }, h("b", {}, e.date.slice(5)), h("span", {}, `週${WEEKDAY[dd.getDay()]}`)));
  const main = h("div", { class: "ev-main" });
  main.append(h("div", { class: "ev-head" },
    h("span", { class: `ev-tag ${EV_KIND_STYLE[e.kind] || ""}` }, e.kind_name + (e.region ? `・${e.region}` : "")),
    h("span", { class: "ev-title" }, e.kind === "move" ? (e.dir > 0 ? "▲ " : "▼ ") : "", e.title_final),
    e.ai_at && !e.title ? h("span", { class: "ev-ai", title: `AI 依當時新聞標題命名（${e.ai_model || ""}）` }, "AI") : null));
  if (mv.length) main.append(h("div", { class: "ev-mv" }, mv.map(([sym, m]) =>
    h("button", { class: "chip", title: `${m.date} ${m.kind === "week" ? "五日累計" : "單日"}；點開走勢`, onclick: () => evOpenChart(i, sym, e.date) },
      `${m.name} `, h("b", { class: cls(m.pct) }, pct(m.pct, 1)), m.kind === "week" ? h("small", { class: "muted" }, " 5日") : null))));
  if (e.summary_final) main.append(h("p", { class: "ev-sum" }, e.summary_final));
  const hl = e.headlines || [];
  if (hl.length) {
    const ul = h("ul", { class: "ev-news" });
    hl.slice(0, 3).forEach((n) => ul.append(evNewsLi(n)));
    main.append(ul);
    if (hl.length > 3) {
      const more = h("button", { class: "mini", onclick: () => { hl.slice(3).forEach((n) => ul.append(evNewsLi(n))); more.remove(); } }, `更多新聞 ${hl.length - 3} 則`);
      main.append(more);
    }
  } else if (["move", "fomc", "cbc", "history", "drill", "uscn"].includes(e.kind) && !e.news_at && !e.upcoming) main.append(h("div", { class: "muted ev-sum" }, "新聞與 AI 摘要在背景整理中…"));
  if (!e.readonly) {
    const acts = h("div", { class: "ev-acts" });
    const idx = mv.length ? mv[0][0] : e.kind === "cbc" ? "TWD=X" : e.kind === "macro" || e.kind === "fomc" ? "^GSPC" : "^TWII";
    acts.append(h("button", { class: "mini", onclick: () => evOpenChart(i, idx, e.date) }, "看走勢"));
    if (e.kind === "fomc") {
      const box = h("div", { class: "fomc-box hidden" });
      acts.append(h("button", { class: "mini", title: "聲明稿措辭變化、AI 解讀、經濟預測（SEP）、會議紀要", onclick: () => {
        box.classList.toggle("hidden");
        if (!box.dataset.loaded) { box.dataset.loaded = "1"; fomcDocs(box, e.date); }
      } }, "📄 聲明／紀要／預測"));
      main.append(box);
    }
    if (["move", "fomc", "cbc", "history", "drill", "uscn"].includes(e.kind) && !e.upcoming)
      acts.append(h("button", { class: "mini", title: "重抓當時新聞，讓本機 Ollama 重新命名（你改過的標題不會被覆蓋）", onclick: async (ev) => {
        ev.target.disabled = true; ev.target.textContent = "AI 撰寫中…";
        try { await api(`/api/events/ai/${encodeURIComponent(e.id)}`, { method: "POST" }); } catch (x) { flash(x.message); }
        S.panes[i].evFocus = e.id; renderPane(i);
      } }, ["history", "drill", "uscn"].includes(e.kind) ? "重抓新聞" : "AI 重寫"));
    acts.append(h("button", { class: "mini", onclick: () => evEdit(i, card, e) }, "編輯"));
    acts.append(h("button", { class: "mini danger", onclick: async () => {
      try { await api(`/api/events/${encodeURIComponent(e.id)}`, { method: "DELETE" }); } catch (x) { flash(x.message); }
      renderPane(i);
    } }, e.kind === "manual" ? "刪除" : "隱藏"));
    main.append(acts);
  }
  card.append(main);
  return card;
}

/* ---------- FOMC 文件 */
const sepFmt = (v) => (v == null ? "—" : Number(v).toFixed(1));

function sepTable(sep, labels) {
  const t = h("table", { class: "grid sep-tbl" });
  t.innerHTML = `<thead><tr><th>中位數（%）</th>${sep.years.map((y) => `<th>${y === "Longer run" ? "長期" : y}</th>`).join("")}</tr></thead>`;
  const tb = h("tbody");
  for (const [k, zh] of Object.entries(labels)) {
    const m = sep.median[k]; if (!m) continue;
    const pv = (sep.previous || {})[k] || [];
    tb.append(h("tr", {}, h("td", { class: "nm" }, zh), ...m.map((v, j) => {
      const d = v != null && pv[j] != null ? v - pv[j] : null;
      return h("td", { title: pv[j] != null ? `前次 ${sepFmt(pv[j])}` : "" }, sepFmt(v),
        d ? h("small", { class: d > 0 ? "up" : "down" }, ` ${d > 0 ? "▲" : "▼"}${Math.abs(d).toFixed(1)}`) : null);
    })));
  }
  t.append(tb);
  return t;
}

async function fomcDocs(box, day) {
  box.innerHTML = `<div class="loading">讀取 federalreserve.gov 文件</div>`;
  let d;
  try { d = await api(`/api/fomc/${day}`); } catch (e) { box.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  box.innerHTML = "";
  if (d.upcoming || !d.statement) { box.append(h("div", { class: "muted" }, d.upcoming ? "會議還沒開；聲明在決策日美東 14:00（台灣隔天凌晨 2:00，夏令 3:00）發布。" : "聲明稿暫時抓不到，稍後再試。")); return; }
  const aiBox = (kind, label) => {
    const out = h("div", { class: "fomc-ai" });
    const n = d.notes && d.notes[kind];
    if (n) out.innerHTML = `<div class="md">${md(n.text)}</div><div class="muted">${esc(n.model || "")}・${esc((n.at || "").replace("T", " "))}</div>`;
    const b = h("button", { class: "mini", onclick: async () => {
      b.disabled = true; b.textContent = "本機 Ollama 撰寫中…";
      try { const r = await api(`/api/fomc/${day}/ai?kind=${kind}&force=${n ? "true" : "false"}`, { method: "POST" }); out.innerHTML = `<div class="md">${md(r.text)}</div>`; }
      catch (x) { out.innerHTML = `<div class="errbox">${esc(x.message)}</div>`; }
      b.disabled = false; b.textContent = label;
    } }, n ? "重寫 " + label : label);
    return h("div", {}, b, out);
  };
  // statement diff
  const sec1 = h("section", { class: "fomc-sec" }, h("h5", {}, "聲明稿",
    h("a", { href: d.statement.url, target: "_blank", rel: "noopener noreferrer", class: "muted" }, "　原文 ↗"),
    h("span", { class: "muted" }, d.previous_date ? `　相對 ${d.previous_date}：${d.changes} 處變化（綠＝新增、紅刪除線＝刪除）` : "")));
  const body = h("div", { class: "fomc-diff" });
  for (const x of d.diff || d.statement.text.split("\n\n").map((t) => ({ op: "same", text: t })))
    body.append(h("span", { class: `fd-${x.op}` }, x.text + " "));
  sec1.append(body, aiBox("statement", "🤖 AI 解讀措辭變化"));
  box.append(sec1);
  if (d.sep) {
    box.append(h("section", { class: "fomc-sec" }, h("h5", {}, "經濟預測摘要（SEP）",
      h("a", { href: d.sep.url, target: "_blank", rel: "noopener noreferrer", class: "muted" }, "　原文 ↗"),
      h("span", { class: "muted" }, d.previous_sep_date ? `　▲▼ 相對 ${d.previous_sep_date}` : "")), sepTable(d.sep, d.labels)));
  }
  const sec3 = h("section", { class: "fomc-sec" }, h("h5", {}, "會議紀要"));
  if (d.minutes) {
    sec3.append(h("div", { class: "muted" }, h("a", { href: d.minutes.url, target: "_blank", rel: "noopener noreferrer" }, "原文 ↗"), `　約 ${nf(d.minutes.chars / 1000, 0)}k 字元`),
      aiBox("minutes", "🤖 AI 摘要紀要"));
  } else sec3.append(h("div", { class: "muted" }, `會後約三週發布（預計 ${d.minutes_due} 前後），背景會自動抓。`));
  box.append(sec3);
}

function evNewsLi(n) {
  return h("li", {}, n.link ? h("a", { href: n.link, target: "_blank", rel: "noopener noreferrer" }, n.title) : n.title,
    h("span", { class: "muted" }, n.publisher ? `　${n.publisher}` : ""));
}

function evOpenChart(i, sym, date) {
  const age = (Date.now() - new Date(date)) / 86400000;
  setPane(0, { sec: sym, fn: "GP", range: age > 330 ? "2y" : "1y", mev: true, focusDate: date });
}

function evEdit(i, card, e) {
  const t = h("input", { value: e.title_final, maxlength: "40", placeholder: "事件名稱" });
  const s = h("textarea", { rows: "3", placeholder: "說明（選填）" }, e.summary_final || "");
  const msg = h("span", { class: "hold-msg" });
  const f = h("form", { class: "ev-edit" }, t, s, h("div", {}, h("button", { class: "btn", type: "submit" }, "儲存"),
    h("button", { class: "btn ghost", type: "button", onclick: () => renderPane(i) }, "取消"), msg));
  f.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try { await api(`/api/events/${encodeURIComponent(e.id)}`, { method: "PUT", json: { title: t.value, summary: s.value } }); S.panes[i].evFocus = e.id; renderPane(i); }
    catch (x) { msg.textContent = x.message; }
  });
  $(".ev-main", card).replaceChildren(f);
  t.focus();
}

function evAddForm(i) {
  const d = h("input", { type: "date", value: new Date().toISOString().slice(0, 10) });
  const t = h("input", { placeholder: "事件名稱，例：川普宣布對等關稅", maxlength: "40" });
  const s = h("input", { placeholder: "說明（選填）" });
  const msg = h("span", { class: "hold-msg" });
  const f = h("form", { class: "hold-form ev-add hidden" }, d, t, s, h("button", { class: "btn", type: "submit" }, "新增"), msg,
    h("div", { class: "muted hold-hint" }, "自訂事件會出現在所有指數走勢圖上（黃色圓點），也可以標未來的日子（法說會、除息、選舉）。"));
  f.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try { const r = await api("/api/events", { method: "POST", json: { date: d.value, title: t.value, summary: s.value } }); S.panes[i].evFocus = r.id; S.panes[i].evKind = ""; renderPane(i); }
    catch (x) { msg.textContent = x.message; }
  });
  return f;
}


/* ---------- Claude 審查與技能（只有 AI 寫的、已存進 Obsidian 的分析） */
const clScore = (v) => h("span", { class: "cl-score" + (v >= 70 ? " ok" : v < 50 ? " bad" : "") }, `${Math.round(v)} 分`);
async function claudeBox(box, engine, id) {
  let d;
  try { d = await api(`/api/claude/review/${engine}/${id}`); } catch (_) { return; }
  if (!box.isConnected || (!d.review && (d.why || !d.ready))) return;
  const err = h("span", { class: "five-err", role: "status" }), r = d.review;
  const go = h("button", { class: "btn ghost", type: "button", onclick: async () => {
    go.disabled = true; go.textContent = "Claude 審查中，約 1 分鐘…"; err.textContent = "";
    try { await api(`/api/claude/review/${engine}/${id}`, { method: "POST" }); claudeBox(box, engine, id); }
    catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = "再試一次"; }
  } }, "請 Claude 審查這篇");
  if (!r) return box.replaceChildren(h("div", { class: "cl-ask" }, go, err, h("span", { class: "muted" }, "會把這篇報告和當時的市場資料送到 Anthropic。")));
  box.replaceChildren(h("section", { class: "cl-card", "aria-label": "Claude 審查" },
    h("div", { class: "cl-hd" }, h("b", {}, "Claude 審查"), clScore(r.score), h("span", { class: "muted" }, r.created.slice(0, 16).replace("T", " "))),
    h("p", {}, r.summary),
    h("div", { class: "cl-dims" }, ...Object.entries(d.rubric).map(([k, nm]) => h("div", {}, h("span", {}, nm), h("i", {}, h("b", { style: `width:${r.scores[k] * 20}%` })), h("span", {}, `${r.scores[k]}/5`)))),
    r.issues.length ? h("div", {}, h("h5", {}, "要小心的地方"), ...r.issues.map((x) => h("div", { class: "cl-is" }, h("b", {}, x.kind), h("span", {}, x.problem), h("q", {}, x.quote), h("small", {}, "應該：" + x.fix)))) : h("p", {}, "沒有找到明顯問題。"),
    r.good ? h("p", {}, h("b", {}, "做得好："), r.good) : null,
    r.lessons.length ? h("div", {}, h("h5", {}, "教給地端模型的通則"), h("ul", {}, ...r.lessons.map((x) => h("li", {}, x)))) : null,
    h("p", { class: "muted" }, "只審查寫法和證據，沒有判斷股價會漲或跌。分數高不代表會賺錢。")));
}
const CL_ST = { active: "使用中", rejected: "沒通過測試，未使用", retired: "已被新版取代", stopped: "已停用" };
async function claudePanel(box, i) {
  let d;
  try { d = await api("/api/claude"); } catch (e) { box.replaceChildren(h("div", { class: "errbox" }, e.message)); return; }
  if (!box.isConnected) return;
  const put = async (json) => { try { await api("/api/claude", { method: "PUT", json }); } catch (e) { flash(e.message); } claudePanel(box, i); };
  const sw = (on, label, fn) => { const c = h("input", { type: "checkbox" }); c.checked = on; c.addEventListener("change", () => fn(c.checked)); return h("label", { class: "lg-fb" }, c, " " + label); };
  const eng = ([e, x]) => {
    const act = x.skills.find((k) => k.status === "active"), b = x.build, avg = x.reviews.length ? x.reviews.slice(0, 10).reduce((a, k) => a + k.score, 0) / Math.min(10, x.reviews.length) : null, w = x.watch;
    if (!b.n && !act) return null;
    const last = x.skills[0], need = Math.max(0, b.need - b.n);
    return h("section", { class: "cl-card" },
      h("div", { class: "cl-hd" }, h("b", {}, x.name), avg == null ? null : clScore(avg), h("span", { class: "muted" }, `最近 ${Math.min(10, b.n)} 篇平均，共審 ${b.n} 篇`)),
      h("p", {}, act ? `正在使用技能 v${act.ver}（${act.why}）。` : "還沒有使用中的技能。", b.step ? "" : need ? `再審 ${need} 篇會自動整理${last ? "新版" : "第一版"}。` : ""),
      w && w.n && w.before != null ? h("p", { class: "muted" }, `套用後 ${w.n} 篇平均 ${Math.round(w.avg)} 分，套用前 ${w.n_before} 篇平均 ${Math.round(w.before)} 分${w.n < 5 ? "（篇數還少，先參考）" : ""}。`) : null,
      b.step ? h("p", { class: "cl-step", role: "status" }, `⏳ ${b.step}`) : null, b.error ? h("p", { class: "five-err" }, `上次整理失敗：${b.error}`) : null,
      h("div", { class: "lg-acts" }, d.ready && b.can && !b.step ? h("button", { class: "mini", title: "Claude 整理通則，再用地端模型實際寫幾篇比較，約 5～15 分鐘", onclick: async () => { try { await api(`/api/claude/skill/${e}`, { method: "POST" }); } catch (y) { flash(y.message); } claudePanel(box, i); } }, "現在整理技能") : null,
        act ? sw(d.use[e], "下次分析使用技能", (v) => put({ use: { [e]: v } })) : null),
      act ? h("details", {}, h("summary", {}, `技能內容 v${act.ver}`), h("pre", { class: "cl-body" }, act.body)) : null,
      x.skills.length ? h("details", {}, h("summary", {}, "版本與測試"), ...x.skills.map((k) => h("div", { class: "cl-ver" }, h("b", {}, `v${k.ver} · ${CL_ST[k.status] || k.status}`), h("span", { class: "muted" }, ` ${k.created.slice(0, 10)}`), h("div", {}, k.why), h("ul", {}, ...k.trial.map((t) => h("li", {}, `${t.result}：${t.reason}`)))))) : null,
      x.lessons.length ? h("details", {}, h("summary", {}, `學到的通則（${x.lessons.filter((k) => k.active).length} 條）`), h("p", { class: "muted" }, "覺得不對可以取消勾選，下次整理就不會用。"), ...x.lessons.map((k) => h("div", { class: "cl-le" }, sw(!!k.active, k.text, (v) => put({ lesson: { id: k.id, on: v } })), h("span", { class: "muted" }, `${k.n} 次`)))) : null,
      x.reviews.length ? h("details", {}, h("summary", {}, "審過的分析"), ...x.reviews.map((k) => h("button", { class: "cl-rv", type: "button", onclick: () => { openSide(e); setTimeout(() => showJob(e, k.job_id), 300); } }, h("span", {}, `${(k.job_created || k.created).slice(5, 10)} ${k.ticker} ${k.name}`), k.skill_ver ? h("span", { class: "tag" }, `技能 v${k.skill_ver}`) : null, clScore(k.score)))) : null);
  };
  const cards = Object.entries(d.engines).map(eng).filter(Boolean), m = d.month;
  box.replaceChildren(...[h("div", { class: "cl-top" }, h("h4", {}, "Claude 審查與技能"), h("span", { class: "grow" }), d.ready ? sw(d.auto, "自動審查新的分析", (v) => put({ auto: v })) : null),
    h("p", { class: "muted" }, "地端 AI 寫完並存進 Obsidian 的分析，由 Claude 審查寫法和證據，再整理成技能教地端模型。技能要用沒看過的分析測試過，比原本寫得好才會使用。"),
    d.ready ? h("p", { class: "muted" }, `今天審了 ${d.today}/${d.daily} 篇；這個月 ${m.calls} 次呼叫，約 US$${m.usd.toFixed(2)}（用公開價格估算）。`)
      : h("p", {}, "還沒開啟。在主機執行 ", h("code", {}, "cd ~/fin-terminal && ./scripts/claude-review-setup.sh"), "，貼上 Claude API 金鑰就會開始。"),
    d.fails.length ? h("p", { class: "five-err" }, `最近一次失敗（${d.fails[0].at.slice(5, 16).replace("T", " ")}）：${d.fails[0].error}`) : null,
    cards.length ? h("div", { class: "cl-cards" }, ...cards) : d.ready ? h("p", { class: "muted" }, "還沒有審過的分析。跑一次 TradingAgents、投資大師或 FinGPT 預測，存進 Obsidian 後約 10 分鐘內會自動審查。") : null].filter(Boolean));
  if (Object.values(d.engines).some((x) => x.build.step)) setTimeout(() => box.isConnected && claudePanel(box, i), 8000);
}

/* ---------- 分析紀錄與檢討 */
const LG_ENG = ["tradingagents", "hedgefund", "fingpt", "timesfm", "kronos", "laya", "qlib", "finrl", "research"];
const LG_LLM = ["tradingagents", "hedgefund", "fingpt"];

const lgNext = (n) => (n.new >= n.need ? (n.wait ? `新核對 ${n.new} 筆，${n.wait} 天後自動檢討` : `新核對 ${n.new} 筆，下次自動核對時會寫檢討`) : `再核對 ${n.need - n.new} 筆就自動檢討`);

/* 引擎頁最上面：這個引擎以前準不準、檢討有沒有帶入 */
async function lgStrip(box, name) {
  let d;
  try { d = await api(`/api/ledger?engine=${name}&limit=1`); } catch (e) { return; }
  const s = d.stats[name], rv = d.latest[name];
  if (!box.isConnected || !s) return;
  const x = ["20", "5"].map((k) => [k, s.h[k]]).find(([, v]) => v && v.n);
  const bits = [`追蹤中 ${s.n} 筆`];
  if (x) bits.push(`${x[0]} 日後命中 ${x[1].hits}/${x[1].n}${s.checked >= 6 && s.checked >= 2 * s.kinds ? "（多半重複，先別太相信）" : ""}`);
  else if (s.next) bits.push("還沒有到期的");
  if (LG_LLM.includes(name)) bits.push(!rv || !rv.lessons.length ? "還沒有檢討" : d.feedback[name] !== false ? `會帶入 ${rv.created.slice(5, 10)} 的檢討（${rv.lessons.length} 條提醒）` : "檢討目前不帶入");
  box.append(h("button", { class: "lg-strip", type: "button", onclick: () => { if (S.sideFull || innerWidth <= 820) toggleSide(false); setPane(0, { fn: "LEDGER", lgEng: name, lgQ: "" }); } }, h("b", {}, "以前準不準"), h("span", {}, bits.join("・")), h("span", { "aria-hidden": "true" }, "›")));
}

async function renderLedger(i, body, p) {
  body.classList.add("lg-body");
  const eng = p.lgEng || "";
  const bar = h("div", { class: "ranges" });
  bar.append(h("button", { class: !eng ? "on" : "", onclick: () => setPane(i, { lgEng: "" }) }, "全部"));
  const tickIn = h("input", { class: "lg-q", placeholder: "標的：2330、台積電", value: p.lgQ || "" });
  tickIn.addEventListener("keydown", (e) => { if (e.key === "Enter") setPane(i, { lgQ: tickIn.value.trim() }); });
  const engBox = h("span", { class: "lg-engs" });
  bar.append(engBox, tickIn, h("span", { class: "grow" }),
    h("button", { title: "立刻收集新完成的分析，並核對已到期的", onclick: async (e) => {
      e.target.disabled = true; e.target.textContent = "核對中…";
      try { const r = await api("/api/ledger/refresh", { method: "POST" }); flash(`新增 ${r.added} 筆、核對 ${r.checked} 筆`); } catch (x) { flash(x.message); }
      renderPane(i); } }, "↻ 收集＋核對"));
  body.append(bar, h("p", { class: "lg-how" }, "每次 AI 分析都會存進 Obsidian，也自動記在這裡。5／20／60 個交易日後，用真的股價對答案；累積夠多就請本機 AI 寫檢討，下次分析時把提醒帶進去。每 30 分鐘自動做一次，不用按。"),
    h("div", { class: "lg-rule muted" },
    "核對方式：分析當天收盤 → 5／20／60 個交易日後收盤。看多漲了、看空跌了、中性漲跌在 2／4／7% 內算對；超額＝同期扣掉大盤（台股 0050、其他 S&P 500），依看多看空方向計。"
    + "TimesFM／Kronos 看到期日有沒有落在 80% 區間，並用 Winkler 分數（區間寬度＋落在區間外的距離 ×10，占當天價格 %，越低越好）和「只用過去 60 日波動」的基準區間比較。不含交易成本。"));
  const holder = h("div", {}, h("div", { class: "loading" }, "讀取分析紀錄"));
  body.append(holder);
  let d;
  try { d = await api(`/api/ledger?engine=${eng}&ticker=${encodeURIComponent(p.lgQ || "")}`); }
  catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "LEDGER") return;
  for (const e of LG_ENG.filter((x) => d.stats[x])) engBox.append(h("button", { class: eng === e ? "on" : "", onclick: () => setPane(i, { lgEng: e }) }, d.stats[e].name));
  holder.innerHTML = "";

  // 各 agent 成績單
  const cards = h("div", { class: "lg-cards" });
  for (const e of LG_ENG.filter((x) => d.stats[x] && (!eng || x === eng))) {
    const s = d.stats[e], rv = d.latest[e];
    const row = (h0) => {
      const x = s.h[h0];
      return h("div", { class: "lg-h" }, h("span", { class: "muted" }, `${h0} 日`),
        x && x.n ? h("b", { class: x.rate >= 55 ? "up" : x.rate < 45 ? "down" : "" }, `${Math.round(x.rate)}%`) : h("b", { class: "muted" }, "—"),
        h("span", { class: "muted" }, x && x.n ? `${x.hits}/${x.n}` : "未到期"),
        x && x.excess != null ? h("span", { class: cls(x.excess), title: "依看多看空方向計的平均超額報酬" }, `超額 ${pct(x.excess)}`) : h("span", {}));
    };
    const card = h("section", { class: "lg-card" },
      h("div", { class: "lg-card-h" }, h("b", {}, s.name), h("span", { class: "muted" }, `${s.n} 次分析`)),
      ...(["qlib", "finrl", "research"].includes(e) ? [h("div", { class: "muted lg-note" }, "選股／回測類：只記錄，不做方向核對")] : ["5", "20", "60"].map(row)),
      s.band ? h("div", { class: "lg-h" }, h("span", { class: "muted" }, "80% 區間"), h("b", { class: s.band.n >= 10 ? (Math.abs(s.band.rate - 80) <= 10 ? "sem-ok" : "sem-bad") : "" }, `${Math.round(s.band.rate)}%`),
        h("span", { class: "muted" }, `${s.band.in}/${s.band.n}`), h("span", { class: "muted" }, `誤差 ${nf(s.band.abs_err, 1)}%`)) : null,
      s.band && s.band.winkler != null ? bandScore(s.band) : null);
    if (s.kinds && s.checked >= 6 && s.checked >= 2 * s.kinds) card.append(h("div", { class: "lg-note warn" }, `核對過的 ${s.checked} 筆，其實只有 ${s.kinds} 種情況（同一檔、同一週重複分析），命中率先別太相信。`));
    if (s.next) card.append(h("div", { class: "muted lg-note" }, lgNext(s.next)));
    const acts = h("div", { class: "lg-acts" });
    if (!["qlib", "finrl", "research"].includes(e))
      acts.append(h("button", { class: "mini", title: "讓本機 Ollama 根據已核對的結果寫檢討，並整理成給這個 agent 的提醒", onclick: async (ev) => {
        ev.target.disabled = true; ev.target.textContent = "AI 檢討中（1–3 分鐘）…";
        try { await api(`/api/ledger/review/${e}`, { method: "POST" }); S.panes[i].lgOpen = e; } catch (x) { flash(x.message); }
        renderPane(i); } }, "🤖 AI 檢討"));
    if (rv) acts.append(h("button", { class: "mini" + (p.lgOpen === e ? " on" : ""), onclick: () => setPane(i, { lgOpen: p.lgOpen === e ? "" : e }) }, `看檢討（${rv.created.slice(5, 10)}）`));
    if (LG_LLM.includes(e)) {
      const cb = h("input", { type: "checkbox" });
      cb.checked = d.feedback[e] !== false;
      cb.addEventListener("change", async () => { try { await api("/api/ledger/feedback", { method: "PUT", json: { [e]: cb.checked } }); flash(cb.checked ? `${s.name} 下次分析會帶入最新檢討` : `${s.name} 不再帶入檢討`); } catch (x) { flash(x.message); } });
      acts.append(h("label", { class: "lg-fb", title: "下次分析時，把最新檢討的「給下次的提醒」放進這個 agent 的提示詞" }, cb, " 下次帶入檢討"));
    }
    card.append(acts);
    cards.append(card);
  }
  if (!cards.childElementCount) cards.append(h("div", { class: "empty" }, "還沒有完成的 AI 分析。到右側跑一次 TradingAgents、投資大師、FinGPT、TimesFM 或 Laya，完成後約 30 分鐘內會出現在這裡（或按「↻ 收集＋核對」）。"));
  holder.append(cards);

  const cl = h("section", { class: "cl" });
  holder.append(cl);
  claudePanel(cl, i);

  // 檢討內容
  if (p.lgOpen && d.latest[p.lgOpen]) {
    const rv = d.latest[p.lgOpen];
    const box = h("section", { class: "lg-review" },
      h("h4", {}, `${rv.engine_name} 檢討 · ${rv.created.replace("T", " ").slice(0, 16)} · ${rv.n} 筆（${rv.period_from} ～ ${rv.period_to}）· ${rv.model || ""}`),
      h("div", { class: "md", html: md(rv.summary) }),
      rv.patterns.length ? h("div", {}, h("b", {}, "觀察到的模式"), h("ul", {}, rv.patterns.map((x) => h("li", {}, x)))) : null,
      rv.lessons.length ? h("div", {}, h("b", { class: "up" }, "給下次分析的提醒" + (LG_LLM.includes(rv.engine) ? (d.feedback[rv.engine] !== false ? "（會帶入下次分析）" : "（目前不帶入）") : "")),
        h("ul", {}, rv.lessons.map((x) => h("li", {}, x)))) : null,
      rv.note ? h("div", { class: "muted" }, `已存到 Obsidian：${rv.note}`) : null,
      h("button", { class: "mini", onclick: async (ev) => {
        const hist = await api(`/api/ledger/reviews?engine=${rv.engine}`);
        ev.target.replaceWith(h("div", { class: "lg-hist" }, hist.slice(1).map((x) => h("details", {}, h("summary", {}, `${x.created.replace("T", " ").slice(0, 16)} · ${x.n} 筆`),
          h("div", { class: "md", html: md(x.summary) }), h("ul", {}, x.lessons.map((y) => h("li", {}, y))))), hist.length < 2 ? h("span", { class: "muted" }, "沒有更早的檢討") : null));
      } }, "更早的檢討"));
    holder.append(box);
  }

  // 明細
  const tbl = h("table", { class: "grid lg-tbl" });
  tbl.innerHTML = `<thead><tr><th>分析時間</th><th style="text-align:left">Agent／模型</th><th style="text-align:left">標的</th><th style="text-align:left">結論</th><th>當時</th><th>5 日</th><th>20 日</th><th>60 日</th><th></th></tr></thead>`;
  const tb = h("tbody");
  const cell = (r, hk) => {
    if (!r.scored || !r.ticker) return h("td", { class: "muted" }, "—");
    if (hk === "fc") {
      const c = r.checks["0"];
      if (!c) return h("td", { class: "muted" }, `⏳ ${r.fc.horizon_end.slice(5)}`);
      return h("td", { title: `到期 ${c.due} 收 ${nf(c.price, 2)}；中位數誤差 ${pct(c.err, 1)}` + (c.winkler != null ? `；Winkler ${nf(c.winkler, 1)}` + (c.base_winkler != null ? `（基準 ${nf(c.base_winkler, 1)}）` : "") : "") + (c.regime ? `；${c.regime}` : "") },
        c.in_band ? "✅ 區間內" : c.side === 1 ? "❌ 漲過上緣" : c.side === -1 ? "❌ 跌破下緣" : "❌ 區間外", h("small", { class: cls(c.ret) }, ` ${pct(c.ret, 1)}`));
    }
    const c = r.checks[hk];
    if (!c) return h("td", { class: "muted", title: "預計到期日" }, r.due_est && r.due_est[hk] ? `⏳ ${r.due_est[hk].slice(5)}` : "—");
    const mark = c.hit == null ? "" : c.hit ? "✅" : "❌";
    return h("td", { title: `${c.due} 收 ${nf(c.price, 2)}${c.bench != null ? `；大盤 ${pct(c.bench, 1)}` : ""}${c.excess != null ? `；超額 ${pct(c.excess, 1)}` : ""}` },
      mark, h("span", { class: cls(c.ret) }, ` ${pct(c.ret, 1)}`));
  };
  for (const r of d.records) {
    const t = String(r.created || "").replace("T", " ").slice(0, 16);
    tb.append(h("tr", {},
      h("td", {}, t), h("td", { class: "nm" }, r.engine_name, h("small", { class: "muted" }, ` ${r.model || ""}`), r.lessons_used ? h("span", { class: "tag", title: "這次分析有帶入過去檢討或寫作技能" }, "檢討") : null),
      h("td", { class: "nm click", onclick: () => r.ticker && quickOpen(r.ticker, "GP") }, r.ticker ? `${r.ticker.replace(/\.TWO?$/, "")} ${r.name || ""}` : h("span", { class: "muted" }, "（選股／回測）")),
      h("td", { class: "nm", title: r.summary || "" }, clip(String(r.signal || "—"), 18)),
      h("td", {}, r.price_at != null ? nf(r.price_at, pxd(r.price_at)) : "—"),
      ...(r.fc ? [cell(r, "fc"), h("td", { class: "muted" }, ""), h("td", { class: "muted" }, "")] : ["5", "20", "60"].map((k) => cell(r, k))),
      h("td", {}, h("button", { class: "mini", onclick: () => { openSide(r.engine); setTimeout(() => showJob(r.engine, r.job_id), 300); } }, "報告"))));
  }
  tbl.append(tb);
  if (d.records.length) holder.append(h("div", { class: "hold-scroll" }, tbl));
}



/* ---------- 美國總經（FRED） */
function sparkSvg(vals, w = 110, hgt = 26) {
  if (!vals || vals.length < 2) return "";
  const mn = Math.min(...vals), mx = Math.max(...vals), r = mx - mn || 1;
  const pts = vals.map((v, k) => `${(k / (vals.length - 1) * w).toFixed(1)},${(hgt - 2 - (v - mn) / r * (hgt - 4)).toFixed(1)}`).join(" ");
  const up = vals[vals.length - 1] >= vals[0];
  return `<svg width="${w}" height="${hgt}" viewBox="0 0 ${w} ${hgt}"><polyline points="${pts}" fill="none" stroke="${up ? "var(--amber)" : "var(--cyan)"}" stroke-width="1.3"/></svg>`;
}
const fmtMacro = (v, r) => (v == null ? "—" : Math.abs(v) >= 1000 ? nf(v, 0) : nf(v, 2)) + (r.unit === "%" ? "%" : "");

async function renderMacro(i, body, p) {
  body.classList.add("mc-body");
  const chartBox = h("div", { class: "mc-chart hidden" });
  const holder = h("div", {}, h("div", { class: "loading" }, "讀取 FRED 總經數據"));
  body.append(h("div", { class: "ranges" }, h("span", { class: "legend", style: "margin-left:0" }, "資料：FRED（St. Louis Fed）。年增率由原始指數計算；點一列看走勢"),
    h("span", { class: "grow" }), h("button", { onclick: () => setPane(i, { fn: "TWMACRO" }) }, "台灣總經 ▸"), h("button", { onclick: () => { setFocus(i); askSend("根據目前的美國總經數據（Fed 利率、殖利率曲線、通膨、就業、景氣、金融情勢），整理現在的景氣位置與對股市的意涵，並指出最值得注意的變化。"); } }, "問 AI 總經 ▸")), chartBox, holder);
  let d;
  try { d = await api("/api/macro"); } catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "MACRO") return;
  holder.innerHTML = "";
  const sepBox = h("section", { class: "fomc-sec mc-sep" });
  holder.append(econCard("us"), sepBox);
  api("/api/fomc/sep/latest").then((sep) => {
    sepBox.append(h("h5", {}, `Fed 經濟預測中位數（SEP ${sep.date}）`,
      h("a", { href: sep.url, target: "_blank", rel: "noopener noreferrer", class: "muted" }, "　原文 ↗"),
      h("span", { class: "muted" }, "　▲▼ 相對前一次預測；聲明措辭變化看「大事」頁的 Fed 事件")), sepTable(sep, sep.labels));
  }).catch(() => sepBox.remove());
  const bad = d.rows.filter((r) => r.error);
  if (bad.length) {  // one explanation at the top instead of the same long message on every row
    const why = bad[0].error.replace(/（10 分鐘內不重試）/, "");
    holder.append(h("div", { class: "errbox" }, `${bad.length === d.rows.length ? "FRED 目前抓不到資料" : `${bad.length} 個序列抓不到`}：${why}`));
  }
  for (const g of d.groups) {
    const rows = d.rows.filter((r) => r.group === g);
    if (!rows.length) continue;
    const t = h("table", { class: "grid mc-tbl" });
    t.innerHTML = `<thead><tr><th>${esc(g)}</th><th>最新</th><th>日期</th><th>前期</th><th>變動</th><th>一年前</th><th>近 2 年</th></tr></thead>`;
    const tb = h("tbody");
    for (const r of rows) {
      if (r.error) { tb.append(h("tr", {}, h("td", { class: "nm" }, r.name), h("td", { class: "muted", colspan: "6", title: r.error }, "— 抓取失敗"))); continue; }
      tb.append(h("tr", { class: "click" + (p.fredId === r.id ? " hl" : ""), title: `${r.id}${r.note ? "：" + r.note : ""}`, onclick: () => setPane(i, { fredId: p.fredId === r.id ? "" : r.id }) },
        h("td", { class: "nm" }, r.name, h("small", { class: "muted" }, ` ${r.id}`)), h("td", {}, h("b", {}, fmtMacro(r.value, r))), h("td", { class: "muted" }, r.date),
        h("td", {}, fmtMacro(r.prev, r)), h("td", { class: cls(r.chg) }, r.chg == null ? "—" : (r.chg > 0 ? "+" : "") + (Math.abs(r.chg) >= 1000 ? nf(r.chg, 0) : nf(r.chg, 2))),
        h("td", {}, fmtMacro(r.y1, r)), h("td", { html: sparkSvg(r.spark) })));
    }
    t.append(tb);
    holder.append(t);
  }
  if (p.fredId) macroChart(i, chartBox, p.fredId, p);
}

async function macroChart(i, box, id, p) {
  box.classList.remove("hidden");
  const yrs = p.fredYears || (id === "NETLIQ" ? 5 : 10);
  const spxOn = p.fredSpx === undefined || p.fredSpx === null ? id === "NETLIQ" : !!p.fredSpx;
  const bar = h("div", { class: "ranges" });
  const area = h("div", { class: "mc-area" });
  box.append(bar, area);
  let d;
  try { d = await api(`/api/macro/series?id=${encodeURIComponent(id)}&years=${yrs}`); } catch (e) { area.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  bar.append(h("b", { style: "color:var(--amber)" }, `${d.name}（${id}）`), h("span", { class: "muted" }, d.note ? `　${d.note}` : ""),
    h("span", { class: "grow" }), ...[[2, "2 年"], [5, "5 年"], [10, "10 年"], [30, "30 年"], [300, "全部"]].map(([y, l]) =>
      h("button", { class: yrs === y ? "on" : "", onclick: () => setPane(i, { fredYears: y }) }, l)),
    h("button", { class: p.fredFed ? "on mev-btn" : "mev-btn", title: "標出 Fed 利率決策（升息／降息）", onclick: () => setPane(i, { fredFed: !p.fredFed }) }, "📌 Fed"),
    h("button", { class: spxOn ? "on" : "", title: "在左軸疊上 S&P 500 對照", onclick: () => setPane(i, { fredSpx: !spxOn }) }, "疊 S&P 500"),
    h("button", { onclick: () => setPane(i, { fredId: "" }) }, "✕"));
  if (!d.points.length) { area.innerHTML = `<div class="empty">沒有資料</div>`; return; }
  requestAnimationFrame(async () => {
    const chart = LightweightCharts.createChart(area, { ...chartTheme(), autoSize: true });
    const s = chart.addLineSeries({ color: cssVar("--amber"), lineWidth: 2, priceFormat: { type: "price", precision: 2, minMove: 0.01 } });
    s.setData(d.points);
    if (["T10Y2Y", "T10Y3M"].includes(id) || d.how !== "level") s.createPriceLine({ price: 0, color: "#5b636b", lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    if (spxOn) {
      try {
        const rng = yrs <= 2 ? "2y" : yrs <= 5 ? "5y" : yrs <= 10 ? "10y" : "max";
        const spx = await api(`/api/history?s=%5EGSPC&range=${rng}`);
        chart.applyOptions({ leftPriceScale: { visible: true, borderColor: "#2a2f35" } });
        const l = chart.addLineSeries({ color: "#4ba3ff", lineWidth: 1, priceScaleId: "left", priceLineVisible: false, title: "S&P 500" });
        const t0 = d.points[0].time;
        l.setData(spx.filter((x) => x.time >= t0).map((x) => ({ time: x.time, value: x.close })));
      } catch (e) {}
    }
    chart.timeScale().fitContent();
    S.charts.set(i, { chart, fit: () => chart.timeScale().fitContent() });
    if (p.fredFed) {
      try {
        const evs = await api(`/api/events?since=${d.points[0].time}&kinds=fomc`);
        const times = d.points.map((x) => x.time);
        const mk = evs.events.filter((e) => !e.upcoming && /升息|降息/.test(e.title_final)).map((e) => {
          const t = times.find((x) => x >= e.date); const cut = /降息/.test(e.title_final);
          return t && { time: t, position: cut ? "belowBar" : "aboveBar", color: cut ? "#3ad6d6" : "#ff8a3d", shape: cut ? "arrowDown" : "arrowUp", text: cut ? "降息" : "升息" };
        }).filter(Boolean).sort((a, b) => (a.time < b.time ? -1 : 1));
        s.setMarkers(mk);
      } catch (e) {}
    }
  });
}

/* ---------- 產業輪動圖：四象限＋近四週軌跡 */
const ROT_CLS = { lead: "up", impr: "acc", weak: "mid", lag: "down" };
function rotSvg(d, sel) {
  const small = innerWidth <= 820, W = small ? 400 : 720, H = small ? 430 : 460, m = 34, ax = (f) => Math.max(1, ...d.rows.flatMap((r) => r.trail.map((t) => Math.abs(t[f])))) * 1.18;
  const mx = ax(0), my = ax(1), X = (v) => m + (v / mx + 1) / 2 * (W - 2 * m), Y = (v) => H - m - (v / my + 1) / 2 * (H - 2 * m);
  const q = d.quads, o = [];
  o.push(`<rect x="${X(0)}" y="${m}" width="${W - m - X(0)}" height="${Y(0) - m}" class="rq lead"/><rect x="${m}" y="${m}" width="${X(0) - m}" height="${Y(0) - m}" class="rq impr"/>`,
    `<rect x="${X(0)}" y="${Y(0)}" width="${W - m - X(0)}" height="${H - m - Y(0)}" class="rq weak"/><rect x="${m}" y="${Y(0)}" width="${X(0) - m}" height="${H - m - Y(0)}" class="rq lag"/>`,
    `<path class="rax" d="M${m} ${Y(0)}H${W - m}M${X(0)} ${m}V${H - m}"/>`,
    `<text class="rql" x="${W - m - 10}" y="${m + 22}" text-anchor="end">${esc(q.lead.name)}</text><text class="rql" x="${m + 10}" y="${m + 22}">${esc(q.impr.name)}</text>`,
    `<text class="rql" x="${W - m - 10}" y="${H - m - 10}" text-anchor="end">${esc(q.weak.name)}</text><text class="rql" x="${m + 10}" y="${H - m - 10}">${esc(q.lag.name)}</text>`,
    `<text class="ral" x="${W / 2}" y="${H - 10}" text-anchor="middle">← 比大盤弱　　近 3 個月　　比大盤強 →</text><text class="ral" x="14" y="${H / 2}" text-anchor="middle" transform="rotate(-90 14 ${H / 2})">← 慢下來　最近　加速 →</text>`);
  // 名稱避免重疊：由上往下放，太近就往下挪
  const lab = d.rows.map((r) => ({ r, x: X(r.x), y: Y(r.y) })).sort((a, b) => a.y - b.y);
  const put = [];
  for (const l of lab) { l.ty = l.y + 4; for (const p of put) if (Math.abs(p.x - l.x) < 78 && l.ty - p.ty < 15) l.ty = p.ty + 15; put.push(l); }
  for (const { r, x, y, ty } of lab) {
    const end = x > W - (small ? 80 : 120);
    o.push(`<g class="rs ${ROT_CLS[r.quad]}${sel ? (sel === r.name ? " sel" : " dim") : ""}" data-n="${esc(r.name)}"><polyline points="${r.trail.map((t) => `${X(t[0]).toFixed(1)},${Y(t[1]).toFixed(1)}`).join(" ")}"/>`,
      ...r.trail.slice(0, -1).map((t, k) => `<circle cx="${X(t[0]).toFixed(1)}" cy="${Y(t[1]).toFixed(1)}" r="${1.5 + k * .4}" class="tr"/>`),
      `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6"/><text x="${(end ? x - 10 : x + 10).toFixed(1)}" y="${ty.toFixed(1)}"${end ? ' text-anchor="end"' : ""}>${esc(r.name)}</text></g>`);
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="${small ? "small" : ""}" role="img" aria-label="產業輪動圖：${esc(d.rows.map((r) => r.name + r.label).join("、"))}">${o.join("")}</svg>`;
}
function drawRot(card, d, sel = "") {
  const n = (d.ai && d.ai.notes) || {}, sg = (v) => (v == null ? "—" : pct(v, 1));
  const pick = (name) => drawRot(card, d, sel === name ? "" : name);
  const box = h("div", { class: "rot-box" }); box.innerHTML = rotSvg(d, sel);
  box.addEventListener("click", (e) => { const g = e.target.closest("g[data-n]"); if (g) pick(g.dataset.n); });
  const tb = h("tbody", {}, ...d.rows.map((r) => h("tr", { class: "click" + (sel === r.name ? " on" : ""), onclick: () => pick(r.name) },
    h("td", {}, h("b", {}, r.name), r.symbol ? h("button", { class: "mini", title: `看 ${r.symbol} 走勢`, onclick: (e) => { e.stopPropagation(); quickOpen(r.symbol); } }, r.symbol) : h("span", { class: "muted" }, `　${r.members} 檔`)),
    h("td", {}, h("span", { class: "rot-q " + ROT_CLS[r.quad] }, r.label), r.from ? h("span", { class: "muted" }, `　原本${r.from}`) : null),
    h("td", { class: cls(r.x) }, sg(r.x)), h("td", { class: cls(r.m1) }, sg(r.m1)), h("td", {}, r.heat == null ? "—" : pct(r.heat, 0)))));
  const rec = d.record;
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, `${d.market === "tw" ? "台股" : "美股"}產業輪動`), h("span", { class: "muted" }, `和${d.bench}比`), h("span", { class: "grow" }), ...cardAsk("rotation", d, card, drawRot)),
    aiNote(n.summary), box,
    h("p", { class: "muted" }, "大圓點是現在。點一個產業，看它過去 4 週怎麼走到這裡。"),
    h("div", { class: "rot-legend" }, ...Object.entries(d.quads).map(([k, q]) => h("div", {}, h("span", { class: "rot-q " + ROT_CLS[k] }, q.name), " ", q.note, aiNote(n[k])))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("div", { class: "hold-scroll" }, h("table", { class: "five-tb rot-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "產業"), h("th", {}, "位置"), h("th", { title: "近 3 個月比大盤多漲幾 %" }, "3 個月 vs 大盤"), h("th", {}, "1 個月 vs 大盤"),
      h("th", { title: "近 5 天占全部產業成交金額的比重，和之前 60 天比" }, "成交熱度"))), tb)),
    rec ? h("div", { class: "five-bt" }, h("h5", {}, "這張圖以前能預測嗎？"), h("p", { class: "muted" }, `${rec.since} 以來每 20 個交易日看一次（${rec.n} 次），之後 20 個交易日和同一天其他產業的平均比：`),
      h("table", { class: "five-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "當時位置"), h("th", {}, "平均多漲"), h("th", {}, "結論"))),
        h("tbody", {}, ...Object.entries(rec.rows).map(([k, r]) => h("tr", {}, h("td", {}, d.quads[k].name), h("td", {}, r.mean == null ? "—" : pct(r.mean, 2)), h("td", { class: "muted" }, r.note))))),
      h("p", { class: "five-vd" }, rec.text)) : null,
    h("p", { class: "five-ft" }, `資料到 ${d.as_of}。${d.market === "tw" ? "台股每個產業用目前市值前 5 大個股代表，現在的大公司過去通常漲得好，所以歷史表現會偏樂觀。" : "美股用 11 檔 SPDR 類股 ETF 代表。"}成交熱度變高只代表交易變多，可能是搶買，也可能是急賣。不是買賣建議。`)].filter(Boolean));
}

/* ---------- 法人買賣輪動：橫軸＝買賣超占成交金額，縱軸＝和近 20 天比；可重播 30 天 */
const yi = (v) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "-" : ""}${Math.abs(v) >= 10 ? nf(Math.abs(v), 0) : Math.abs(v).toFixed(1)} 億`);
function flowBrief(i) {
  const box = h("section", { class: "five plain fl-brief", "aria-label": "今日三句話" }, h("div", { class: "loading" }, "整理法人買賣"));
  const draw = (card, d) => {
    const n = (d.ai && d.ai.notes) || {};
    card.replaceChildren(...[h("div", { class: "five-hd" }, h("h4", {}, "今日三句話"), h("span", { class: "muted" }, `三大法人，資料到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("flow", d, card, draw)),
      h("ol", {}, ...d.brief.map((b) => h("li", {}, h("span", { class: "muted" }, b.title), h("b", {}, b.text)))),
      aiNote(n.three), n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
      h("p", { class: "five-ft" }, "有人買就有人賣，這裡只看法人這一邊。", h("button", { class: "mini", onclick: () => setPane(i, { fn: "SECTOR", secView: "flow", secMkt: "tw" }) }, "看輪動圖 ▸"))].filter(Boolean));
  };
  api("/api/flow").then((d) => draw(box, d)).catch((e) => { box.innerHTML = `<div class="hint">今日三句話：${esc(e.message)}</div>`; });
  return box;
}
function flowSvg(d, k, sel) {
  const small = innerWidth <= 820, W = small ? 400 : 720, H = small ? 430 : 460, m = 34, f = d.frames[k];
  const main = d.rows.map((r) => r.share >= 0.5), lim = (a) => { const v = d.frames.flatMap((z) => z[a].filter((_, j) => main[j])).filter((z) => z != null).map(Math.abs).sort((p, q) => p - q); return Math.max(0.5, v[Math.floor(v.length * 0.98)] || 1) * 1.12; };
  const mx = lim("x"), my = lim("y"), cl = (v, t) => Math.max(-t, Math.min(t, v)), X = (v) => m + (cl(v, mx) / mx + 1) / 2 * (W - 2 * m), Y = (v) => H - m - (cl(v, my) / my + 1) / 2 * (H - 2 * m);
  const q = d.quads, o = [], x0 = X(0), y0 = Y(0), big = Math.max(...d.rows.map((r) => r.share));
  o.push(`<rect x="${x0}" y="${m}" width="${W - m - x0}" height="${y0 - m}" class="rq lead"/><rect x="${m}" y="${m}" width="${x0 - m}" height="${y0 - m}" class="rq impr"/><rect x="${x0}" y="${y0}" width="${W - m - x0}" height="${H - m - y0}" class="rq weak"/><rect x="${m}" y="${y0}" width="${x0 - m}" height="${H - m - y0}" class="rq lag"/>`,
    `<path class="rax" d="M${m} ${y0}H${W - m}M${x0} ${m}V${H - m}"/>`,
    `<text class="rql" x="${W - m - 10}" y="${m + 22}" text-anchor="end">${esc(q.lead.name)}</text><text class="rql" x="${m + 10}" y="${m + 22}">${esc(q.impr.name)}</text><text class="rql" x="${W - m - 10}" y="${H - m - 10}" text-anchor="end">${esc(q.weak.name)}</text><text class="rql" x="${m + 10}" y="${H - m - 10}">${esc(q.lag.name)}</text>`,
    `<text class="ral" x="${W / 2}" y="${H - 10}" text-anchor="middle">← 法人在賣　　近 5 天　　法人在買 →</text><text class="ral" x="14" y="${H / 2}" text-anchor="middle" transform="rotate(-90 14 ${H / 2})">← 更偏賣　和近 20 天比　更偏買 →</text>`);
  const top = new Set([...d.rows].sort((a, b) => Math.abs(b.net5) - Math.abs(a.net5)).slice(0, small ? 6 : 10).map((r) => r.name)); if (sel) top.add(sel);
  const pts = d.rows.map((r, j) => ({ r, j, vx: f.x[j], vy: f.y[j] })).filter((p) => p.vx != null && p.vy != null)
    .map((p) => ({ ...p, x: X(p.vx), y: Y(p.vy), rad: (small ? 3.5 : 4) + Math.sqrt(p.r.share / big) * (small ? 13 : 18) })).sort((a, b) => b.rad - a.rad);
  for (const p of pts) o.push(`<g class="rs ${ROT_CLS[p.vx >= 0 ? (p.vy >= 0 ? "lead" : "weak") : p.vy >= 0 ? "impr" : "lag"]}${sel ? (sel === p.r.name ? " sel" : " dim") : ""}" data-n="${esc(p.r.name)}"><title>${esc(p.r.name)}：近 5 天買賣超占成交金額 ${p.vx.toFixed(1)}%</title>`
    + (sel === p.r.name ? `<polyline points="${d.frames.slice(Math.max(0, k - 20), k + 1).filter((z) => z.x[p.j] != null && z.y[p.j] != null).map((z) => `${X(z.x[p.j]).toFixed(1)},${Y(z.y[p.j]).toFixed(1)}`).join(" ")}"/>` : "")
    + `<circle class="fl-c" cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.rad.toFixed(1)}"/></g>`);
  // 名稱貼著自己的圓圈：右、左、上、下找空位，大圓圈寫在裡面；沒有空位就不寫（點圓圈或表格看得到）
  const name = (r) => r.name.replace(/(工業|業)$/, "").replace("電腦及週邊設備", "電腦週邊"), put = [], fs = 13;
  const hit = (q, w, self) => q.x0 < m || q.x1 > W - m || put.some((z) => q.x0 < z.x1 && q.x1 > z.x0 && q.y0 < z.y1 && q.y1 > z.y0)
    || pts.some((z) => z !== self && z.rad > 8 && Math.max(q.x0 - z.x, 0, z.x - q.x1) ** 2 + Math.max(q.y0 - z.y, 0, z.y - q.y1) ** 2 < (z.rad * 0.7) ** 2);
  for (const p of pts.filter((z) => top.has(z.r.name)).sort((a, b) => (b.r.name === sel) - (a.r.name === sel) || Math.abs(b.r.net5) - Math.abs(a.r.net5))) {
    const t = name(p.r), w = t.length * fs, c = [[p.x + p.rad + 4, p.y], [p.x - p.rad - 4 - w, p.y], [p.x - w / 2, p.y - p.rad - 9], [p.x - w / 2, p.y + p.rad + 9]];
    if (w < p.rad * 1.9) c.unshift([p.x - w / 2, p.y]);
    const bx = c.map(([x, y]) => ({ x0: x, x1: x + w, y0: y - 8, y1: y + 8 })), q = bx.find((z) => !hit(z, w, p)) || (p.r.name === sel ? bx[bx.length - 4] : null);
    if (!q) continue;
    put.push(q);
    o.push(`<g class="rs${sel ? (sel === p.r.name ? " sel" : " dim") : ""}" data-n="${esc(p.r.name)}"><text x="${q.x0.toFixed(1)}" y="${(q.y0 + 12.5).toFixed(1)}">${esc(t)}</text></g>`);
  }
  return `<svg viewBox="0 0 ${W} ${H}" class="${small ? "small" : ""}" role="img" aria-label="${esc(f.d)} 法人買賣輪動圖">${o.join("")}</svg>`;
}
function drawFlow(card, d, sel = "") {
  const n = (d.ai && d.ai.notes) || {}, last = d.frames.length - 1, rec = d.record;
  let k = last, timer = null;
  const pick = (name) => { clearInterval(timer); drawFlow(card, d, sel === name ? "" : name); };
  const box = h("div", { class: "rot-box" }), day = h("b", {}), rg = h("input", { type: "range", min: 0, max: last, value: last, "aria-label": "看哪一天" }), play = h("button", { class: "btn" }, "▶ 重播 30 天");
  const show = (v) => { k = v; rg.value = v; box.innerHTML = flowSvg(d, v, sel); day.textContent = d.frames[v].d + (v === last ? "（最新）" : ""); rg.setAttribute("aria-valuetext", day.textContent); };
  const stop = () => { clearInterval(timer); timer = null; play.textContent = "▶ 重播 30 天"; };
  play.addEventListener("click", () => {
    if (timer) return stop();
    if (k === last) show(0);
    play.textContent = "❚❚ 暫停";
    timer = setInterval(() => { if (!box.isConnected) return stop(); show(k + 1); if (k >= last) stop(); }, 450);
  });
  rg.addEventListener("input", () => { stop(); show(+rg.value); });
  box.addEventListener("click", (e) => { const g = e.target.closest("g[data-n]"); if (g) pick(g.dataset.n); });
  show(last);
  const s = d.rows.find((r) => r.name === sel), td = (v) => h("td", { class: cls(v) }, yi(v));
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "法人在買哪些產業"), h("span", { class: "muted" }, "外資＋投信＋自營商"), h("span", { class: "grow" }), ...cardAsk("flow", d, card, (c, x) => drawFlow(c, x, sel))),
    h("ol", { class: "fl-ol" }, ...d.brief.map((b) => h("li", {}, b.text))), aiNote(n.three), aiNote(n.summary),
    box, h("div", { class: "fl-play" }, play, rg, day),
    h("p", { class: "muted" }, "往右＝近 5 天買得多，往上＝比近 20 天更偏買。圓圈大小是成交金額，不代表好壞。超出範圍的小產業會貼在邊邊。點一個產業看它走過的路。"),
    s ? h("div", { class: "five-note" }, h("b", {}, s.name), `：近 5 天${s.net5 >= 0 ? "買" : "賣"}超最多的是 `, ...s.top.flatMap((t, j) => [j ? "、" : "", h("button", { class: "mini", onclick: () => quickOpen(t.symbol) }, `${t.code} ${t.name}`), ` ${yi(t.net)}`]), s.top.length ? "" : "（沒有）") : null,
    h("div", { class: "rot-legend" }, ...Object.entries(d.quads).map(([z, q]) => h("div", {}, h("span", { class: "rot-q " + ROT_CLS[z] }, q.name), " ", q.note, aiNote(n[z])))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("div", { class: "hold-scroll" }, h("table", { class: "five-tb rot-tb" }, h("thead", {}, h("tr", {}, ...["產業", "位置", "當天", "近 5 天", "近 20 天", "其中外資", "其中投信", "連續"].map((t, j) => h("th", { title: j === 5 || j === 6 ? "近 5 天" : "" }, t)))),
      h("tbody", {}, ...d.rows.map((r) => h("tr", { class: "click" + (sel === r.name ? " on" : ""), onclick: () => pick(r.name) }, h("td", {}, h("b", {}, r.name), h("span", { class: "muted" }, `　${r.members} 檔`)),
        h("td", {}, h("span", { class: "rot-q " + ROT_CLS[r.quad] }, r.label), r.from ? h("span", { class: "muted" }, `　5 天前${r.from}`) : null), td(r.net1), td(r.net5), td(r.net20), td(r.f5), td(r.t5),
        h("td", {}, Math.abs(r.streak) < 2 ? "—" : `${Math.abs(r.streak)} 天${r.streak > 0 ? "買" : "賣"}`)))))),
    h("div", { class: "five-bt" }, h("h5", {}, "跟著法人買的產業買，有用嗎？"), ...(rec ? [h("p", { class: "muted" }, `${rec.since} 以來每 20 個交易日看一次（${rec.n} 次），隔天才買，之後 20 個交易日和同一天其他產業的平均比：`),
      h("table", { class: "five-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "當時位置"), h("th", {}, "平均多漲"), h("th", {}, "結論"))),
        h("tbody", {}, ...Object.entries(rec.rows).map(([z, r]) => h("tr", {}, h("td", {}, d.quads[z].name), h("td", {}, r.mean == null ? "—" : pct(r.mean, 2)), h("td", { class: "muted" }, r.note))))),
      h("p", { class: "five-vd" }, rec.text)] : [h("p", { class: "muted" }, "法人資料還不夠長（要約兩年），先不下結論。")])),
    h("p", { class: "five-ft" }, `資料到 ${d.as_of}，每天傍晚更新。金額是買賣超張數乘上收盤價的估計值；有人買就有人賣，這裡只看法人這一邊。產業用官方分類，只含目前還在上市櫃的普通股，歷史檢查會稍微偏樂觀。不是買賣建議。`)].filter(Boolean));
}

/* ---------- ETF 比較：同一天起算的總報酬、殖利率、中途跌多深 */
const EC_SETS = [["市值型", "0050,006208,00922,009816"], ["高股息", "0056,00878,00919,00929,00918,00915,00713"], ["主動式", "00981A,00982A,00985A,00991A,00988A,00403A,00406A"], ["美股", "VT,VTI,VOO,QQQ"]];
const EC_DEF = "0050,0056,00878,00919,00981A";
const EC_COL = ["#0a84ff", "#ff9f0a", "#bf5af2", "#30b0c7", "#ff6482", "#a2845e", "#8e8e93", "#5e5ce6", "#c9a800", "#00a88f", "#d65db1", "#6b8fb3"];
const ecCode = (s) => s.replace(/\.TWO?$/, "");
async function renderEtfCmp(i, body, p) {
  const list = (p.ecS || EC_DEF).split(","), rng = p.ecN || "ytd";
  const go = (v) => setPane(i, { ecS: v.join(","), ecHi: "" });
  const inp = h("input", { type: "text", placeholder: "加一檔：00878、台灣50、VOO", "aria-label": "加一檔來比較" });
  const msg = h("span", { class: "five-err", role: "status" });
  const add = h("form", { class: "tr-find", onsubmit: async (e) => {
    e.preventDefault(); msg.textContent = "";
    const add2 = [];
    for (const x of inp.value.split(/[,，、\s]+/).filter(Boolean)) { const s = await resolveSec(x); if (!s || isFund(s)) { msg.textContent = `找不到「${x}」`; return; } add2.push(ecCode(s)); }
    const next = [...new Set([...list, ...add2])];
    if (next.length > 12) { msg.textContent = "最多 12 檔，先拿掉幾檔"; return; }
    if (add2.length) go(next);
  } }, inp, h("button", { class: "btn ghost", type: "submit" }, "加入"), msg);
  const top = h("section", { class: "five plain ec-top" },
    h("div", { class: "ec-sets" }, h("span", { class: "muted" }, "整組換成"), ...EC_SETS.map(([l, v]) => h("button", { class: "btn ghost", type: "button", onclick: () => go(v.split(",")) }, l))),
    h("div", { class: "ec-chips" }, ...list.map((s) => h("button", { type: "button", class: "ec-chip", title: "拿掉這一檔", "aria-label": `拿掉 ${s}`, disabled: list.length <= 2 ? true : null, onclick: () => go(list.filter((x) => x !== s)) }, s, h("span", { "aria-hidden": "true" }, " ✕")))),
    add);
  const bar = h("div", { class: "ranges" }, ...[["ytd", "今年以來"], ["1y", "1 年"], ["3y", "3 年"], ["5y", "5 年"]].map(([k, l]) => h("button", { class: rng === k ? "on" : "", onclick: () => setPane(i, { ecN: k }) }, l)));
  const holder = h("div", {}, h("div", { class: "loading" }, `抓 ${list.length} 檔的歷史價格和配息`));
  body.replaceChildren(top, bar, holder);
  try {
    const d = await api(`/api/etfcmp?${new URLSearchParams({ s: list.join(","), n: rng })}`);
    if (S.panes[i].fn !== "ETFCMP" || !holder.isConnected) return;
    const card = h("section", { class: "five plain rot" });
    holder.replaceChildren(card); drawEtfCmp(card, d);
  } catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}
function ecOverlap(o, note) {
  const row = (p) => h("tr", {}, h("td", { class: "tr-r" }, h("b", {}, ecCode(p.a)), " 和 ", h("b", {}, ecCode(p.b)), h("small", {}, p.text)),
    h("td", {}, h("span", { class: "ov-bar", role: "img", "aria-label": `同步程度 ${p.corr.toFixed(2)}` }, h("i", { style: `width:${Math.max(0, p.corr) * 100}%` })), h("b", {}, p.corr.toFixed(2))));
  const table = (ps) => h("div", { class: "hold-scroll" }, h("table", { class: "five-tb ov-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "哪兩檔"), h("th", { title: "相關係數：1 完全同步，0 各走各的，-1 相反" }, "同步程度"))), h("tbody", {}, ...ps.map(row))));
  return h("div", { class: "five-bt", "aria-label": "撞籃檢查" }, ...[h("h5", {}, "撞籃檢查：買這幾檔，真的有分散嗎？"), h("p", {}, o.text), aiNote(note), o.pairs.length ? table(o.pairs.slice(0, 6)) : null,
    o.pairs.length > 6 ? h("details", { class: "jr-list" }, h("summary", {}, `看其他 ${o.pairs.length - 6} 組`), table(o.pairs.slice(6))) : null,
    o.short.length ? h("p", { class: "muted" }, `一起有價格的時間太短，沒有比：${o.short.slice(0, 4).join("；")}${o.short.length > 4 ? "…" : ""}`) : null,
    h("p", { class: "muted" }, "1 代表幾乎一起漲跌，0 代表各走各的，負的代表常常相反。至少用近一年的資料算；台股、美股、加密貨幣收盤時間不同，所以跨市場改用每週漲跌比。同步不代表漲跌幅一樣，也不代表裡面的股票一樣；平常不同步的，大跌時也可能一起跌。")].filter(Boolean));
}
const ecLong = (n) => (n < 60 ? `${n} 天` : `${nf(n / 30.4, 0)} 個月`);
function drawEtfCmp(card, d, st = { hi: "", dd: false }) {
  const n = (d.ai && d.ai.notes) || {}, order = d.q.s.split(","), col = (s) => EC_COL[order.indexOf(s) % EC_COL.length];
  const re = (o) => drawEtfCmp(card, d, { ...st, ...o });
  const box = h("div", { class: "br-chart ec-chart" });
  const row = (r) => h("tr", { class: "click" + (st.hi === r.symbol ? " on" : ""), title: "點一下在圖上標出這一檔", onclick: () => re({ hi: st.hi === r.symbol ? "" : r.symbol }) },
    h("td", { class: "tr-r" }, h("i", { class: "dca-dot", style: `background:${col(r.symbol)}` }), h("b", {}, ecCode(r.symbol)), ` ${r.name || ""}`, r.note ? h("small", {}, r.note) : null),
    h("td", { class: cls(r.total) }, h("b", {}, pct(r.total, 1))), h("td", { class: cls(r.price) }, pct(r.price, 1)),
    h("td", {}, r.yield == null ? "查不到" : r.yield === 0 ? "沒配息" : nf(r.yield, 1) + "%" + (r.partial ? "＊" : "")), h("td", {}, pct(r.mdd, 1)), h("td", {}, h("b", {}, nf(r.ulcer, 1))), h("td", { title: `${r.under_from} 到 ${r.under_to}` }, ecLong(r.under_days) + (r.under_open ? "，還沒回去" : "")), h("td", {}, pct(r.now_dd, 1)));
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, `${d.range_name}誰漲得多、中途跌多深`), h("span", { class: "muted" }, `${d.from} 到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("etfcmp", d, card, (c, x) => drawEtfCmp(c, x, st))),
    d.limit.length ? h("p", { class: "five-vd" }, `${d.limit.map((x) => `${ecCode(x.symbol)} 到 ${x.listed} 才有價格`).join("、")}，所以大家都從 ${d.from} 開始算，才公平。想看更長的期間，先拿掉${d.limit.length > 1 ? "它們" : "它"}。`) : null,
    d.missing.length ? h("p", { class: "five-vd" }, `抓不到價格，沒有放進來：${d.missing.map(ecCode).join("、")}`) : null,
    ...d.points.map((x) => h("p", {}, x)), aiNote(n.summary),
    h("div", { class: "ec-view", role: "group", "aria-label": "圖表內容" }, ...[[false, "累積報酬"], [true, "從高點跌多少"]].map(([k, l]) => h("button", { type: "button", class: "btn ghost" + (st.dd === k ? " on" : ""), "aria-pressed": String(st.dd === k), onclick: () => re({ dd: k }) }, l))),
    box, h("p", { class: "muted" }, st.dd ? "0 代表在這段期間的最高點；線越低，代表從高點跌得越多。點下面的一檔可以標出來。" : "大家都從 0% 出發，已經把配息算進去。點下面的一檔可以標出來。"),
    h("div", { class: "hold-scroll" }, h("table", { class: "five-tb br-tb ec-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "標的"), h("th", { title: "假設配息全部再買回去" }, "總報酬"), h("th", { title: "不算配息，股價本身的漲跌" }, "只看股價"),
      h("th", { title: "近 12 個月配息 ÷ 現在股價" }, "殖利率"), h("th", { title: "這段期間從高點到低點最多跌多少" }, "最大跌幅"), h("th", { title: "把跌多深和跌多久一起算，越低越好抱" }, "胃痛指數"), h("th", { title: "跌下來之後，最久過了多久才回到前一個高點" }, "最久沒回高點"), h("th", { title: "現在離這段期間最高點多遠" }, "離高點"))), h("tbody", {}, ...d.rows.map(row)))),
    d.rows.some((r) => r.partial) ? h("p", { class: "muted" }, "＊上市不到一年，殖利率不是完整一年的數字。") : null,
    aiNote(n.yield), aiNote(n.drop), d.overlap ? ecOverlap(d.overlap, n.basket) : null, n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("div", { class: "five-bt" }, h("h5", {}, "怎麼看這張表"),
      h("p", {}, h("b", {}, "先看總報酬。"), "它把股價漲跌和配息都算進去，才是真正賺了多少。"),
      h("p", {}, h("b", {}, "殖利率高不等於賺得多。"), "配息的錢是從 ETF 裡拿出來的，除息那天股價會跟著扣掉。股價跌了，殖利率反而會變高。"),
      h("p", {}, h("b", {}, "最大跌幅是心情成本。"), "同樣的總報酬，中途跌比較深的那檔比較難抱得住。"),
      h("p", {}, h("b", {}, "胃痛指數越低，越好抱。"), "它把跌多深和跌多久一起算（正式名稱 Ulcer Index）。只能在同一張表裡互相比，和會賺多少無關；換一個期間，數字也會變。")),
    h("p", { class: "five-ft" }, `資料到 ${d.as_of}，來源 Yahoo Finance。總報酬假設配息全部再買回去，沒有扣稅和手續費。${d.currencies.length > 1 ? `這裡混了不同幣別（${d.currencies.join("、")}），各自用原幣計算，沒有算匯率。` : ""}期間不同，名次常常會換；過去的報酬不代表以後。不是買賣建議。`)].filter(Boolean));
  requestAnimationFrame(() => {
    if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false, localization: { locale: "zh-TW", priceFormatter: (v) => nf(v, 0) + "%" } });
    const src = st.dd ? d.dd : d.ret;
    for (const s of Object.keys(src).sort((a, b) => (a === st.hi) - (b === st.hi))) {
      const dim = st.hi && s !== st.hi;
      ch.addLineSeries({ color: col(s) + (dim ? "38" : ""), lineWidth: s === st.hi ? 3 : 2, priceLineVisible: false, lastValueVisible: s === st.hi || (!st.hi && order.length <= 6), title: !dim && (st.hi || order.length <= 6) ? ecCode(s) : "", crosshairMarkerVisible: !dim })
        .setData(d.t.map((t, k) => ({ time: t, value: src[s][k] })));
    }
    ch.timeScale().fitContent();
  });
}

/* ---------- 加密貨幣：巨鯨監控、現貨流入流出 */
const cxTabs = (i, v) => h("div", { class: "ranges" }, ...[["", "報價與恐懼貪婪"], ["whale", "巨鯨監控"], ["spot", "現貨流入流出"]].map(([k, l]) => h("button", { class: v === k ? "on" : "", onclick: () => setPane(i, { cxV: k }) }, l)));
const usd = (v) => (v == null ? "—" : Math.abs(v) >= 1e8 ? nf(v / 1e8, 1) + " 億" : Math.abs(v) >= 1e4 ? nf(v / 1e4, 0) + " 萬" : nf(v, 0));
const susd = (v) => (v == null ? "—" : (v > 0 ? "+" : "") + usd(v));
const cxTint = (v, full) => (v == null ? "" : `background:color-mix(in srgb, var(--${v >= 0 ? "up" : "down"}) ${Math.min(45, Math.round((Math.abs(v) / full) * 45))}%, transparent)`);
const cxTable = (heads, rows) => h("div", { class: "pt-sc" }, h("table", { class: "five-tb pt-tb cx-tb" }, h("thead", {}, h("tr", {}, ...heads.map((x) => h("th", {}, x)))), h("tbody", {}, ...rows)));
const LS = { long: "做多", short: "做空" };
const cxAddr = (a) => h("a", { href: `https://app.hyperliquid.xyz/explorer/address/${a}`, target: "_blank", rel: "noopener", title: "在 Hyperliquid 看這個錢包" }, `${a.slice(0, 6)}…${a.slice(-4)}`);
function renderCx(i, body, p) {
  const w = p.cxV === "whale", name = w ? "巨鯨監控" : "現貨流入流出";
  const card = h("section", { class: "five plain rot cx", "aria-label": name }, h("div", { class: "loading" }, `載入${name}`));
  body.replaceChildren(cxTabs(i, p.cxV), card);
  const draw = w ? drawWhales : (c, d) => drawSpot(c, d, (k) => setPane(i, { cxC: k }));
  api(w ? "/api/whales" : `/api/spotflow?s=${encodeURIComponent(p.cxC || "BTC")}`).then((d) => card.isConnected && draw(card, d))
    .catch((e) => { card.innerHTML = `<div class="hint">${name}：${esc(e.message)}</div>`; });
}
function drawWhales(card, d) {
  const n = (d.ai && d.ai.notes) || {}, box = h("div", { class: "br-chart low" });
  const item = (name, value, text, what, pitfall) => cardRow({ name, value, text, what, pitfall });
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "巨鯨監控"), h("span", { class: "five-d" }, d.label), h("span", { class: "grow" }), ...cardAsk("whales", d, card, drawWhales)),
    h("p", {}, h("b", {}, `${d.n} 個大戶錢包，${Math.round(d.pl)}% 的錢做多、${100 - Math.round(d.pl)}% 做空。`), h("span", { class: "muted" }, `做多 ${usd(d.long)}美元，做空 ${usd(d.short)}美元。${d.pl_ago != null ? `24 小時前做多佔 ${Math.round(d.pl_ago)}%。` : ""}`),
      h("span", { class: "muted" }, "　來源："), h("a", { href: "https://hyperliquid.xyz/", target: "_blank", rel: "noopener" }, "Hyperliquid")),
    d.old ? h("p", { class: "five-vd" }, `注意：資料停在 ${new Date(d.at * 1000).toLocaleString("zh-TW", { hour12: false })}，之後沒有抓到新的。`) : null,
    h("div", { class: "cx-ls", role: "img", "aria-label": `做多 ${Math.round(d.pl)}%，做空 ${100 - Math.round(d.pl)}%` }, h("i", { class: "up", style: `width:${d.pl}%` }, `做多 ${Math.round(d.pl)}%`), h("i", { class: "down", style: `width:${100 - d.pl}%` }, `做空 ${100 - Math.round(d.pl)}%`)),
    aiNote(n.summary),
    d.series.length > 12 ? h("p", { class: "muted" }, `做多佔比的變化（從裝好那天開始記，目前 ${nf(d.days, 1)} 天）：`) : null, d.series.length > 12 ? box : null,
    h("div", { class: "five-list" },
      item("24 小時淨買賣", d.flow == null ? "—" : susd(d.flow) + "美元", d.flow == null ? "要先記滿 24 小時" : d.flow >= 0 ? "這些大戶合計多買" : "這些大戶合計多賣", "同一批錢包一天內增減了多少部位。只看數量的變化，價格漲跌不算進去。", "加碼做空和平掉多單，都會算成賣。"),
      item("帳面賺賠", `${susd(d.pnl_long + d.pnl_short)}美元`, `做多的${d.pnl_long >= 0 ? "賺" : "賠"} ${usd(Math.abs(d.pnl_long))}，做空的${d.pnl_short >= 0 ? "賺" : "賠"} ${usd(Math.abs(d.pnl_short))}`, "還沒平倉的部位，現在帳面上是賺還是賠。", "只算還開著的部位，已經賣掉的賺賠看不到，所以不能拿來判斷誰比較厲害。"),
      item("快被強平", d.near_n ? `${d.near_n} 個` : "沒有", d.near_n ? `做多 ${usd(d.near_long)}、做空 ${usd(d.near_short)}美元` : "沒有百萬美元以上的部位離強平價 5% 以內", "強平就是賠到保證金不夠，被系統強制賣掉。這裡數的是再漲或再跌 5% 就會碰到的大部位。", "大戶隨時可以補錢或減碼，強平價會跟著改，不代表一定會發生。"),
      item("佔整個交易所", d.cover_short == null ? "—" : `${Math.round(Math.max(d.cover_long, d.cover_short))}%`, d.cover_short == null ? "" : `做多佔全部多單 ${Math.round(d.cover_long)}%、做空佔全部空單 ${Math.round(d.cover_short)}%`, "這份名單涵蓋了 Hyperliquid 全部未平倉合約的多少。", "Hyperliquid 只是其中一家交易所，大戶在別的地方的部位看不到。")),
    aiNote(n.near),
    h("h5", {}, "各幣：大戶押哪一邊"),
    cxTable(["幣", "做多佔比", "做多", "做空", "人數（多／空）", "24 小時漲跌", "資金費率／天"], d.coins.map((x) => h("tr", {}, h("td", {}, h("b", {}, x.coin)), h("td", { style: cxTint(x.pl - 50, 50) }, h("b", {}, `${Math.round(x.pl)}%`)), h("td", {}, usd(x.long)), h("td", {}, usd(x.short)), h("td", {}, `${x.nl}／${x.ns}`), h("td", { class: cls(x.chg) }, pct(x.chg, 1)), h("td", {}, pct(x.fund, 3))))),
    aiNote(n.coins),
    d.events.length ? h("h5", {}, "最近的大動作（100 萬美元以上）") : null,
    d.events.length ? cxTable(["時間", "幣", "動作", "金額", "之後方向", "錢包"], d.events.map((x) => h("tr", {}, h("td", {}, timeAgo(new Date(x.t * 1000).toISOString())), h("td", {}, h("b", {}, x.coin)), h("td", {}, x.kind), h("td", {}, usd(x.usd)), h("td", { class: x.side === "long" ? "up" : "down" }, x.kind === "平倉" ? `原本${LS[x.side]}` : LS[x.side]), h("td", {}, cxAddr(x.addr))))) : h("p", { class: "muted" }, "還沒有記到大動作；要比較兩次之間的變化才看得出來。"),
    d.near.length ? h("h5", {}, "離強平價最近的大部位") : null,
    d.near.length ? cxTable(["幣", "方向", "金額", "現價", "強平價", "還差", "錢包"], d.near.map((x) => h("tr", {}, h("td", {}, h("b", {}, x.coin)), h("td", { class: x.side === "long" ? "up" : "down" }, LS[x.side]), h("td", {}, usd(x.usd)), h("td", {}, nf(x.px, pxd(x.px))), h("td", {}, nf(x.liq, pxd(x.liq))), h("td", {}, nf(x.dist, 1) + "%"), h("td", {}, cxAddr(x.addr))))) : null,
    h("details", { class: "jr-list" }, h("summary", {}, "看最大的 10 個部位"), cxTable(["幣", "方向", "金額", "槓桿", "進場價", "帳面賺賠", "錢包"], d.big.map((x) => h("tr", {}, h("td", {}, h("b", {}, x.coin)), h("td", { class: x.side === "long" ? "up" : "down" }, LS[x.side]), h("td", {}, usd(x.usd)), h("td", {}, x.lev ? x.lev + " 倍" : "—"), h("td", {}, nf(x.entry, pxd(x.entry))), h("td", { class: cls(x.pnl) }, susd(x.pnl)), h("td", {}, cxAddr(x.addr)))))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-vd" }, "跟著大戶做有沒有用，現在還不能檢查：歷史要從裝好那天開始累積。"),
    h("p", { class: "five-ft" }, "每 10 分鐘更新。名單是排行榜上帳戶金額前 300 和月成交量前 300 裡，部位超過 100 萬美元的錢包。裡面有造市商和對沖的人，他們可能在別的地方押了反方向，所以做空不一定是看壞。一個錢包不等於一個人。不是買賣建議。")].filter(Boolean));
  if (d.series.length > 12) requestAnimationFrame(() => {
    if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false });
    ch.timeScale().applyOptions({ timeVisible: true });
    ch.addBaselineSeries({ baseValue: { type: "price", price: 50 }, topLineColor: cssVar("--up"), bottomLineColor: cssVar("--down"), topFillColor1: "transparent", topFillColor2: "transparent", bottomFillColor1: "transparent", bottomFillColor2: "transparent", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "price", precision: 0, minMove: 1 } })
      .setData(d.series.map((x) => ({ time: x.t - new Date().getTimezoneOffset() * 60, value: x.v })));
    ch.timeScale().fitContent();
  });
}
function drawSpot(card, d, pick) {
  const n = (d.ai && d.ai.notes) || {}, rec = d.record, me = d.me, box = h("div", { class: "br-chart low" });
  const ZW = { "1h": "1 小時", "4h": "4 小時", "24h": "24 小時", "7d": "7 天", "30d": "30 天" }, FULL = { "1h": 25, "4h": 20, "24h": 12, "7d": 8, "30d": 5 };
  const redraw = (c, x) => drawSpot(c, x, pick);
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "現貨流入流出"), h("span", { class: "five-d" }, `24 小時 ${d.n_in} 個流入、${d.n_out} 個流出`), h("span", { class: "grow" }), ...cardAsk("spotflow", { ...d, q: { s: d.symbol } }, card, redraw)),
    h("p", { class: "muted" }, "淨流入＝急著買的金額減掉急著賣的金額。每一筆成交都有人買、有人賣，所以不是真的有錢跑進來，是看哪一邊比較急。"),
    aiNote(n.summary),
    cxTable(["幣", ...d.windows.map((k) => ZW[k]), "24 小時漲跌"], d.rows.map((x) => h("tr", { class: x.coin === d.symbol ? "on" : "" }, h("td", {}, h("button", { class: "cx-c", type: "button", title: `看 ${x.coin} 的每日圖`, onclick: () => pick(x.coin) }, x.coin)),
      ...d.windows.map((k) => h("td", { style: cxTint(x.share[k], FULL[k]), title: x.share[k] == null ? "資料不夠長" : `佔成交金額 ${pct(x.share[k], 1)}` }, susd(x.net[k]))), h("td", { class: cls(x.chg) }, pct(x.chg, 1))))),
    h("p", { class: "muted" }, "單位：美元。顏色越深，代表淨流入或流出佔成交金額越多。點幣名看每日圖。"),
    d.series.length ? h("h5", {}, `${d.symbol} 每天的淨流入（近 180 天，線是價格）`) : null, d.series.length ? box : null, aiNote(n.coin),
    rec ? h("div", { class: "five-bt" }, h("h5", {}, `流入多，${d.symbol} 下一週就會漲嗎？`), h("p", { class: "muted" }, `${rec.since} 以來 ${rec.n} 週，依淨流入分三組，看下一週的表現：`),
      cxTable(["那一週", "次數", "下一週上漲比例", "下一週平均漲跌"], [...rec.rows.map((x) => h("tr", {}, h("td", {}, h("b", {}, x.name)), h("td", {}, x.n), h("td", {}, Math.round(x.up * 100) + "%"), h("td", {}, pct(x.mean, 1)))), h("tr", {}, h("td", {}, "平常（所有週）"), h("td", {}, rec.n), h("td", {}, Math.round(rec.base.up * 100) + "%"), h("td", {}, pct(rec.base.mean, 1)))]),
      h("p", { class: "five-vd" }, rec.text), aiNote(n.record)) : null,
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    d.errors.length ? h("p", { class: "muted" }, `這次抓不到：${d.errors.join("；")}`) : null,
    h("p", { class: "five-ft" }, "只有幣安一家交易所的現貨，不是全市場，所以金額會比 CoinGlass 這類合併多家的網站小，方向偶爾也會不同。幣從錢包轉進轉出交易所，不在這裡。不是買賣建議。")].filter(Boolean));
  if (d.series.length) requestAnimationFrame(() => {
    if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false, leftPriceScale: { visible: false } });
    ch.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "custom", formatter: (v) => usd(v), minMove: 1 } }).setData(d.series.map((x) => ({ time: x.t, value: x.net, color: cssVar(x.net >= 0 ? "--up" : "--down") })));
    ch.addLineSeries({ color: cssVar("--accent") || "#0a84ff", lineWidth: 1, priceScaleId: "left", priceLineVisible: false, lastValueVisible: false }).setData(d.series.map((x) => ({ time: x.t, value: x.px })));
    ch.timeScale().fitContent();
  });
}
/* 恐懼與貪婪：另一家的指數、各幣自己的分數 */
const FEARC = (v) => (v < 45 ? "#5e5ce6" : v < 55 ? "#8e8e93" : "#ff9f0a");
function fearBox(d, note) {
  const c = d.cmc, o = d.own;
  if (!c && !(o && o.rows.length)) return null;
  const bar = (v) => h("div", { class: "cx-f", role: "img", "aria-label": `${Math.round(v)} 分` }, h("i", { style: `left:${v}%;background:${FEARC(v)}` }));
  return h("div", { class: "five-bt" }, h("h5", {}, "其他恐懼貪婪指數"),
    c ? h("p", {}, h("b", {}, `CoinMarketCap：${c.value}`), `，${c.zone}（${c.date}）。`, h("span", { class: "muted" }, Object.entries(c.ago).map(([k, v]) => `${k} ${v}`).join("、")), c.old ? h("span", { class: "muted" }, "　來源最近沒有更新。") : null, h("span", { class: "muted" }, "　來源："), h("a", { href: "https://coinmarketcap.com/charts/fear-and-greed-index/", target: "_blank", rel: "noopener" }, "CoinMarketCap")) : null,
    d.fng && c && Math.abs(c.value - d.fng.value) >= 15 ? h("p", { class: "muted" }, `和上面的 Alternative.me（${d.fng.value}）差了 ${Math.abs(c.value - d.fng.value)} 分：兩家用的材料不同，這很常見。`) : null,
    o && o.rows.length ? h("p", { class: "muted" }, "各幣的分數（這裡自己算的）：和它自己過去一年比，動能、震盪、離一年高點多遠、現貨買賣，四項平均。") : null,
    o && o.rows.length ? cxTable(["幣", "分數", "", "分區", "一週前", "一個月前"], [...o.rows].map((x) => h("tr", { title: `動能 ${Math.round(x.parts.mom)}、震盪 ${Math.round(x.parts.vol)}、離高點 ${Math.round(x.parts.high)}、現貨買賣 ${Math.round(x.parts.flow)}` }, h("td", {}, h("b", {}, x.coin)), h("td", {}, h("b", {}, Math.round(x.value))), h("td", {}, bar(x.value)), h("td", {}, x.zone), h("td", {}, Math.round(x.w)), h("td", {}, Math.round(x.m))))) : null,
    aiNote(note),
    o && o.corr ? h("p", { class: "muted" }, `可靠嗎：近 ${o.corr.n} 天，比特幣的這個分數和 Alternative.me 的相關是 ${nf(o.corr.r, 2)}（1 是完全同步，0 是沒關係）。`) : null,
    o && o.few.length ? h("p", { class: "muted" }, `${o.few.join("、")} 上市不夠久，還不能算。`) : null,
    h("p", { class: "muted" }, "分數是和「自己」比，所以兩個幣同分，不代表一樣熱。"));
}

/* ---------- 加密市場溫度（放在加密貨幣報價下面） */
function moodCard() {
  const card = h("section", { class: "five plain rot", "aria-label": "加密市場溫度" }, h("div", { class: "loading" }, "載入加密市場溫度"));
  api("/api/cryptomood").then((d) => drawMood(card, d)).catch((e) => { card.innerHTML = `<div class="hint">加密市場溫度：${esc(e.message)}</div>`; });
  return card;
}
function drawMood(card, d) {
  const n = (d.ai && d.ai.notes) || {}, f = d.fng, rec = f && f.record, pc = (v) => (v == null ? "—" : Math.round(v * 100) + "%");
  const box = h("div", { class: "br-chart low" });
  const item = (name, value, text, what, pitfall) => cardRow({ name, value, text, what, pitfall });
  const fu = Object.entries(d.coins).filter(([, x]) => x.funding), oi = Object.entries(d.coins).filter(([, x]) => x.oi);
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "加密市場溫度"), f ? h("span", { class: "five-d" }, f.zone) : null, h("span", { class: "grow" }), ...cardAsk("cryptomood", d, card, drawMood)),
    aiNote(n.summary),
    f ? h("p", {}, h("b", {}, `恐懼與貪婪指數 ${f.value}`), `，${f.zone}。`, h("span", { class: "muted" }, Object.entries(f.ago).map(([k, x]) => `${k} ${x.value}（${x.zone}）`).join("、") + `。近一年最低 ${f.min.value}、最高 ${f.max.value}。`),
      h("span", { class: "muted" }, "　來源："), h("a", { href: "https://alternative.me/crypto/fear-and-greed-index/", target: "_blank", rel: "noopener" }, "Alternative.me")) : null,
    f && f.old ? h("p", { class: "five-vd" }, `注意：這個指數停在 ${f.date}，來源還沒更新。`) : null,
    f ? h("div", { class: "kd-bar", role: "img", "aria-label": `恐懼與貪婪指數 ${f.value}，${f.zone}` }, h("div", { class: "kd-pin", style: `left:${f.value}%` }, h("b", {}, f.value)), h("div", { class: "mood-bar" }), h("div", { class: "mood-ax" }, h("span", {}, "0 極度恐懼"), h("span", {}, "100 極度貪婪"))) : null,
    f ? box : null, aiNote(n.fng), fearBox(d, n.own),
    h("div", { class: "five-list" },
      ...fu.map(([c, x]) => item(`${c} 資金費率`, `${nf(Math.abs(x.funding.day), 3)}%／天`, `${x.funding.side === "long" ? "做多的人付錢給做空的人" : "做空的人付錢給做多的人"}，比近 ${x.funding.days} 天裡 ${Math.round(x.funding.pctile)}% 的時候高`,
        "永續合約沒有到期日，靠「資金費率」讓價格貼近現貨：人比較多的那一邊，要付錢給另一邊。數字是近 7 天平均。", "費率高代表借錢做多的人多、比較擁擠，不代表接下來會跌。")),
      ...oi.map(([c, x]) => item(`${c} 未平倉`, `${nf(x.oi.usd / 1e8, 1)} 億美元`, x.oi.chg == null ? "沒有 30 天前的資料可以比" : `比 30 天前${x.oi.chg >= 0 ? "多" : "少"} ${nf(Math.abs(x.oi.chg), 0)}%`,
        "還沒結清的合約總金額。越大代表用槓桿的部位越多，價格急動時比較容易連環被強制平倉。", "它是用美元算的，幣價漲，金額也會跟著變大。而且每張合約都同時有人做多、有人做空，變多不等於看漲。"))),
    aiNote(n.funding), aiNote(n.oi), n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    rec ? h("div", { class: "five-bt" }, h("h5", {}, "恐懼的時候買，真的比較好嗎？"), h("p", { class: "muted" }, `${rec.since} 以來每 30 天看一次（${rec.n} 次），比特幣之後 30 天的表現：`),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb br-tb" }, h("thead", {}, h("tr", {}, ...["當時氣氛", "次數", "上漲比例", "平均漲跌", "和其他時候比"].map((x) => h("th", {}, x)))),
        h("tbody", {}, ...rec.rows.map((r) => h("tr", { class: r.name === f.zone ? "on" : "" }, h("td", {}, h("b", {}, r.name), r.name === f.zone ? "　← 現在" : ""), h("td", {}, r.n), h("td", {}, pc(r.up)), h("td", {}, r.mean == null ? "—" : pct(r.mean, 1)), h("td", { class: "muted" }, r.note))),
          h("tr", {}, h("td", {}, "平常（所有日子）"), h("td", {}, rec.n), h("td", {}, pc(rec.base.up)), h("td", {}, pct(rec.base.mean, 1)), h("td", {}, ""))))), h("p", { class: "five-vd" }, rec.text)) : null,
    d.errors.length ? h("p", { class: "muted" }, `這次抓不到：${d.errors.join("；")}`) : null,
    h("p", { class: "five-ft" }, `最上面的恐懼與貪婪指數${f ? `到 ${f.date}（每天更新一次）` : ""}，主要看比特幣。資金費率和未平倉只有 OKX 一家交易所，不是全市場。不是買賣建議。`)].filter(Boolean));
  if (f) requestAnimationFrame(() => {
    if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false });
    ch.addLineSeries({ color: cssVar("--accent") || "#0a84ff", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "price", precision: 0, minMove: 1 } }).setData(f.series.map((x) => ({ time: x.t, value: x.v })));
    ch.timeScale().fitContent();
  });
}

/* ---------- 經濟溫度（放在美國／台灣總經頁最上面） */
function econCard(mkt) {
  const card = h("section", { class: "five plain rot econ", "aria-label": mkt === "tw" ? "台灣經濟溫度" : "美國經濟溫度" }, h("div", { class: "loading" }, "整理經濟溫度"));
  api(`/api/econtemp?s=${mkt}`).then((d) => drawEcon(card, d)).catch((e) => { card.innerHTML = `<div class="hint">經濟溫度：${esc(e.message)}</div>`; });
  return card;
}
function drawEcon(card, d) {
  const n = (d.ai && d.ai.notes) || {}, f = d.head, rec = f && f.record, pc = (v) => (v == null ? "—" : Math.round(v * 100) + "%"), fv = (v) => nf(v, d.dec) + d.unit;
  const box = h("div", { class: "br-chart low" });
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, d.title), f ? h("span", { class: "five-d" }, f.zone) : null, h("span", { class: "grow" }), ...cardAsk("econtemp", d, card, drawEcon)),
    aiNote(n.summary),
    f ? h("p", {}, h("b", {}, `${d.score} ${fv(f.value)}`), `，${f.zone}（${f.date}，連續 ${f.same} 個月）。`, h("span", { class: "muted" }, Object.entries(f.ago).map(([k, x]) => `${k} ${fv(x.value)}（${x.zone}）`).join("、") + `。近一年最低 ${fv(f.min.value)}、最高 ${fv(f.max.value)}。`),
      h("span", { class: "muted" }, "　來源："), h("a", { href: d.url, target: "_blank", rel: "noopener" }, d.src)) : null,
    f && f.old ? h("p", { class: "five-vd" }, `注意：這個分數停在 ${f.date}，來源還沒更新或抓不到新的。`) : null,
    f ? h("div", { class: "kd-bar", role: "img", "aria-label": `${d.score} ${fv(f.value)}，${f.zone}` }, h("div", { class: "kd-pin", style: `left:${f.pos}%` }, h("b", {}, fv(f.value))),
      h("div", { class: "ec-band" }, ...f.zones.map((z) => h("i", { style: `width:${z.w}%;background:${z.color}` }))),
      h("div", { class: "ec-names" }, ...f.zones.map((z, q) => h("span", { class: q === f.k ? "on" : "" }, h("i", { class: "dca-dot", style: `background:${z.color}` }), z.name)))) : null,
    f ? h("p", { class: "muted" }, d.what) : null, f ? box : null, aiNote(n.head),
    h("div", { class: "five-list" }, ...d.items.map((x) => cardRow({ ...x, what: `${x.what}（資料：${x.date}）` }, n[x.key]))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    rec ? h("div", { class: "five-bt" }, h("h5", {}, "經濟好的時候，股市就會漲嗎？"), h("p", { class: "muted" }, `${rec.since} 以來每 3 個月看一次（${rec.n} 次），${rec.bench}之後 3 個月的表現（只用當時已經公布的月份）：`),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb br-tb" }, h("thead", {}, h("tr", {}, ...["當時狀況", "次數", "上漲比例", "平均漲跌", "和其他時候比"].map((x) => h("th", {}, x)))),
        h("tbody", {}, ...rec.rows.map((r, q) => h("tr", { class: q === f.k ? "on" : "" }, h("td", {}, h("b", {}, r.name), q === f.k ? "　← 現在" : ""), h("td", {}, r.n), h("td", {}, pc(r.up)), h("td", {}, r.mean == null ? "—" : pct(r.mean, 1)), h("td", { class: "muted" }, r.note))),
          h("tr", {}, h("td", {}, "平常（所有時候）"), h("td", {}, rec.n), h("td", {}, pc(rec.base.up)), h("td", {}, pct(rec.base.mean, 1)), h("td", {}, ""))))), h("p", { class: "five-vd" }, rec.text)) : null,
    d.errors.length ? h("p", { class: "muted" }, `這次抓不到：${d.errors.join("；")}`) : null,
    h("p", { class: "five-ft" }, "經濟數據都是過去的事，通常晚一兩個月才公布，之後還會修正；上面的歷史檢查用的是修正後的分數，會比當時看到的準一點。大盤漲跌不含配息。不是買賣建議。")].filter(Boolean));
  if (f) requestAnimationFrame(() => {
    if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false });
    const p = d.dec ? { type: "price", precision: 1, minMove: .1 } : { type: "price", precision: 0, minMove: 1 };
    ch.addLineSeries({ color: cssVar("--accent") || "#0a84ff", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: p }).setData(f.series.map((x) => ({ time: x.t, value: x.v })));
    ch.timeScale().fitContent();
  });
}

/* ---------- 名詞小字典：查詢、測驗、頁面上點了就懂 */
const TM = { data: null, by: new Map(), re: null, load: null };
const tmStore = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem(k) || "null"); localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} return null; };
function loadTerms() {
  return TM.load || (TM.load = fetch("/static/terms.json?v=" + document.body.dataset.v).then((r) => { if (!r.ok) throw new Error("讀不到名詞檔"); return r.json(); }).then((d) => {
    const skip = new Set(d.skip), words = [];
    for (const t of d.terms) for (const w of [t.t, ...t.a]) { TM.by.set(w.toUpperCase(), t); if (!skip.has(w)) words.push(w); }
    const q = (w) => { const s = w.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&"); return /^[\x20-\x7e]+$/.test(w) ? `(?<![A-Za-z0-9])${s}(?![A-Za-z0-9])` : s; };
    TM.re = new RegExp(words.sort((a, b) => b.length - a.length).map(q).join("|"));
    return (TM.data = d);
  }).catch((e) => { TM.load = null; throw e; }));
}
const tmAsk = (t) => askSend(`我是投資新手。請換一個生活化的例子，再解釋一次「${t.t}」是什麼，也說說它和長期定期定額有什麼關係。不要給買賣建議。`);
const tmBody = (t) => [h("p", {}, t.d), h("p", {}, h("b", {}, "例子　"), t.e), h("p", {}, h("b", {}, "新手常誤會　"), t.m)];
function tmClose() { const p = $("#termPop"); if (!p) return; const b = p._from; p.remove(); if (b && b.isConnected) { b.setAttribute("aria-expanded", "false"); if (p.contains(document.activeElement) || document.activeElement === document.body) b.focus({ preventScroll: true }); } }
function tmOpen(btn, t) {
  const same = $("#termPop") && $("#termPop")._from === btn; tmClose(); if (same) return;
  const pop = h("div", { id: "termPop", role: "dialog", "aria-label": t.t },
    h("div", { class: "tm-hd" }, h("b", {}, t.t), h("span", { class: "muted" }, t.c), h("span", { class: "grow" }), h("button", { class: "tm-x", "aria-label": "關閉", onclick: tmClose }, "✕")), ...tmBody(t),
    h("div", { class: "tm-act" }, h("button", { class: "mini", onclick: () => { tmClose(); setPane(S.focus, { fn: "TERMS", tmQ: t.t, tmQuiz: false }); } }, "看圖解"), h("button", { class: "mini", onclick: () => { tmClose(); tmAsk(t); } }, "請 AI 換個說法")));
  pop._from = btn; btn.setAttribute("aria-expanded", "true"); document.body.append(pop);
  if (innerWidth > 620) {
    const r = btn.getBoundingClientRect(), w = pop.offsetWidth, k = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
    pop.style.top = (r.bottom + k + 12 < innerHeight ? r.bottom + 6 : Math.max(8, r.top - k - 6)) + "px";
  }
  $(".tm-x", pop).focus({ preventScroll: true });
}
document.addEventListener("click", (e) => { const p = $("#termPop"); if (p && !p.contains(e.target) && !p._from.contains(e.target)) tmClose(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && $("#termPop")) { e.stopPropagation(); tmClose(); } }, true);
document.addEventListener("scroll", (e) => { if ($("#termPop") && innerWidth > 620 && !$("#termPop").contains(e.target)) tmClose(); }, true);
const TM_IN = ".pane-body .five, .pane-body .val-mc", TM_NO = "button, a, summary, svg, canvas, input, textarea, select, code, .click, .term, .loading, .errbox, h4, .nomark";
function markTerms() {   // 每張卡片每個名詞只標第一次，卡片重畫後會再補
  if (!TM.re || tmStore("ft.termsOff")) return;
  for (const card of document.querySelectorAll(TM_IN)) {
    const seen = new Set([...card.querySelectorAll(".term")].map((x) => x.dataset.t)), walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT), nodes = [];
    while (walk.nextNode()) { const n = walk.currentNode; if (n.data.trim().length > 1 && !n.parentElement.closest(TM_NO)) nodes.push(n); }
    for (let n of nodes) {
      let from = 0;
      for (;;) {
        const m = TM.re.exec(n.data.slice(from)); if (!m) break;
        const t = TM.by.get(m[0].toUpperCase()), at = from + m.index;
        if (!t || seen.has(t.t)) { from = at + m[0].length; continue; }
        seen.add(t.t);
        const rest = n.splitText(at), after = rest.splitText(m[0].length);
        rest.replaceWith(h("button", { type: "button", class: "term", "data-t": t.t, "aria-expanded": "false", title: "點一下看解釋", "aria-label": `${m[0]}，看解釋`, onclick: (e) => { e.preventDefault(); e.stopPropagation(); tmOpen(e.currentTarget, t); } }, m[0]));
        n = after; from = 0;
      }
    }
  }
}
function setupTerms() {
  let tid = 0;
  const ob = new MutationObserver((ms) => { if (tid || !ms.some((m) => m.addedNodes.length)) return; tid = setTimeout(() => { tid = 0; markTerms(); ob.takeRecords(); }, 350); });
  loadTerms().then(() => { markTerms(); ob.observe($("#panes") || document.body, { childList: true, subtree: true }); }).catch(() => {});
}
/* 圖解：資料在 termfigs.json，畫圖在 termfig.js，用到才載入 */
function tmFig(t, small) {
  const box = h("div", { class: "tg" + (small ? " small" : "") });
  if (!TM.figs) TM.figs = Promise.all([import("/static/termfig.js?v=" + document.body.dataset.v), fetch("/static/termfigs.json?v=" + document.body.dataset.v).then((r) => { if (!r.ok) throw new Error("讀不到圖解"); return r.json(); })]);
  TM.figs.then(([m, f]) => { if (f[t.t]) m.draw(box, f[t.t], t.t); }).catch(() => { TM.figs = null; box.append(h("p", { class: "muted" }, "圖解載入失敗，重新整理再試一次。")); });
  return box;
}
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
async function renderTerms(i, body, p) {
  body.append(h("div", { class: "loading" }, "打開小字典"));
  let d; try { d = await loadTerms(); } catch (e) { body.replaceChildren(h("div", { class: "errbox" }, e.message)); return; }
  if (S.panes[i].fn !== "TERMS") return;
  if (p.tmQuiz) return drawQuiz(i, body, d);
  const cats = [...new Set(d.terms.map((t) => t.c))], list = h("div", { class: "tm-list" }), st = { q: p.tmQ || "", c: "" };
  const inp = h("input", { type: "search", value: st.q, placeholder: "找名詞，例如 殖利率、Beta、套牢", "aria-label": "找名詞" });
  const chips = h("div", { class: "ranges", role: "group", "aria-label": "分類" }, ...["", ...cats].map((c) => h("button", { "data-c": c, onclick: () => { st.c = c; draw(); } }, c || "全部")));
  const draw = () => {
    p.tmQ = st.q; const q = st.q.trim().toUpperCase();
    chips.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.c === st.c); b.setAttribute("aria-pressed", String(b.dataset.c === st.c)); });
    const exact = q && TM.by.get(q);
    const hit = d.terms.filter((t) => (!st.c || t.c === st.c) && (!q || t === exact || [t.t, ...t.a].some((w) => w.toUpperCase().includes(q)) || (!exact && t.d.toUpperCase().includes(q)))).sort((a, b) => (b === exact) - (a === exact));
    list.replaceChildren(...(hit.length ? hit.map((t) => h("details", { class: "tm-it", open: t === exact || hit.length === 1 ? "" : null, ontoggle: (e) => { const b = e.currentTarget.querySelector(".tg-slot"); if (e.currentTarget.open && b && !b.firstChild) b.append(tmFig(t)); } },
      h("summary", {}, h("b", {}, t.t), t.a.length ? h("span", { class: "muted" }, t.a.join("、")) : null, h("span", { class: "tm-d" }, t.d)),
      h("div", { class: "tg-slot" }),
      h("p", {}, h("b", {}, "例子　"), t.e), h("p", {}, h("b", {}, "新手常誤會　"), t.m),
      h("div", { class: "tm-act" }, t.go ? h("button", { class: "mini", onclick: () => run(t.go) }, `在終端看：${t.go} ▸`) : null, h("button", { class: "mini", onclick: () => tmAsk(t) }, "請 AI 換個說法"))))
      : [h("p", { class: "muted" }, `字典裡沒有「${st.q}」。`), st.q.trim() ? h("button", { class: "btn", onclick: () => askSend(`我是投資新手。請用白話和一個生活例子解釋「${st.q.trim()}」是什麼。不確定就直接說不知道，不要給買賣建議。`) }, "請 AI 解釋") : null].filter(Boolean)));
  };
  inp.addEventListener("input", () => { st.q = inp.value; draw(); });
  const off = h("input", { type: "checkbox", checked: tmStore("ft.termsOff") ? null : "" });
  off.addEventListener("change", () => { tmStore("ft.termsOff", !off.checked); });
  body.replaceChildren(h("section", { class: "tdict nomark" }, h("div", { class: "tm-top" }, inp, h("button", { class: "btn", onclick: () => setPane(i, { tmQuiz: true }) }, "考我 5 題")), chips, list,
    h("label", { class: "tm-sw" }, off, " 在其他頁面標出這些名詞，點一下就看解釋（下次開頁面時生效）"),
    h("p", { class: "five-ft" }, `共 ${d.terms.length} 個名詞，每個都有圖解，標「可以拉」的能自己動手試。解釋和圖都是事先寫好的，不是 AI 當場生成；圖上的數字是示意，不是真實行情。稅率和費用可能會改，以券商和政府公告為準。`)));
  draw();
}
function drawQuiz(i, body, d) {
  const wrong = new Set(tmStore("ft.quizWrong") || []), old = shuffle(d.quiz.filter((q) => wrong.has(q.q))).slice(0, 2);
  const set = shuffle([...old, ...shuffle(d.quiz.filter((q) => !wrong.has(q.q))).slice(0, 5 - old.length)]);
  let k = 0, ok = 0; const miss = [];
  const card = h("section", { class: "tdict tm-quiz nomark" });
  const next = () => {
    if (k >= set.length) {
      card.replaceChildren(h("h4", {}, `答對 ${ok} 題，共 ${set.length} 題`), h("p", {}, ok === set.length ? "全部答對，觀念很清楚。" : "答錯的下次會再考一次。先看看這幾個名詞："),
        h("div", { class: "tm-act" }, ...[...new Set(miss)].map((t) => h("button", { class: "mini", onclick: () => setPane(i, { tmQuiz: false, tmQ: t }) }, t))),
        h("div", { class: "tm-act" }, h("button", { class: "btn", onclick: () => renderPane(i) }, "再考 5 題"), h("button", { class: "btn ghost", onclick: () => setPane(i, { tmQuiz: false, tmQ: "" }) }, "回小字典")));
      return;
    }
    const q = set[k], out = h("div", { "aria-live": "polite" });
    const opts = shuffle(q.o).map((o) => h("button", { class: "tm-o", onclick: (e) => {
      const good = o === q.o[0]; if (good) ok++; else miss.push(q.t);
      wrong[good ? "delete" : "add"](q.q); tmStore("ft.quizWrong", [...wrong]);
      opts.forEach((b) => { b.disabled = true; if (b.textContent === q.o[0]) { b.classList.add("good"); b.append("　✓ 正確答案"); } });
      if (!good) e.currentTarget.classList.add("bad");
      const nx = h("button", { class: "btn", onclick: () => { k++; next(); } }, k + 1 < set.length ? "下一題" : "看結果");
      out.replaceChildren(h("p", {}, h("b", {}, good ? "答對了。" : "不是這個。"), q.why), nx); nx.focus();
    } }, o));
    card.replaceChildren(h("p", { class: "muted" }, `第 ${k + 1} 題，共 ${set.length} 題`), h("h4", {}, q.q), h("div", { class: "tm-os" }, ...opts), out);
  };
  body.replaceChildren(card); next();
}

/* ---------- 市場天氣：趨勢、盤整、混亂 */
const WE_VAR = { up: "--up", down: "--down", flat: "--muted", wild: "--wild" };
function renderWeather(i, body, p) {
  const m = p.weM || "tw", card = h("section", { class: "five plain rot" }, h("div", { class: "loading" }, "看看現在的天氣"));
  body.replaceChildren(h("div", { class: "ranges" }, ...[["tw", "台股"], ["us", "美股"], ["crypto", "加密貨幣"]].map(([k, l]) => h("button", { class: m === k ? "on" : "", onclick: () => setPane(i, { weM: k }) }, l))), card);
  api(`/api/weather?s=${m}`).then((d) => card.isConnected && drawWeather(card, d)).catch((e) => { card.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; });
}
function drawWeather(card, d) {
  const n = (d.ai && d.ai.notes) || {}, box = h("div", { class: "br-chart low" }), pc = (v) => (v == null ? "—" : Math.round(v * 100) + "%");
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, d.title), h("span", { class: "grow" }), ...cardAsk("weather", d, card, drawWeather)),
    h("p", { class: "we-now" }, h("i", { class: "we-dot " + d.state }), h("b", {}, d.label), h("span", { class: "muted" }, `　已經 ${d.days} 個交易日`)),
    h("p", {}, d.what), h("p", { class: "muted" }, "怎麼看出來：" + d.why), aiNote(n.summary),
    box, h("div", { class: "we-leg" }, ...d.rows.map((r) => h("span", {}, h("i", { class: "we-dot " + r.key }), r.name)), h("span", { class: "muted" }, `${d.name}，近三年`)),
    h("div", { class: "five-bt" }, h("h5", {}, "以前這種天氣之後，怎麼走？"), h("p", { class: "muted" }, `${d.since} 以來，之後 20 個交易日的漲跌：`),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb br-tb we-tb" }, h("thead", {}, h("tr", {}, ...["天氣", "占多少日子", "通常多久", "次數", "上漲比例", "平均漲跌", "結論"].map((t) => h("th", {}, t)))),
        h("tbody", {}, ...d.rows.map((r) => h("tr", { class: r.key === d.state ? "on" : "" }, h("td", {}, h("i", { class: "we-dot " + r.key }), h("b", {}, r.name), r.key === d.state ? "　← 現在" : ""), h("td", {}, pc(r.share)), h("td", {}, r.typical == null ? "—" : `${nf(r.typical, 0)} 天`), h("td", {}, r.n), h("td", {}, pc(r.up)), h("td", {}, r.mean == null ? "—" : pct(r.mean, 1)), h("td", { class: "muted" }, r.note))),
          h("tr", {}, h("td", {}, "平常（所有時候）"), h("td", {}, ""), h("td", {}, ""), h("td", {}, ""), h("td", {}, pc(d.base.up)), h("td", {}, pct(d.base.mean, 1)), h("td", {}, ""))))),
      h("p", { class: "five-vd" }, d.record_text), aiNote(n.past)),
    h("div", { class: "five-bt" }, h("h5", {}, "壞天氣就停手，有用嗎？"), h("p", {}, d.stop_text), aiNote(n.stop)),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, `資料到 ${d.as_of}。混亂＝近 20 天的震盪比過去三年 85% 的日子大；趨勢＝近 60 天走的距離超過平常亂晃的距離；其他是盤整。新的天氣要連續 3 天才會換，所以轉彎時會慢幾天。只用當天以前的資料，不會回頭改。「次數」是不重疊的 20 天。定期定額不用看天氣停扣。不是買賣建議。`)].filter(Boolean));
  requestAnimationFrame(() => {
    if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false });
    ch.addLineSeries({ lineWidth: 2, priceLineVisible: false }).setData(d.series.map((x) => ({ time: x.t, value: x.v, color: cssVar(WE_VAR[x.s]) })));
    ch.timeScale().fitContent();
  });
}

/* ---------- 籌碼溫度：台股／美股／加密貨幣 */
function renderChips(i, body, p) {
  const m = p.chM || "tw", card = h("section", { class: "five plain rot chips-card" }, h("div", { class: "loading" }, "整理籌碼資料"));
  body.replaceChildren(h("div", { class: "ranges" }, ...[["tw", "台股"], ["us", "美股"], ["crypto", "加密貨幣"]].map(([k, l]) => h("button", { class: m === k ? "on" : "", onclick: () => setPane(i, { chM: k }) }, l))), card);
  api(`/api/chips?s=${m}`).then((d) => card.isConnected && drawChips(card, d)).catch((e) => { card.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; });
}
const chRec = (r, d, k) => { const pc = (v) => (v == null ? "—" : Math.round(v * 100) + "%"); return h("div", { class: "hold-scroll" }, h("table", { class: "five-tb br-tb" }, h("thead", {}, h("tr", {}, ...["當時", "次數", "上漲比例", "平均漲跌", "和其他時候比"].map((x) => h("th", {}, x)))),
  h("tbody", {}, ...r.rows.map((x, q) => h("tr", { class: q === k ? "on" : "" }, h("td", {}, h("b", {}, x.name), q === k ? "　← 現在" : ""), h("td", {}, x.n), h("td", {}, pc(x.up)), h("td", {}, x.mean == null ? "—" : pct(x.mean, 1)), h("td", { class: "muted" }, x.note))),
    h("tr", {}, h("td", {}, "平常（所有時候）"), h("td", {}, r.n), h("td", {}, pc(r.base.up)), h("td", {}, pct(r.base.mean, 1)), h("td", {}, ""))))); };
function drawChips(card, d) {
  const n = (d.ai && d.ai.notes) || {}, f = d.main, rec = f && f.record, box = h("div", { class: "br-chart low" });
  const wan = (v) => (Math.abs(v) >= 1e4 ? nf(v / 1e4, 1) + " 萬" : nf(v, 0));
  const row = (x, val) => cardRow({ name: x.name, value: val, text: x.text, what: `${x.what}（資料：${x.date}）`, pitfall: x.pitfall + (x.record && x !== f ? ` 以前準不準：${x.record.text}` : "") });
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, d.title), f && f.zone ? h("span", { class: "five-d" }, f.zone) : null, h("span", { class: "grow" }), ...cardAsk("chips", d, card, drawChips)),
    aiNote(n.summary),
    f ? h("p", {}, h("b", {}, `${f.name}${f.value >= 0 ? "淨多" : "淨空"} ${wan(Math.abs(f.value))}口`), f.than ? `，${f.than}。` : "。", h("span", { class: "muted" }, `部位日 ${f.date}　來源：`), h("a", { href: d.url, target: "_blank", rel: "noopener" }, d.src)) : null,
    d.old ? h("p", { class: "five-vd" }, `注意：資料停在 ${d.as_of}，來源還沒更新或抓不到新的。`) : null,
    f && f.pct != null ? h("div", { class: "kd-bar", role: "img", "aria-label": `${f.name}：${f.zone}` }, h("div", { class: "kd-pin", style: `left:${f.pct}%` }, h("b", {}, Math.round(f.pct))), h("div", { class: "mood-bar" }), h("div", { class: "mood-ax" }, h("span", {}, `0 ${d.winname}最偏空`), h("span", {}, `100 ${d.winname}最偏多`))) : null,
    f ? h("p", { class: "muted" }, `${f.name}的淨部位（萬口），0 以上是押漲的比較多：`) : null, f ? box : null,
    h("div", { class: "five-list" }, ...d.items.map((x) => row(x, `${x.value >= 0 ? "+" : "-"}${wan(Math.abs(x.value))}口`))), aiNote(n.who),
    d.ratios.length ? h("div", { class: "five-list" }, ...d.ratios.map((x) => row(x, `${nf(x.value, 0)}%`))) : null, aiNote(n.pcr), n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    rec ? h("div", { class: "five-bt" }, h("h5", {}, `跟著${f.name}做，真的比較好嗎？`), h("p", { class: "muted" }, `${rec.since} 以來${d.every}（${rec.n} 次），資料公布後，${d.bname}之後 ${d.fwdname}的表現：`), chRec(rec, d, f.k), h("p", { class: "five-vd" }, rec.text)) : null,
    d.errors.length ? h("p", { class: "muted" }, `這次抓不到：${d.errors.join("；")}`) : null,
    h("p", { class: "five-ft" }, `${d.market === "tw" ? "期交所每個交易日下午公布，只算大台，不含小台和微台。各類法人是很多機構加總，看法可能互相抵消。" : "CFTC 報告是星期二的部位，星期五才公布，看到時已經晚了幾天。"}${d.market === "crypto" ? "只看 CME 的比特幣期貨，不是全部的加密市場；資金費率和未平倉在「加密貨幣」頁。" : ""}定期定額不需要跟著這一頁調整。不是買賣建議。`)].filter(Boolean));
  if (f) requestAnimationFrame(() => {
    if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false });
    ch.addBaselineSeries({ baseValue: { type: "price", price: 0 }, topLineColor: cssVar("--up"), bottomLineColor: cssVar("--down"), topFillColor1: "transparent", topFillColor2: "transparent", bottomFillColor1: "transparent", bottomFillColor2: "transparent", lineWidth: 2, priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "price", precision: 1, minMove: .1 } })
      .setData(f.series.map((x) => ({ time: x.t, value: x.v / 1e4 })));
    ch.timeScale().fitContent();
  });
}

/* ---------- 歷史規律：重要日子之後怎麼走、哪個月份真的不一樣 */
const sg1 = (v) => (v == null ? "—" : Math.abs(v) < 0.05 ? "0.0%" : (v > 0 ? "+" : "") + v.toFixed(1) + "%");
function renderPattern(i, body, p) {
  body.classList.add("chart", "with-five", "pt");
  for (const [kind, name, draw] of [["evstudy", "重要日子之後", drawEvstudy], ["season", "月份規律", drawSeason]]) {
    const card = h("section", { class: "five plain", "aria-label": name }, h("div", { class: "loading" }, `計算${name}`));
    body.append(card);
    api(`/api/${kind}?s=${encodeURIComponent(p.sec)}`).then((d) => draw(card, d)).catch((e) => { card.innerHTML = `<div class="hint">${name}：${esc(e.message)}</div>`; });
  }
}
const ptJump = (d) => (d.jump ? h("p", { class: "five-note" }, `⚠ ${d.jump} 的價格一天變動超過 25%，可能是分割沒調整好，這張卡的數字先不要相信。`) : null);
function drawEvstudy(card, d) {
  const n = (d.ai && d.ai.notes) || {};
  const cell = (t, dir) => h("td", {}, t ? h("b", { class: dir && t.p < 0.01 ? (t.mean > t.base ? "up" : "down") : "" }, sg1(t.mean)) : "—", t ? h("small", {}, `${Math.round(t.up * 100)}% 次上漲`) : null);
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "重要日子之後，通常怎麼走"), h("span", { class: "grow" }), ...cardAsk("evstudy", d, card, drawEvstudy)),
    ptJump(d), h("p", { class: "five-note" }, d.summary), aiNote(n.summary),
    h("div", { class: "pt-sc" }, h("table", { class: "five-tb pt-tb" },
      h("thead", {}, h("tr", {}, h("th", {}, "日子"), ...d.windows.map(([, t]) => h("th", {}, t)))),
      h("tbody", {}, ...d.rows.map((r) => h("tr", {}, h("td", {}, h("b", {}, r.name), h("small", {}, `${r.n} 次`)), ...d.windows.map(([q]) => cell(r.w[q], true)))),
        h("tr", { class: "on" }, h("td", {}, h("b", {}, "平常"), h("small", {}, "所有日子")), ...d.windows.map(([q]) => cell({ ...d.base[q], p: 1 })))))),
    h("div", { class: "five-list" }, ...d.rows.map((r) => cardRow({ name: r.name, label: r.n < 10 ? "次數太少" : r.diff ? "有差別" : "看不出差別", dir: r.diff ? 0 : null, text: r.text, value: "", what: r.what }))),
    aiNote(n.shake), aiNote(n.drop), n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, `${d.since} 到 ${d.as_of}，大字是平均漲跌。「隔天」以後都從當天收盤算起，也就是看到消息後才買的結果，沒扣手續費和稅。${d.asia ? "美國的消息在台灣收盤後才出來，所以「當天」是下一個交易日。" : ""}這張表一次比了 ${d.tests} 個數字，比越多越容易碰巧，所以機率低於 1% 才標成有差別。Fed 只算例行會議。不是買賣建議。`)].filter(Boolean));
}
function drawSeason(card, d) {
  const n = (d.ai && d.ai.notes) || {}, mx = Math.max(...d.rows.map((r) => Math.abs(r.mean)), 0.1);
  const tint = (v) => (v == null ? "" : `background:color-mix(in srgb, var(--${v >= 0 ? "up" : "down"}) ${Math.min(60, Math.round(Math.abs(v) * 5))}%, transparent)`);
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "哪個月份比較好？"), h("span", { class: "five-d" }, d.any_real ? "有月份不太一樣" : "看不出規律"), h("span", { class: "grow" }), ...cardAsk("season", d, card, drawSeason)),
    ptJump(d), h("p", { class: "five-note" }, d.summary), aiNote(n.summary),
    h("div", { class: "pt-bars", role: "img", "aria-label": "每個月的平均漲跌：" + d.rows.map((r) => `${r.m}月 ${sg1(r.mean)}`).join("、") },
      ...d.rows.map((r) => h("div", { class: "pt-b" + (r.real ? " on" : ""), title: `${r.m} 月：平均 ${sg1(r.mean)}，中間值 ${sg1(r.median)}，最差 ${sg1(r.worst)}（${r.worst_y}），最好 ${sg1(r.best)}（${r.best_y}）` },
        h("span", {}, sg1(r.mean)), h("i", {}, h("u", { class: r.mean >= 0 ? "up" : "down", style: `height:${(Math.abs(r.mean) / mx) * 50}%;${r.mean >= 0 ? "bottom" : "top"}:50%` })), h("b", {}, `${r.m}月`), h("small", {}, `${r.ups}/${r.n}`)))),
    h("p", { class: "muted" }, "柱子是平均漲跌，下面是「上漲的年數／總年數」。"), aiNote(n.luck),
    d.skip ? h("div", { class: "five-bt" }, h("h5", {}, "「五窮六絕」是真的嗎？"), h("p", {}, d.skip.text), aiNote(n.skip)) : null,
    h("details", { class: "jr-list" }, h("summary", {}, `看 ${d.years.length} 年的每一個月`), h("div", { class: "pt-sc" }, h("table", { class: "five-tb pt-grid" },
      h("thead", {}, h("tr", {}, h("th", {}, "年"), ...d.rows.map((r) => h("th", {}, r.m)))),
      h("tbody", {}, ...d.years.map((y, q) => h("tr", {}, h("td", {}, y), ...d.grid[q].map((v) => h("td", { style: tint(v) }, v == null ? "" : v.toFixed(1))))).reverse())))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, `${d.years[0]} 到 ${d.years[d.years.length - 1]} 年，配息已還原，還沒過完的月份不算。判斷方法：把每一年的 12 個月順序打亂 3,000 次，看靠運氣能做出多大的差距；真正的月份要比 95% 的亂排更極端，才算不太像碰巧。不是買賣建議。`)].filter(Boolean));
}

/* ---------- 時光機：回到過去某天，猜完再揭曉（未來的走勢由伺服器扣住，按下才拿得到） */
const tmScore = () => { try { const v = JSON.parse(localStorage.getItem("ft.tm") || "null"); if (v && v.n >= 0) return v; } catch (e) {} return { n: 0, hit: 0, up: 0 }; };
async function renderTime(i, body, p) {
  body.classList.add("chart", "with-five", "tmach");
  const st = S.panes[i], hz = p.tmH || 60, sp = p.tmX || 8;
  const date = h("input", { type: "date", value: p.tmD || "", "aria-label": "回到哪一天" });
  const go = (d) => setPane(i, { tmD: d, tmDone: null });
  date.addEventListener("change", () => date.value && go(date.value));
  const score = h("span", { class: "legend tm-score" });
  const paintScore = () => {
    const v = tmScore();
    score.textContent = v.n ? `猜了 ${v.n} 次，對 ${v.hit} 次；每次都猜漲會對 ${v.up} 次${v.n < 20 ? "（滿 20 次再看比較準）" : ""}` : "";
  };
  paintScore();
  const bar = h("div", { class: "ranges" }, date, h("button", { onclick: () => go("") }, "🎲 換一天"),
    ...[20, 60, 120].map((n) => h("button", { class: n === hz ? "on" : "", title: `猜之後 ${n} 個交易日`, onclick: () => { if (S.panes[i].tmDone) return setPane(i, { tmH: n }); S.panes[i].tmH = n; renderPane(i); } }, `${n} 天後`)),
    h("span", { class: "grow" }), score, h("button", { title: "成績歸零", onclick: () => { try { localStorage.removeItem("ft.tm"); } catch (e) {} paintScore(); } }, "歸零"));
  const box = h("div", { class: "chart-box kc-box" }, h("div", { class: "loading" }, "回到過去…"));
  const panel = h("section", { class: "five plain", "aria-label": "時光機" });
  body.append(bar, box, panel);
  let d;
  try { d = await api(`/api/time/before?s=${encodeURIComponent(p.sec)}&d=${p.tmD || ""}`); } catch (e) { if (box.isConnected) box.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (!box.isConnected) return;
  S.panes[i].tmD = d.date; date.value = d.date; date.min = d.first; date.max = d.last;
  const N = d.horizons.includes(hz) ? hz : d.horizons[d.horizons.length - 1];
  box.innerHTML = "";
  const kc = kcCreate(i, box, d.bars, { sec: p.sec, interval: "1d", intraday: false, noDraw: true });
  kcExtend(kc, Infinity, -Infinity, N);
  const facts = Object.entries(d.chg).filter(([, v]) => v != null);
  const newsBox = h("div", { class: "tm-news" }, h("p", { class: "muted" }, "找當時的新聞…"));
  const guess = h("div", { class: "tm-guess" });
  const out = h("div");
  panel.append(h("div", { class: "five-hd" }, h("h4", {}, `現在是 ${d.date}`), h("b", { class: "beta-v" }, nf(d.price, pxd(d.price))), h("span", { class: "muted" }, "你只看得到這天以前的事")),
    h("p", { class: "tm-facts" }, ...facts.map(([k, v]) => h("span", {}, `近 ${k} `, h("b", { class: cls(v) }, pct(v, 1)))), h("span", {}, `離一年高點 ${pct(d.from_high, 1)}`), h("span", {}, `離一年低點 ${pct(d.from_low, 1)}`)),
    guess, out,
    h("div", { class: "tm-cols" }, h("div", { class: "five-bt" }, h("h5", {}, `當時的五指標：${d.summary.text}`), h("div", { class: "five-list" }, ...d.items.map((it) => h("p", { class: "tm-it" }, h("b", {}, it.name), h("span", { class: "five-d " + fiveCls(it.dir) }, it.label), h("span", {}, it.text))))),
    h("div", {}, h("div", { class: "five-bt" }, h("h5", {}, "那一週的新聞"), newsBox),
      d.events.length ? h("div", { class: "five-bt" }, h("h5", {}, "前兩個月的市場大事"), ...d.events.map((e) => h("p", {}, h("span", { class: "muted" }, e.date + "　"), e.title))) : "")),
    h("p", { class: "five-ft" }, "價格是當時的實際價格。新聞和大事都只取這天以前的，但新聞搜尋不一定完整。這是練習，不是買賣建議。"));
  const news = () => api(`/api/time/news?s=${encodeURIComponent(p.sec)}&d=${d.date}`).then((ns) => newsBox.replaceChildren(...(ns.length ? ns.map((x) => h("p", {}, h("span", { class: "muted" }, x.date + "　"),
    /^https?:/.test(x.link || "") ? h("a", { href: x.link, target: "_blank", rel: "noopener noreferrer" }, x.title) : x.title)) : [h("p", { class: "muted" }, "找不到當時的新聞。")])))
    .catch((e) => newsBox.replaceChildren(h("p", { class: "muted" }, `這次沒抓到新聞，可能是暫時連不上。（${e.message}）`),
      h("button", { class: "btn ghost", type: "button", onclick: () => { newsBox.replaceChildren(h("p", { class: "muted" }, "再找一次…")); news(); } }, "再試一次")));
  news();

  const result = (r) => {
    const card = h("div", { class: "tm-res" });
    const draw = (c, a) => {
      const m = (a.ai && a.ai.notes) || {};
      c.replaceChildren(...[
        h("div", { class: "five-hd" }, h("h4", {}, `${a.h} 個交易日後：`), h("b", { class: "beta-v " + cls(a.move) }, pct(a.move, 1)), h("span", { class: "muted" }, `${a.end}　${nf(a.end_price, pxd(a.end_price))}`), h("span", { class: "grow" }), ...cardAsk("time", a, c, draw)),
        h("p", {}, `中間最高 ${pct(a.high, 1)}，最低 ${pct(a.low, 1)}。這檔平常任選一天，${a.h} 天後上漲的比例是 ${Math.round(a.up_rate * 100)}%。`),
        aiNote(m.summary),
        h("h5", {}, "如果隔天開盤買了，怎麼賣差多少？"),
        h("div", { class: "ranges tm-stops" }, h("span", { class: "legend" }, "停損設"), ...[5, 8, 10, 15].map((x) => h("button", { class: x === a.pct ? "on" : "", onclick: async () => { S.panes[i].tmX = x; try { draw(c, await load(x)); } catch (e) { flash(e.message); } } }, x + "%"))),
        h("div", { class: "hold-scroll" }, h("table", { class: "five-tb tm-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "做法"), h("th", {}, "這次"), h("th", {}, "中間最慘"), h("th", {}, "賣出日"), h("th", { title: `把過去 ${a.n_days} 天都當作買進日` }, "所有日子平均"), h("th", { title: "運氣最差的 5% 時候" }, "運氣最差時"))),
          h("tbody", {}, ...a.rules.map((x) => h("tr", {}, h("td", {}, h("b", {}, x.name)), h("td", { class: cls(x.ret) }, pct(x.ret, 1)), h("td", {}, pct(x.worst, 1)), h("td", { class: "muted" }, x.early ? x.exit : "抱到最後"), h("td", { class: cls(x.all_mean) }, pct(x.all_mean, 1)), h("td", {}, pct(x.all_p5, 1))))))),
        aiNote(m.rules), h("p", { class: "five-vd" }, a.lesson), aiNote(m.all), m.remind ? aiNote("這次記住：" + m.remind) : null, aiFoot(a.ai),
        h("p", { class: "five-ft" }, "收盤價碰到條件，隔天開盤賣出；不含手續費和稅。固定停損＝比買進價跌這麼多就賣；移動停損＝從買進後的最高收盤價跌這麼多就賣。「這次」只是一個例子，要看「所有日子平均」。")].filter(Boolean));
    };
    draw(card, r);
    out.replaceChildren(card);
  };
  const load = (x) => api(`/api/time?${new URLSearchParams({ s: d.symbol, n: `${d.date},${N},${x}` })}`);
  const mark = () => kc.kc.createOverlay({ name: "verticalStraightLine", lock: true, groupId: "tm", points: [{ timestamp: kcTs(d.date), value: d.price }] });
  const reveal = async (g, fast) => {
    guess.replaceChildren(h("p", { class: "muted" }, "揭曉中…"));
    let r;
    try { r = await load(sp); } catch (e) { ask(); return flash(e.message); }
    if (!box.isConnected) return;
    const up = r.move > 0;
    if (g && !fast) { const v = tmScore(); v.n++; v.hit += (g === "up") === up ? 1 : 0; v.up += up ? 1 : 0; try { localStorage.setItem("ft.tm", JSON.stringify(v)); } catch (e) {} }
    S.panes[i].tmDone = { d: d.date, g };
    mark();
    const add = () => { kc.push(r.bars[k++]); kc.extra.right = Math.max(0, N - k); };
    let k = 0;
    const done = () => {
      if (S.paneTimers && S.paneTimers[i]) { clearInterval(S.paneTimers[i]); S.paneTimers[i] = null; }
      while (k < r.bars.length) add();
      kc.fit(); paintScore();
      guess.replaceChildren(h("p", { class: "five-vd" }, !g ? "這次沒有猜。" : (g === "up") === up ? "猜對了！" : "這次沒猜對。", h("span", { class: "muted" }, g ? `　你猜${g === "up" ? "漲" : "跌"}，結果${up ? "漲" : "跌"}。` : "")), h("button", { class: "btn", onclick: () => go("") }, "再來一天"));
      result(r);
    };
    if (fast || matchMedia("(prefers-reduced-motion: reduce)").matches) return done();
    guess.replaceChildren(h("p", { class: "muted" }, "時間往前走…"), h("button", { class: "btn ghost", onclick: done }, "直接看結果"));
    bar.scrollIntoView({ block: "start" });   // 猜的按鈕在圖下面，捲回去才看得到走勢
    S.paneTimers = S.paneTimers || {};
    S.paneTimers[i] = setInterval(() => { if (k < r.bars.length) { add(); kc.fit(); } else done(); }, Math.max(35, 5000 / N));
  };
  const ask = () => guess.replaceChildren(h("p", {}, h("b", {}, `你覺得 ${N} 個交易日後會漲還是跌？`)), h("button", { class: "btn", onclick: () => reveal("up") }, "會漲"), h("button", { class: "btn", onclick: () => reveal("down") }, "會跌"), h("button", { class: "btn ghost", onclick: () => reveal(null) }, "看不出來，直接揭曉"));
  if (p.tmDone && p.tmDone.d === d.date) reveal(p.tmDone.g, true); else ask();
}

/* ---------- 產業分布：圓餅圖（市值占比）＋各產業成分股 */
function donutSvg(items, size = 220, sel = "") {
  const r = size / 2, r0 = r * 0.58, tot = items.reduce((a, x) => a + x.weight, 0) || 1;
  let a0 = -Math.PI / 2;
  const P = (a, rr) => `${(r + rr * Math.cos(a)).toFixed(2)},${(r + rr * Math.sin(a)).toFixed(2)}`;
  const segs = items.map((x) => {
    const a1 = a0 + (x.weight / tot) * Math.PI * 2, big = a1 - a0 > Math.PI ? 1 : 0, off = x.name === sel ? 6 : 0;
    const mid = (a0 + a1) / 2, dx = off * Math.cos(mid), dy = off * Math.sin(mid);
    const d = a1 - a0 >= Math.PI * 2 - 1e-6
      ? `M${P(0, r - 2)}A${r - 2},${r - 2} 0 1 1 ${P(Math.PI, r - 2)}A${r - 2},${r - 2} 0 1 1 ${P(0, r - 2)}Z`
      : `M${P(a0, r - 8)}A${r - 8},${r - 8} 0 ${big} 1 ${P(a1, r - 8)}L${P(a1, r0)}A${r0},${r0} 0 ${big} 0 ${P(a0, r0)}Z`;
    a0 = a1;
    return `<path d="${d}" fill="${x.color}" transform="translate(${dx.toFixed(1)},${dy.toFixed(1)})" data-n="${esc(x.name)}" style="cursor:pointer;opacity:${sel && x.name !== sel ? 0.45 : 1}"><title>${esc(x.name)} ${x.weight.toFixed(1)}%</title></path>`;
  });
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">${segs.join("")}</svg>`;
}
const capFmt = (v, mkt) => (v == null ? "—" : mkt === "tw" ? (v >= 1e12 ? nf(v / 1e12, 2) + " 兆" : nf(v / 1e8, 0) + " 億") : (v >= 1e12 ? nf(v / 1e12, 2) + " 兆" : nf(v / 1e9, 1) + " B"));

async function renderSector(i, body, p) {
  const mkt = p.secMkt || "us";
  body.classList.add("mc-body");
  body.innerHTML = "";
  const bar = h("div", { class: "ranges" },
    ...[["us", "🇺🇸 美股"], ["tw", "🇹🇼 台股"]].map(([k, l]) => h("button", { class: mkt === k ? "on" : "", onclick: () => setPane(i, { secMkt: k, secSel: "", secView: k === "us" && p.secView === "flow" ? "rot" : p.secView || "" }) }, l)),
    h("span", { class: "sec-view" }, ...[["", "市值占比"], ["rot", "輪動圖"], ...(mkt === "tw" ? [["flow", "法人買賣"]] : [])].map(([k, l]) => h("button", { class: (p.secView || "") === k ? "on" : "", onclick: () => setPane(i, { secView: k }) }, l))),
    h("span", { class: "legend sec-src" }), h("span", { class: "grow" }),
    h("button", { onclick: () => setPane(i, { fn: mkt === "tw" ? "TW" : "MAG7" }) }, mkt === "tw" ? "台股焦點 ▸" : "美股科技 ▸"),
    h("button", { onclick: () => { setFocus(i); askSend(`根據目前${mkt === "tw" ? "台股" : "美股"}各產業的市值占比與今日漲跌，說明市場結構（哪些產業權重最大、集中度如何）、今天資金流向哪些產業，以及對投資組合配置的意涵。`); } }, "問 AI 產業 ▸"));
  const holder = h("div", {}, h("div", { class: "loading" }, `計算${mkt === "tw" ? "台股" : "美股"}各產業${p.secView === "rot" ? "輪動" : "市值"}`));
  body.append(bar, holder);
  if (p.secView === "flow" && mkt === "tw") {
    $(".pane-sec", paneEl(i)).textContent = "法人買賣輪動";
    try { const r = await api("/api/flow"); if (holder.isConnected) { const c = h("section", { class: "five plain rot" }); holder.replaceChildren(c); drawFlow(c, r); } }
    catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
    return;
  }
  if (p.secView === "rot") {
    $(".pane-sec", paneEl(i)).textContent = "產業輪動";
    try { const r = await api(`/api/rotation?s=${mkt}`); if (holder.isConnected) { const c = h("section", { class: "five plain rot" }); holder.replaceChildren(c); drawRot(c, r); } }
    catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
    return;
  }
  let d;
  try { d = await api(`/api/sectors?market=${mkt}&top=40`); } catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "SECTOR" || (S.panes[i].secMkt || "us") !== mkt) return;
  holder.innerHTML = "";
  $(".sec-src", body).textContent = `資料：${d.source}`;
  // pie: top 11 + 其他
  const main = d.sectors.slice(0, 11), rest = d.sectors.slice(11);
  const pie = main.map((x) => ({ name: x.name, weight: x.weight, color: x.color }));
  if (rest.length) pie.push({ name: `其他 ${rest.length} 類`, weight: rest.reduce((a, x) => a + x.weight, 0), color: "#5b636b" });
  const sel = p.secSel || "";
  const pieBox = h("div", { class: "sec-pie" });
  pieBox.innerHTML = donutSvg(pie, 230, sel);
  pieBox.append(h("div", { class: "sec-center" }, h("small", { class: "muted" }, mkt === "tw" ? "台股總市值" : "美股總市值"),
      h("b", {}, `${nf(d.total_display, 1)} ${d.unit}`), h("small", { class: "muted" }, `${nf(d.count, 0)} 檔`)));
  pieBox.addEventListener("click", (e) => { const n = e.target.closest("path") && e.target.closest("path").dataset.n; if (n && !n.startsWith("其他 ")) setPane(i, { secSel: sel === n ? "" : n }); });
  const t = h("table", { class: "grid mc-tbl sec-tbl" });
  t.innerHTML = `<thead><tr><th>產業</th><th>占比</th><th></th><th>今日</th><th>檔數</th><th style="text-align:left">最大成分股</th></tr></thead>`;
  const tb = h("tbody");
  const maxW = Math.max(...d.sectors.map((x) => x.weight), 1);
  for (const s of d.sectors) {
    tb.append(h("tr", { class: "click" + (sel === s.name ? " hl" : ""), onclick: () => setPane(i, { secSel: sel === s.name ? "" : s.name }) },
      h("td", { class: "nm" }, h("span", { class: "sec-dot", style: `background:${s.color}` }), s.name),
      h("td", {}, h("b", {}, nf(s.weight, 1) + "%")),
      h("td", { style: "width:120px" }, h("div", { class: "sec-bar", style: `width:${(s.weight / maxW * 100).toFixed(1)}%;background:${s.color}` })),
      h("td", { class: cls(s.pct) }, s.pct == null ? "—" : pct(s.pct)), h("td", { class: "muted" }, nf(s.count, 0)),
      h("td", { style: "text-align:left", class: "muted" }, s.stocks.slice(0, 3).map((x) => x.name).join("、"))));
  }
  t.append(tb);
  holder.append(h("div", { class: "sec-top" }, pieBox, h("div", { class: "sec-list" }, t)));
  const cur = d.sectors.find((x) => x.name === sel) || d.sectors[0];
  if (!cur) return;
  const det = h("section", { class: "sec-detail" });
  det.append(h("h5", {}, h("span", { class: "sec-dot", style: `background:${cur.color}` }), `${cur.name}　占市場 ${nf(cur.weight, 1)}%・${cur.count} 檔・今日 `,
    h("span", { class: cls(cur.pct) }, cur.pct == null ? "—" : pct(cur.pct)),
    h("span", { class: "muted" }, sel ? "　（點同一列取消）" : "　（點上面的產業切換）")));
  if (cur.industries && cur.industries.length) det.append(h("div", { class: "sec-inds" }, ...cur.industries.map((x) => h("span", { class: "chip" }, `${x.name} ${nf(x.weight, 0)}%`))));
  const st = h("table", { class: "grid mc-tbl" });
  st.innerHTML = `<thead><tr><th>代號</th><th style="text-align:left">名稱</th><th>價格</th><th>漲跌幅</th><th>市值</th><th>產業內占比</th><th>市場占比</th>${mkt === "us" ? '<th style="text-align:left">細產業</th>' : '<th style="text-align:left">市場</th>'}</tr></thead>`;
  const sb = h("tbody");
  for (const x of cur.stocks) {
    sb.append(h("tr", { class: x.symbol ? "click" : "", title: x.symbol ? "點一下看這檔" : "", onclick: () => x.symbol && quickOpen(x.symbol) },
      h("td", { class: "sym" }, x.symbol ? x.symbol.replace(/\.TWO?$/, "") : "—"), h("td", { style: "text-align:left" }, x.name || ""),
      h("td", {}, x.price == null ? "—" : nf(x.price, pxd(x.price))), h("td", { class: cls(x.pct) }, x.pct == null ? "—" : pct(x.pct)),
      h("td", {}, capFmt(x.cap, mkt)), h("td", {}, nf(x.weight_group, 1) + "%"), h("td", { class: "muted" }, nf(x.weight_market, 2) + "%"),
      h("td", { style: "text-align:left", class: "muted" }, x.industry || "")));
  }
  st.append(sb);
  det.append(st);
  holder.append(det);
}

/* ---------- 台灣總經：國發會景氣燈號、主計總處 GDP／CPI／失業率、央行利率與貨幣供給 */
const twmFmt = (v, r) => (v == null ? "—" : r.id === "DISCOUNT" ? nf(v, 3) : r.id === "SIGNAL" ? nf(v, 0) : nf(v, 2)) + (r.unit === "%" ? "%" : "");
const lightChip = (l) => (l ? h("span", { class: "tw-light", style: `--lc:${l.color}` }, l.name) : "");

async function renderTWMacro(i, body, p) {
  body.classList.add("mc-body");
  const chartBox = h("div", { class: "mc-chart hidden" });
  const holder = h("div", {}, h("div", { class: "loading" }, "讀取台灣總經（國發會、主計總處、中央銀行）"));
  body.append(h("div", { class: "ranges" },
    h("span", { class: "legend", style: "margin-left:0" }, "資料：國發會、主計總處、中央銀行。年增率由原始指數計算；點一列看長期走勢（可疊加權指數）"),
    h("span", { class: "grow" }), h("button", { onclick: () => setPane(i, { fn: "MACRO" }) }, "美國總經 ▸"),
    h("button", { onclick: () => { setFocus(i); askSend("根據目前的台灣總經數據（景氣對策信號與領先指標、經濟成長率、CPI 與核心 CPI、失業率、央行重貼現率、M1B／M2 年增率與資金動能），整理台灣現在的景氣位置、央行可能的方向，以及對台股的意涵。"); } }, "問 AI 台灣總經 ▸")),
    chartBox, holder);
  let d;
  try { d = await api("/api/twmacro"); } catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "TWMACRO") return;
  holder.innerHTML = "";
  const by = Object.fromEntries(d.rows.map((r) => [r.id, r]));
  // headline cards: 燈號, 經濟成長率, CPI, 重貼現率, M1B−M2
  holder.append(econCard("tw"));
  const sig = by.SIGNAL, cards = h("div", { class: "tw-cards" });
  const card = (label, val, sub, extra) => h("div", { class: "tw-card" }, h("small", { class: "muted" }, label), h("b", {}, val), extra || "", h("small", { class: "muted" }, sub || ""));
  if (sig && sig.value != null) cards.append(card("景氣對策信號", `${nf(sig.value, 0)} 分`, `${sig.date}${sig.prev_light ? `｜前月 ${sig.prev_light.name}` : ""}`, lightChip(sig.light)));
  for (const id of ["GDP", "CPI", "UNEMP", "DISCOUNT"]) { const r = by[id]; if (r && r.value != null) cards.append(card(r.name, twmFmt(r.value, r), id === "DISCOUNT" ? `${r.changed} 起` : r.date)); }
  if (by.M1B && by.M2 && by.M1B.value != null && by.M2.value != null) {
    const gap = by.M1B.value - by.M2.value;
    cards.append(card("M1B − M2", (gap > 0 ? "+" : "") + nf(gap, 2) + " 百分點", gap > 0 ? "黃金交叉：活錢多於定存，資金動能偏多" : "死亡交叉：資金偏向定存，動能轉弱"));
  }
  holder.append(cards);
  const bad = d.rows.filter((r) => r.error);
  if (bad.length) holder.append(h("div", { class: "errbox" }, `${bad.length} 項抓不到：${bad.map((r) => r.name).join("、")}（${bad[0].error}）　診斷：/api/twmacro/diag`));
  for (const g of d.groups) {
    const rows = d.rows.filter((r) => r.group === g && !r.error);
    if (!rows.length) continue;
    const t = h("table", { class: "grid mc-tbl" });
    t.innerHTML = `<thead><tr><th>${esc(g)}</th><th>最新</th><th>期間</th><th>前期</th><th>變動</th><th>一年前</th><th>近 3 年</th></tr></thead>`;
    const tb = h("tbody");
    for (const r of rows) {
      tb.append(h("tr", { class: "click" + (p.twmId === r.id ? " hl" : ""), title: r.note, onclick: () => setPane(i, { twmId: p.twmId === r.id ? "" : r.id }) },
        h("td", { class: "nm" }, r.name, r.light ? lightChip(r.light) : ""), h("td", {}, h("b", {}, twmFmt(r.value, r))),
        h("td", { class: "muted" }, r.id === "DISCOUNT" ? `${r.changed} 起` : r.date),
        h("td", {}, twmFmt(r.prev, r)), h("td", { class: cls(r.chg) }, r.chg == null ? "—" : (r.chg > 0 ? "+" : "") + nf(r.chg, r.id === "DISCOUNT" ? 3 : 2)),
        h("td", {}, twmFmt(r.y1, r)), h("td", { html: sparkSvg(r.spark) })));
    }
    t.append(tb);
    holder.append(t);
  }
  holder.append(h("div", { class: "legend tw-bands" }, "燈號：", ...d.lights.slice().reverse().map((l) => lightChip({ name: `${l.name} ${l.from || 9}+`, color: l.color }))));
  if (p.twmId) twMacroChart(i, chartBox, p.twmId, p);
}

async function twMacroChart(i, box, id, p) {
  box.classList.remove("hidden");
  const yrs = p.twmYears || 10;
  const twiiOn = p.twmTwii === undefined || p.twmTwii === null ? ["SIGNAL", "LEADING", "M1B", "M2", "GDP"].includes(id) : !!p.twmTwii;
  const bar = h("div", { class: "ranges" });
  const area = h("div", { class: "mc-area" });
  box.append(bar, area);
  let d;
  try { d = await api(`/api/twmacro/series?id=${encodeURIComponent(id)}&years=${yrs}`); } catch (e) { area.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  bar.append(h("b", { style: "color:var(--amber)" }, d.name), h("span", { class: "muted" }, d.note ? `　${d.note}` : ""),
    h("span", { class: "grow" }), ...[[2, "2 年"], [5, "5 年"], [10, "10 年"], [20, "20 年"], [300, "全部"]].map(([y, l]) =>
      h("button", { class: yrs === y ? "on" : "", onclick: () => setPane(i, { twmYears: y }) }, l)),
    h("button", { class: twiiOn ? "on" : "", title: "在左軸疊上加權指數對照", onclick: () => setPane(i, { twmTwii: !twiiOn }) }, "疊加權指數"),
    h("button", { onclick: () => setPane(i, { twmId: "" }) }, "✕"));
  if (!d.points.length) { area.innerHTML = `<div class="empty">沒有資料</div>`; return; }
  requestAnimationFrame(async () => {
    const chart = LightweightCharts.createChart(area, { ...chartTheme(), autoSize: true });
    const fmt = { type: "price", precision: id === "DISCOUNT" || id === "OVERNIGHT" ? 3 : 2, minMove: 0.001 };
    let s;
    if (id === "SIGNAL") {
      s = chart.addHistogramSeries({ priceFormat: { type: "price", precision: 0, minMove: 1 }, base: 9 });
      s.setData(d.points.map((x) => ({ time: x.time, value: x.value, color: x.color || cssVar("--amber") })));
      for (const [v, c] of [[38, "#ff4d4f"], [32, "#ff9f40"], [23, "#3ad67a"], [17, "#d6c43a"]]) s.createPriceLine({ price: v - 0.5, color: c, lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    } else {
      s = chart.addLineSeries({ color: cssVar("--amber"), lineWidth: 2, lineType: d.step ? 1 : 0, priceFormat: fmt });
      s.setData(d.points.map((x) => ({ time: x.time, value: x.value })));
      if (d.unit === "%" && !["DISCOUNT", "OVERNIGHT", "UNEMP"].includes(id)) s.createPriceLine({ price: 0, color: "#5b636b", lineWidth: 1, lineStyle: 2, axisLabelVisible: false });
    }
    if (twiiOn) {
      try {
        const rng = yrs <= 2 ? "2y" : yrs <= 5 ? "5y" : yrs <= 10 ? "10y" : "max";
        const tw = await api(`/api/history?s=%5ETWII&range=${rng}`);
        chart.applyOptions({ leftPriceScale: { visible: true, borderColor: "#2a2f35" } });
        const l = chart.addLineSeries({ color: "#4ba3ff", lineWidth: 1, priceScaleId: "left", priceLineVisible: false, title: "加權指數" });
        const t0 = d.points[0].time;
        l.setData(tw.filter((x) => x.time >= t0).map((x) => ({ time: x.time, value: x.close })));
      } catch (e) {}
    }
    chart.timeScale().fitContent();
    S.charts.set(i, { chart, fit: () => chart.timeScale().fitContent() });
  });
}

/* ---------- 台幣匯率：1 外幣 = ? 台幣（漲＝外幣升值／台幣貶值） */
const fxFmt = (v) => (v == null ? "—" : v >= 100 ? nf(v, 2) : v >= 10 ? nf(v, 3) : v >= 1 ? nf(v, 4) : nf(v, 5));
const pctCell = (v) => h("td", { class: cls(v) }, v == null ? "—" : (v > 0 ? "+" : "") + nf(v, 2) + "%");

async function renderTWFX(i, body, p) {
  body.classList.add("mc-body");
  const chartBox = h("div", { class: "mc-chart hidden" });
  const holder = h("div", {}, h("div", { class: "loading" }, "讀取匯率"));
  const conv = h("div", { class: "fx-conv" });
  body.append(h("div", { class: "ranges" },
    h("span", { class: "legend", style: "margin-left:0" }, "1 外幣 = 台幣（日圓／韓元等以 100、1000 為單位）。紅＝外幣升值、台幣貶值；點一列看走勢"),
    h("span", { class: "grow" }),
    h("button", { onclick: () => { setFocus(i); askSend("根據目前新台幣對美元、日圓、人民幣、歐元等主要貨幣的匯率與近一年走勢，整理台幣強弱、可能原因，以及對台股與出口產業的意涵。"); } }, "問 AI 匯率 ▸")),
    conv, chartBox, holder);
  let d;
  try { d = await api("/api/twfx"); } catch (e) { holder.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "TWFX") return;
  holder.innerHTML = "";
  const rows = d.rows;
  const bot = (d.bot && d.bot.rates) || {};
  // selection by code or Chinese name ("匯率 日圓")
  const q = (p.fxSel || "").trim();
  const sel = q && (rows.find((r) => r.code === q.toUpperCase()) || rows.find((r) => r.name === q || r.name.includes(q) || q.includes(r.name)));
  // quick converter
  const ok = rows.filter((r) => r.twd);
  const amt = h("input", { class: "fx-amt", value: "1000", inputmode: "decimal" });
  const pick = h("select", {}, ...ok.map((r) => h("option", { value: r.code, ...(r.code === (sel ? sel.code : "USD") ? { selected: "" } : {}) }, `${r.flag} ${r.code} ${r.name}`)));
  const dir = h("select", {}, h("option", { value: "to" }, "外幣 → 台幣"), h("option", { value: "from" }, "台幣 → 外幣"));
  const out = h("b", { class: "fx-out" });
  const calc = () => {
    const r = ok.find((x) => x.code === pick.value); const a = parseFloat(amt.value.replace(/,/g, ""));
    if (!r || isNaN(a)) { out.textContent = "—"; return; }
    const b = bot[r.code];
    const mid = dir.value === "to" ? `${nf(a * r.twd, 2)} 台幣` : `${fxFmt(a / r.twd)} ${r.code}`;
    const bank = b && (dir.value === "to" ? (b.spot_buy || b.cash_buy) && `台銀買入 ${nf(a * (b.spot_buy || b.cash_buy), 2)} 台幣`
                                             : (b.cash_sell || b.spot_sell) && `台銀現金賣出 ${fxFmt(a / (b.cash_sell || b.spot_sell))} ${r.code}`);
    out.textContent = `＝ ${mid}（中價）${bank ? "　" + bank : ""}`;
  };
  [amt, pick, dir].forEach((x) => x.addEventListener("input", calc));
  conv.append(h("span", { class: "muted" }, "換算"), amt, pick, dir, out);
  calc();
  const bad = rows.filter((r) => r.error);
  if (bad.length) holder.append(h("div", { class: "errbox" }, `${bad.length} 個幣別抓不到：${bad.map((r) => r.code).join("、")}（${bad[0].error}）`));
  for (const g of d.regions) {
    const rs = rows.filter((r) => r.region === g && r.twd);
    if (!rs.length) continue;
    const t = h("table", { class: "grid mc-tbl fx-tbl" });
    t.innerHTML = `<thead><tr><th>${esc(g)}</th><th>台幣</th><th>1 台幣＝</th><th>日</th><th>1 月</th><th>3 月</th><th>1 年</th><th title="台灣銀行牌告：現金賣出／即期賣出（你買外幣的價格）">台銀賣出</th><th>近 1 年</th></tr></thead>`;
    const tb = h("tbody");
    for (const r of rs) {
      const u = r.unit || 1, b = bot[r.code];
      tb.append(h("tr", { class: "click" + (sel && sel.code === r.code ? " hl" : ""), title: `52 週 ${fxFmt(r.lo52 * u)}–${fxFmt(r.hi52 * u)}（${r.date}）`,
        onclick: () => setPane(i, { fxSel: sel && sel.code === r.code ? "" : r.code }) },
        h("td", { class: "nm" }, `${r.flag} ${r.name}`, h("small", { class: "muted" }, ` ${r.code}${u > 1 ? "×" + u : ""}`)),
        h("td", {}, h("b", {}, fxFmt(r.twd * u))), h("td", { class: "muted" }, fxFmt(r.per_twd)),
        pctCell(r.d1), pctCell(r.m1), pctCell(r.m3), pctCell(r.y1),
        h("td", { class: "muted" }, b ? `${b.cash_sell ? fxFmt(b.cash_sell * u) : "—"}／${b.spot_sell ? fxFmt(b.spot_sell * u) : "—"}` : ""),
        h("td", { html: sparkSvg(r.spark) })));
    }
    t.append(tb);
    holder.append(t);
  }
  holder.append(h("div", { class: "muted fx-src" }, `資料：Yahoo Finance 交叉匯率（中價，台幣＝USD/TWD ÷ USD/外幣）；${esc((d.bot && d.bot.source) || "台灣銀行牌告")}${d.bot && d.bot.error ? "（目前抓不到：" + esc(d.bot.error) + "）" : ""}。實際換匯以銀行為準。`));
  if (sel) fxChart(i, chartBox, sel.code, p);
}

async function fxChart(i, box, code, p) {
  box.classList.remove("hidden");
  const rng = p.fxRange || "1y";
  const evOn = p.fxEv !== false, fcOn = !!p.fxFc, hz = p.fxH || 60;
  const bar = h("div", { class: "ranges" });
  const legend = h("div", { class: "legend fx-legend" });
  const area = h("div", { class: "mc-area chart-box" });
  box.append(bar, legend, area);
  let d;
  try { d = await api(`/api/twfx/series?ccy=${code}&range=${rng}`); } catch (e) { area.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  const u = d.unit || 1;
  const first = d.points.length ? d.points[0].value : null, last = d.points.length ? d.points[d.points.length - 1].value : null;
  const chg = first && last ? (last / first - 1) * 100 : null;
  bar.append(h("b", { style: "color:var(--amber)" }, `${d.flag} ${u > 1 ? u + " " : ""}${d.name}（${code}）＝ ${fxFmt(last * u)} 台幣`),
    h("span", { class: cls(chg) }, chg == null ? "" : `　區間 ${chg > 0 ? "+" : ""}${nf(chg, 2)}%`),
    h("span", { class: "grow" }), ...[["1mo", "1 月"], ["3mo", "3 月"], ["6mo", "6 月"], ["1y", "1 年"], ["2y", "2 年"], ["5y", "5 年"], ["10y", "10 年"]].map(([k, l]) =>
      h("button", { class: rng === k ? "on" : "", onclick: () => setPane(i, { fxRange: k }) }, l)),
    h("button", { class: evOn ? "on mev-btn" : "mev-btn", title: "標出這個貨幣的異常波動日、Fed 與台灣央行利率決策、歷史大事", onclick: () => setPane(i, { fxEv: !evOn }) }, "📌 事件"),
    h("button", { class: fcOn ? "on" : "", title: "TimesFM 統計預測（只看過去匯率）", onclick: () => setPane(i, { fxFc: !fcOn }) }, "🔮 預測"),
    ...(fcOn ? [[20, "1 月"], [60, "3 月"], [120, "6 月"]].map(([n, l]) => h("button", { class: hz === n ? "on" : "", onclick: () => setPane(i, { fxH: n }) }, l)) : []));
  if (!d.points.length) { area.innerHTML = `<div class="empty">沒有資料</div>`; return; }
  requestAnimationFrame(async () => {
    const chart = LightweightCharts.createChart(area, { ...chartTheme(), autoSize: true });
    const prec = last * u >= 100 ? 2 : last * u >= 10 ? 3 : last * u >= 1 ? 4 : 5;
    const pf = { type: "price", precision: prec, minMove: 1 / 10 ** prec };
    const s = chart.addAreaSeries({ lineColor: cssVar("--amber"), topColor: "rgba(255,160,40,.25)", bottomColor: "rgba(255,160,40,0)", lineWidth: 2, priceFormat: pf });
    s.setData(d.points.map((x) => ({ time: x.time, value: x.value * u })));
    chart.timeScale().fitContent();
    S.charts.set(i, { chart, fit: () => chart.timeScale().fitContent() });
    const tasks = [];
    if (evOn) tasks.push(fxMarkers(i, chart, s, area, code, rng, d.points, legend));
    if (fcOn) tasks.push(fxForecast(chart, code, hz, u, pf, legend));
    await Promise.all(tasks);
  });
}

async function fxMarkers(i, chart, series, box, code, rng, pts, legend) {
  let evs;
  try { evs = await api(`/api/twfx/events?ccy=${code}&range=${rng}`); } catch (e) { return; }
  const times = pts.map((x) => x.time);
  const byTime = new Map();
  for (const e of evs) {
    const t = times.find((x) => x >= e.date);
    if (!t) continue;
    if (!byTime.has(t)) byTime.set(t, []);
    byTime.get(t).push(e);
  }
  const UP = cssVar("--up"), DN = cssVar("--down");
  const mk = [];
  for (const [t, es] of byTime) {
    const e = es.find((x) => x.kind === "fxmove") || es.find((x) => x.kind === "cbc") || es[0];
    const more = es.length > 1 ? ` +${es.length - 1}` : "";
    if (e.kind === "fxmove") mk.push({ time: t, position: e.dir > 0 ? "aboveBar" : "belowBar", color: e.dir > 0 ? UP : DN, shape: e.dir > 0 ? "arrowUp" : "arrowDown", text: clip(e.title, 9) + more });
    else if (e.kind === "cbc") mk.push({ time: t, position: "belowBar", color: "#3ad6d6", shape: "square", text: "央行" + more });
    else if (e.kind === "uscn") mk.push({ time: t, position: "aboveBar", color: "#7bd88f", shape: "circle", text: "中美" + more });
    else if (e.kind === "drill") mk.push({ time: t, position: "aboveBar", color: "#ff6b6b", shape: "square", text: "軍演" + more });
    else if (e.kind === "macro") mk.push({ time: t, position: "belowBar", color: "#ff9f43", shape: "square", text: (/CPI/.test(e.title) ? "CPI" : /非農/.test(e.title) ? "非農" : "PCE") + more });
    else if (e.kind === "fomc") mk.push({ time: t, position: "belowBar", color: "#b48cff", shape: "square", text: "Fed" + more });
    else mk.push({ time: t, position: "aboveBar", color: e.kind === "history" ? "#e6e6e6" : "#ffd166", shape: "circle", text: e.label ? clip(e.title.replace(/（.*?）/g, ""), 7) + more : "" });
  }
  mk.sort((a, b) => (a.time < b.time ? -1 : 1));
  // crowded stretches (e.g. 2025-04): keep one text label per ~15 trading days on each side of the line
  const lastAt = { aboveBar: -99, belowBar: -99 };
  for (const m of mk) {
    const k = times.indexOf(m.time);
    if (m.shape === "square") continue;  // Fed／央行 tags are short — always shown
    if (m.text && k - lastAt[m.position] < Math.max(8, Math.round(times.length / 40))) m.text = "";
    else if (m.text) lastAt[m.position] = k;
  }
  series.setMarkers(mk);
  const n = evs.filter((e) => e.kind === "fxmove").length;
  legend.prepend(h("span", { class: "muted" }, `📌 異常波動 ${n} 次・Fed／央行 ${evs.filter((e) => e.kind === "fomc" || e.kind === "cbc").length} 次　`));
  const tip = h("div", { class: "ev-tip hidden" });
  box.append(tip);
  chart.subscribeCrosshairMove((param) => {
    const es = param && param.time ? byTime.get(tStr(param.time)) : null;
    if (!es || !param.point) { tip.classList.add("hidden"); return; }
    tip.innerHTML = es.map((e) => `<div><b>${esc(e.date)} ${esc(e.title)}</b>${e.summary ? `<div class="muted">${esc(e.summary)}</div>` : ""}</div>`).join("")
      + (es.some((e) => e.kind !== "fxmove") ? `<div class="ev-hint">點一下看「大事」頁</div>` : "");
    tip.classList.remove("hidden");
    tip.style.left = Math.min(Math.max(8, param.point.x + 14), box.clientWidth - 300) + "px";
    tip.style.top = Math.max(8, param.point.y - 20) + "px";
  });
  chart.subscribeClick((param) => {
    const es = param && param.time ? (byTime.get(tStr(param.time)) || []).filter((e) => e.kind !== "fxmove") : [];
    if (!es.length) return;
    const el = paneEl(i);
    setPane(0, { fn: "EVENTS", evFocus: es[0].id });
  });
}

async function fxForecast(chart, code, hz, u, pf, legend) {
  const span = h("span", {}, "TimesFM 預測中…");
  legend.append(span);
  let d;
  try { d = await api(`/api/forecast?s=${encodeURIComponent("TWFX:" + code)}&h=${hz}`); }
  catch (e) { span.innerHTML = `<span class="down">預測失敗：${esc(e.message).slice(0, 80)}</span>`; return; }
  const k = (v) => v * u;
  const scaled = { ...d, last: k(d.last), forecast: d.forecast.map((x) => ({ ...x, median: k(x.median), p10: k(x.p10), p90: k(x.p90) })) };
  drawForecast(chart, scaled);
  const sm = d.summary;
  span.innerHTML = `🔮 ${esc(d.model)} ${d.horizon} 個交易日：中位數 <b class="${cls(sm.change_pct)}">${fxFmt(k(sm.median_end))}（${pct(sm.change_pct)}）</b>
    · 80% 區間 ${fxFmt(k(sm.p10_end))}–${fxFmt(k(sm.p90_end))} · 外幣升值機率 ${Math.round(sm.p_up * 100)}%`;
  span.title = "TimesFM 只根據過去匯率做統計預測，不含央行政策、資金流與新聞；色帶是 P10–P90（80%）區間。匯率接近隨機漫步，區間比中位數更有參考價值。";
}


/* ============================================================ 左導覽、單一頁面、AI 助理 */
const plain = (t) => String(t || "").replace(/^[^\p{L}\p{N}]+\s*/u, "");   // drop the leading emoji

function goBack() {
  const prev = S.hist.pop(); if (!prev) return;
  Object.assign(S.panes[0], prev);
  savePanes(); renderPane(0);
}

const NAV = [
  ["市場", [["HOME", "今天"], ["DIGEST", "每日摘要"], ["FOCUS", "今日焦點"], ["W", "自選清單"], ["TW", "台股"], ["MAG7", "美股科技"], ["WEI", "全球指數"], ["ETF", "台股 ETF"], ["ETFCMP", "ETF 比較"], ["FUND", "基金"], ["SECTOR", "產業分布"], ["ROT", "產業輪動"], ["FLOW", "法人輪動"], ["BREADTH", "市場健康度"], ["WEATHER", "市場天氣"], ["CHIPS", "籌碼溫度"]]],
  ["總經", [["TWMACRO", "台灣總經"], ["MACRO", "美國總經"], ["TWFX", "台幣匯率"], ["FX", "外匯"], ["RATES", "利率"], ["UST", "美債比較"], ["CMDTY", "商品"], ["CRYPTO", "加密貨幣"], ["WHALE", "巨鯨監控"], ["SPOT", "現貨流入流出"]]],
  ["事件", [["EVENTS", "重大事件"], ["CAL", "財報除息行事曆"], ["SC", "供應鏈"], ["WORLD", "世界事件"], ["ALERTS", "手機提醒"]]],
  ["我的", [["HOLD", "持股"], ["LEDGER", "AI 預測追蹤"], ["DCA", "定期定額"], ["COMPOUND", "複利預測"], ["POSSIZE", "部位大小"], ["DIVERSE", "真的有分散嗎？"]]],
  ["研究", [["TERMS", "名詞小字典"], ["TREND", "趨勢選股"], ["LAB", "策略研究"], ["WHEN", "買賣時機測試"], ["MOMO", "動能輪動測試"], ["CHAMP", "去年冠軍，今年呢？"], ["BETSIM", "下注模擬器"], ["CRASH", "大跌有多常見？"], ["EVOLVE", "策略進化"], ["TRACK", "策略追蹤"], ["DATA", "資料庫"]]],
];
const NAV_FN = { ETF: "ETFM", FUND: "FUNDS" };
const NAV_ICON = {
  市場: '<path d="M3 17l5-6 4 4 7-9"/><path d="M3 21h18"/>',
  總經: '<circle cx="12" cy="12" r="8"/><path d="M12 4v8l5 3"/>',
  事件: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  我的: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6"/>',
  研究: '<path d="M10 3v6L4 19a1.5 1.5 0 0 0 1.3 2h13.4a1.5 1.5 0 0 0 1.3-2L14 9V3"/><path d="M8 3h8"/>',
  AI: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  自選: '<path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9z"/>',
};
const svgIcon = (k) => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${NAV_ICON[k] || ""}</svg>`;

function navOpenState() {
  try { return JSON.parse(localStorage.getItem("ft.navOpen") || "null") || { 市場: true, 總經: true, AI: true, 自選: true }; } catch (e) { return { 市場: true }; }
}

function navGroup(key, label, kids) {
  const st = navOpenState();
  const d = h("details", { class: "nav-grp", open: !!st[key], "data-g": key },
    h("summary", { html: `${svgIcon(key)}<span>${esc(label)}</span>` }), kids);
  d.addEventListener("toggle", () => { const o = navOpenState(); o[key] = d.open; try { localStorage.setItem("ft.navOpen", JSON.stringify(o)); } catch (e) {} });
  return d;
}

// 帳號：一顆圓形圖示；登入＝藍色，未登入＝灰色，名稱放在提示文字
function paintNavUser(n = $("#navUser")) {
  if (!n) return;
  n.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="4"/><path d="M4.5 20.5a7.5 7.5 0 0 1 15 0z"/></svg>';
  n.classList.toggle("in", !!S.user);
  n.title = S.user ? `${S.user.username}：我的持股與定期定額` : "登入以使用持股、定期定額";
  n.setAttribute("aria-label", n.title);
}

function buildNav() {
  const nav = h("aside", { id: "nav" });
  // 帳號放在側欄頂端（側欄底部容易被視窗邊緣遮住，sidebars.md）
  const brand = h("div", { class: "nav-brand" }, h("span", { class: "logo" }, "FT"), h("span", {}, "金融終端"),
    h("button", { class: "nav-user", id: "navUser", type: "button", onclick: () => setPane(0, { fn: "HOLD" }) }));
  const form = $("#cmdform");
  $("#cmd").placeholder = matchMedia("(max-width: 820px), (pointer: coarse)").matches ? "搜尋股票、ETF、基金或指令" : "搜尋股票、頁面、指令";
  const scroll = h("div", { class: "nav-scroll" });
  for (const [g, items] of NAV) {
    const box = h("div", { class: "nav-items" });
    for (const [k, label] of items)
      box.append(h("button", { class: "nav-it", "data-fn": NAV_FN[k] || k, onclick: () => (k === "DCA" ? openSide("dca") : run(k)) }, label));
    scroll.append(navGroup(g, g, box));
  }
  scroll.append(navGroup("AI", "AI 引擎", h("div", { class: "nav-items", id: "navEngines" })));
  scroll.append(navGroup("自選", "自選股", h("div", { class: "nav-items nav-watch", id: "navWatch" }, h("div", { class: "nav-empty" }, "載入中…"))));
  const foot = h("div", { class: "nav-foot" },
    h("button", { class: "nav-it", onclick: () => run("HELP") }, "說明"),
    h("button", { class: "nav-it", onclick: () => openSide("settings") }, "設定"),
    h("button", { class: "nav-it kb-only", title: "不用滑鼠也能操作（按 ?）", onclick: () => kbHelp() }, "鍵盤操作"),
    h("div", { class: "nav-status", id: "navStatus" }));
  paintNavUser(brand.querySelector(".nav-user"));
  nav.append(brand, form, scroll, foot);
  $("#main").prepend(nav);
  $("#main").append(h("div", { class: "nav-scrim", onclick: () => document.body.classList.remove("nav-open") }));
  updateStatus();
}

function navActive() {
  const over = sideCovers(), p = over ? { fn: S.sideTab === "dca" ? "DCA" : "" } : S.panes[0] || {};
  const fn = PANE_FNS.includes(p.fn) || p.fn === "FUNDD" ? "" : p.fn === "SECTOR" && p.secView === "rot" ? "ROT" : p.fn === "SECTOR" && p.secView === "flow" ? "FLOW" : p.fn === "CRYPTO" && p.cxV ? { whale: "WHALE", spot: "SPOT" }[p.cxV] : p.fn;
  $$("#nav .nav-it[data-fn]").forEach((b) => b.classList.toggle("on", b.dataset.fn === fn));
  $$("#navWatch .nav-it").forEach((b) => b.classList.toggle("on", b.dataset.sym === p.sec && PANE_FNS.includes(p.fn)));
}

function renderNavEngines() {
  const box = $("#navEngines"); if (!box) return;
  box.innerHTML = "";
  for (const e of S.engines) {
    const busy = (S.jobs[e.name] || []).some((j) => j.status === "running" || j.status === "queued");
    box.append(h("button", { class: "nav-it" + (S.sideTab === e.name && !$("#main").classList.contains("side-closed") ? " on" : ""), onclick: () => openSide(e.name) },
      h("span", { class: "dot " + (busy ? "busy" : e.online ? "on" : "off") }), SHORT[e.name] || e.name));
  }
}

function renderNavWatch(rows) {
  const box = $("#navWatch"); if (!box) return;
  box.innerHTML = "";
  if (!rows || !rows.length) { box.append(h("div", { class: "nav-empty" }, "還沒有自選股")); return; }
  for (const r of rows) {
    if (r.name) NAMES[r.symbol] = r.name;
    const label = r.name && (isTW(r.symbol) || r.symbol.startsWith("^")) ? r.name : r.symbol.replace(/\.TWO?$/, "");
    box.append(h("button", { class: "nav-it nav-q", "data-sym": r.symbol, title: showName(r.symbol), onclick: () => run(r.symbol) },
      h("span", { class: "nq-n" }, label), h("span", { class: "nq-p " + cls(r.pct) }, r.last == null ? "—" : pct(r.pct))));
  }
  navActive();
}

/* 可左右滑動的分頁列：對話、各 AI 引擎、定期定額、設定。觸控直接滑，滑鼠可用滾輪或按住拖曳 */
function sideStrip(busy) {
  const items = [["ask", "對話"], ...S.engines.map((e) => [e.name, SHORT[e.name] || e.name, busy(e.name) ? "busy" : e.online ? "on" : "off"]), ["dca", "定期定額"], ["settings", "設定"]];
  const st = { busy: "執行中", on: "可使用", off: "離線" };
  const strip = h("div", { class: "side-strip", role: "group", "aria-label": "AI 功能" }, ...items.map(([k, label, dot]) =>
    h("button", { type: "button", "data-k": k, "aria-pressed": String(S.sideTab === k), title: dot ? `${label}（${st[dot]}）` : label, onclick: () => { if (!strip.dragged) openSide(k); } },
      dot ? h("span", { class: "dot " + dot }) : null, label)));
  const edges = () => {
    strip.classList.toggle("more-l", strip.scrollLeft > 2);
    strip.classList.toggle("more-r", strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2);
  };
  strip.addEventListener("scroll", () => { S.stripX = strip.scrollLeft; edges(); }, { passive: true });
  strip.addEventListener("wheel", (e) => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { strip.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });
  strip.addEventListener("mousedown", (e) => {
    if (e.button) return;
    const x0 = e.clientX, s0 = strip.scrollLeft; strip.dragged = false;
    const move = (ev) => { if (Math.abs(ev.clientX - x0) > 5) strip.dragged = true; if (strip.dragged) strip.scrollLeft = s0 - (ev.clientX - x0); };
    const up = () => { document.removeEventListener("mousemove", move); document.removeEventListener("mouseup", up); setTimeout(() => { strip.dragged = false; }); };
    document.addEventListener("mousemove", move); document.addEventListener("mouseup", up);
  });
  // 狀態更新會重畫：保留滑到的位置；換分頁或剛打開側欄時，才把選中的捲到中間
  strip.place = () => {
    if (!strip.clientWidth) return;
    strip.scrollLeft = S.stripX || 0;
    const on = strip.querySelector('[aria-pressed="true"]');
    if (on && S.stripTab !== S.sideTab) { strip.scrollLeft = on.offsetLeft - (strip.clientWidth - on.offsetWidth) / 2; S.stripTab = S.sideTab; }
    S.stripX = strip.scrollLeft; edges();
  };
  new ResizeObserver(() => strip.place()).observe(strip);
  return strip;
}

function renderSideHead(tabs, busy) {
  const nBusy = S.engines.filter((e) => busy(e.name)).length;
  const strip = sideStrip(busy);
  tabs.append(h("div", { class: "side-hd" },
    S.sideFull ? h("button", { class: "side-back", type: "button", title: "回到剛才的頁面（Ctrl+B）", onclick: () => toggleSide(false) }, "‹ 返回") : null,
    h("b", {}, S.sideFull ? { ask: "AI 對話", dca: "定期定額", settings: "設定" }[S.sideTab] || SHORT[S.sideTab] || "AI 助理" : "AI 助理"),
    nBusy ? h("span", { class: "side-busy" }, h("span", { class: "dot busy" }), `${nBusy} 個工作進行中`) : null,
    h("span", { class: "grow" }),
    h("button", { class: "side-mode", type: "button", title: S.sideFull ? "改成放在右側，可以邊看走勢邊用" : "改成整頁顯示，比較好讀", onclick: () => setSideFull(!S.sideFull) }, S.sideFull ? "放到右側" : "整頁顯示"),
    S.sideFull ? null : h("button", { class: "side-x", title: "收起（Ctrl+B）", onclick: () => toggleSide(false) }, "✕")), strip);
  strip.place();
}

function saveAsk() {
  try { localStorage.setItem("ft.ask", JSON.stringify(S.ask.slice(-60))); } catch (e) {}
}

function jobTitle(eng, params) {
  const f = (eng.schema || []).find((x) => x.type === "ticker" || x.type === "tickers");
  const v = f ? String(params[f.name] || "") : "";
  return v ? v.split(/[,，\s]+/).filter(Boolean).slice(0, 4).map((x) => showName(x)).join("、") : (eng.title || eng.name);
}

function addJobCard(engine, id, title, quiet) {
  S.ask.push({ role: "job", engine, id, title, st: "queued", at: Date.now() });
  saveAsk();
  refreshJobs(engine).then(() => { updateJobCards(); if (!quiet && S.sideTab === "ask") renderSide(); });
}

function jobCard(m) {
  const j = (S.jobs[m.engine] || []).find((x) => x.id === m.id);
  if (j) m.st = j.status;
  const st = m.st || "queued";
  const label = { done: "完成", running: `進行中 ${Math.round((j && j.progress) || 0)}%`, queued: "排隊中", error: "失敗", cancelled: "已取消" }[st] || st;
  const sum = j ? (j.summary || j.error || (st === "running" ? j.stage : "")) : "";
  return h("div", { class: "jobcard " + st, "data-job": m.id, title: "打開完整報告",
    onclick: () => { S.selJob[m.engine] = m.id; openSide(m.engine); if (S.sideTab === m.engine) showJob(m.engine, m.id); } },
    h("div", { class: "jc-top" }, h("span", { class: "jc-eng" }, SHORT[m.engine] || m.engine), h("span", { class: "jc-st " + st }, label)),
    h("div", { class: "jc-title" }, m.title || (j && j.title) || m.id),
    sum ? h("div", { class: "jc-sum" }, sum) : null,
    st === "running" ? h("div", { class: "jc-bar" }, h("div", { style: `width:${Math.round((j && j.progress) || 3)}%` })) : null,
    h("div", { class: "jc-go" }, st === "done" ? "看報告 ›" : st === "error" ? "看原因 ›" : "看進度 ›"));
}

function updateJobCards() {
  let changed = false;
  for (const m of S.ask) {
    if (m.role !== "job") continue;
    const before = m.st;
    const el = $(`#askLog .jobcard[data-job="${m.id}"]`);
    const card = jobCard(m);
    if (el) el.replaceWith(card);
    if (m.st !== before) changed = true;
  }
  if (changed) saveAsk();
}

async function quickJob(name, sec, extra = {}) {
  const eng = S.engines.find((e) => e.name === name);
  if (!eng || !eng.online) { flash(`${SHORT[name] || name} 引擎離線`); return; }
  const params = {};
  for (const f of eng.schema || []) {
    let v = fieldDefault(f);
    if ((f.type === "ticker" || f.type === "tickers") && sec) v = sec;
    if (f.type === "int" && v !== "" && v != null) v = +v;
    params[f.name] = v === undefined ? null : v;
  }
  Object.assign(params, extra);
  try {
    const j = await api(`/api/engines/${name}/jobs`, { method: "POST", json: { params } });
    openSide("ask");
    addJobCard(name, j.id, jobTitle(eng, params));
    renderSide();
  } catch (e) { flash(e.message); }
}

const QUICK = [["tradingagents", "多代理人分析"], ["kronos", "K 線預測"], ["timesfm", "趨勢預測"], ["laya", "Laya 判斷"]];

function renderAsk(body) {
  const sec = S.panes[0].sec && PANE_FNS.includes(S.panes[0].fn) ? S.panes[0].sec : "";
  S.askSec = sec;
  const logEl = h("div", { class: "ask-log", id: "askLog" });
  const ta = h("textarea", { id: "askIn", rows: 1, placeholder: sec ? `問 ${showName(sec)}，或任何市場問題…` : "問任何市場問題…" });
  const send = () => { const v = ta.value.trim(); if (v) { ta.value = ""; askSend(v); } };
  ta.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); } });
  ta.addEventListener("input", () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight, 180) + "px"; });
  const online = (n) => (S.engines.find((e) => e.name === n) || {}).online;
  const chips = h("div", { class: "ask-chips" });
  if (sec) for (const [n, label] of QUICK) if (online(n)) chips.append(h("button", { title: `用預設參數跑 ${SHORT[n]}：${showName(sec)}`, onclick: () => quickJob(n, sec) }, `${label}`));
  if (!S.ask.length) {
    const sug = sec ? [`${NAMES[sec] || sec} 現在的走勢和風險怎麼看？`, `${NAMES[sec] || sec} 最近有什麼新聞？`, "今天市場的重點是什麼？"]
      : ["今天市場的重點是什麼？", "台灣景氣燈號和央行利率現在怎樣？", "最近有哪些重大事件要注意？"];
    logEl.append(h("div", { class: "ask-empty" },
      h("div", { class: "ae-t" }, "問市場、問個股，或讓 AI 引擎跑一份分析"),
      h("div", { class: "ae-s" }, ...sug.map((q) => h("button", { onclick: () => askSend(q) }, q)))));
  }
  for (const m of S.ask) logEl.append(msgEl(m));
  body.append(h("div", { class: "ask clean-ask" },
    logEl,
    h("div", { class: "ask-dock" },
      sec ? h("div", { class: "ask-ctx" }, "針對", h("b", {}, showName(sec)), chips) : null,
      h("div", { class: "ask-box" }, ta, h("button", { class: "ask-send", title: "送出（Enter）", onclick: send }, "↑")),
      S.ask.length ? h("button", { class: "ask-clear", onclick: () => { S.ask = []; saveAsk(); renderSide(); } }, "清除對話") : null)));
  logEl.scrollTop = logEl.scrollHeight;
}

/* ---------- 個股總覽（簡潔版面的預設頁）：報酬／風險／交易三欄、走勢、AI 觀點、新聞 */
function ovStats(rows, q) {
  const last = q && q.last != null ? q.last : rows[rows.length - 1].close;
  const day = (d) => d.toISOString().slice(0, 10);
  const back = (days) => { const t = day(new Date(Date.now() - days * 86400000)); let r = null; for (const x of rows) { if (x.time <= t) r = x; else break; } return r; };
  const ret = (r) => (r && r.close ? (last / r.close - 1) * 100 : null);
  const ystart = (() => { const y = String(new Date().getFullYear()); let r = null; for (const x of rows) { if (x.time < y) r = x; else break; } return r; })();
  const yr = rows.slice(-252);
  const lr = []; for (let k = 1; k < yr.length; k++) lr.push(Math.log(yr[k].close / yr[k - 1].close));
  const mean = lr.reduce((a, b) => a + b, 0) / (lr.length || 1);
  const vol = lr.length > 20 ? Math.sqrt(lr.reduce((a, b) => a + (b - mean) ** 2, 0) / (lr.length - 1)) * Math.sqrt(252) * 100 : null;
  let peak = -Infinity, mdd = 0; for (const x of yr) { peak = Math.max(peak, x.close); mdd = Math.min(mdd, x.close / peak - 1); }
  const hi = Math.max(...yr.map((x) => x.high)), lo = Math.min(...yr.map((x) => x.low));
  const ma = (n) => (rows.length >= n ? rows.slice(-n).reduce((a, x) => a + x.close, 0) / n : null);
  const vols = rows.slice(-21, -1).map((x) => x.volume || 0); const avgV = vols.length ? vols.reduce((a, b) => a + b, 0) / vols.length : null;
  const lastV = rows[rows.length - 1].volume;
  return { last, d1: q && q.pct, m1: ret(back(30)), m3: ret(back(91)), ytd: ret(ystart), y1: ret(back(365)), vol, mdd: mdd * 100,
           fromHi: (last / hi - 1) * 100, fromLo: (last / lo - 1) * 100, hi, lo, ma20: ma(20), ma60: ma(60), avgV, lastV, vr: avgV ? lastV / avgV : null };
}

function ovGroup(title, rows) {
  return h("div", { class: "ov-grp" }, h("div", { class: "ov-gt" }, title),
    ...rows.map(([k, v, c, tip]) => h("div", { class: "ov-row", title: tip || "" }, h("span", { class: "ov-k" }, k), h("span", { class: "ov-v " + (c || "") }, v))));
}

async function renderOV(i, body, p) {
  const sec = p.sec;
  body.classList.add("ov");
  body.innerHTML = `<div class="loading">載入 ${esc(showName(sec))}</div>`;
  let rows, q;
  try {
    [rows, q] = await Promise.all([api(`/api/history?s=${encodeURIComponent(sec)}&range=2y&interval=1d`),
                                   api(`/api/quotes?s=${encodeURIComponent(sec)}`).then((x) => x[0]).catch(() => null)]);
  } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].sec !== sec || S.panes[i].fn !== "OV") return;
  body.innerHTML = "";
  if (!rows.length) { body.append(h("div", { class: "empty" }, `${sec} 沒有資料（代號可能錯誤？台股可直接輸入 2330 或「台積電」）`)); return; }
  const s = ovStats(rows, q); const d = pxd(s.last);
  const tw = isTW(sec);
  const vfmt = (v) => (v == null ? "—" : tw ? nf(v / 1000, 0) + " 張" : big(v));
  const pos = (ma) => (ma == null ? ["—", ""] : [`${s.last >= ma ? "站上" : "跌破"} ${nf(ma, d)}`, s.last >= ma ? "up" : "down"]);
  const [p20, c20] = pos(s.ma20), [p60, c60] = pos(s.ma60);
  body.append(h("div", { class: "ov-meta" },
    h("span", {}, sec.replace(/\.TWO?$/, "")), h("span", {}, "日線"), h("span", {}, `${rows[0].time} → ${rows[rows.length - 1].time}`),
    q && q.currency ? h("span", {}, q.currency) : null, h("span", { class: "grow" }),
    h("button", { class: "linkish", onclick: () => setPane(i, { fn: "GP" }) }, "完整走勢圖 ›")));
  body.append(h("div", { class: "ov-grid" },
    ovGroup("報酬", [["今日", pct(s.d1), cls(s.d1)], ["近 1 個月", pct(s.m1), cls(s.m1)], ["近 3 個月", pct(s.m3), cls(s.m3)], ["今年以來", pct(s.ytd), cls(s.ytd)], ["近 1 年", pct(s.y1), cls(s.y1)]]),
    ovGroup("風險", [["年化波動", s.vol == null ? "—" : s.vol.toFixed(1) + "%", "", "近一年日報酬標準差 × √252"], ["最大回撤（1 年）", pct(s.mdd), "down", "近一年從高點的最大跌幅"],
                     ["距 52 週高", pct(s.fromHi), cls(s.fromHi), `52 週高 ${nf(s.hi, d)}`], ["距 52 週低", pct(s.fromLo), cls(s.fromLo), `52 週低 ${nf(s.lo, d)}`]]),
    ovGroup("交易", [["成交量", vfmt(s.lastV)], ["20 日均量", vfmt(s.avgV)], ["量比", s.vr == null ? "—" : s.vr.toFixed(2) + "×", s.vr > 1.5 ? "warn" : ""], ["月線 MA20", p20, c20], ["季線 MA60", p60, c60]])));
  const box = h("div", { class: "chart-box ov-chart" });
  const [c1, c2] = kcSeriesColors();
  const where = (ma, nm) => (ma == null ? "" : `${s.last >= ma ? "站上" : "跌破"}${nm}`);
  const sum = [s.y1 != null ? `近 1 年 ${pct(s.y1)}` : "", [where(s.ma20, "月線"), where(s.ma60, "季線")].filter(Boolean).join("、"),
    s.fromHi != null ? `距 52 週高 ${pct(s.fromHi)}` : ""].filter(Boolean).join("，");
  body.append(h("div", { class: "ov-sec" }, h("div", { class: "ov-st" }, h("span", {}, "近一年走勢"), h("span", { class: "ov-leg" }, h("i", { style: `background:${c1}` }), "MA20", h("i", { style: `background:${c2}` }), "MA60")),
    sum ? h("p", { class: "ov-sum" }, sum + "。") : null, box));
  requestAnimationFrame(() => { if (S.panes[i].sec === sec && S.panes[i].fn === "OV") kcCreate(i, box, rows.slice(-250), { sec, interval: "1d", intraday: false, mini: true }); });

  body.append(h("div", { class: "ov-sec" }, fiveCard(sec)));
  if (!/^\^|=X$|=F$|^FUND:|-TWD/.test(sec)) body.append(h("div", { class: "ov-sec" }, betaCard(sec)));

  const aiBox = h("div", { class: "ov-ai" }, h("div", { class: "hint" }, "讀取 AI 觀點…"));
  const online = (n) => (S.engines.find((e) => e.name === n) || {}).online;
  const acts = h("div", { class: "ov-acts" }, ...QUICK.filter(([n]) => online(n)).map(([n, label]) => h("button", { class: "btn ghost", onclick: () => quickJob(n, sec) }, label)),
    h("button", { class: "btn ghost", onclick: () => { openSide("ask"); setTimeout(() => $("#askIn") && $("#askIn").focus(), 60); } }, "問 AI"));
  body.append(h("div", { class: "ov-sec" }, h("div", { class: "ov-st" }, h("span", {}, "AI 觀點"), h("span", { class: "grow" }),
    h("button", { class: "linkish", onclick: () => setPane(i, { fn: "LEDGER", lgQ: sec.replace(/\.TWO?$/, "") }) }, "全部紀錄 ›")), aiBox, acts));
  const newsBox = h("div", { class: "ov-news" }, h("div", { class: "hint" }, "讀取新聞…"));
  body.append(h("div", { class: "ov-sec" }, h("div", { class: "ov-st" }, h("span", {}, "新聞"), h("span", { class: "grow" }),
    h("button", { class: "linkish", onclick: () => setPane(i, { fn: "N" }) }, "更多 ›")), newsBox));

  api(`/api/ledger?ticker=${encodeURIComponent(sec.replace(/\.TWO?$/, ""))}&limit=40`).then((r) => {
    if (S.panes[i].sec !== sec) return;
    const seen = new Set(); const recs = [];
    for (const x of r.records || []) { if (x.ticker !== sec || seen.has(x.engine)) continue; seen.add(x.engine); recs.push(x); }
    aiBox.innerHTML = "";
    if (!recs.length) { aiBox.append(h("div", { class: "hint" }, "還沒有 AI 分析過這檔。下面的按鈕會用預設參數跑一份，結果出現在右側對話裡。")); return; }
    for (const x of recs.slice(0, 6))
      aiBox.append(h("div", { class: "ov-airow", title: x.summary || "", onclick: () => { S.selJob[x.engine] = x.job_id; openSide(x.engine); } },
        h("span", { class: "oa-e" }, SHORT[x.engine] || x.engine),
        h("span", { class: "oa-s " + (x.dir > 0 ? "up" : x.dir < 0 ? "down" : "") }, String(x.signal || "—").slice(0, 40)),
        h("span", { class: "oa-t" }, timeAgo(x.created))));
  }).catch(() => { aiBox.innerHTML = ""; aiBox.append(h("div", { class: "hint" }, "AI 預測追蹤讀不到")); });

  api(`/api/news?s=${encodeURIComponent(sec)}&lang=${tw ? "zh" : "en"}`).then((items) => {
    if (S.panes[i].sec !== sec) return;
    newsBox.innerHTML = "";
    if (!items.length) { newsBox.append(h("div", { class: "hint" }, "沒有新聞")); return; }
    for (const n of items.slice(0, 6))
      newsBox.append(h("div", { class: "news-item" }, h("span", { class: "t" }, timeAgo(n.time)),
        h("span", { class: "h" }, n.link ? h("a", { href: n.link, target: "_blank", rel: "noopener" }, n.title) : n.title),
        h("span", { class: "src" }, n.publisher || "")));
  }).catch(() => { newsBox.innerHTML = ""; });
}



/* ---------- 策略研究：可信度檢查（隨機選股檢定、樣本內外、參數掃描、樣本外前進） */
async function labValidateRun(i, params) {
  const st = labState(i);
  st.busy = params ? "參數掃描中…（每格都要重新選股，約 10–60 秒）" : "可信度檢查中…"; st.err = ""; renderPane(i);
  try {
    st.val = await api("/api/research/validate", { method: "POST", json: { spec: st.spec, params: params || "auto" } });
    st.valHash = JSON.stringify(st.spec);
  } catch (e) { st.err = e.message; }
  st.busy = ""; if (st.tab === "valid") renderPane(i);
}

function histSvg(hist, mark) {
  const W = 320, H = 90, n = hist.counts.length, mx = Math.max(1, ...hist.counts);
  const x0 = hist.edges[0], x1 = hist.edges[hist.edges.length - 1], X = (v) => ((v - x0) / (x1 - x0)) * W;
  const bars = hist.counts.map((c, k) => `<rect x="${(k / n) * W + 1}" y="${H - 14 - (c / mx) * (H - 22)}" width="${W / n - 2}" height="${(c / mx) * (H - 22)}" fill="var(--dim)" opacity=".55"/>`).join("");
  const mk = mark == null ? "" : `<line x1="${X(mark)}" x2="${X(mark)}" y1="4" y2="${H - 14}" stroke="var(--amber)" stroke-width="2"/><text x="${Math.min(W - 4, X(mark) + 4)}" y="12" fill="var(--amber)" font-size="10" text-anchor="${X(mark) > W - 60 ? "end" : "start"}">策略 ${mark.toFixed(2)}</text>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}">${bars}${mk}<text x="0" y="${H - 2}" fill="var(--dim)" font-size="10">${x0.toFixed(1)}</text><text x="${W}" y="${H - 2}" fill="var(--dim)" font-size="10" text-anchor="end">${x1.toFixed(1)}　隨機選股的夏普值分布</text></svg>`;
}

function drawValPlain(card, v) {
  const p = v.plain, n = (v.ai && v.ai.notes) || {};
  card.replaceChildren(...[h("div", { class: "five-hd" }, h("h4", {}, "白話總結"), h("span", { class: "grow" }), ...(v.q ? cardAsk("validate", v, card, (c, x) => { v.ai = x.ai; drawValPlain(c, v); }) : [])),
    h("p", { class: "five-note" }, p.text), aiNote(n.summary),
    h("ul", { class: "vp-list" }, ...p.items.map((x) => h("li", {}, h("span", { class: "vp-i" + (x.ok === null ? "" : x.ok ? " ok" : " bad") }, x.ok === null ? "提醒" : x.ok ? "過" : "沒過"), h("div", {}, h("b", {}, x.name), h("span", { class: "muted" }, x.text))))),
    aiNote(n.luck), aiNote(n.change), aiNote(n.worst), n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(v.ai),
    p.names ? h("p", { class: "five-ft" }, `試著改【】裡的數字：${p.names}。每個數字往上、往下各調兩級，看成績還在不在。`) : null].filter(Boolean));
}

function labValidate(i, box, st) {
  const v = st.val;
  const stale = v && st.valHash !== JSON.stringify(st.spec);
  box.append(h("div", { class: "lab-title" }, h("b", {}, "可信度檢查"),
    h("span", {}, " 回測漂亮，是選股真的有用，還是運氣、參數調太細？（參考 Blave Agent 的回測檢查）"), h("span", { class: "grow" }),
    h("button", { class: "btn", disabled: st.busy ? true : null, onclick: () => labValidateRun(i) }, v ? "重新檢查" : "▶ 開始檢查")));
  if (!v) { box.append(h("div", { class: "empty" }, st.busy ? st.busy : "按「開始檢查」：隨機選股檢定、樣本內外比較、前兩個參數的掃描與樣本外前進。")); return; }
  if (stale) box.append(h("div", { class: "hint warn", style: "margin-bottom:6px" }, "策略改過了，下面是改之前的結果，請重新檢查。"));
  if (v.plain) { const pc = h("section", { class: "five plain val-plain", "aria-label": "白話總結" }); drawValPlain(pc, v); box.append(pc, h("div", { class: "lab-sec" }, "詳細數字")); }
  const rt = v.random, rs = rt.strategy, rr = rt.random;
  box.append(h("ul", { class: "val-verdict" }, ...v.verdict.map((x) => h("li", { class: x.startsWith("✓") ? "ok" : x.startsWith("✗") ? "bad" : "" }, x))));
  box.append(h("div", { class: "mcards" },
    metricCard("p 值（隨機選股）", rt.p_value.toFixed(3), `${rt.n} 組隨機 · 要 ≤ 0.05`, rt.p_value <= 0.05, true),
    metricCard("策略年化（快速模擬）", fmtp(rs.cagr), `夏普 ${fmtn(rs.sharpe)}`, null),
    metricCard("隨機選股年化中位數", fmtp(rr.cagr_median), `90%：${fmtp(rr.cagr_p5)}～${fmtp(rr.cagr_p95)}`, null),
    metricCard("贏過的隨機組合", rr.beat_share + "%", `中位數夏普 ${fmtn(rr.sharpe_median)}`, rr.beat_share >= 95, true),
    v.split && v.split.in ? metricCard("樣本內 → 樣本外 夏普", `${fmtn(v.split.in.sharpe)} → ${fmtn(v.split.out.sharpe)}`, `${v.split.cut} 切開`, !v.split.faded, true) : null,
    v.bootstrap && v.bootstrap.p5 != null ? metricCard("夏普 90% 信賴區間", `${fmtn(v.bootstrap.p5)}～${fmtn(v.bootstrap.p95)}`, `區塊自助法 · ${v.bootstrap.p_positive}% 重抽 > 0`, v.bootstrap.p5 > 0, true) : null,
    v.deflated && v.deflated.dsr != null ? metricCard("Deflated Sharpe", v.deflated.dsr + "%", `扣掉試 ${v.deflated.trials} 組參數的運氣 · 要 ≥ 95%`, v.deflated.dsr >= 95, true)
      : v.deflated && v.deflated.psr != null ? metricCard("夏普 > 0 的機率", v.deflated.psr + "%", "Probabilistic Sharpe · 勾參數掃描可再扣運氣", v.deflated.psr >= 95, true) : null));
  const cbox = h("div", { class: "lab-chart" });
  box.append(h("div", { class: "lab-sec" }, "淨值：策略 vs 隨機選股（中位數與 5–95% 範圍）", h("span", { class: "lab-leg" }, h("i", { style: "background:var(--amber)" }), "策略 ", h("i", { style: "background:#8d999f" }), "隨機中位數 ", h("i", { style: "background:#5f6b72" }), "5%／95%")), cbox,
    h("div", { class: "val-hist", html: histSvg(rt.hist, rs.sharpe) }));
  requestAnimationFrame(() => {
    const ch = LightweightCharts.createChart(cbox, { ...chartTheme(), autoSize: true, rightPriceScale: { mode: 1, borderColor: cssVar("--line") } });
    const L = (k, color, w, style) => { const x = ch.addLineSeries({ color, lineWidth: w, lineStyle: style || 0, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }); x.setData(rt.curve.filter((p) => p[k] != null).map((p) => ({ time: p.t, value: p[k] }))); };
    L("p95", cssVar("--line-3"), 1, 2); L("p5", cssVar("--line-3"), 1, 2); L("p50", cssVar("--muted"), 1, 0); L("s", cssVar("--amber"), 2, 0);
    ch.timeScale().fitContent();
    S.charts.set(i, { chart: ch });
  });
  if (v.mc) box.append(labMonteCarlo(v));
  // parameter scan
  const ps = v.params || [];
  const cur = (v.scan && v.scan.params || []).map((p) => p.id);
  const opt = (sel) => ps.map((p) => h("option", { value: p.id, selected: p.id === sel ? true : null }, p.label));
  const s1 = h("select", {}, ...opt(cur[0] || (ps[0] || {}).id));
  const s2 = h("select", {}, h("option", { value: "" }, "（只掃一個）"), ...opt(cur[1] || ""));
  box.append(h("div", { class: "lab-sec" }, "參數掃描：參數稍微改變，績效還在嗎？"),
    h("div", { class: "val-scanbar" }, s1, s2, h("button", { class: "btn ghost", disabled: st.busy ? true : null, onclick: () => labValidateRun(i, [s1.value, s2.value].filter(Boolean)) }, "掃描")));
  const sc = v.scan;
  if (sc) {
    const [pa, pb] = sc.params;
    const rows = pa.values, cols = pb ? pb.values : [null];
    const all = sc.sharpe.flat().filter((x) => x != null);
    const mx = Math.max(0.01, ...all.map(Math.abs));
    const t = h("table", { class: "grid val-heat" });
    t.innerHTML = `<thead><tr><th>${esc(pa.label.replace(/【.*?】/, "【?】"))}${pb ? ` ＼ ${esc(pb.label.replace(/【.*?】/, "【?】"))}` : ""}</th>${cols.map((c) => `<th>${c == null ? "夏普" : c}</th>`).join("")}</tr></thead>`;
    const tb = h("tbody");
    rows.forEach((rv, a) => tb.append(h("tr", {}, h("td", {}, rv), ...cols.map((_, b) => {
      const x = sc.sharpe[a][b], cg = sc.cagr[a][b];
      const isCur = sc.current[0] === a && sc.current[1] === b, isBest = sc.best[0] === a && sc.best[1] === b;
      const al = x == null ? 0 : Math.min(Math.abs(x) / mx, 1);
      return h("td", { class: (isCur ? "cur " : "") + (isBest ? "best" : ""), title: `夏普 ${fmtn(x)} · 年化 ${fmtp(cg)} · 周圍平均 ${fmtn(sc.neighbour[a][b])}`,
        style: x == null ? "" : `background:${x >= 0 ? `rgba(var(--up-rgb),${0.1 + al * 0.55})` : `rgba(var(--down-rgb),${0.1 + al * 0.55})`}` },
        x == null ? "—" : x.toFixed(2), isBest ? " ★" : "");
    }))));
    t.append(tb);
    box.append(h("div", { class: "val-scan" }, t, h("div", { class: "hint" }, "格子是夏普值；框線＝目前參數、★＝掃描範圍內最好的點。好的策略應該是一片顏色相近的區域，而不是只有一格特別亮。")),
      h("ul", { class: "val-verdict" }, ...sc.notes.map((x) => h("li", { class: x.startsWith("✓") ? "ok" : x.startsWith("✗") ? "bad" : "" }, x))));
    const wf = sc.walk_forward || {};
    if (wf.folds && wf.folds.length) {
      const ft = h("table", { class: "grid" });
      ft.innerHTML = `<thead><tr><th>年度</th><th>用之前資料挑到的參數</th><th>挑選時的夏普</th><th>那年報酬（樣本外）</th><th>固定目前參數</th></tr></thead><tbody>${
        wf.folds.map((f) => `<tr><td>${f.year}</td><td>${esc(f.chosen.join("、"))}</td><td>${fmtn(f.train_sharpe)}</td><td class="${cls(f.test_ret)}">${fmtp(f.test_ret)}</td><td class="${cls(f.current_ret)}">${fmtp(f.current_ret)}</td></tr>`).join("")}</tbody>`;
      box.append(h("div", { class: "lab-sec" }, `樣本外前進（${wf.from} 起，每年只用之前的資料挑參數）`), ft);
    } else if (wf.note) box.append(h("div", { class: "hint" }, wf.note));
  }
  box.append(h("ul", { class: "lab-notes" }, h("li", {}, v.method), v.disposal ? h("li", {}, v.disposal) : null, h("li", {}, `檢查花了 ${v.seconds} 秒。`)));
}

/* 蒙地卡羅：同一個策略，運氣好壞差多少 */
function labMonteCarlo(v) {
  const m = v.mc, sec = h("section", { class: "val-mc" }, h("div", { class: "lab-sec" }, "蒙地卡羅：同一個策略，運氣好和運氣差會差多少？"));
  if (m.note) { sec.append(h("div", { class: "hint" }, m.note)); return sec; }
  const wan = (x) => nf(x * 100, 0) + " 萬", bn = v.benchmark, ch = (x) => (x >= 99.95 ? "幾乎一定" : x < 0.05 ? "幾乎沒有" : nf(x, 0) + "%");
  const o = m.dd_over, box = h("div", { class: "lab-chart" });
  sec.append(
    h("p", {}, `把 ${m.from.slice(0, 4)}～${m.to.slice(0, 4)} 年的每日漲跌，一段一段（每段約 3 個月）隨機重新排列，排出 ${nf(m.n, 0)} 種「可能的 ${m.years} 年」。一開始放 100 萬：`),
    h("div", { class: "mcards" },
      metricCard("運氣很差（最差 5%）", wan(m.end.p5), `${m.years} 年後`, m.end.p5 >= 1, true), metricCard("運氣普通（中間）", wan(m.end.p50), `${m.years} 年後`, m.end.p50 >= 1, true), metricCard("運氣很好（最好 5%）", wan(m.end.p95), `${m.years} 年後`, null),
      metricCard(`${m.years} 年後還是虧錢`, ch(m.lose), "的機率", null),
      metricCard("中途跌超過 20%", ch(o["20"]), "的機率", null), metricCard("中途跌超過 30%", ch(o["30"]), m.bench ? `的機率（${bn}：${ch(m.bench.dd_over30)}）` : "的機率", null), metricCard("中途跌超過 50%", ch(o["50"]), "的機率", null),
      m.bench ? metricCard(`贏過一直抱著 ${bn}`, ch(m.bench.beat), `的機率（${bn} 中間：${wan(m.bench.p50)}）`, m.bench.beat >= 50, true) : null),
    box,
    h("p", { class: "five-vd" }, `歷史上最深跌過 ${nf(m.dd.hist, 0)}%。換個順序的話，有一半的情況會跌超過 ${nf(m.dd.median, 0)}%，最差的 5% 會跌超過 ${nf(m.dd.p95, 0)}%。先問自己：100 萬變成 ${wan(1 - m.dd.p95 / 100)}，還抱得住嗎？`),
    h("p", { class: "muted" }, "這只是把過去重新排列，過去沒發生過的事（更長的空頭、策略失效）不會出現，所以真實的風險可能比這裡更大。不是預測，也不是買賣建議。"));
  requestAnimationFrame(() => {
    if (!box.isConnected) return;
    const c = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false, localization: { priceFormatter: (x) => nf(x, 0) + " 萬" }, rightPriceScale: { mode: 1, borderColor: cssVar("--line") } });
    const y0 = new Date(), t = (k) => new Date(Date.UTC(y0.getFullYear(), y0.getMonth() + k, 1)).toISOString().slice(0, 10);
    const L = (k, color, w, st, title) => c.addLineSeries({ color, lineWidth: w, lineStyle: st, title, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false }).setData([{ time: t(0), value: 100 }, ...m.curve.map((p) => ({ time: t(p.m), value: p[k] * 100 }))]);
    L("p95", cssVar("--muted"), 1, 2, "很好"); L("p5", cssVar("--muted"), 1, 2, "很差"); L("p50", cssVar("--amber"), 2, 0, "普通");
    c.timeScale().fitContent();
  });
  return sec;
}

/* ---------- 部位大小計算機：金額只在瀏覽器裡算，伺服器只給股價和歷史 */
function renderPosSize(i, body, p) {
  const v = p.ps = { sym: "0050", loss: "5000", pct: "10", cap: "", ...(p.ps || {}) };
  const out = h("div", { class: "cp-out", "aria-live": "polite" });
  let tid = 0, seq = 0, d = null, key = "";
  const run = async () => {
    const my = ++seq, k = `${v.sym.trim()}|${+v.pct}`;
    if (!v.sym.trim() || !(+v.pct > 0)) { out.replaceChildren(h("p", { class: "muted" }, "請填代號和認賠點。")); return; }
    if (k !== key) {
      out.classList.add("busy");
      try { const x = await api(`/api/possize?${new URLSearchParams({ s: v.sym.trim(), pct: +v.pct })}`); if (my !== seq || !out.isConnected) return; d = x; key = k; }
      catch (e) { if (my === seq) { key = ""; out.classList.remove("busy"); out.replaceChildren(h("div", { class: "errbox" }, e.message)); } return; }
      out.classList.remove("busy");
    }
    drawPosSize(out, d, v);
  };
  const field = (k, label, unit, attrs = {}) => {
    const el = h("input", { value: v[k], ...(k === "sym" ? { type: "text", spellcheck: "false" } : { type: "number", inputmode: "decimal", min: "0", step: "any" }), ...attrs });
    el.addEventListener("input", () => { v[k] = el.value; clearTimeout(tid); tid = setTimeout(run, 500); });
    return h("label", { class: "cp-f" }, h("span", {}, label), h("span", { class: "cp-i" }, el, unit ? h("i", {}, unit) : null));
  };
  body.replaceChildren(h("div", { class: "cp" }, h("section", { class: "five plain cp-form", "aria-label": "部位大小" },
    h("div", { class: "five-hd" }, h("h4", {}, "這次最多可以買多少？")),
    h("div", { class: "cp-g" }, field("sym", "想買哪一檔", ""), field("loss", "最多願意賠", "元"), field("pct", "跌多少就認賠", "%", { max: "60" }), field("cap", "投資總資金（可不填）", "元")),
    h("p", { class: "muted" }, "給自己挑股票買的時候用。定期定額是跌了照樣買，不用設認賠點，所以用不到這一頁。金額只在你的瀏覽器裡計算，不會存檔，也不會給 AI。")), out));
  out.append(h("div", { class: "loading" }, "計算中")); run();
}
function drawPosSize(out, d, v) {
  const loss = +v.loss, cap = +v.cap || 0, t = d.test, nm = `${ecCode(d.symbol)}${d.name ? " " + d.name : ""}`;
  if (!(loss > 0)) { out.replaceChildren(h("p", { class: "muted" }, "請填最多願意賠多少錢。")); return; }
  const one = d.price * d.rate, byRisk = loss / ((d.pct + (d.cost || 0)) / 100), capped = cap > 0 && byRisk > cap, max = capped ? cap : byRisk;
  const sh = Math.floor(max / one / d.unit + 1e-9) * d.unit, amt = sh * one, share = cap > 0 ? amt / cap * 100 : null, lose = amt * (d.pct + (d.cost || 0)) / 100;
  const card = h("section", { class: "five plain rot" }, ...[
    sh > 0 ? h("div", {}, h("p", { class: "ps-big" }, "最多買 ", h("b", {}, `${nf(amt, 0)} 元`), h("span", { class: "muted" }, `　約 ${nf(sh, d.unit < 1 ? 6 : 0)} ${d.unit < 1 ? "顆" : "股"}`)),
      h("p", {}, `買 ${nf(amt, 0)} 元的 ${nm}，跌 ${d.pct}% 就賣，大約賠 ${nf(lose, 0)} 元${d.cost ? `（含手續費和稅約 ${nf(amt * d.cost / 100, 0)} 元）` : ""}。`))
      : h("p", { class: "five-vd" }, `一股 ${nf(one, 0)} 元，照你的條件最多只能買 ${nf(max, 0)} 元，買不到 1 股。`),
    h("p", { class: "muted" }, `現在一${d.unit < 1 ? "顆" : "股"} ${nf(d.price, 2)} ${d.currency}${d.currency === "TWD" ? "" : `，約 ${nf(one, 0)} 元台幣`}。${d.cost ? "" : "手續費每家不同，這裡沒有算進去。"}`),
    capped ? h("p", { class: "five-vd" }, "照可以賠的錢算，會超過你的總資金，所以上限改成總資金。不要借錢來補。") : null,
    share != null && share > 25 && sh > 0 ? h("p", { class: "five-vd" }, `這一筆佔你總資金的 ${nf(share, 0)}%，很集中。認賠點只擋得住慢慢跌，擋不住突然跳空大跌。`) : null,
    cap > 0 && loss / cap > .02 ? h("p", { class: "muted" }, `一次最多賠總資金的 ${nf(loss / cap * 100, 1)}%。常見的做法是一次不超過 1～2%，連錯好幾次也還撐得住。`) : null,
    t ? h("div", { class: "five-bt" }, h("h5", {}, `跌 ${d.pct}% 就認賠，會常常被洗出去嗎？`),
      h("p", {}, `${d.since.slice(0, 4)} 年以來，隨便挑一天買進，${d.days} 個交易日（約 3 個月）內跌到認賠點的機會是 `, h("b", {}, `${nf(t.hit, 0)}%`), "。"),
      t.hit >= 40 ? h("p", { class: "five-vd" }, "這個認賠點對這檔來說太近了，平常的上下起伏就常常碰到。可以放遠一點，但買的金額要跟著變少。") : null,
      t.loss != null ? h("p", { class: "muted" }, `碰到的時候，收盤價平均已經跌了 ${nf(t.loss, 1)}%，比 ${d.pct}% 多一點。${t.back != null ? `賣掉之後 ${d.back_days} 個交易日內，有 ${nf(t.back, 0)}% 的時候又漲回買進價。` : ""}`) : null,
      h("p", { class: "muted" }, `單日最大跌過 ${nf(t.worst_day, 0)}%。遇到這種日子可能來不及在認賠點賣掉，實際會賠得比上面算的多。`)) : h("p", { class: "muted" }, "這檔的歷史太短或價格有異常跳動，沒有算以前多常碰到認賠點。"),
    h("p", { class: "five-ft" }, "先決定最多賠多少，再反推買多少：認賠點放得越遠，能買的就越少。這是算術，不是買賣建議，也不代表這檔值得買。")].filter(Boolean));
  out.replaceChildren(card);
}

/* ---------- 手機提醒 */
/* 自訂到價提醒：一檔、一種條件、一個數字 */
function alPrice(i, d, p) {
  const msg = h("span", { class: "five-err", role: "status" }), rows = d.rows.filter((r) => r.rule === "price");
  const sym = h("input", { type: "text", value: p.alS || "", placeholder: "0050、台積電、NVDA", "aria-label": "要看哪一檔" });
  const unit = h("span", { class: "muted" }), val = h("input", { type: "text", inputmode: "decimal", "aria-label": "數字", placeholder: "180" });
  const kind = h("select", { "aria-label": "什麼時候提醒" }, ...d.kinds.map((k) => h("option", { value: k.key }, k.name)));
  const paint = () => { const k = d.kinds.find((x) => x.key === kind.value); const none = !k.unit; val.style.display = unit.style.display = none ? "none" : ""; unit.textContent = k.unit === "元" ? "" : k.unit; val.placeholder = { "元": "180", "%": "5", "日": "240" }[k.unit] || ""; };
  kind.addEventListener("change", paint); paint();
  const btn = h("button", { class: "btn", type: "submit" }, "新增提醒");
  const form = h("form", { class: "alp-f", onsubmit: async (e) => { e.preventDefault(); btn.disabled = true; msg.textContent = "";
    try { const r = await api("/api/alerts/price", { method: "POST", json: { s: sym.value, kind: kind.value, v: val.style.display === "none" ? null : val.value.replace(/,/g, "") } });
      flash(r.already ? "已新增。現在已經符合條件，所以要先離開、再碰到才會提醒" : "已新增，碰到才會提醒"); setPane(i, { alS: "" }); }
    catch (err) { msg.textContent = err.message; btn.disabled = false; } } }, sym, kind, val, unit, btn, msg);
  return h("div", { class: "five-bt" }, h("h5", {}, "自訂到價提醒"), h("p", {}, "例如「0050 跌到 180」「2330 跌破 240 日均線（年線）」。每天收盤後檢查一次，不是盤中即時。"), form,
    rows.length ? h("div", { class: "alp-l" }, ...rows.map((r) => h("div", { class: "alp-r" }, h("div", {}, h("b", {}, r.name), h("small", {}, r.error ? `抓不到（${r.error}）` : r.now)), r.on ? h("span", { class: "five-d" }, "已符合") : h("span", { class: "muted" }, "等待中"),
      h("button", { class: "btn ghost", type: "button", "aria-label": `刪除 ${r.name}`, onclick: async (e) => { e.target.disabled = true; try { await api(`/api/alerts/price/${r.id}`, { method: "DELETE" }); renderPane(i); } catch (err) { flash(err.message); e.target.disabled = false; } } }, "刪除")))) : h("p", { class: "muted" }, "還沒有設。"),
    h("p", { class: "muted" }, `最多 ${d.price_max} 個。碰到時傳一次；要離開門檻 1% 以上再碰到，才會再傳。均線用已還原配息的價格算，會和券商 App 差一點。這裡填的代號和價位會出現在手機訊息裡。`));
}

/* ---------- 今天：每天要看的放在同一頁。公開資料來自 /api/home；持股只在這個瀏覽器畫，不進 AI */
const homeBox = (title, go, ...kids) => h("section", { class: "hm-b" }, h("div", { class: "hm-h" }, h("h4", {}, title), go ? h("button", { type: "button", class: "hm-go", onclick: () => run(go), "aria-label": `打開${title}` }, "看全部") : null), ...kids);
const homeRow = (name, val, c, go, sub) => h(go ? "button" : "div", { class: "hm-r", ...(go ? { type: "button", onclick: () => run(go) } : {}) }, h("span", {}, name, sub ? h("small", {}, sub) : null), h("b", { class: c || "" }, val));
const homeNone = (t) => h("p", { class: "muted" }, t);
function homeRisk(box, d) {
  let hide = false; try { hide = localStorage.getItem("ft.homeHide") === "1"; } catch (e) {}
  const v = d.total.value, m = (x) => (hide ? "••••" : nf(x, 0)), rows = d.rows.filter((r) => r.weight != null).sort((a, b) => b.weight - a.weight), top = rows[0];
  const eye = h("button", { type: "button", class: "hm-go", "aria-pressed": String(hide), onclick: () => { try { localStorage.setItem("ft.homeHide", hide ? "0" : "1"); } catch (e) {} homeRisk(box, d); } }, hide ? "顯示金額" : "隱藏金額");
  box.replaceChildren(h("div", { class: "hm-h" }, h("h4", {}, "你的風險"), h("span", { class: "hm-hs" }, eye, h("button", { type: "button", class: "hm-go", onclick: () => run("持股") }, "看全部"))),
    ...(!rows.length ? [homeNone("還沒有持股紀錄。到「持股」新增後，這裡會顯示。")] : [
      h("div", { class: "hm-big" }, h("b", {}, m(v), h("small", {}, " 元")), h("span", { class: cls(d.total.pnl), title: "現在的市值減掉買進成本，還沒賣掉所以叫未實現。和「持股」頁同一個數字" }, `未實現損益 ${d.total.pnl > 0 ? "+" : ""}${m(d.total.pnl)}（${pct(d.total.ret)}）`)),
      h("div", { class: "hm-w", role: "img", "aria-label": rows.slice(0, 5).map((r) => `${r.name || r.symbol} ${nf(r.weight, 0)}%`).join("、") }, ...rows.slice(0, 5).map((r, k) => h("i", { style: `width:${r.weight}%;background:${EC_COL[k]}` }))),
      h("div", { class: "hm-lg" }, ...rows.slice(0, 5).map((r, k) => h("span", {}, h("i", { class: "dca-dot", style: `background:${EC_COL[k]}` }), `${ecCode(r.symbol)} ${nf(r.weight, 0)}%`))),
      h("p", {}, h("b", {}, "如果持股一起跌 20%"), `，大約會少 ${m(v * 0.2)} 元。先想想這個數字你受不受得了。`),
      top.weight >= 40 ? h("p", { class: "five-vd" }, `${showName(top.symbol)} 佔了 ${nf(top.weight, 0)}%，它一檔的漲跌就會決定大部分結果。`) : null,
      d.missing_fx.length ? homeNone(`少了匯率，沒有算進來：${d.missing_fx.join("、")}`) : null,
      homeNone("只在這台主機計算，不會送給 AI。")]).filter(Boolean));
}
async function renderHome(i, body) {
  body.innerHTML = `<div class="loading">整理今天的一頁</div>`;
  let d;
  try { d = await api("/api/home"); } catch (e) { if (S.panes[i].fn === "HOME") body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "HOME" || !body.isConnected) return;
  const top = h("section", { class: "five plain rot" }), grid = h("div", { class: "hm-g" });
  const risk = h("section", { class: "hm-b" }, h("div", { class: "hm-h" }, h("h4", {}, "你的風險")), h("div", { class: "loading" }, "計算"));
  const trk = h("section", { class: "hm-b" }, h("div", { class: "hm-h" }, h("h4", {}, "策略追蹤")), h("div", { class: "loading" }, "讀取"));
  drawHomeTop(top, d);
  const q = d.quotes, c = d.calendar, a = d.alerts, off = homeNone("這次抓不到，等一下再看。");
  grid.append(risk,
    homeBox("大盤", "全球", ...(q ? q.index.map((x) => homeRow(x.name, pct(x.pct), cls(x.pct), x.symbol, nf(x.last, pxd(x.last)))) : [off.cloneNode(true)]),
      ...(d.weather || []).map((w) => homeRow(`${w.name}天氣`, w.label, "", `市場天氣 ${w.name}`, `${w.days} 個交易日`)), ...(d.econ || []).map((x) => homeRow(x.name, x.zone, "", x.m === "tw" ? "台灣經濟" : "美國經濟", x.date))),
    homeBox("接下來的日子", "行事曆", ...(!c ? [d.fails.includes("行事曆") ? off.cloneNode(true) : homeNone("自選清單裡還沒有股票或 ETF。")] : c.rows.length ? c.rows.map((r) => homeRow(`${r.name ? r.name + " " : ""}${r.title}`, r.in === 0 ? "今天" : r.in === 1 ? "明天" : `${r.in} 天後`, "", r.symbol || "", `${+r.date.slice(5, 7)}/${+r.date.slice(8, 10)}（${r.wd}）${r.est ? "，未確定" : ""}`)) : [homeNone("45 天內沒有查到。")])),
    homeBox("自選清單漲跌", "自選", ...(!q ? [off.cloneNode(true)] : q.n ? [...q.up, ...q.down.slice().reverse()].map((x) => homeRow(x.name, pct(x.pct), cls(x.pct), x.symbol)) : [homeNone("自選清單還是空的。")])),
    homeBox("提醒", "手機提醒", ...(!a ? [off.cloneNode(true)] : [homeRow("自訂到價提醒", `${a.n} 個`, "", "手機提醒"), ...a.hit.map((x) => homeRow(x.name, "已符合", "", "手機提醒", x.now)),
      a.last ? h("p", { class: "muted hm-last" }, `上次傳送 ${a.last.day}：${clip(a.last.text.replace(/\s+/g, " "), 60)}`) : homeNone("還沒有傳過提醒。")])),
    trk,
    homeBox("新聞摘要", "每日摘要", ...(d.digest ? [d.digest.headline ? h("p", {}, h("b", {}, d.digest.headline)) : null, ...d.digest.points.map((x) => h("p", {}, x)), homeNone(`${d.digest.day}，本機 AI 整理`)].filter(Boolean) : [homeNone("今天的摘要還沒產生。每天傍晚會自動整理。")])));
  body.replaceChildren(top, grid);
  if (!S.user) risk.replaceChildren(h("div", { class: "hm-h" }, h("h4", {}, "你的風險")), homeNone("登入後會顯示持股市值、集中程度，和跌 20% 大約少多少。"), h("button", { type: "button", class: "btn ghost", onclick: () => run("持股") }, "登入"));
  else api("/api/me/holdings").then((x) => risk.isConnected && homeRisk(risk, x)).catch((e) => risk.isConnected && risk.replaceChildren(h("h4", {}, "你的風險"), homeNone(e.message)));
  api("/api/research/tracks").then((ts) => { if (trk.isConnected) trk.replaceWith(homeBox("策略追蹤", "追蹤", ...(ts.length ? ts.slice(0, 5).map((t) => { const l = t.last || {}; return homeRow(t.name, l.days ? pct(l.ret, 1) : "剛開始", cls(l.ret), "追蹤", l.days ? `${l.days} 個交易日，0050 ${l.bench_ret == null ? "—" : pct(l.bench_ret, 1)}${l.days < 60 ? "，天數還太少" : "，" + l.status}` : `${t.t0} 開始`); }) : [homeNone("還沒有在追蹤的策略（用假錢，不會真的下單）。")]))); })
    .catch(() => trk.isConnected && trk.replaceChildren(h("div", { class: "hm-h" }, h("h4", {}, "策略追蹤")), homeNone("策略研究引擎沒有回應。")));
}
function drawHomeTop(card, d) {
  const n = (d.ai && d.ai.notes) || {};
  card.replaceChildren(...[h("div", { class: "five-hd" }, h("h4", {}, "今天要注意"), h("span", { class: "muted" }, d.as_of), h("span", { class: "grow" }), ...cardAsk("home", d, card, drawHomeTop)),
    d.watch.length ? h("ul", { class: "hm-n" }, ...d.watch.map((x) => h("li", {}, h("button", { type: "button", onclick: () => run(x.go) }, x.text)))) : h("p", {}, "沒有特別的事。照原本的計畫就好，不用每天都做點什麼。"),
    d.fails.length ? h("p", { class: "five-vd" }, `這次抓不到：${d.fails.join("、")}。`) : null,
    aiNote(n.summary), aiNote(n.market), aiNote(n.calendar), n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, "這些由固定規則挑出來：大盤一天漲跌超過 2%、天氣混亂或往下、到價提醒、3 天內的除息、財報和大事。AI 只看得到公開資料，看不到你的持股。不是買賣建議。")].filter(Boolean));
}

/* ---------- 財報與除息行事曆 */
const CAL_K = [["", "全部"], ["ex", "除息"], ["earn", "財報"], ["macro", "經濟大事"]];
async function renderCal(i, body, p) {
  body.innerHTML = `<div class="loading">整理接下來 45 天的除息和財報日</div>`;
  const inp = h("input", { type: "text", value: p.calS || "", placeholder: "空白＝自選清單；或填 2330, 0056, NVDA", "aria-label": "要看哪幾檔" });
  const find = h("form", { class: "tr-find", onsubmit: (e) => { e.preventDefault(); setPane(i, { calS: inp.value.trim() }); } }, inp, h("button", { class: "btn ghost", type: "submit" }, "查"));
  const card = h("section", { class: "five plain rot" });
  try {
    const d = await api(`/api/divcal?${new URLSearchParams({ s: p.calS || "" })}`);
    if (S.panes[i].fn !== "CAL" || !body.isConnected) return;
    body.replaceChildren(find, card); drawCal(card, d);
  } catch (e) { if (S.panes[i].fn === "CAL") body.replaceChildren(find, h("div", { class: "errbox" }, e.message)); }
}
function drawCal(card, d, st = { k: "" }) {
  const n = (d.ai && d.ai.notes) || {}, re = (k) => drawCal(card, d, { k });
  const rows = d.rows.filter((r) => !st.k || r.kind === st.k || (st.k === "earn" && r.kind === "rule"));
  const when = (x) => (x.in === 0 ? "今天" : x.in === 1 ? "明天" : `還有 ${x.in} 天`), md = (s) => `${+s.slice(5, 7)}/${+s.slice(8, 10)}`;
  const days = [...new Set(rows.map((r) => r.date))];
  const TAG = { ex: "除息", earn: "財報", rule: "期限", macro: "經濟" };
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "接下來 45 天"), h("span", { class: "muted" }, `${d.as_of} 到 ${d.to}`), h("span", { class: "grow" }), ...cardAsk("divcal", d, card, (c, x) => drawCal(c, x, st))),
    ...d.points.map((x) => h("p", {}, x)), aiNote(n.summary),
    d.fails.length ? h("p", { class: "five-vd" }, `這次抓不到：${d.fails.join("、")}，所以可能有漏。`) : null,
    h("div", { class: "ec-view", role: "group", "aria-label": "要看哪一種" }, ...CAL_K.map(([k, l]) => h("button", { type: "button", class: "btn ghost" + (st.k === k ? " on" : ""), "aria-pressed": String(st.k === k), onclick: () => re(k) }, l))),
    rows.length ? h("div", { class: "cal-l" }, ...days.map((t) => { const rs = rows.filter((r) => r.date === t); return h("div", { class: "cal-d" }, h("div", { class: "cal-t" }, h("b", {}, md(t)), h("small", {}, `星期${rs[0].wd}`), h("small", {}, when(rs[0]))),
      h("div", { class: "cal-i" }, ...rs.map((r) => h("div", { class: "cal-r" }, h("span", { class: `cal-k ${r.kind}` }, TAG[r.kind]), h("div", {}, r.symbol ? h("button", { type: "button", class: "cal-s", onclick: () => run(r.symbol) }, r.name) : null, h("span", {}, r.symbol ? ` ${r.title}` : r.title), r.est ? h("span", { class: "cal-e" }, "未確定") : null, r.detail ? h("small", {}, r.detail) : null))))); })) : h("p", { class: "muted" }, "這段時間沒有查到。"),
    aiNote(n.ex), aiNote(n.earn), aiNote(n.macro), n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    d.quiet.length ? h("p", { class: "muted" }, `這 45 天沒查到日期：${d.quiet.join("、")}。不代表一定沒有，可能是還沒公布。`) : null,
    d.all.length ? h("details", { class: "jr-list" }, h("summary", {}, `全部已公布的台股除權息（${d.all.length} 檔）`), h("div", { class: "hold-scroll" }, h("table", { class: "five-tb pt-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "日期"), h("th", {}, "標的"), h("th", {}, "種類"), h("th", {}, "每股現金"))),
      h("tbody", {}, ...d.all.map((r) => h("tr", { class: "click" + (r.mine ? " on" : ""), onclick: () => run(r.code) }, h("td", {}, `${md(r.date)}（${when(r)}）`), h("td", {}, h("b", {}, r.code), ` ${r.name}`), h("td", {}, "除" + r.kind), h("td", {}, r.cash == null ? (r.kind === "權" ? "—" : "還沒公布") : nf(r.cash, 3)))))))) : null,
    h("div", { class: "five-bt" }, h("h5", {}, "新手怎麼看"),
      h("p", {}, h("b", {}, "除息不是多賺錢。"), "配 1 元，除息那天股價大約也會少 1 元。錢只是從股價搬到你的帳戶，還可能要繳稅。"),
      h("p", {}, h("b", {}, "財報日前後容易大漲大跌。"), "賺得多也可能跌，因為大家早就猜到了。看不懂的話，等公布完再看也可以。")),
    h("p", { class: "five-ft" }, "來源：證交所與櫃買中心的除權息預告表、Yahoo Finance、本終端的大事表。美股財報常在收盤後公布，換成台灣時間可能差一天。日期會改，重要的請再看公司公告。這裡看的是自選清單，不讀你的持股。不是買賣建議。")].filter(Boolean));
}

async function renderAlerts(i, body) {
  body.innerHTML = `<div class="loading">檢查現在的狀況</div>`;
  let d;
  try { d = await api("/api/alerts"); } catch (e) { if (S.panes[i].fn === "ALERTS") body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "ALERTS" || !body.isConnected) return;
  const on = { ...d.config.rules }, msg = h("span", { class: "five-err", role: "status" });
  const syms = h("input", { type: "text", value: d.config.symbols.map(ecCode).join(", "), "aria-label": "要看的標的", placeholder: "0050, VOO" });
  const save = h("button", { class: "btn", type: "submit" }, "儲存");
  const now = (k) => d.rows.filter((r) => r.rule === k).map((r) => h("p", { class: "muted" }, k === "drop" ? h("b", {}, r.name + "　") : "現在：", r.error ? `抓不到（${r.error}）` : r.now));
  const form = h("form", { class: "al-form", onsubmit: async (e) => {
    e.preventDefault(); save.disabled = true; msg.textContent = "";
    try { await api("/api/alerts", { method: "PUT", json: { rules: on, symbols: syms.value.split(/[,，、\s]+/).filter(Boolean) } }); flash("已儲存"); renderPane(i); }
    catch (err) { msg.textContent = err.message; save.disabled = false; }
  } }, ...d.rules.map((r) => h("div", { class: "al-row" },
    h("label", {}, h("input", { type: "checkbox", checked: on[r.key] ? true : null, onchange: (e) => { on[r.key] = e.target.checked; } }), h("span", {}, h("b", {}, r.name), h("small", {}, r.what))),
    r.key === "drop" ? h("div", { class: "al-sy" }, syms, h("small", { class: "muted" }, "自己填要看哪幾檔（最多 8 檔）。不會讀你的持股；這裡填的代號會出現在手機訊息裡。")) : null,
    d.config.rules[r.key] ? now(r.key) : null)), h("div", { class: "al-act" }, save, msg));
  const card = h("section", { class: "five plain rot" }, h("div", { class: "five-hd" }, h("h4", {}, "有事才通知")),
    h("p", {}, "只在狀況「改變」的那天提醒，一天最多一則，沒事就不傳。"),
    d.pulled ? h("p", { class: d.stale ? "five-vd" : "muted" }, d.stale ? `注意：Hermes 上次來檢查是 ${d.pulled.replace("T", " ")}，超過一天沒來了，提醒可能停了。` : `已接上 Hermes，上次檢查 ${d.pulled.replace("T", " ")}。`)
      : h("div", {}, h("p", { class: "five-vd" }, "還沒接上手機。在主機執行一次："), h("pre", { class: "al-cmd" }, "cd ~/fin-terminal && ./scripts/install-hermes-alerts.sh")),
    alPrice(i, d, S.panes[i]), h("h5", { class: "alp-h" }, "其他重大狀況"), form,
    h("div", { class: "five-bt" }, h("h5", {}, "傳過的提醒"), d.log.length ? h("div", {}, ...d.log.map((x) => h("div", { class: "al-log" }, h("b", {}, x.day), h("p", {}, x.text)))) : h("p", { class: "muted" }, "還沒有。")),
    h("p", { class: "five-ft" }, "文字由程式固定產生，不經過 AI。提醒是要你知道發生了什麼，不是買賣建議。"));
  body.replaceChildren(card);
}

/* ---------- 策略模擬追蹤 */
async function trackStart(i, spec) {
  const name = window.prompt ? window.prompt("追蹤名稱", spec.name || "未命名策略") : spec.name;
  if (name === null) return;
  try {
    const t = await api("/api/research/tracks", { method: "POST", json: { spec, name } });
    flash(`已開始追蹤「${t.name}」：每天收盤後自動更新，記錄寫進 Obsidian`);
    setPane(0, { fn: "TRACK", trk: t.id });
  } catch (e) { flash("開始追蹤失敗：" + e.message); }
}

/* ---------- 策略進化：一次改一個小地方，考試過了才問你要不要採用 */
/* 買賣時機測試：一次試幾千組數字，看是真的有用還是碰巧 */
const WHEN_R = [["ma", "均線交叉"], ["breakout", "突破新高"], ["kd", "KD"], ["rsi", "RSI"], ["boll", "布林通道"], ["macd", "MACD"], ["vol", "爆量突破"], ["frvp", "突破大量價位"], ["pull", "順勢回到大量價位"], ["all", "全部一起比"]];
async function renderWhen(i, body, p) {
  const sec = p.whS || "0050.TW", rule = p.whR || "ma", msg = h("span", { class: "five-err", role: "status" });
  const inp = h("input", { type: "text", placeholder: "換一檔：0050、台積電、VOO、BTC", "aria-label": "要測試哪一檔" });
  const find = h("form", { class: "tr-find", onsubmit: async (e) => { e.preventDefault(); if (!inp.value.trim()) return; const s = await resolveSec(inp.value); if (!s || isFund(s)) { msg.textContent = `找不到「${inp.value}」`; return; } setPane(i, { whS: s }); } }, inp, h("button", { class: "btn ghost", type: "submit" }, "測試"), msg);
  const bar = h("div", { class: "ranges" }, ...WHEN_R.map(([k, l]) => h("button", { class: k === rule ? "on" : "", onclick: () => setPane(i, { whR: k }) }, l)));
  const card = h("section", { class: "five plain rot" }, h("div", { class: "loading" }, `${showName(sec)}：試幾千組數字，再把漲跌順序打亂 199 次比對。第一次大約要幾秒到二十秒，看電腦有幾顆核心`));
  body.replaceChildren(find, bar, card);
  if (rule === "all") return whenAll(i, card, sec);
  try { const d = await api(`/api/timing?${new URLSearchParams({ s: sec, n: rule })}`); if (card.isConnected) drawWhen(card, d); }
  catch (e) { if (card.isConnected) card.replaceChildren(h("div", { class: "errbox" }, e.message)); }
}
/* 九種規則一次比：一種一種算，算好一種就多一列 */
async function whenAll(i, card, sec) {
  const rows = [], list = WHEN_R.filter(([k]) => k !== "all"), st = h("p", { class: "muted", role: "status" }), out = h("div", {});
  const go = h("button", { class: "btn", type: "button" }, "開始比較");
  card.replaceChildren(h("div", { class: "five-hd" }, h("h4", {}, `${showName(sec)}：哪一種指標比較有用？`)),
    h("p", {}, "網路上常看到「某某指標最爛、某某指標最強」的排名。這裡用同一套考試，讓你自己看。"),
    h("p", { class: "muted" }, "九種大約要半分鐘到兩分鐘，今天算過的會直接用。"), go, st, out);
  const draw = () => { rows.sort((a, b) => (b.d ? b.pass : -1) - (a.d ? a.pass : -1) || (b.d ? b.gap : 0) - (a.d ? a.gap : 0));
    const hold = (rows.find((r) => r.d) || {}).d;
    out.replaceChildren(h("div", { class: "hold-scroll" }, h("table", { class: "five-tb pt-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "規則"), h("th", {}, "過幾關"), h("th", {}, "以前：每年"), h("th", {}, "沒看過的：每年"), h("th", {}, "最多跌"), h("th", {}, "空手時間"))),
      h("tbody", {}, ...rows.map((r) => (r.d ? h("tr", {}, h("td", {}, h("button", { class: "linkish", type: "button", onclick: () => setPane(i, { whR: r.k }) }, r.l)), h("td", {}, `${r.pass}／4`), h("td", { class: cls(r.d.old.me.cagr) }, pct(r.d.old.me.cagr, 1)), h("td", { class: cls(r.d.new.me.cagr) }, pct(r.d.new.me.cagr, 1)), h("td", {}, pct(r.d.old.me.mdd, 0)), h("td", {}, `${nf(100 - r.d.old.in, 0)}%`))
        : h("tr", {}, h("td", {}, r.l), h("td", { colspan: "5", class: "muted", style: "text-align:left;white-space:normal" }, r.err)))),
        hold ? h("tr", { class: "on" }, h("td", {}, h("b", {}, "一直抱著")), h("td", {}, "—"), h("td", { class: cls(hold.old.hold.cagr) }, pct(hold.old.hold.cagr, 1)), h("td", { class: cls(hold.new.hold.cagr) }, pct(hold.new.hold.cagr, 1)), h("td", {}, pct(hold.old.hold.mdd, 0)), h("td", {}, "0%")) : ""))),
      h("p", { class: "muted" }, "跌得比較淺，常常只是因為空手的時間多。點規則名稱看細節。")); };
  go.addEventListener("click", async () => { go.disabled = true; rows.length = 0;
    for (const [k, l] of list) { if (!card.isConnected) return; st.textContent = `正在算 ${l}（${rows.length + 1}／${list.length}）`;
      try { const d = await api(`/api/timing?${new URLSearchParams({ s: sec, n: k })}`), pass = d.gates.filter((q) => q.ok).length; rows.push({ k, l, d, pass, gap: d.new.me.cagr - d.new.hold.cagr }); } catch (e) { rows.push({ k, l, err: e.message }); }
      if (card.isConnected) draw(); }
    const ok = rows.filter((r) => r.d && r.pass === 4).map((r) => r.l);
    st.textContent = ok.length ? `四關都過的：${ok.join("、")}。一次試九種，還是可能有一種碰巧過關，換幾檔再看。` : "沒有一種四關都過。這檔用這些指標進出，看不出來會比一直抱著好。"; go.remove(); });
}
function whenMap(d) {
  const nA = d.A.length, nB = d.B.length, cv = h("canvas", { class: "wh-map", role: "img", "aria-label": `${d.n} 組數字的結果，${Math.round(d.beat)}% 比一直抱著好` }), tip = h("p", { class: "muted wh-tip" }, "點一格看數字。");
  const lim = Math.max(0.15, ...d.grid.flat().filter((v) => v != null).map(Math.abs)), mark = (c, [a, b], w, h0, col) => { c.strokeStyle = col; c.lineWidth = 2; c.strokeRect(a * w - 2, (nB - 1 - b) * h0 - 2, w + 4, h0 + 4); };
  const paint = () => { const W = cv.clientWidth, H = cv.clientHeight, k = devicePixelRatio || 1; if (!W) return; cv.width = W * k; cv.height = H * k; const c = cv.getContext("2d"); c.scale(k, k);
    const w = W / nA, h0 = H / nB;
    d.grid.forEach((row, a) => row.forEach((v, b) => { if (v == null) return; const t = Math.min(1, Math.abs(v) / lim); c.fillStyle = `rgba(${v >= 0 ? "10,132,255" : "255,159,10"},${0.12 + 0.88 * t})`; c.fillRect(a * w, (nB - 1 - b) * h0, w + 0.5, h0 + 0.5); }));
    mark(c, d.best, w, h0, cssVar("--muted")); mark(c, d.pick, w, h0, cssVar("--text")); };
  cv.addEventListener("click", (e) => { const r = cv.getBoundingClientRect(), a = Math.min(nA - 1, Math.floor((e.clientX - r.left) / r.width * nA)), b = nB - 1 - Math.min(nB - 1, Math.floor((e.clientY - r.top) / r.height * nB)), v = d.grid[a][b];
    tip.textContent = `${d.ga} ${d.A[a]}、${d.gb} ${d.B[b]}：` + (v == null ? "買賣次數太少，或這組數字不成立" : `${v >= 0 ? "比一直抱著好" : "比一直抱著差"}（夏普值差 ${v > 0 ? "+" : ""}${v.toFixed(2)}）`); });
  requestAnimationFrame(paint); new ResizeObserver(paint).observe(cv);
  return h("div", {}, cv, h("div", { class: "wh-ax" }, h("span", {}, `← ${d.ga} ${d.A[0]}`), h("span", {}, `${d.A[nA - 1]} →`)), h("p", { class: "muted" }, `往右是「${d.ga}」變大，往上是「${d.gb}」變大（${d.B[0]}～${d.B[nB - 1]}）。`),
    h("div", { class: "hm-lg" }, h("span", {}, h("i", { class: "dca-dot", style: "background:#0a84ff" }), "比一直抱著好"), h("span", {}, h("i", { class: "dca-dot", style: "background:#ff9f0a" }), "比較差"), h("span", {}, "黑框或白框：選來考試的那組"), h("span", {}, "灰框：以前的第一名")), tip);
}
function drawWhen(card, d) {
  const n = (d.ai && d.ai.notes) || {}, box = h("div", { class: "br-chart ec-chart" }), c1 = (v) => pct(v, 1);
  const tr = (nm, x, on) => h("tr", { class: on ? "on" : "" }, h("td", { class: "tr-r" }, h("b", {}, nm)), ...["old", "new"].flatMap((k) => [h("td", { class: cls(d[k][x].cagr) }, c1(d[k][x].cagr)), h("td", {}, c1(d[k][x].mdd))]));
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, `${showName(d.symbol)}：${d.rule_name}`), h("span", { class: "five-d" }, d.ok ? "四關都過" : "沒有通過"), h("span", { class: "muted" }, `${d.from} 到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("timing", d, card, drawWhen)),
    h("p", { class: "five-vd" }, d.text), h("p", { class: "muted" }, d.what), aiNote(n.summary),
    h("div", { class: "evo-g" }, ...d.gates.map((q) => h("p", {}, h("b", { class: q.ok ? "ok" : "bad" }, q.ok ? "過" : "沒過"), h("span", {}, q.name, h("small", {}, q.text))))),
    aiNote(n.luck),
    d.weather ? h("div", { class: "five-bt" }, h("h5", {}, "分開看不同的市場天氣"), h("p", { class: "five-vd" }, d.weather.text),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb pt-tb" }, h("thead", {}, h("tr", {}, ...["天氣", "占多少日子", "出現幾段", "這個方法", "一直抱著"].map((t) => h("th", {}, t)))),
        h("tbody", {}, ...d.weather.rows.map((x) => h("tr", {}, h("td", { class: "tr-r" }, h("i", { class: "we-dot " + x.key }), h("b", {}, x.name)), h("td", {}, `${nf(x.share, 0)}%`), h("td", {}, x.runs), h("td", { class: cls(x.me) }, c1(x.me)), h("td", { class: cls(x.hold) }, c1(x.hold))))))),
      h("p", { class: "muted" }, "兩欄都換算成一年，包含沒看過的那段。混在一起的結論，分開看可能會相反，這叫辛普森悖論。出現的段數越少，越可能只是碰巧。")) : null,
    h("div", { class: "five-bt" }, h("h5", {}, `${nf(d.n, 0)} 組數字一次看完`), h("p", {}, "要找的是一大片藍色，不是單獨一格。只有一格很藍、旁邊都不行，多半是碰巧。"), whenMap(d)),
    h("div", { class: "five-bt" }, h("h5", {}, "挑出來的那組，實際走一遍"), h("p", {}, h("b", {}, d.pick_text), "。選它是因為附近的數字也不差，不是因為它第一名。"),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb pt-tb" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "以前：每年"), h("th", {}, "最多跌"), h("th", {}, "沒看過的：每年"), h("th", {}, "最多跌"))), h("tbody", {}, tr("這個方法", "me", true), tr("一直抱著", "hold"), tr("以前的第一名", "best")))),
      h("p", { class: "muted" }, `${d.cut} 以後就是「沒看過的那段」，挑數字時沒有用到。這個方法在以前那段有 ${nf(d.old.in, 0)}% 的時間抱著、買了 ${d.old.trades} 次；沒看過的那段是 ${nf(d.new.in, 0)}%、${d.new.trades} 次。`), box, h("p", { class: "muted" }, "1 是一開始的錢。藍線是這個方法，灰線是一直抱著，箭頭是沒看過的那段開始的地方。"), aiNote(n.exam)),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("div", { class: "five-bt" }, h("h5", {}, "為什麼第一名不能信"), h("p", {}, `一次試 ${nf(d.n, 0)} 組，就算股價完全沒有規律，也一定有幾組看起來很厲害。所以這裡把這檔每天的漲跌順序打亂，再全部重試，看碰巧能好到什麼程度。`),
      h("p", {}, `你也可以自己騙自己：九種規則、很多檔股票輪流試，總會有一個「四關都過」。測得越多，越要懷疑。`)),
    h("p", { class: "five-ft" }, `收盤後看訊號，隔天開盤才買賣；空手的錢不算利息。成本：${d.cost}。價格已還原配息。${d.index ? "指數不能直接買，只能當參考。" : ""}過去的結果不代表以後，不是買賣建議。`)].filter(Boolean));
  requestAnimationFrame(() => { if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false, localization: { locale: "zh-TW", priceFormatter: (v) => v.toFixed(2) } });
    const o = { lineWidth: 2, priceLineVisible: false }, b = ch.addLineSeries({ ...o, color: cssVar("--muted") }), a = ch.addLineSeries({ ...o, color: "#0a84ff" });
    b.setData(d.curve.map((x) => ({ time: x.t, value: x.b }))); a.setData(d.curve.map((x) => ({ time: x.t, value: x.a })));
    const t = (d.curve.find((x) => x.t >= d.cut) || {}).t; if (t) a.setMarkers([{ time: t, position: "aboveBar", shape: "arrowDown", color: cssVar("--text"), text: "沒看過的" }]);
    ch.timeScale().fitContent(); });
}
/* 動能輪動：每月換到最近漲最多的幾檔 */
const MOMO_SETS = [["FAANG", "META,AAPL,AMZN,NFLX,GOOGL"], ["台股權值股", "2330.TW,2317.TW,2454.TW,2308.TW,2881.TW"], ["美股各產業 ETF", "XLK,XLF,XLV,XLE,XLI,XLP,XLY,XLU,XLB"], ["各國股市 ETF", "SPY,EWJ,EWG,EWU,EWT,EWY,EEM"]];
async function renderMomo(i, body, p) {
  const s = p.moS || MOMO_SETS[0][1], [L, K] = (p.moN || "6-1").split("-").map(Number), msg = h("span", { class: "five-err", role: "status" });
  const inp = h("input", { type: "text", value: s.split(",").map(ecCode).join(" "), "aria-label": "要輪流換的名單，3 到 12 檔" });
  const find = h("form", { class: "tr-find mo-find", onsubmit: async (e) => { e.preventDefault(); const out = []; msg.textContent = "";
    for (const x of inp.value.split(/[,，、\s]+/).filter(Boolean)) { const r = await resolveSec(x); if (!r || isFund(r)) { msg.textContent = `找不到「${x}」`; return; } if (!out.includes(r)) out.push(r); }
    if (out.length < 3 || out.length > 12) { msg.textContent = "要放 3～12 檔"; return; } setPane(i, { moS: out.join(",") }); } }, inp, h("button", { class: "btn ghost", type: "submit" }, "測試"), msg);
  const sets = h("div", { class: "ranges" }, ...MOMO_SETS.map(([l, v]) => h("button", { class: v === s ? "on" : "", onclick: () => setPane(i, { moS: v }) }, l)));
  const sel = (label, opts, v, f) => h("label", { class: "mo-sel" }, label, h("select", { onchange: (e) => setPane(i, { moN: f(e.target.value) }) }, ...opts.map(([x, t]) => h("option", { value: x, ...(x === v ? { selected: "" } : {}) }, t))));
  const opt = h("div", { class: "mo-opt" }, sel("看過去", Array.from({ length: 12 }, (_, q) => [q + 1, `${q + 1} 個月`]), L, (v) => `${v}-${K}`), sel("每月抱", [1, 2, 3].map((q) => [q, `最強的 ${q} 檔`]), K, (v) => `${L}-${v}`));
  const card = h("section", { class: "five plain rot" }, h("div", { class: "loading" }, "抓每一檔的歷史價格，再隨便挑 2,000 次來比對"));
  body.replaceChildren(find, sets, opt, card);
  try { const d = await api(`/api/momo?${new URLSearchParams({ s, n: `${L}-${K}` })}`); if (card.isConnected) drawMomo(card, d); }
  catch (e) { if (card.isConnected) card.replaceChildren(h("div", { class: "errbox" }, e.message)); }
}
function drawMomo(card, d) {
  const n = (d.ai && d.ai.notes) || {}, box = h("div", { class: "br-chart ec-chart" }), c1 = (v) => pct(v, 1), top = Math.max(...d.look.map((x) => Math.abs(x.cagr)), Math.abs(d.hold.cagr), 1);
  const tr = (nm, x, on) => h("tr", { class: on ? "on" : "" }, h("td", { class: "tr-r" }, h("b", {}, nm)), h("td", { class: cls(x.cagr) }, c1(x.cagr)), h("td", {}, c1(x.mdd)), h("td", {}, x.x >= 100 ? nf(x.x, 0) : nf(x.x, 1)));
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, `每月換到最強的 ${d.K} 檔`), h("span", { class: "five-d" }, d.ok ? "四關都過" : "沒有通過"), h("span", { class: "muted" }, `${d.from} 到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("momo", d, card, drawMomo)),
    h("p", { class: "five-vd" }, d.text), h("p", { class: "muted" }, `做法：每個月底，把 ${d.names.join("、")} 按過去 ${d.L} 個月的漲幅排名，下個月第一個交易日換到最前面的 ${d.K} 檔。「漲的容易繼續漲」這個現象叫動能。`), aiNote(n.summary),
    h("div", { class: "evo-g" }, ...d.gates.map((q) => h("p", {}, h("b", { class: q.ok ? "ok" : "bad" }, q.ok ? "過" : "沒過"), h("span", {}, q.name, h("small", {}, q.text))))), aiNote(n.luck),
    h("div", { class: "five-bt" }, h("h5", {}, "實際走一遍"), h("div", { class: "hold-scroll" }, h("table", { class: "five-tb pt-tb" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "每年"), h("th", {}, "最多跌"), h("th", {}, "1 元變成"))), h("tbody", {}, tr("這個方法", d.me, true), tr("平均買、一直抱著", d.hold)))),
      box, h("p", { class: "muted" }, `1 是一開始的錢，直軸每一格是同樣的倍數。藍線是這個方法，灰線是平均抱著。平均一年換 ${nf(d.switches, 1)} 次，最差的一個月 ${c1(d.worst)}。`)),
    h("div", { class: "five-bt mo-peek" }, h("h5", {}, "最大的陷阱：名單是現在才挑的"), h("p", {}, "你會想到這幾檔，是因為它們後來很成功。當年一樣有名、後來變差的公司，不會出現在名單裡，所以結果一定偏好。想避開這個問題，可以改試「美股各產業 ETF」，產業分類不是事後挑的贏家。"),
      ...d.each.map((x) => h("div", { class: "mo-r" }, h("span", {}, x.name), h("b", {}, `1 元變 ${x.x >= 100 ? nf(x.x, 0) : nf(x.x, 1)} 元`), h("small", {}, `抱過 ${x.months} 個月`))), aiNote(n.peek)),
    h("div", { class: "five-bt" }, h("h5", {}, "換個月數，結果差多少？"), h("p", {}, "如果只有某一個月數特別好，多半是碰巧。"),
      ...d.look.map((x) => h("div", { class: "mo-l" + (x.n === d.L ? " on" : "") }, h("span", {}, `${x.n} 個月`), h("i", {}, h("em", { style: `width:${Math.max(1, Math.abs(x.cagr) / top * 100)}%;background:${x.ok ? "#0a84ff" : "#ff9f0a"}` })), h("b", {}, c1(x.cagr)))),
      h("div", { class: "hm-lg" }, h("span", {}, h("i", { class: "dca-dot", style: "background:#0a84ff" }), `比平均抱著（每年 ${c1(d.hold.cagr)}）多`), h("span", {}, h("i", { class: "dca-dot", style: "background:#ff9f0a" }), "比較少"))),
    h("details", { class: "jr-list" }, h("summary", {}, "最近 12 個月抱過什麼"), h("table", { class: "five-tb" }, h("tbody", {}, ...d.held.slice().reverse().map((x) => h("tr", {}, h("td", {}, x.m), h("td", {}, x.s.join("、")), h("td", { class: cls(x.r) }, c1(x.r))))))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, `大家都有價格才開始算，最晚的是 ${d.late.name}（${d.late.from}），再往後留 12 個月來排名，最多看 20 年。成本：${d.cost.join("；")}。沒有算所得稅；換得越勤，稅通常越多。價格已還原配息。${d.mixed ? "名單裡有不同幣別，沒有算匯率。" : ""}過去的結果不代表以後，不是買賣建議。`)].filter(Boolean));
  requestAnimationFrame(() => { if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false, localization: { locale: "zh-TW", priceFormatter: (v) => (v >= 100 ? nf(v, 0) : v.toFixed(2)) } });
    ch.priceScale("right").applyOptions({ mode: 1 });
    const o = { lineWidth: 2, priceLineVisible: false }, b = ch.addLineSeries({ ...o, color: cssVar("--muted") }), a = ch.addLineSeries({ ...o, color: "#0a84ff" });
    b.setData(d.curve.map((x) => ({ time: x.t, value: x.b }))); a.setData(d.curve.map((x) => ({ time: x.t, value: x.a }))); ch.timeScale().fitContent(); });
}
/* 一串代號的輸入框（分散、去年冠軍共用） */
function secList(i, val, key, lo, hi, btn) {
  const msg = h("span", { class: "five-err", role: "status" }), inp = h("input", { type: "text", value: val.split(",").filter(Boolean).map(ecCode).join(" "), placeholder: "2330 0050 VT", "aria-label": `名單，${lo} 到 ${hi} 檔` });
  return h("form", { class: "tr-find mo-find", onsubmit: async (e) => { e.preventDefault(); const out = []; msg.textContent = "";
    for (const x of inp.value.split(/[,，、\s]+/).filter(Boolean)) { const r = await resolveSec(x); if (!r || isFund(r)) { msg.textContent = `找不到「${x}」`; return; } if (!out.includes(r)) out.push(r); }
    if (out.length < lo || out.length > hi) { msg.textContent = `要放 ${lo}～${hi} 檔`; return; } setPane(i, { [key]: out.join(",") }); } }, inp, h("button", { class: "btn ghost", type: "submit" }, btn), msg);
}
/* 真的有分散嗎：預設用自己的持股（只在本機算，沒有 AI 按鈕）；自己打的名單才可以請 AI 解釋 */
async function renderDiverse(i, body, p) {
  const s = p.dvS || "", card = h("section", { class: "five plain rot", "aria-label": "分散檢查" }, h("div", { class: "loading" }, "比較每一檔每週的漲跌"));
  const tabs = h("div", { class: "ranges" }, h("button", { class: s ? "" : "on", onclick: () => setPane(i, { dvS: "" }) }, "我的持股"), ...[["五檔台灣大型股", "2330.TW,2317.TW,2454.TW,2308.TW,2881.TW"], ["股票＋黃金＋美債", "0050.TW,VT,GLD,TLT"]].map(([l, v]) => h("button", { class: s === v ? "on" : "", onclick: () => setPane(i, { dvS: v }) }, l)));
  body.replaceChildren(secList(i, s, "dvS", 2, 15, "檢查這幾檔"), tabs, card);
  try { const d = await api(s ? `/api/diverse?${new URLSearchParams({ s })}` : "/api/me/diverse"); if (card.isConnected) drawDiverse(card, d); }
  catch (e) { if (card.isConnected) card.replaceChildren(h("div", { class: "errbox" }, e.message), s ? "" : h("p", { class: "muted" }, "也可以在上面直接打幾檔來檢查，或先到「持股」登入。")); }
}
function dots(n, like) {   // 上面一排是檔數，下面一排是「其實像幾檔」
  const W = 340, g = Math.min(34, (W - 20) / n), r = g * 0.38, row = (y, k, full) => Array.from({ length: Math.ceil(k) }, (_, q) => { const f = full ? 1 : Math.min(1, like - q), x = 14 + g * q + r;
    return `<circle cx="${x}" cy="${y}" r="${r}" fill="none" stroke="var(--muted)" stroke-width="1" opacity=".5"/><clipPath id="dv${q}${full ? "a" : "b"}"><rect x="${x - r}" y="${y - r}" width="${2 * r * f}" height="${2 * r}"/></clipPath><circle cx="${x}" cy="${y}" r="${r}" fill="${full ? "var(--muted)" : "#0a84ff"}" clip-path="url(#dv${q}${full ? "a" : "b"})"/>`; }).join("");
  const el = h("div", { class: "dv-dots", role: "img", "aria-label": `${n} 檔，其實像 ${like.toFixed(1)} 檔` });
  el.innerHTML = `<svg viewBox="0 0 ${W} 132"><text x="14" y="16">你看到的：${n} 檔</text>${row(38, n, true)}<text x="14" y="84">其實像：${like.toFixed(1)} 檔</text>${row(106, like, false)}</svg>`;
  return el;
}
function drawDiverse(card, d) {
  const n = (d.ai && d.ai.notes) || {}, K = d.names.length, bar = (v, c) => h("i", { class: "dv-b" }, h("em", { style: `width:${Math.max(1, Math.min(100, v))}%;background:${c}` }));
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, d.mine ? "我的持股真的有分散嗎？" : "這幾檔真的有分散嗎？"), h("span", { class: "five-d" }, d.label), h("span", { class: "muted" }, `${d.from} 到 ${d.as_of}`), h("span", { class: "grow" }), ...(d.mine ? [] : cardAsk("diverse", d, card, drawDiverse))),
    dots(d.n, d.like), h("p", { class: "five-vd" }, d.text), aiNote(n.summary), h("div", { class: "five-list" }, ...d.items.map((it) => cardRow(it, n[it.key]))),
    h("div", { class: "five-bt" }, h("h5", {}, "錢放在哪裡，震盪就從哪裡來？"), h("div", { class: "dv-r dv-h" }, h("span", {}, ""), h("span", { class: "muted" }, "佔多少錢"), h("span", { class: "muted" }, "佔多少震盪")), ...d.rows.map((x) => h("div", { class: "dv-r" }, h("span", {}, x.name), h("span", {}, bar(x.w, cssVar("--muted")), `${nf(x.w, 0)}%`), h("span", {}, bar(x.risk, "#ff9f0a"), `${nf(x.risk, 0)}%`)))),
    h("div", { class: "five-bt" }, h("h5", {}, "誰和誰常常一起動？"), h("p", {}, `最像的是 ${d.most.a} 和 ${d.most.b}（${d.most.c.toFixed(2)}），最不像的是 ${d.least.a} 和 ${d.least.b}（${d.least.c.toFixed(2)}）。1 是完全同步，0 是各走各的，負的是常常相反。`),
      K <= 10 ? h("div", { class: "hold-scroll" }, h("table", { class: "five-tb dv-m" }, h("thead", {}, h("tr", {}, h("th", {}, ""), ...d.names.map((x) => h("th", {}, x)))), h("tbody", {}, ...d.corr.map((row, a) => h("tr", {}, h("th", {}, d.names[a]), ...row.map((v, b) => h("td", { style: a === b ? "" : `background:rgba(${v >= 0 ? "10,132,255" : "255,159,10"},${(Math.abs(v) * 0.55).toFixed(2)})` }, a === b ? "" : v.toFixed(2)))))))) : null,
      h("p", { class: "muted" }, `全部放在一起，一年的震盪約 ${nf(d.vol, 0)}%；如果它們完全同步，會是 ${nf(d.alone, 0)}%。中間的差距就是分散幫你省下來的。`)),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, d.mine ? h("p", { class: "muted" }, "用到你的真實持股，所以只在這台主機計算，沒有請 AI 解釋，也不會存檔。想要 AI 解釋，可以在上面自己打幾檔來看。") : aiFoot(d.ai),
    h("p", { class: "five-ft" }, `用最近 ${d.weeks} 週的每週漲跌計算${d.mine ? "，比重是現在的市值" : "，每檔放一樣多"}。外幣資產換成台幣${d.plain.length ? `（${d.plain.join("、")} 抓不到匯率，用原幣）` : ""}。${d.skipped && d.skipped.length ? `沒有算進來：${d.skipped.join("、")}。` : ""}ETF 裡面本來就有很多檔，這裡只看它們會不會一起動。過去各走各的，以後不一定。不是買賣建議。`)].filter(Boolean));
}
/* 大跌有多常見 */
/* ---------- 美債比較：5、10、20、30 年期 */
async function renderUst(i, body, p) {
  const n = p.usN || "5y", card = h("section", { class: "five plain", "aria-label": "美債比較" }, h("div", { class: "loading" }, "抓美國公債殖利率"));
  body.replaceChildren(h("div", { class: "ranges" }, ...[["1y", "1年"], ["3y", "3年"], ["5y", "5年"], ["10y", "10年"], ["max", "1990 年起"]].map(([k, l]) => h("button", { class: k === n ? "on" : "", onclick: () => setPane(i, { usN: k }) }, l))), card);
  try { const d = await api(`/api/ust?n=${n}`); if (card.isConnected) drawUst(card, d); } catch (e) { if (card.isConnected) card.replaceChildren(h("div", { class: "errbox" }, e.message)); }
}
function ustCurve(d, now) {      // 橫軸＝幾年期，三條線：現在、1 個月前、1 年前
  const W = 460, H = 270, L = 44, R = 14, T = 14, B = 34, mut = cssVar("--muted"), lines = [[(r) => r.value, now, ""], [(r) => r.ago["1 個月"], mut, "6 4"], [(r) => r.ago["1 年"], mut, "1 5"]];
  const all = lines.flatMap(([f]) => d.rows.map(f)).filter((v) => v != null), pad = Math.max(0.1, (Math.max(...all) - Math.min(...all)) * 0.15), lo = Math.min(...all) - pad, hi = Math.max(...all) + pad;
  const x = (y) => L + (W - L - R) * (y - 3) / 28, y = (v) => T + (H - T - B) * (hi - v) / (hi - lo);
  let g = ""; for (let k = 0; k < 4; k++) { const v = lo + (hi - lo) * (k + 0.5) / 4; g += `<line class="gl" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v.toFixed(2)}</text>`; }
  lines.slice().reverse().forEach(([f, c, dash]) => { const P = d.rows.filter((r) => f(r) != null); g += `<path fill="none" stroke="${c}" stroke-width="${dash ? 1.8 : 2.8}" stroke-dasharray="${dash}" stroke-linecap="round" d="${P.map((r, k) => `${k ? "L" : "M"}${x(r.y)} ${y(f(r))}`).join("")}"/>`; if (!dash) g += P.map((r) => `<circle cx="${x(r.y)}" cy="${y(f(r))}" r="4" fill="${c}"/>`).join(""); });
  g += d.rows.map((r) => `<text x="${x(r.y)}" y="${H - 10}" text-anchor="middle">${r.y} 年</text>`).join("");
  return h("div", { class: "us-cv", role: "img", "aria-label": d.curve, html: `<svg viewBox="0 0 ${W} ${H}">${g}</svg><div class="us-lg"><span style="color:${now}">━ 現在</span><span class="muted">╌ 1 個月前</span><span class="muted">··· 1 年前</span></div>` });
}
function drawUst(card, d) {
  const n = (d.ai && d.ai.notes) || {}, col = kcEmaColors(), C = (r) => col[[5, 10, 20, 30].indexOf(r.y)], pp = (v) => (v == null ? "—" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}`), pc = (v) => (v == null ? "—" : pct(v, 1));
  const box = h("div", { class: "us-ch" }), mv = h("div"), lab = h("b", {}), top = Math.max(...d.rows.flatMap((r) => r.moves.map(Math.abs)));
  const move = (k) => { const v = d.moves[k]; lab.textContent = v === 0 ? "殖利率不變" : `殖利率${v > 0 ? "升" : "降"} ${Math.abs(v)} 個百分點`;
    mv.replaceChildren(...d.rows.map((r) => { const m = r.moves[k]; return h("div", { class: "us-mv" }, h("span", {}, r.name), h("div", { class: "t" }, h("i", { style: `width:${Math.abs(m) / top * 50}%;${m >= 0 ? "left" : "right"}:50%;background:${C(r)}` })), h("b", { class: Math.abs(m) < 0.05 ? "" : cls(m) }, Math.abs(m) < 0.05 ? "0%" : pct(m, 1))); })); };
  const sl = h("input", { type: "range", min: 0, max: d.moves.length - 1, step: 1, value: d.moves.indexOf(1), "aria-label": "殖利率變動幾個百分點", oninput: (e) => move(+e.target.value) }); move(+sl.value);
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "借錢給美國政府，一年拿多少利息？"), h("span", { class: "muted" }, `資料到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("ust", d, card, drawUst)),
    aiNote(n.summary),
    h("div", { class: "us-cards" }, ...d.rows.map((r) => h("div", { class: "us-c", style: `--c:${C(r)}` }, h("span", {}, r.name), h("b", { class: "v" }, r.value.toFixed(2) + "%"),
      ...Object.entries(r.chg).map(([k, v]) => h("p", {}, `比 ${k}前 ${pp(v)}`)), h("div", { class: "bar", role: "img", "aria-label": `近 10 年最低 ${r.lo.toFixed(2)}%，最高 ${r.hi.toFixed(2)}%` }, h("i", { style: `left:${r.hi > r.lo ? (r.value - r.lo) / (r.hi - r.lo) * 100 : 50}%` })),
      h("p", {}, `近 10 年 ${r.lo.toFixed(2)}～${r.hi.toFixed(2)}%，${r.pos < 3 ? "現在接近最低" : r.pos > 97 ? "現在接近最高" : `現在比 ${Math.round(r.pos)}% 的日子高`}`)))),
    aiNote(n.change),
    h("div", { class: "us-2" }, h("div", {}, h("h5", {}, `殖利率走勢：${d.range_name}`), h("div", { class: "us-lg" }, ...d.rows.map((r) => h("span", {}, h("i", { class: "dca-dot", style: `background:${C(r)}` }), " " + r.name))), box),
      h("div", {}, h("h5", {}, "殖利率曲線：借越久，利息越高嗎？"), ustCurve(d, col[2]), h("p", {}, d.curve), aiNote(n.curve))),
    h("div", { class: "five-bt" }, h("h5", {}, "利率一動，債券價格會差多少？"), h("p", {}, "殖利率上升，手上的債券就會跌價，方向相反。拉拉看："),
      h("div", { class: "us-sl" }, sl, lab), mv, h("p", { class: "five-vd" }, d.risk), h("p", {}, d.even), aiNote(n.risk)),
    d.etfs.length ? h("div", { class: "five-bt" }, h("h5", {}, "對應的 ETF，以前實際怎樣？"), h("div", { class: "hold-scroll" }, h("table", { class: "five-tb kd-tb" }, h("thead", {}, h("tr", {}, ...["年期", "ETF", "裝的債券", "近 1 年", "近 3 年", "近 5 年", "最深跌過"].map((x) => h("th", {}, x)))),
      h("tbody", {}, ...d.etfs.map((e) => h("tr", {}, h("td", {}, `${e.y} 年`), h("td", {}, h("button", { class: "linkish", type: "button", onclick: () => run(e.symbol) }, e.symbol)), h("td", { class: "muted" }, e.span), h("td", { class: cls(e.r1) }, pc(e.r1)), h("td", { class: cls(e.r3) }, pc(e.r3)), h("td", { class: cls(e.r5) }, pc(e.r5)), h("td", {}, pc(e.mdd))))))),
      aiNote(n.etf), h("p", { class: "muted" }, "ETF 裝的是一整段年期的債券，只是最接近，不會剛好等於那個年期。含配息、以美元計算；用台幣買還要看匯率。「最深跌過」看最近 10 年。"),
      h("button", { class: "btn ghost", type: "button", onclick: () => run("ETF比較 00697B 00679B 00687B") }, "看台灣買得到的美債 ETF")) : null,
    d.errors.length ? h("p", { class: "five-vd" }, `這次抓不到：${d.errors.join("；")}`) : null,
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, "資料來源：FRED（美國聯準會），每個交易日一筆，晚一天左右。30 年期在 2002 到 2006 年停發過，那段沒有資料。價格變化假設今天用票面價買、殖利率馬上變動。放到到期能拿回本金，但債券 ETF 沒有到期日。不是買賣建議。")].filter(Boolean));
  requestAnimationFrame(() => {
    if (!box.isConnected) return;
    const ch = LightweightCharts.createChart(box, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false, localization: { locale: "zh-TW", priceFormatter: (v) => v.toFixed(2) + "%" } });
    d.rows.forEach((r) => { const Y = d.series[String(r.y)]; ch.addLineSeries({ color: C(r), lineWidth: 2, priceLineVisible: false, lastValueVisible: true }).setData(d.t.map((t, k) => (Y[k] == null ? { time: t } : { time: t, value: Y[k] }))); });
    ch.timeScale().fitContent();
  });
}

async function renderCrash(i, body, p) {
  const s = p.crS || "0050.TW", n = p.crN || "1", card = h("section", { class: "five plain rot" }, h("div", { class: "loading" }, "翻出這檔最慘的日子"));
  body.replaceChildren(secFind(i, s, "crS"), h("div", { class: "ranges" }, ...[["1", "一天跌多少"], ["5", "一週跌多少"]].map(([k, l]) => h("button", { class: k === n ? "on" : "", onclick: () => setPane(i, { crN: k }) }, l)), ...[["0050", "0050.TW"], ["台積電", "2330.TW"], ["S&P 500", "SPY"], ["比特幣", "BTC-USD"]].map(([l, v]) => h("button", { class: v === s ? "on" : "", onclick: () => setPane(i, { crS: v }) }, l))), card);
  try { const d = await api(`/api/crash?${new URLSearchParams({ s, n })}`); if (card.isConnected) drawCrash(card, d); } catch (e) { if (card.isConnected) card.replaceChildren(h("div", { class: "errbox" }, e.message)); }
}
function secFind(i, s, key) {
  const msg = h("span", { class: "five-err", role: "status" }), inp = h("input", { type: "text", value: ecCode(s), "aria-label": "要看哪一檔" });
  return h("form", { class: "tr-find mo-find", onsubmit: async (e) => { e.preventDefault(); const r = await resolveSec(inp.value.trim()); if (!r || isFund(r)) { msg.textContent = `找不到「${inp.value}」`; return; } setPane(i, { [key]: r }); } }, inp, h("button", { class: "btn ghost", type: "submit" }, "查"), msg);
}
function crashFig(d) {   // 對數刻度：一年幾次。橘＝估計（含範圍），灰虛線＝鐘形曲線，黑點＝真的發生過
  const W = 360, H = 210, L = 74, R = 10, T = 14, B = 34, ks = d.rows, lo = -4, hi = Math.ceil(Math.log10(Math.max(...ks.map((x) => x.hi), 10)));
  const x = (k) => L + (W - L - R) * (ks.length < 2 ? 0.5 : k / (ks.length - 1)) * 0.94 + 8, y = (v) => T + (H - T - B) * (hi - Math.max(lo, Math.min(hi, Math.log10(Math.max(v, 1e-9))))) / (hi - lo);
  const lab = { 1: "一年 10 次", 0: "一年一次", "-1": "10 年一次", "-2": "百年一次", "-3": "千年一次", "-4": "萬年一次", 2: "一年 100 次" };
  let g = ""; for (let v = lo; v <= hi; v++) g += `<line x1="${L}" x2="${W - R}" y1="${y(10 ** v)}" y2="${y(10 ** v)}" class="gl"/><text x="${L - 5}" y="${y(10 ** v) + 4}" text-anchor="end">${lab[v] || ""}</text>`;
  const path = (f) => ks.map((q, k) => `${k ? "L" : "M"}${x(k)} ${y(f(q))}`).join("");
  const band = ks.map((q, k) => `${k ? "L" : "M"}${x(k)} ${y(q.hi)}`).join("") + ks.slice().reverse().map((q, k) => `L${x(ks.length - 1 - k)} ${y(q.lo)}`).join("") + "Z";
  const el = h("div", { class: "tf", role: "img", "aria-label": d.text });
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${g}<path d="${band}" fill="#ff9f0a" opacity=".2"/><path d="${path((q) => q.bell)}" fill="none" stroke="var(--muted)" stroke-width="2" stroke-dasharray="5 4"/><path d="${path((q) => q.year)}" fill="none" stroke="#ff9f0a" stroke-width="2.5"/>${ks.map((q, k) => (q.seen ? `<circle cx="${x(k)}" cy="${y(q.seen / d.years)}" r="4" fill="var(--text)"/>` : "") + `<text x="${x(k)}" y="${H - 14}" text-anchor="middle">跌${q.loss}%</text>`).join("")}</svg>`;
  return el;
}
function drawCrash(card, d) {
  const n = (d.ai && d.ai.notes) || {}, of = (v) => (v >= 1.5 ? `${nf(v, 0)} 次／年` : v > 0 ? (1 / v >= 1000 ? "超過 1,000 年" : `${nf(1 / v, 1 / v < 10 ? 1 : 0)} 年`) : "—");
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, `${showName(d.symbol)}：${d.word}大跌有多常見？`), h("span", { class: "muted" }, `${d.from} 到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("crash", d, card, drawCrash)),
    h("p", { class: "five-vd" }, d.text), aiNote(n.summary), crashFig(d),
    h("div", { class: "hm-lg" }, h("span", {}, h("i", { class: "dca-dot", style: "background:#ff9f0a" }), "估計（淺色是範圍）"), h("span", {}, "- - 一般鐘形曲線會說"), h("span", {}, "● 真的發生過")), aiNote(n.why),
    h("div", { class: "hold-scroll" }, h("table", { class: "five-tb pt-tb" }, h("thead", {}, h("tr", {}, ...[`${d.word}跌超過`, "大約多久一次", "可能的範圍", "真的發生過", "鐘形曲線說"].map((t) => h("th", {}, t)))),
      h("tbody", {}, ...d.rows.map((x) => h("tr", {}, h("td", {}, h("b", {}, `${x.loss}%`)), h("td", {}, x.often), h("td", { class: "muted" }, `${of(x.hi)}～${of(x.lo)}`), h("td", {}, `${x.seen} 次`), h("td", { class: "muted" }, x.bell_often)))))), aiNote(n.range),
    d.ten ? h("p", {}, "換個方式看：大約每 10 年，會遇到一次", h("b", {}, `${d.word}跌 ${nf(d.ten, 0)}% 以上`), "的日子。") : null,
    h("details", { class: "jr-list" }, h("summary", {}, `最慘的 5 次`), h("table", { class: "five-tb" }, h("tbody", {}, ...d.worst.map((x) => h("tr", {}, h("td", {}, x.t), h("td", { class: "down" }, `跌 ${nf(x.loss, 1)}%`)))))),
    d.limit ? h("p", { class: "muted" }, "台股一天最多跌 10%（2015 年 6 月以前是 7%），跌停後隔天常常繼續跌，所以看「一週」比較準。") : null,
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, `「10 年一次」是平均，不代表剛發生過就安全，大跌常常連著來。估計只用最差的 5%（${d.used} 次），越極端越不準，所以要看範圍。沒發生過的事，歷史資料也看不出來。不是買賣建議。`)].filter(Boolean));
}
/* 去年冠軍，今年呢 */
const CHAMP_SETS = [["美股各產業 ETF", "XLK,XLF,XLV,XLE,XLI,XLP,XLY,XLU,XLB"], ["各國股市 ETF", "SPY,EWJ,EWG,EWU,EWT,EWY,EWA,EWC,EWZ"], ["不同資產", "SPY,EFA,EEM,TLT,GLD,VNQ,DBC"], ["台灣大型股", "2330.TW,2317.TW,2454.TW,2308.TW,2881.TW,2412.TW,1301.TW,2002.TW"]];
async function renderChamp(i, body, p) {
  const s = p.chS || CHAMP_SETS[0][1], card = h("section", { class: "five plain rot" }, h("div", { class: "loading" }, "排出每一年的名次"));
  body.replaceChildren(secList(i, s, "chS", 4, 15, "比比看"), h("div", { class: "ranges" }, ...CHAMP_SETS.map(([l, v]) => h("button", { class: v === s ? "on" : "", onclick: () => setPane(i, { chS: v }) }, l))), card);
  try { const d = await api(`/api/champ?${new URLSearchParams({ s })}`); if (card.isConnected) drawChamp(card, d); } catch (e) { if (card.isConnected) card.replaceChildren(h("div", { class: "errbox" }, e.message)); }
}
function drawChamp(card, d) {
  const n = (d.ai && d.ai.notes) || {}, c1 = (v) => pct(v, 1), W = 340, H = 230, c = [178, 108], k = 34, X = (v) => c[0] + Math.max(-4.4, Math.min(4.4, v)) * k, Y = (v) => c[1] - Math.max(-3, Math.min(3, v)) * k;
  const fig = h("div", { class: "tf", role: "img", "aria-label": `今年和隔年成績的關係，斜率 ${d.rho.toFixed(2)}` });
  fig.innerHTML = `<svg viewBox="0 0 ${W} ${H}"><line x1="20" x2="${W - 6}" y1="${c[1]}" y2="${c[1]}" class="gl"/><line x1="${c[0]}" x2="${c[0]}" y1="6" y2="${H - 22}" class="gl"/><line x1="${X(-3)}" y1="${Y(-3)}" x2="${X(3)}" y2="${Y(3)}" stroke="var(--muted)" stroke-dasharray="4 4"/>${d.dots.map((q) => `<circle cx="${X(q.x)}" cy="${Y(q.y)}" r="${q.top ? 4.5 : 3}" fill="${q.top ? "#ff9f0a" : "#0a84ff"}" opacity="${q.top ? 1 : .45}"/>`).join("")}<line x1="${X(-3)}" y1="${Y(-3 * d.rho)}" x2="${X(3)}" y2="${Y(3 * d.rho)}" stroke="var(--text)" stroke-width="2.5"/><text x="${W - 6}" y="${H - 6}" text-anchor="end">今年成績越好 →</text><text x="22" y="16">↑ 隔年成績越好</text></svg>`;
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "去年冠軍，今年還會強嗎？"), h("span", { class: "muted" }, `資料到 ${d.as_of}`), h("span", { class: "grow" }), ...cardAsk("champ", d, card, drawChamp)),
    h("p", { class: "five-vd" }, d.text), aiNote(n.summary),
    h("div", { class: "hold-scroll" }, h("table", { class: "five-tb" }, h("tbody", {}, ...[["冠軍當年平均", d.win_mean], ["冠軍隔年平均", d.next_mean], ["隔年大家平均", d.avg_mean]].map(([a, b]) => h("tr", {}, h("td", {}, a), h("td", { class: cls(b) }, c1(b))))))),
    h("p", { class: "muted" }, `去年最後一名，隔年平均比大家${d.last_edge >= 0 ? "多" : "少"} ${nf(Math.abs(d.last_edge), 1)} 個百分點。`),
    h("div", { class: "five-bt" }, h("h5", {}, "一個點是一檔在某一年"), h("p", {}, "如果強的永遠強，點會排在虛線上。黑線（深色模式是白線）越平，代表去年的成績越沒有參考價值，會往平均靠攏，這叫回歸平均。橘點是當年的冠軍。"), fig, h("p", { class: "muted" }, `實際斜率是 ${d.rho.toFixed(2)}，1 是完全延續，0 是完全沒有關係。`), aiNote(n.luck)),
    h("details", { class: "jr-list", open: "" }, h("summary", {}, "每一年的冠軍"), h("div", { class: "hold-scroll" }, h("table", { class: "five-tb pt-tb" }, h("thead", {}, h("tr", {}, ...["年", "冠軍", "當年", "隔年", "隔年名次", "隔年大家平均"].map((t) => h("th", {}, t)))),
      h("tbody", {}, ...d.rows.map((x) => h("tr", {}, h("td", {}, x.year), h("td", { class: "tr-r" }, h("b", {}, x.name)), h("td", { class: cls(x.r) }, c1(x.r)), h("td", { class: cls(x.next) }, c1(x.next)), h("td", {}, `${x.rank}／${x.n}`), h("td", { class: cls(x.avg) }, c1(x.avg)))))))),
    n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("p", { class: "five-ft" }, "用完整的一年來比，今年還沒過完所以不算。「隨便挑」是把隔年成績隨機抽 4,000 次。報酬用各自的幣別，已還原配息，沒有算成本。名單如果是現在才挑的大公司，結果會偏好。退步不代表變差，可能只是之前運氣比較好。不是買賣建議。")].filter(Boolean));
}
/* 下注模擬器：全部在瀏覽器裡算 */
const BETS = [["賺 50%、賠 40%", { m: "fix", w: 50, l: 40, p: 50, f: 100, n: 100 }], ["同樣的賭局，只押四分之一", { m: "fix", w: 50, l: 40, p: 50, f: 25, n: 100 }], ["公平的丟硬幣", { m: "fix", w: 10, l: 10, p: 50, f: 100, n: 200 }], ["賠了就加倍", { m: "dbl", w: 100, l: 100, p: 50, f: 1, n: 200 }], ["借錢開兩倍", { m: "fix", w: 25, l: 20, p: 50, f: 200, n: 100 }]];
function betRun(v, M = 2000) {
  const N = v.n, win = v.w / 100, los = v.l / 100, pw = v.p / 100, paths = [], end = new Float64Array(M), low = new Float64Array(M); let bust = 0;
  for (let k = 0; k < M; k++) {
    let x = 1, unit = v.f / 100, bet = unit, dead = false, mn = 1; const path = k < 40 ? [1] : null;
    for (let t = 0; t < N; t++) {
      if (!dead) {
        const b = v.m === "dbl" ? Math.min(bet, x) : x * v.f / 100, ok = Math.random() < pw;
        x += ok ? b * win : -b * los;
        if (v.m === "dbl") bet = ok ? unit : bet * 2;
        if (x <= (v.m === "dbl" ? 0.001 : 1e-12)) { x = 0; dead = true; } else if (x < mn) mn = x;
      }
      if (path) path.push(x);
    }
    if (dead) { bust++; mn = 0; } end[k] = x; low[k] = mn; if (path) paths.push(path);
  }
  const s = Array.from(end).sort((a, b) => a - b), q = (f) => s[Math.floor(f * (M - 1))];
  const f = v.f / 100, up = 1 + f * win, dn = 1 - f * los, g = v.m === "fix" ? (dn <= 0 ? -1 : Math.exp(pw * Math.log(up) + (1 - pw) * Math.log(dn)) - 1) : null, e = v.m === "fix" ? f * (pw * win - (1 - pw) * los) : pw * win - (1 - pw) * los;
  const kelly = pw / los - (1 - pw) / win;
  return { paths, med: q(0.5), lo: q(0.05), hi: q(0.95), lose: s.filter((x) => x < 1).length / M, bust: bust / M, half: low.filter((x) => x <= 0.5).length / M, g, e, kelly };
}
function renderBetsim(i, body, p) {
  const v = p.bs = p.bs || { ...BETS[0][1] }, out = h("section", { class: "five plain rot", "aria-live": "polite" }), form = h("div", { class: "bs-g" });
  const draw = () => {
    const r = betRun(v), pc = (x) => `${nf(x * 100, 0)}%`, x2 = (x) => (x >= 100 ? nf(x, 0) : x >= 0.1 ? nf(x, 2) : x > 0 ? nf(x, 4) : "0"), cv = h("canvas", { class: "bs-cv", role: "img", "aria-label": "40 個人的資金變化" });
    const fair = Math.abs(r.e) < 1e-9, dbl = v.m === "dbl";
    const say = dbl ? `平常一直小賺，但只要連輸幾次，賭注就會變得很大。${pc(r.bust)} 的人把錢賠光。${fair ? "這是公平的賭局，加倍攤平沒有讓它變成會賺，只是把很多次小賺，換成偶爾一次賠光。" : ""}`
      : r.e > 1e-9 && r.g < -1e-6 ? `每一次平均是賺的（${pct(r.e * 100, 1)}），但長期下來，典型的人每次大約 ${pct(r.g * 100, 1)}，所以 ${pc(r.lose)} 的人最後賠錢。平均會被少數超級贏家拉高。`
      : fair ? `平均不賺不賠，但因為賠掉的要賺更多才補得回來，典型的人每次大約 ${pct(r.g * 100, 1)}。` : r.g > 0 ? `典型的人每次大約 ${pct(r.g * 100, 1)}，押的比例沒有大到把優勢吃掉。還是有 ${pc(r.lose)} 的人最後賠錢。` : `每一次平均就是賠的，玩越久越賠，押多押少都一樣救不回來。`;
    out.replaceChildren(...[h("div", { class: "five-hd" }, h("h4", {}, `2,000 個人各玩 ${v.n} 次`)), h("p", { class: "five-vd" }, say), cv, h("p", { class: "muted" }, "圖上畫出其中 40 個人，直軸每一格是同樣的倍數，1 是一開始的錢。橘色粗線是正中間的那個人。"),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb" }, h("tbody", {}, ...[["正中間的人，1 元變成", `${x2(r.med)} 元`], ["運氣差的人（最差 5%）", `${x2(r.lo)} 元以下`], ["運氣好的人（最好 5%）", `${x2(r.hi)} 元以上`], ["最後賠錢的人", pc(r.lose)], ["途中曾經賠掉一半以上", pc(r.half)], ["賠光的人", pc(r.bust)]].map(([a, b]) => h("tr", {}, h("td", {}, a), h("td", {}, b)))))),
      !dbl && r.kelly > 0 ? h("p", {}, `照這個勝率和賺賠，長期成長最快的押法是每次 ${nf(Math.min(r.kelly, 10) * 100, 0)}%。超過它，風險變大，賺得反而變慢；很多人只敢用一半以下，因為真實世界的勝率沒人知道。`) : !dbl ? h("p", {}, "這個賭局沒有優勢，數學上最好的押法是不要玩。") : null,
      h("div", { class: "tm-act" }, h("button", { class: "btn", type: "button", onclick: draw }, "再跑一次"), h("button", { class: "btn ghost", type: "button", onclick: () => askSend(`我是投資新手。我用模擬器跑了一個賭局：${dbl ? "每次賠了就把賭注加倍" : `每次押全部資金的 ${v.f}%`}，贏的時候賺 ${v.w}%，輸的時候賠 ${v.l}%，勝率 ${v.p}%，玩 ${v.n} 次。結果有 ${pc(r.lose)} 的人賠錢、${pc(r.bust)} 的人賠光，正中間的人 1 元變成 ${x2(r.med)} 元。請用白話和一個生活例子解釋為什麼會這樣，不要給買賣建議。`) }, "請 AI 解釋")),
      h("p", { class: "five-ft" }, "押超過 100% 代表借錢來押。這是假設每一次互不相關、勝率固定的玩具模型。真實股市的勝率沒人知道，而且大跌常常連著來，實際會更慘。每次都是重新隨機，所以數字會有一點不同。資料只在你的瀏覽器裡。")].filter(Boolean));
    requestAnimationFrame(() => { const W = cv.clientWidth, H = cv.clientHeight, k = devicePixelRatio || 1; if (!W) return; cv.width = W * k; cv.height = H * k; const c = cv.getContext("2d"); c.scale(k, k);
      const lg = (x) => Math.log10(Math.max(x, 0.001)), all = r.paths.flat().map(lg), hi = Math.max(0.3, ...all), lo = Math.min(-0.3, ...all), X = (t) => t / v.n * W, Y = (x) => 8 + (H - 16) * (hi - lg(x)) / (hi - lo);
      c.strokeStyle = cssVar("--muted"); c.setLineDash([4, 4]); c.beginPath(); c.moveTo(0, Y(1)); c.lineTo(W, Y(1)); c.stroke(); c.setLineDash([]);
      const ln = (path, col, w, a) => { c.strokeStyle = col; c.lineWidth = w; c.globalAlpha = a; c.beginPath(); path.forEach((x, t) => (t ? c.lineTo(X(t), Y(x)) : c.moveTo(0, Y(x)))); c.stroke(); c.globalAlpha = 1; };
      r.paths.forEach((q) => ln(q, "#0a84ff", 1, 0.35)); ln(Array.from({ length: v.n + 1 }, (_, t) => { const s = r.paths.map((q) => q[t]).sort((a, b) => a - b); return s[s.length >> 1]; }), "#ff9f0a", 3, 1);
      c.fillStyle = cssVar("--text"); c.font = "12px sans-serif"; c.fillText("1 元", 4, Y(1) - 5); });
  };
  let tid = 0; const later = () => { clearTimeout(tid); tid = setTimeout(draw, 150); };
  const paint = () => {
    const sl = (k, label, lo, hi, st, u) => { const b = h("b", {}, `${v[k]}${u}`), el = h("input", { type: "range", min: lo, max: hi, step: st, value: v[k], "aria-label": label }); el.addEventListener("input", () => { v[k] = +el.value; b.textContent = `${v[k]}${u}`; pre.querySelectorAll("button").forEach((x) => x.classList.remove("on")); later(); }); return h("label", { class: "bs-f" }, h("span", {}, label, b), el); };
    form.replaceChildren(h("div", { class: "ranges" }, ...[["fix", "每次押固定比例"], ["dbl", "賠了就加倍"]].map(([k, l]) => h("button", { class: v.m === k ? "on" : "", onclick: () => { Object.assign(v, k === "dbl" ? BETS[3][1] : BETS[0][1]); paint(); draw(); } }, l))),
      sl("p", "勝率", 5, 95, 1, "%"), sl("w", "贏了賺", 1, 200, 1, "%"), sl("l", "輸了賠", 1, 100, 1, "%"), v.m === "dbl" ? sl("f", "第一次押多少", 0.5, 10, 0.5, "%") : sl("f", "每次押多少", 5, 300, 5, "%"), sl("n", "玩幾次", 10, 500, 10, " 次"));
  };
  const pre = h("div", { class: "ranges" }, ...BETS.map(([l, x], k) => h("button", { class: k ? "" : "on", onclick: (e) => { Object.assign(v, x); pre.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget)); paint(); draw(); } }, l)));
  body.replaceChildren(pre, form, out); paint(); draw();
}
const evoApi = (id, action, o = {}) => api(`/api/research/evolve/${id}`, { method: "POST", json: { action, ...o } });
async function evoStart(i, spec) {
  flash("切成練習、考試、封存三段，先算第一代…");
  try { const e = await api("/api/research/evolve", { method: "POST", json: { spec, name: spec.name } }); setPane(0, { fn: "EVOLVE", evo: e.id }); }
  catch (e) { flash("沒辦法開始：" + e.message); }
}
async function renderEvolve(i, body, p) {
  const id = p.evo || "";
  body.innerHTML = `<div class="loading">讀取策略進化</div>`;
  const here = () => S.panes[i].fn === "EVOLVE" && (S.panes[i].evo || "") === id && body.isConnected;
  try {
    if (!id) { const l = await api("/api/research/evolve"); if (here()) drawEvoList(i, body, l); return; }
    const e = await api(`/api/research/evolve/${id}`);
    if (!here()) return;
    const card = h("div", {}); body.replaceChildren(card); drawEvo(i, card, e);
    const poll = async (busy) => { if (!here() || !card.isConnected) return;
      if (!busy) return;
      await new Promise((r) => setTimeout(r, 2500));
      if (!here() || !card.isConnected) return;
      try { const x = await api(`/api/research/evolve/${id}`); if (here() && card.isConnected) { drawEvo(i, card, x); poll(x.busy); } } catch (err) { poll(true); } };
    card.poll = poll; poll(e.busy);
  } catch (e) { if (here()) body.replaceChildren(h("div", { class: "errbox" }, e.message), id ? h("button", { class: "btn ghost", onclick: () => setPane(i, { evo: "" }) }, "回清單") : ""); }
}
/* 新指標：公式、分五組看之後 20 天平均漲多少 */
function evoFac(f) {
  const c = f.check || {}, G = c.groups, top = G ? Math.max(...G.map(Math.abs), 0.01) : 1;
  return h("div", { class: "evo-f" }, h("p", {}, "公式：", h("code", {}, f.expr)), h("p", { class: "muted" }, `數字越${f.higher ? "大" : "小"}，排越前面。`),
    G ? h("div", { role: "img", "aria-label": `五組之後 20 天平均：${G.map((v) => pct(v, 1)).join("、")}` }, h("p", { class: "muted" }, "把股票按這個指標排好、分成五組，看每組之後 20 天平均漲多少（只用練習那段）："),
      ...G.map((v, k) => h("div", { class: "mo-l" }, h("span", {}, ["最後面", "", "中間", "", "最前面"][k]), h("i", {}, h("em", { style: `width:${Math.max(1, Math.abs(v) / top * 100)}%;background:${v >= 0 ? "#0a84ff" : "#ff9f0a"}` })), h("b", {}, pct(v, 1)))),
      h("p", { class: "muted" }, "好的指標應該像樓梯，越前面越高。只有一組特別高，多半是碰巧。")) : null);
}
const evoHow = () => h("div", { class: "five-bt" }, h("h5", {}, "怎麼運作"),
  h("p", {}, h("b", {}, "一次只改一個地方。"), "這樣才知道是哪個改動有用。停損、單檔上限、交易成本都鎖住，AI 不能碰。"),
  h("p", {}, h("b", {}, "也可以讓 AI 發明新指標。"), "它只能用現成的資料和算式寫一條公式，不會執行它寫的程式。要先通過體檢：大部分股票算得出來、不是換名字的老指標、練習那段看得出差別。過了才能考試。"),
  h("p", {}, h("b", {}, "資料切成三段。"), "練習、考試，還有封存。封存是最近的那段，平常完全不會算，最後只能考一次。"),
  h("p", {}, h("b", {}, "試越多次，標準越嚴。"), "像丟銅板，丟很多次總會有連續正面。所以第 10 次的門檻是第 1 次的十分之一。"),
  h("p", {}, h("b", {}, "大部分修改會被退回，這是正常的。"), "如果每次都過，反而要懷疑考試太簡單。"));
function drawEvoList(i, body, l) {
  const st = (e) => (e.busy ? "計算中" : e.pending ? "等你決定" : e.track ? "模擬追蹤中" : e.status === "final" ? (e.final ? "最後考試通過" : "最後考試沒過") : "進行中");
  body.replaceChildren(h("section", { class: "five plain rot" }, h("div", { class: "five-hd" }, h("h4", {}, "讓策略一代一代變穩")),
    h("p", {}, "本機 AI 每次提一個小修改，程式用固定規則考試，變穩才留下，而且每一代都要你同意。全部用過去的資料，不會真的下單。"),
    ...(l.length ? l.map((e) => h("button", { type: "button", class: "hm-r", onclick: () => setPane(i, { evo: e.id }) }, h("span", {}, `${e.id}　${e.name}`, h("small", {}, `第 ${e.gens} 代，試過 ${e.tries} 個修改`)), h("b", {}, st(e)))) : [h("p", { class: "muted" }, "還沒有。到「策略研究」選一個策略，跑完回測後按「讓它進化」。")]),
    h("div", { class: "al-act" }, h("button", { class: "btn", onclick: () => run("策略研究") }, "去策略研究")), evoHow()));
}
function drawEvo(i, card, e) {
  const g = e.gens[e.gens.length - 1], n = (e.ai && e.ai.notes) || {}, pend = e.tries.find((t) => t.state === "pending"), f = e.final, busy = !!e.busy;
  const err = h("span", { class: "five-err", role: "status" }, e.error || "");
  const act = (a, o) => async (ev) => { const b = ev.target; b.disabled = true; err.textContent = "";
    try { const x = await evoApi(e.id, a, o); if (a === "delete") { setPane(i, { evo: "" }); return; } drawEvo(i, card, x); if (x.busy && card.poll) card.poll(true); } catch (x) { err.textContent = x.message; b.disabled = false; } };
  const sure = (t, fn) => (ev) => { if (ev.target.dataset.sure) return fn(ev); ev.target.dataset.sure = "1"; ev.target.textContent = t; };   // 按兩次才算，不跳出視窗
  const gates = (x) => h("div", { class: "evo-g" }, ...x.map((q) => h("p", {}, h("b", { class: q.ok ? "ok" : "bad" }, q.ok ? "過" : "沒過"), h("span", {}, q.name, h("small", {}, q.text)))));
  const sh = (s) => (s && s.sharpe != null ? s.sharpe.toFixed(2) : "—"), sp = e.split;
  const bar = h("div", { class: "evo-bar", role: "img", "aria-label": `練習 ${sp.from} 起，考試 ${sp.exam} 起，封存 ${sp.seal} 起` }, h("div", { style: "flex:55" }, "練習", h("small", {}, `${sp.from.slice(0, 7)} 起`)), h("div", { style: "flex:25" }, "考試", h("small", {}, `${sp.exam.slice(0, 7)} 起`)), h("div", { style: "flex:20", class: "seal" }, f ? "已開封" : "封存", h("small", {}, `${sp.seal.slice(0, 7)} 起`)));
  const open = e.status === "open";
  card.replaceChildren(...[h("section", { class: "five plain rot" },
    ...[h("div", { class: "five-hd" }, h("button", { class: "btn ghost", onclick: () => setPane(i, { evo: "" }) }, "‹ 清單"), h("h4", {}, e.name), h("span", { class: "five-d" }, `第 ${e.gens.length} 代`), h("span", { class: "grow" }), h("button", { class: "btn ghost", disabled: busy || !e.tries.length ? true : null, onclick: async (ev) => { ev.target.textContent = "本機 AI 解釋中…"; await act("explain")(ev); if (card.isConnected && ev.target.isConnected) ev.target.textContent = "請 AI 用白話解釋"; } }, e.ai ? "重新解釋" : "請 AI 用白話解釋")),
      bar, aiNote(n.summary), aiNote(n.change),
      h("p", {}, h("b", {}, "現在的規則")), h("ul", { class: "evo-r" }, ...e.text.map((t) => h("li", {}, t))),
      busy ? h("p", { class: "five-vd", role: "status" }, `${e.busy}…　可以先去看別的頁面，算完會留著。`) : null,
      pend ? h("div", { class: "evo-p" }, h("h5", {}, `第 ${pend.n} 次的修改通過考試，要採用嗎？`), h("p", {}, h("b", {}, pend.change)), pend.factor ? evoFac(pend.factor) : null, pend.why ? h("p", { class: "five-ai" }, h("span", { class: "five-tag" }, "AI"), pend.why) : null, gates(pend.gates),
        h("div", { class: "al-act" }, h("button", { class: "btn", onclick: act("approve") }, `採用，變成第 ${e.gens.length + 1} 代`), h("button", { class: "btn ghost", onclick: act("decline") }, "不要採用"))) : null,
      open && !pend && !busy ? h("div", { class: "al-act" }, h("button", { class: "btn", onclick: act("step") }, "試一個小修改"), h("button", { class: "btn ghost", title: "有一個通過就會停下來等你決定", onclick: act("step", { n: 5 }) }, "連續試 5 個"),
        (e.factors || []).length < 3 ? h("button", { class: "btn ghost", title: "AI 寫一條新公式來排名，先體檢再考試", onclick: act("step", { kind: "invent" }) }, "發明新指標") : null,
        e.gens.length > 1 ? h("button", { class: "btn ghost", onclick: sure("確定？只能考一次，考完不能再改", act("final")) }, "最後考試") : null) : null,
      err,
      open ? h("p", { class: "muted" }, `試過 ${e.tries.length} 個（最多 ${e.max_tries} 個）。下一次要證明「碰巧做得到的機率」在 ${(e.next_alpha * 100).toFixed(1)}% 以下。`) : null,
      f ? h("div", { class: "evo-p" }, h("h5", {}, f.ok ? "最後考試：通過" : "最後考試：沒有通過"), h("p", { class: "muted" }, `${f.from} 到 ${f.to}，${f.days} 個交易日，進化時完全沒有算過。`), gates(f.gates),
        f.ok ? (e.track ? h("p", {}, "已經在模擬追蹤。") : h("div", { class: "al-act" }, h("button", { class: "btn", onclick: act("track") }, "開始模擬追蹤（用假錢）"))) : h("p", {}, "代表之前的進步很可能只是碰巧。這正是要留一段資料的原因，不要照著做。")) : null,
      h("div", { class: "five-bt" }, h("h5", {}, "每一代"), h("div", { class: "hold-scroll" }, h("table", { class: "five-tb pt-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "代"), h("th", { title: "夏普值：賺的錢對比震盪，越高越好" }, "練習"), h("th", {}, "考試"), h("th", {}, "改了什麼"))),
        h("tbody", {}, ...e.gens.slice().reverse().map((x) => h("tr", { class: x.n === g.n ? "on" : "" }, h("td", {}, h("b", {}, x.n)), h("td", {}, sh(x.score.practice)), h("td", {}, sh(x.score.exam)), h("td", { class: "evo-c" }, x.change))))),
        h("p", { class: "muted" }, "數字是夏普值：賺的錢對比震盪，越高越好。"))),
      e.tries.length ? h("div", { class: "five-bt" }, h("h5", {}, "試過的修改"), ...e.tries.slice().reverse().map((t) => h("details", { class: "evo-t" }, h("summary", {}, h("span", {}, `${t.n}. ${t.change}`), h("b", { class: t.ok ? "ok" : "bad" }, { rejected: "沒過", pending: "等你決定", approved: "已採用", declined: "你不採用" }[t.state])), t.why ? h("p", { class: "muted" }, `AI 的想法：${t.why}`) : null, t.factor ? evoFac(t.factor) : null, gates(t.gates || [])))) : null,
      n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(e.ai), evoHow(),
      h("div", { class: "al-act" }, h("button", { class: "btn ghost", disabled: busy ? true : null, onclick: sure("確定刪除？", act("delete")) }, "刪除這個紀錄")),
      h("p", { class: "five-ft" }, "快速模擬：每天收盤價、等權重、扣手續費和稅，不含停損，所以和完整回測的數字會有點不同。只包含現在還在上市櫃的公司，結果偏樂觀。如果你以前看過這個策略到最近的完整回測，封存段對你來說就不算完全沒看過。不是買賣建議。")].filter(Boolean))]);
}

const TRK_CLS = { "符合預期": "", "低於預期": "down", "高於預期": "up", "剛開始": "muted" };

async function renderTrack(i, body, p) {
  body.innerHTML = `<div class="loading">載入策略追蹤</div>`;
  if (p.trk) return renderTrackOne(i, body, p);
  let list;
  try { list = await api("/api/research/tracks"); } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "TRACK" || S.panes[i].trk) return;
  body.innerHTML = "";
  body.append(h("div", { class: "ranges" }, h("span", { class: "legend", style: "margin-left:0" }, "每天收盤後用最新資料算一次策略會買賣什麼（不花真錢），和回測時的預期、基準比較；到 20／60／120／250 個交易日自動核對。")));
  if (!list.length) { body.append(h("div", { class: "empty" }, "還沒有追蹤中的策略。到「策略研究」跑完回測，在績效報告按「📡 開始模擬追蹤」。")); return; }
  const t = h("table", { class: "grid" });
  t.innerHTML = `<thead><tr><th>策略</th><th>開始</th><th>交易日</th><th>模擬報酬</th><th>回測預期（90%）</th><th>基準</th><th>狀態</th><th>今天</th></tr></thead>`;
  const tb = h("tbody");
  for (const x of list) {
    const l = x.last || {};
    const act = l.action ? `換股：買 ${l.action.buy.length}、賣 ${l.action.sell.length}` : l.next_rebalance ? `下次換股 ${l.next_rebalance}` : "—";
    tb.append(h("tr", { class: "click", onclick: () => setPane(i, { fn: "TRACK", trk: x.id }) },
      h("td", { class: "nm" }, x.name, x.status === "paused" ? h("span", { class: "tag" }, "暫停") : null), h("td", {}, x.t0), h("td", {}, l.days ?? "—"),
      h("td", { class: cls(l.ret) }, fmtp(l.ret, 2)), h("td", {}, l.days ? `${fmtp(l.expected)}（${fmtp(l.lo)}～${fmtp(l.hi)}）` : "—"),
      h("td", { class: cls(l.bench_ret) }, fmtp(l.bench_ret, 2)), h("td", { class: TRK_CLS[l.status] || "" }, l.status || "—"), h("td", { class: "nm" }, act)));
  }
  t.append(tb);
  body.append(t);
}

async function renderTrackOne(i, body, p) {
  let t;
  try { t = await api(`/api/research/tracks/${encodeURIComponent(p.trk)}`); } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].trk !== p.trk) return;
  const l = t.last || {}, e = t.expect || {}, s = t.spec;
  body.innerHTML = "";
  body.classList.add("lab");
  const act = async (a) => {
    if (a === "delete" && !(window.confirm ? window.confirm(`刪除追蹤「${t.name}」？（Obsidian 裡的筆記會留著）`) : true)) return;
    try { await api(`/api/research/tracks/${encodeURIComponent(t.id)}`, { method: "POST", json: { action: a } }); } catch (err) { flash(err.message); }
    setPane(i, a === "delete" ? { fn: "TRACK", trk: "" } : { fn: "TRACK", trk: t.id });
  };
  body.append(h("div", { class: "ranges" }, h("button", { onclick: () => setPane(i, { fn: "TRACK", trk: "" }) }, "‹ 全部追蹤"), h("span", { class: "grow" }),
    h("button", { onclick: () => act("refresh") }, "重新計算"), h("button", { onclick: () => act(t.status === "paused" ? "resume" : "pause") }, t.status === "paused" ? "恢復" : "暫停"),
    h("button", { onclick: () => act("delete") }, "刪除")));
  const box = h("div", { class: "lab-body" });
  body.append(box);
  box.append(h("div", { class: "lab-title" }, h("b", {}, t.name), h("span", {}, ` 從 ${t.t0} 開始 · ${l.days ?? 0} 個交易日 · ${CATALOG && CATALOG.rebalance ? CATALOG.rebalance[s.rebalance] || s.rebalance : s.rebalance} · 前 ${s.top_n} 檔 · 基準 ${s.benchmark}`),
    h("span", { class: "grow" }), h("span", { class: TRK_CLS[l.status] || "" }, l.status || "")));
  if (t.error) box.append(h("div", { class: "errbox" }, t.error));
  box.append(h("div", { class: "mcards" },
    metricCard("模擬累計報酬", fmtp(l.ret, 2), `基準 ${fmtp(l.bench_ret, 2)}`, l.bench_ret == null ? null : l.ret >= l.bench_ret),
    metricCard("回測預期（同天數）", fmtp(l.expected, 2), `90%：${fmtp(l.lo)}～${fmtp(l.hi)}`, null),
    metricCard("最大回撤", fmtp(l.mdd), `回測 ${fmtp(e.mdd)}`, null),
    metricCard("回測時的年化", fmtp(e.cagr), `夏普 ${fmtn(e.sharpe)} · ${e.from}～${e.to}`, null)));
  const a = l.action;
  box.append(h("div", { class: "trk-today" }, a
    ? h("div", {}, h("b", {}, `今天（${a.date}）是換股日，明天開盤：`),
      h("div", {}, "買進：", a.buy.map((x) => x.join(" ")).join("、") || "無"), h("div", {}, "賣出：", a.sell.map((x) => x.join(" ")).join("、") || "無"),
      h("div", { class: "muted" }, "續抱：", a.keep.map((x) => x.join(" ")).join("、") || "無"))
    : h("div", {}, `持股不變。下次換股約在 ${l.next_rebalance || "—"}。資料到 ${l.date || "—"}。`)));
  const cbox = h("div", { class: "lab-chart" });
  box.append(h("div", { class: "lab-sec" }, "模擬淨值 vs 回測預期", h("span", { class: "lab-leg" }, h("i", { style: "background:var(--amber)" }), "模擬 ", h("i", { style: "background:#86a8d6" }), s.benchmark + " ", h("i", { style: "background:#5f6b72" }), "回測預期 90% 範圍")), cbox);
  requestAnimationFrame(() => {
    if (!(l.curve || []).length) return;
    const ch = LightweightCharts.createChart(cbox, { ...chartTheme(), autoSize: true });
    const L = (k, color, w, style) => { const x = ch.addLineSeries({ color, lineWidth: w, lineStyle: style || 0, priceLineVisible: false, lastValueVisible: k === "v", crosshairMarkerVisible: false }); x.setData(l.curve.filter((q) => q[k] != null).map((q) => ({ time: q.t, value: q[k] }))); };
    L("hi", cssVar("--line-3"), 1, 2); L("lo", cssVar("--line-3"), 1, 2); L("mid", cssVar("--line-3"), 1, 1); L("b", cssVar("--blue"), 1); L("v", cssVar("--amber"), 2);
    ch.timeScale().fitContent();
    S.charts.set(i, { chart: ch });
  });
  const ct = h("table", { class: "grid" });
  ct.innerHTML = `<thead><tr><th>交易日</th><th>日期</th><th>實際</th><th>回測預期</th><th>90% 範圍</th><th>落點</th><th>基準</th><th>結果</th></tr></thead><tbody>${
    (l.checks || []).map((c) => c.due_in != null ? `<tr><td>${c.h}</td><td colspan="7" class="muted">還有 ${c.due_in} 個交易日</td></tr>`
      : `<tr><td>${c.h}</td><td>${c.date}</td><td class="${cls(c.actual)}">${fmtp(c.actual, 2)}</td><td>${fmtp(c.expected, 2)}</td><td>${fmtp(c.lo)}～${fmtp(c.hi)}</td><td>第 ${c.pct} 百分位</td><td class="${cls(c.bench)}">${fmtp(c.bench, 2)}</td><td class="${TRK_CLS[c.verdict] || ""}">${c.verdict}${c.vs_bench ? "、" + c.vs_bench : ""}</td></tr>`).join("")}</tbody>`;
  box.append(h("div", { class: "lab-sec" }, "到期核對（和分析紀錄一樣，到期自動用實際股價核對）"), ct);
  const ht = h("table", { class: "grid" });
  ht.innerHTML = `<thead><tr><th>代號</th><th>名稱</th><th>權重</th><th>收盤</th><th>持有起</th><th>報酬</th></tr></thead><tbody>${
    (l.holdings || []).map((x) => `<tr><td class="sym">${x.code}</td><td>${esc(x.name)}</td><td>${x.weight ?? "—"}%</td><td>${nf(x.close)}</td><td>${x.since}</td><td class="${cls(x.ret)}">${fmtp(x.ret, 2)}</td></tr>`).join("") || `<tr><td colspan="6" class="muted">還沒有持股（第一次換股會在 ${t.t0} 的隔天開盤）</td></tr>`}</tbody>`;
  box.append(h("div", { class: "lab-sec" }, "目前持股"), ht);
  const tr = l.trades || [];
  if (tr.length) {
    const tt = h("table", { class: "grid" });
    tt.innerHTML = `<thead><tr><th>代號</th><th>買進</th><th>賣出</th><th>天數</th><th>報酬</th><th>原因</th></tr></thead><tbody>${
      [...tr].reverse().map((x) => `<tr><td class="sym">${x.code}</td><td>${x.entry}</td><td>${x.exit}</td><td>${x.days}</td><td class="${cls(x.ret)}">${fmtp(x.ret, 2)}</td><td class="muted">${esc(x.reason)}</td></tr>`).join("")}</tbody>`;
    box.append(h("div", { class: "lab-sec" }, "已出場"), tt);
  }
  box.append(h("ul", { class: "lab-notes" }, h("li", {}, "每個換股日選出的名單會「凍結」，之後資料修正也不改寫，避免事後美化。"),
    h("li", {}, `Obsidian：${"finance"}/策略追蹤/${t.name}/總覽.md（每天更新）與每次換股一篇。`),
    h("li", {}, "回測預期＝開始追蹤時那次回測的每日平均報酬與波動推算的範圍；落在範圍下緣以下代表上線表現明顯不如回測。")));
}


/* ---------- 組合體檢（skfolio）：風險貢獻、相關性、各配置方法（只在本機計算，不經過 AI） */
const HEALTH_METHODS = ["current", "equal", "inverse_vol", "risk_parity", "hrp", "min_cvar"];

function healthSection(i) {
  const p = S.panes[i];
  const sec = h("section", { class: "fx-sec health-sec" });
  const mw = h("select", { title: "單檔權重上限（只影響風險平價、HRP、最小 CVaR）" },
    ...[["0", "單檔不設上限"], ["0.4", "單檔最多 40%"], ["0.3", "單檔最多 30%"], ["0.2", "單檔最多 20%"]].map(([v, l]) => h("option", { value: v, selected: String(p.hMax || "0") === v ? true : null }, l)));
  const out = h("div", {});
  const go = h("button", { class: "btn ghost", onclick: () => run() }, p.health ? "重新體檢" : "▶ 開始體檢");
  sec.append(h("h4", {}, "組合體檢", h("span", { class: "muted", style: "font-weight:400" }, "　每檔貢獻多少風險、彼此相關性，和幾種不需要預測報酬的配置方法比一比（skfolio，只在本機計算）")),
    h("div", { class: "health-bar" }, mw, go), out);
  const run = async () => {
    p.hMax = mw.value; go.disabled = true;
    out.innerHTML = `<div class="loading">讀取各持股約 3 年的日報酬並計算（第一次約 10–30 秒）</div>`;
    try { p.health = await api(`/api/me/holdings/health?max_weight=${mw.value}`); } catch (e) { out.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; go.disabled = false; return; }
    go.disabled = false; go.textContent = "重新體檢";
    drawHealth(out, p.health);
  };
  if (p.health) drawHealth(out, p.health);
  return sec;
}

function drawHealth(out, d) {
  out.innerHTML = "";
  const nm = (s) => (d.names[s] && d.names[s] !== s ? `${s.replace(/\.TWO?$/, "")} ${d.names[s]}` : s);
  if (d.notes.length) out.append(h("ul", { class: "val-verdict" }, ...d.notes.map((x) => h("li", {}, x))));
  // 1) money vs risk
  const mx = Math.max(...d.symbols.map((s) => Math.max(d.current[s] || 0, d.risk[s] || 0)), 1);
  const bars = h("div", { class: "health-rc" }, h("div", { class: "hrc-leg muted" }, h("i", { class: "w" }), "資金比重　", h("i", { class: "r" }), "風險貢獻（佔組合波動）"));
  for (const s of [...d.symbols].sort((a, b) => (d.risk[b] || 0) - (d.risk[a] || 0)))
    bars.append(h("div", { class: "hrc-row" }, h("span", { class: "hrc-n", title: nm(s) }, nm(s)),
      h("span", { class: "hrc-t" }, h("i", { class: "w", style: `width:${(d.current[s] / mx) * 100}%` }), h("i", { class: "r", style: `width:${(Math.max(0, d.risk[s]) / mx) * 100}%` })),
      h("b", {}, `${nf(d.current[s], 1)}% → ${nf(d.risk[s], 1)}%`)));
  out.append(h("div", { class: "lab-sec" }, "資金 vs 風險"), bars);
  // 2) methods
  const ms = d.methods.filter((m) => !m.error);
  const t = h("table", { class: "grid health-tbl" });
  const head = `<tr><th>持股</th>${ms.map((m) => `<th>${esc(m.label)}</th>`).join("")}</tr>`;
  const wrows = d.symbols.map((s) => `<tr><td class="nm">${esc(nm(s))}</td>${ms.map((m) => `<td>${nf(m.weights[s], 1)}%</td>`).join("")}</tr>`).join("");
  const met = (k, label, fmt, good) => {
    const vals = ms.map((m) => (m.oos || {})[k]);
    const best = good ? (good > 0 ? Math.max(...vals.filter((v) => v != null)) : Math.min(...vals.filter((v) => v != null))) : null;
    return `<tr class="hm"><td class="nm">${label}</td>${vals.map((v) => `<td class="${v != null && v === best ? "hbest" : ""}">${v == null ? "—" : fmt(v)}</td>`).join("")}</tr>`;
  };
  t.innerHTML = `<thead>${head}</thead><tbody>${wrows}
    <tr class="hsep"><td colspan="${ms.length + 1}">樣本外表現（每季用前一年資料重算權重${(ms.find((m) => m.oos && m.oos.from) || {}).oos ? `，${ms.find((m) => m.oos && m.oos.from).oos.from} ～ ${ms.find((m) => m.oos && m.oos.from).oos.to}` : ""}）</td></tr>
    ${met("cagr", "年化報酬", (v) => fmtp(v), 1)}${met("vol", "年化波動", (v) => v.toFixed(1) + "%", -1)}${met("sharpe", "報酬／波動", (v) => v.toFixed(2), 1)}
    ${met("mdd", "最大回撤", (v) => fmtp(v), 1)}${met("cvar95", "最差 5% 日平均", (v) => fmtp(v), 1)}</tbody>`;
  out.append(h("div", { class: "lab-sec" }, "配置方法比較（權重與樣本外表現）"), h("div", { class: "hold-scroll" }, t));
  // 3) correlation
  if (d.symbols.length <= 12) {
    const c = h("table", { class: "grid health-corr" });
    c.innerHTML = `<thead><tr><th></th>${d.symbols.map((s) => `<th title="${esc(nm(s))}">${esc(s.replace(/\.TWO?$/, ""))}</th>`).join("")}</tr></thead><tbody>${
      d.symbols.map((s, a) => `<tr><td class="nm">${esc(nm(s))}</td>${d.corr[a].map((v, b) => `<td style="background:rgba(255,153,96,${a === b ? 0 : Math.max(0, v) * 0.6})">${a === b ? "" : v.toFixed(2)}</td>`).join("")}</tr>`).join("")}</tbody>`;
    out.append(h("div", { class: "lab-sec" }, "日報酬相關係數（越接近 1 越同漲同跌）"), h("div", { class: "hold-scroll" }, c));
  }
  out.append(h("ul", { class: "lab-notes" }, h("li", {}, d.method_note), h("li", {}, `${d.from} ～ ${d.to}，${d.days} 個交易日。`),
    Object.keys(d.skipped || {}).length ? h("li", {}, "略過：" + Object.entries(d.skipped).map(([k, v]) => `${k}（${v}）`).join("、")) : null,
    h("li", {}, "風險平價＝每檔貢獻一樣多的波動；HRP＝先依相關性分群再分配；最小 CVaR＝讓最差 5% 日子的平均損失最小。都不需要預測報酬，所以比「最大夏普」穩定。")));
}

/* ---------- 每日摘要（一天一次，官方公告＋新聞） */
const DG_LV = { 官方: "of", 媒體: "md", 社群: "so" };
const dgLv = (l) => h("span", { class: "dg-lv " + (DG_LV[l] || "md") }, l);
const dgLink = (x) => (/^https?:\/\//.test(x.link || "") ? h("a", { href: x.link, target: "_blank", rel: "noopener noreferrer" }, x.title) : h("span", {}, x.title));
async function renderDigest(i, body, p) {
  body.innerHTML = `<div class="loading">讀取每日摘要</div>`;
  let r;
  try { r = await api("/api/digest" + (p.dgDay ? `?day=${p.dgDay}` : "")); } catch (e) { body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; return; }
  if (S.panes[i].fn !== "DIGEST" || !body.isConnected) return;
  const d = r.digest, today = new Date().toLocaleDateString("sv-SE"), card = h("section", { class: "five plain rot dg" });
  const go = h("button", { class: "btn ghost", type: "button", disabled: r.running ? true : null, onclick: async () => { try { await api("/api/digest", { method: "POST" }); } catch (e) { flash(e.message); } p.dgDay = ""; renderPane(i); } },
    r.running ? "整理中，約 1～3 分鐘…" : d && d.date === today ? "重新整理今天" : "現在整理今天的摘要");
  const pick = r.days.length > 1 ? h("select", { "aria-label": "選擇日期", onchange: (e) => setPane(i, { dgDay: e.target.value }) }, ...r.days.map((x) => h("option", { value: x, selected: d && x === d.date ? true : null }, x))) : null;
  if (r.running) setTimeout(() => { if (S.panes[i].fn === "DIGEST" && card.isConnected) renderPane(i); }, 6000);
  const kids = [h("div", { class: "five-hd" }, h("h4", {}, d ? `${d.date} 摘要` : "每日摘要"), h("span", { class: "grow" }), pick, go), r.error && !r.running ? h("p", { class: "five-err", role: "status" }, r.error) : null];
  if (!d) kids.push(h("p", {}, `還沒有摘要。每天 ${r.at} 會自動整理一次，也可以按上面的按鈕現在就做。`));
  else {
    const by = {}; for (const x of d.items) by[x.key] = x;
    const a = d.ai, src = (x) => h("span", { class: "muted" }, ` ${x.source}　${x.time.slice(5, 16).replace("T", " ")}`);
    if (a.headline) kids.push(h("p", { class: "dg-hd" }, a.headline));
    if (a.error) kids.push(h("p", { class: "five-err" }, `這次沒有 AI 重點：${a.error}。下面的清單不受影響，可以按「重新整理今天」再試。`));
    if (a.points.length) kids.push(h("ol", { class: "dg-pts" }, ...a.points.map((q) => h("li", {}, h("p", {}, dgLv(q.level), " ", q.text), q.why ? h("p", { class: "dg-why" }, "和長期投資的關係：" + q.why) : null,
      h("ul", { class: "dg-refs" }, ...q.refs.map((k) => by[k]).filter(Boolean).map((x) => h("li", {}, dgLv(x.level), " ", dgLink(x), src(x))))))));
    else if (!a.error && d.items.length) kids.push(h("p", { class: "muted" }, "AI 沒有挑出需要特別注意的消息。"));
    if ((d.rates || []).length) kids.push(h("div", { class: "fx-kpis cp-k" }, ...d.rates.map((x) => h("div", {}, h("span", { class: "muted" }, x.name), h("b", {}, nf(x.value, 2) + "%"), h("span", { class: "muted" }, `${x.date.slice(5)}${x.chg ? `　${x.chg > 0 ? "+" : ""}${nf(x.chg, 2)}` : "　沒有變動"}`)))));
    const row = (x) => h("li", {}, dgLv(x.level), " ", dgLink(x), src(x), x.also.length ? h("small", { class: "muted" }, `　另有 ${x.also.length} 家：${x.also.slice(0, 4).map((y) => y.source).join("、")}`) : null,
      x.level === "社群" ? h("small", { class: "dg-warn" }, x.backed ? "　有其他媒體提到類似的事" : "　沒有官方或媒體佐證，沒有放進重點") : null);
    for (const s of d.status) {
      const xs = d.items.filter((x) => x.src === s.src), main = xs.filter((x) => !x.routine), rest = xs.filter((x) => x.routine);
      kids.push(h("details", { class: "dg-src", open: xs.length && xs[0].level === "官方" && main.length ? true : null }, h("summary", {}, h("b", {}, s.name), h("span", { class: s.ok ? "muted" : "dg-warn" }, s.ok ? ` ${xs.length ? xs.length + " 則" : "沒有新的"}` : ` ${s.note}`)),
        main.length ? h("ul", { class: "dg-list" }, ...main.map(row)) : null, rest.length ? h("details", {}, h("summary", { class: "muted" }, `例行公告 ${rest.length} 則`), h("ul", { class: "dg-list" }, ...rest.map(row))) : null));
    }
    kids.push(h("p", { class: "five-ft" }, `${d.at.slice(11, 16)} 由本機 AI（${a.model || ""}）整理${a.dropped ? `，有 ${a.dropped} 點因為沒有出處、數字對不上或寫了買賣建議被刪掉` : ""}。官方＝政府或公司正式公告；媒體＝新聞和研究機構；社群＝論壇和社群平台。只摘要消息，不是買賣建議，也不會用到你的持股。`));
  }
  card.append(...kids.filter(Boolean)); body.replaceChildren(card);
}

/* ---------- 市場健康度（全部上市櫃股票，資料來自策略研究引擎） */
async function labCard(i, body, fn, url, draw) {
  body.innerHTML = `<div class="loading">計算中（資料更新後第一次要幾秒）</div>`;
  try {
    const d = await api(url);
    if (S.panes[i].fn !== fn || !body.isConnected) return;
    const card = h("section", { class: "five plain rot" });
    body.replaceChildren(card); draw(card, d);
  } catch (e) { if (S.panes[i].fn === fn) body.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; }
}
const renderBreadth = (i, body) => labCard(i, body, "BREADTH", "/api/breadth", drawBreadth);
const brBar = (x) => h("div", { class: "br-row" }, h("span", {}, x.name), h("i", {}, h("b", { style: `width:${x.a60}%` })), h("span", {}, `${Math.round(x.a60)}%`), h("span", { class: "muted" }, `${x.n} 檔`));
function drawBreadth(card, d) {
  const n = (d.ai && d.ai.notes) || {}, rec = d.record, pc = (v) => (v == null ? "—" : Math.round(v * 100) + "%");
  const c1 = h("div", { class: "br-chart" }), c2 = h("div", { class: "br-chart low" });
  const tr = (r, on) => h("tr", { class: on ? "on" : "" }, h("td", {}, h("b", {}, r.name), r.hi ? ` ${r.lo}～${r.hi}%` : "", on ? "　← 現在" : ""), h("td", {}, r.n), h("td", {}, pc(r.up_rate)), h("td", {}, r.mean == null ? "—" : pct(r.mean, 1)), h("td", { class: "muted" }, r.note));
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, "台股多數股票健康嗎"), h("span", { class: "five-d" }, d.label), h("span", { class: "muted" }, `${d.n.toLocaleString()} 檔上市櫃股票`), h("span", { class: "grow" }), ...cardAsk("breadth", d, card, drawBreadth)),
    h("p", {}, `現在有 ${Math.round(d.value)}% 的股票站上季線（近 60 天的平均價），比 20 個交易日前${Math.round(d.chg) === 0 ? "差不多" : `${d.chg > 0 ? "多" : "少"} ${Math.abs(Math.round(d.chg))} 個百分點`}。`),
    h("div", { class: "kd-bar", role: "img", "aria-label": `站上季線 ${Math.round(d.value)}%，${d.label}` }, h("div", { class: "kd-pin", style: `left:${d.value}%` }, h("b", {}, `${Math.round(d.value)}%`)),
      h("div", { class: "kd-zs" }, ...d.zones.map((z, q) => h("div", { class: q === d.zone ? "on" : "" }, h("span", {}, z.name)))), h("div", { class: "kd-ax" }, ...[0, 20, 40, 60, 80, 100].map((v) => h("span", {}, v)))),
    d.div === "up" ? h("p", { class: "five-vd" }, "注意：近 20 個交易日 0050 是漲的，但一半以上的股票沒漲，代表漲勢集中在少數大公司。") : null,
    aiNote(n.summary), h("div", { class: "five-list" }, ...d.items.map((it) => cardRow(it, n[it.key]))), n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("div", { class: "five-bt" }, h("h5", {}, "近兩年走勢"), h("p", { class: "br-lg" }, h("i", { class: "a" }), "站上季線 %　", h("i", { class: "b" }), "站上 200 日線 %"), c1, h("p", { class: "muted" }, "創一年新高減新低的檔數（往上＝新高比較多）"), c2),
    h("div", { class: "five-bt" }, h("h5", {}, "哪些產業撐著"), h("p", { class: "muted" }, "各產業站上季線的股票比例："), ...d.markets.map(brBar), h("div", { class: "br-inds" }, ...d.industries.map(brBar))),
    h("div", { class: "five-bt" }, h("h5", {}, "最近 10 天"), h("div", { class: "hold-scroll" }, h("table", { class: "five-tb br-tb" }, h("thead", {}, h("tr", {}, ...["日期", "上漲", "下跌", "漲 5% 以上", "跌 5% 以上", "新高", "新低", "站上季線"].map((x) => h("th", {}, x)))),
      h("tbody", {}, ...d.days.map((r) => h("tr", {}, h("td", {}, r.t.slice(5)), h("td", { class: "up" }, r.up), h("td", { class: "down" }, r.down), h("td", {}, r.up5), h("td", {}, r.down5), h("td", {}, r.nh), h("td", {}, r.nl), h("td", {}, Math.round(r.a60) + "%"))))))),
    rec ? h("div", { class: "five-bt" }, h("h5", {}, "這個指標以前能預測嗎？"), h("p", { class: "muted" }, `${rec.since} 以來每 20 個交易日看一次（${rec.n} 次），0050 之後 20 個交易日的表現：`),
      h("div", { class: "hold-scroll" }, h("table", { class: "five-tb br-tb" }, h("thead", {}, h("tr", {}, ...["當時狀況", "次數", "上漲比例", "平均漲跌", "和其他時候比"].map((x) => h("th", {}, x)))),
        h("tbody", {}, ...rec.rows.map((r, q) => tr(r, q === d.zone)), tr(rec.div, d.div === "up"), h("tr", {}, h("td", {}, "平常（所有日子）"), h("td", {}, rec.n), h("td", {}, pc(rec.base.up_rate)), h("td", {}, pct(rec.base.mean, 1)), h("td", {}, ""))))),
      h("p", { class: "five-vd" }, rec.text)) : null,
    h("p", { class: "five-ft" }, `資料到 ${d.as_of}，收盤後更新，價格已還原配息。只包含目前還在上市櫃的公司，已經下市的不在內，所以過去的數字會比實際好看一點。不是買賣建議。`)].filter(Boolean));
  requestAnimationFrame(() => {
    if (!c1.isConnected) return;
    const mk = (el) => LightweightCharts.createChart(el, { ...chartTheme(), autoSize: true, handleScroll: false, handleScale: false });
    const a = mk(c1), b = mk(c2), pts = (k) => d.series.filter((x) => x[k] != null).map((x) => ({ time: x.t, value: x[k] })), o = { priceLineVisible: false, lastValueVisible: false, priceFormat: { type: "price", precision: 0, minMove: 1 } };
    a.addLineSeries({ ...o, color: cssVar("--accent") || "#0a84ff", lineWidth: 2 }).setData(pts("a60"));
    a.addLineSeries({ ...o, color: cssVar("--yellow") || "#ffb340", lineWidth: 2 }).setData(pts("a200"));
    b.addHistogramSeries(o).setData(d.series.map((x) => ({ time: x.t, value: x.net, color: cssVar(x.net >= 0 ? "--up" : "--down") })));
    a.timeScale().fitContent(); b.timeScale().fitContent();
  });
}

/* ---------- 趨勢選股（Minervini 趨勢樣板） */
let trTest = null;       // 回測結果：{ key: 資料日期, bt, va }
function renderTrend(i, body, p) {
  const q = (p.trQ || "").trim();
  return labCard(i, body, "TREND", "/api/trend" + (q ? `?code=${encodeURIComponent(q)}` : ""), (card, d) => drawTrend(card, d, i));
}
function drawTrend(card, d, i = 0) {
  const n = (d.ai && d.ai.notes) || {}, one = d.one;
  const inp = h("input", { type: "text", placeholder: "股票代號或名稱，例如 2330", "aria-label": "查一檔股票", value: S.panes[i].trQ || "" });
  const find = h("form", { class: "tr-find", onsubmit: (e) => { e.preventDefault(); setPane(i, { trQ: inp.value.trim() }); } }, inp, h("button", { class: "btn ghost", type: "submit" }, "檢查這一檔"));
  const ok = (v) => h("span", { class: v ? "tr-y" : "tr-n" }, v ? "符合" : "不符合");
  const test = h("div", { class: "tr-test" }), logBox = h("div", {}, h("p", { class: "muted" }, "讀取紀錄"));
  const row = (r) => h("tr", { class: "click", onclick: () => quickOpen(r.symbol) }, h("td", {}, h("b", {}, r.name), h("span", { class: "muted" }, ` ${r.code}　${r.industry || ""}`)), h("td", {}, nf(r.close, 2)), h("td", {}, Math.round(r.rs)), h("td", { class: cls(r.m3) }, pct(r.m3, 0)), h("td", {}, r.hi > -.05 ? "在高點" : pct(r.hi, 0)));
  card.replaceChildren(...[
    h("div", { class: "five-hd" }, h("h4", {}, `${d.hits} 檔符合全部八個條件`), h("span", { class: "muted" }, `${d.n.toLocaleString()} 檔成交量夠的股票裡佔 ${Math.round(d.share)}%`), h("span", { class: "grow" }), ...cardAsk("trend", d, card, (c, x) => drawTrend(c, { ...x, one }, i))),
    h("p", {}, "這是美國交易員 Minervini 公開的選股方法：只看已經往上走一段時間、而且比多數股票強的股票。符合條件代表「過去走勢強」，不代表接下來會漲。"),
    aiNote(n.summary), aiNote(n.rules), aiNote(n.risk), n.remind ? aiNote("新手提醒：" + n.remind) : null, aiFoot(d.ai),
    h("div", { class: "five-bt" }, h("h5", {}, "查一檔股票"), find,
      one ? h("div", { class: "tr-one" }, h("p", {}, h("b", {}, `${one.name} ${one.code}`), `：八個條件符合 ${one.checks.filter(Boolean).length} 個`, one.young ? "。上市不到一年，資料不夠，有些條件無法判斷。" : one.in_pool ? "" : "。成交量太小或正在處置，不列入名單。"),
        h("ul", {}, ...d.rules.map((x, k) => h("li", {}, ok(one.checks[k]), h("span", {}, h("b", {}, x.name), h("small", {}, x.what)))))) : null),
    h("div", { class: "five-bt" }, h("h5", {}, "八個條件怎麼篩"), h("div", { class: "hold-scroll" }, h("table", { class: "five-tb br-tb" }, h("thead", {}, h("tr", {}, h("th", {}, "條件"), h("th", {}, "單看這條"), h("th", {}, "一路篩下來剩"))),
      h("tbody", {}, ...d.rules.map((x) => h("tr", {}, h("td", { class: "tr-r" }, h("b", {}, x.name), h("small", {}, x.what)), h("td", {}, x.alone), h("td", {}, x.left))))))),
    h("div", { class: "five-bt" }, h("h5", {}, "符合的股票"), d.rows.length ? h("p", { class: "muted" }, `依強度排序${d.hits > d.rows.length ? `，列出前 ${d.rows.length} 檔` : ""}。強度 90 代表近一年表現贏過 90% 的股票。點一列看走勢。`) : h("p", {}, "今天沒有股票符合全部條件。市場弱的時候很常見。"),
      d.rows.length ? h("div", { class: "hold-scroll tr-list" }, h("table", { class: "five-tb br-tb" }, h("thead", {}, h("tr", {}, ...["股票", "收盤", "強度", "3 個月", "離一年高點"].map((x) => h("th", {}, x)))), h("tbody", {}, ...d.rows.map(row)))) : null),
    h("div", { class: "five-bt" }, h("h5", {}, "這份名單後來準不準？"), logBox),
    h("div", { class: "five-bt" }, h("h5", {}, "這個方法在台股有用嗎？"), test),
    h("p", { class: "five-ft" }, `資料到 ${d.as_of}，收盤後更新。只包含目前還在上市櫃的公司，已經下市的不在內，回測會偏樂觀。不是買賣建議。`)].filter(Boolean));
  trendTest(test, d.as_of);
  trendLog(logBox);
}
/* 每天存下的名單，後來漲跌如何（真的往後追蹤，不是回測） */
async function trendLog(box) {
  let d;
  try { d = await api("/api/trend/log"); } catch (e) { box.replaceChildren(h("p", { class: "muted" }, e.message)); return; }
  if (!d.n) { box.replaceChildren(h("p", { class: "muted" }, "還沒有存過名單。當天股價到齊後會自動存。")); return; }
  const p1 = (v) => (v == null ? "—" : pct(v, 1)), td = (v) => h("td", { class: cls(v) }, p1(v)), detail = h("div", {});
  const T = (head, rows) => h("div", { class: "hold-scroll" }, h("table", { class: "five-tb br-tb" }, h("thead", {}, h("tr", {}, ...head.map((x) => h("th", {}, x)))), h("tbody", {}, ...rows)));
  const open = async (day) => {
    detail.replaceChildren(h("p", { class: "muted" }, "讀取名單"));
    try {
      const x = await api(`/api/trend/log?day=${day}`);
      detail.replaceChildren(h("h5", {}, `${x.day} 的名單（${x.rows.length} 檔）`),
        h("p", { class: "muted" }, x.held > 0 ? `隔天開盤買進，抱到 ${x.as_of}（${x.held} 個交易日）的漲跌，依當天強度排序。` : "下一個交易日開盤才算買進，還沒有結果。"),
        h("div", { class: "tr-list hold-scroll" }, h("table", { class: "five-tb br-tb" }, h("thead", {}, h("tr", {}, ...["股票", "當天收盤", "強度", "到現在"].map((y) => h("th", {}, y)))),
          h("tbody", {}, ...x.rows.map((r) => h("tr", { class: "click", onclick: () => quickOpen(r.symbol) }, h("td", {}, h("b", {}, r.name), h("span", { class: "muted" }, ` ${r.code}`)), h("td", {}, nf(r.close, 2)), h("td", {}, Math.round(r.rs)), td(r.ret)))))));
    } catch (e) { detail.replaceChildren(h("p", { class: "five-err" }, e.message)); }
  };
  const wait = d.horizons.filter((x) => x.state === "wait");
  box.replaceChildren(
    h("p", {}, `從 ${d.since} 開始，每個交易日自動把符合的名單存下來，存了就不會再改。目前存了 ${d.n} 天。`),
    h("p", { class: "muted" }, `假設隔天開盤每檔買一樣多，抱一段時間後，和「隨便買成交量夠的股票」比。`),
    T(["抱多久", "名單平均", `強度前 ${d.top} 檔`, "隨便買", "0050", "贏過一般股票的比例"], d.horizons.map((x) => h("tr", {}, h("td", {}, h("b", {}, `${x.h} 個交易日`), h("span", { class: "muted" }, ` ${x.days} 天有結果`)), td(x.ret), td(x.top), td(x.pool), td(x.bench), h("td", {}, x.beat == null ? "—" : Math.round(x.beat) + "%")))),
    ...d.horizons.filter((x) => x.state !== "wait").map((x) => h("p", { class: "five-vd" }, `抱 ${x.h} 個交易日：${x.text}`)),
    wait.length ? h("p", {}, `還不能說準不準：抱 ${wait.map((x) => x.h).join("／")} 天，互不重疊的結果目前有 ${wait.map((x) => x.ind).join("／")} 次，各要 ${wait[0].need} 次。抱 5 天大約要存 ${5 * wait[0].need} 個交易日，抱 20 天大約要 ${20 * wait[0].need} 個交易日。`) : "",
    h("p", { class: "muted" }, `連續幾天的名單大多是同一批股票，所以只算互不重疊的次數。數字還沒扣手續費和稅（來回約 ${nf(d.cost, 1)}%）。`),
    h("details", { class: "tr-days", open: true }, h("summary", {}, "每天的名單，到現在漲跌多少（點一天看每一檔）"),
      h("div", { class: "tr-list" }, T(["日期", "檔數", "過了幾天", "名單", "隨便買", "0050"], d.rows.map((r) => h("tr", { class: "click", onclick: () => open(r.day) }, h("td", {}, r.day), h("td", {}, r.hits), h("td", {}, r.held), td(r.ret), td(r.pool), td(r.bench)))))), detail);
}
function trendTest(box, key) {
  if (trTest && trTest.key === key) return drawTrendTest(box, trTest);
  const err = h("span", { class: "five-err", role: "status" });
  const btn = h("button", { class: "btn ghost", type: "button", onclick: async () => {
    btn.disabled = true; btn.textContent = "回測中，約 10～60 秒…"; err.textContent = "";
    try {
      const spec = (await api("/api/research/catalog")).presets.find((x) => x.id === "minervini");
      const bt = await api("/api/research/backtest", { method: "POST", json: { spec } }), va = await api("/api/research/validate", { method: "POST", json: { spec } });
      trTest = { key, bt, va };
      if (box.isConnected) drawTrendTest(box, trTest);
    } catch (e) { btn.disabled = false; btn.textContent = "再試一次"; err.textContent = e.message; }
  } }, "用過去的資料測試");
  box.replaceChildren(h("p", { class: "muted" }, "假設每個月底買進強度最高的 10 檔、跌 8% 停損、含手續費和稅，再和 0050、和「隨機亂選」比。"), btn, err);
}
function drawTrendTest(box, { bt, va }) {
  const m = bt.metrics, r = va.random, luck = r.p_value > .05, win = m.bench_cagr != null && m.cagr > m.bench_cagr, p1 = (v) => (v == null ? "—" : pct(v, 1));
  const deeper = m.bench_mdd != null && m.mdd < m.bench_mdd;
  box.replaceChildren(
    h("p", { class: "muted" }, `${m.start} 到 ${m.end}，共 ${m.trades} 筆交易，每筆賺錢的比例 ${m.win_rate == null ? "—" : Math.round(m.win_rate) + "%"}。`),
    h("table", { class: "five-tb" }, h("thead", {}, h("tr", {}, h("th", {}, ""), h("th", {}, "平均每年"), h("th", {}, "途中最慘跌"))), h("tbody", {},
      h("tr", {}, h("td", {}, "這個方法"), h("td", {}, p1(m.cagr)), h("td", {}, p1(m.mdd))), h("tr", {}, h("td", {}, "一直抱 0050"), h("td", {}, p1(m.bench_cagr)), h("td", {}, p1(m.bench_mdd))))),
    h("p", {}, `和亂選比（用不含停損的簡化算法）：這個方法平均每年 ${p1(r.strategy.cagr)}，隨機選股一般是 ${p1(r.random.cagr_median)}，九成落在 ${p1(r.random.cagr_p5)}～${p1(r.random.cagr_p95)}。`),
    h("p", { class: "five-vd" }, `${luck ? (r.strategy.cagr < r.random.cagr_median ? "和隨機選股比沒有比較好，還低於亂選的一般結果。" : "和隨機選股比，看不出明顯差別，可能只是碰巧。") : "比隨機選股好，不太像碰巧。"}${m.bench_cagr == null ? "" : win ? `平均每年比抱 0050 多${deeper ? "，但途中跌得更深" : ""}。` : `平均每年輸給直接抱 0050${deeper ? "，途中還跌得更深" : ""}。`}`),
    h("p", { class: "muted" }, "想改條件或看每年報酬，到「策略研究」選「Minervini 趨勢樣板」。過去的結果不保證未來。"));
}

/* ---------- 定期定額複利預測：輸入只留在這個分頁的記憶體，不寫進瀏覽器儲存空間 */
const CP_DEF = { monthly: 5000, lump: 0, years: 20, rate: 6, step: 0, infl: 2, goal: "", mix: "0050" };
const cpWan = (v) => (v == null ? "—" : Math.abs(v) >= 1e8 ? nf(v / 1e8, 2) + " 億" : Math.abs(v) >= 1e4 ? nf(v / 1e4, Math.abs(v) >= 1e6 ? 0 : 1) + " 萬" : nf(v, 0) + " 元");
/* 進行中的計畫 → 每月總額、依金額的比重、目前市值 */
function cpFromPlans(dd) {
  const today = new Date().toLocaleDateString("sv-SE"), w = {};
  for (const r of dd.plans || []) {
    if (r.end && r.end < today) continue;
    const n = String(r.days || "").split(",").length;
    w[r.symbol] = (w[r.symbol] || 0) + r.amount * (r.freq === "monthly" ? n : r.freq === "weekly" ? 4.33 * n : 21);
  }
  const ks = Object.keys(w), sum = ks.reduce((a, k) => a + w[k], 0);
  if (!sum) return {};
  return { monthly: Math.round(sum), lump: Math.round((dd.total || {}).value || 0), mix: ks.map((k) => (ks.length > 1 ? `${k} ${+(w[k] / sum * 100).toFixed(1)}` : k)).join(", ") };
}
const cpMix = (t) => {
  const L = String(t || "").split(/[,，、;]+/).map((x) => x.trim()).filter(Boolean).map((x) => { const m = x.match(/^(.+?)\s+([\d.]+)\s*%?$/); return m ? { symbol: m[1], weight: +m[2] } : { symbol: x, weight: null }; });
  return L.map((x) => ({ symbol: x.symbol, weight: L.some((y) => y.weight == null) ? 1 : x.weight }));
};
const cpBody = (v) => ({ ...v, mix: cpMix(v.mix) });

function renderCompound(i, body, p) {
  p.cp = { ...CP_DEF, ...(p.cp || {}) };
  body.innerHTML = "";
  const out = h("div", { class: "cp-out", "aria-live": "polite" }), msg = h("span", { class: "five-err", role: "status" }), inputs = {};
  let tid = 0, seq = 0;
  const run = async () => {
    const my = ++seq, v = { ...p.cp };
    out.classList.add("busy");
    try { const d = await api("/api/compound", { method: "POST", json: cpBody(v) }); if (my === seq && out.isConnected) cpDraw(out, d, v); }
    catch (e) { if (my === seq) out.replaceChildren(h("div", { class: "errbox" }, e.message)); }
    if (my === seq) out.classList.remove("busy");
  };
  const field = (k, label, unit, attrs = {}) => {
    inputs[k] = h("input", { value: p.cp[k], ...(k === "mix" ? { type: "text", spellcheck: "false" } : { type: "number", inputmode: "decimal", min: "0", step: "any" }), ...attrs });
    inputs[k].addEventListener("input", () => { p.cp[k] = inputs[k].value; clearTimeout(tid); tid = setTimeout(run, 600); });
    return h("label", { class: "cp-f" + (k === "mix" ? " wide" : "") }, h("span", {}, label), h("span", { class: "cp-i" }, inputs[k], unit ? h("i", {}, unit) : null));
  };
  const mine = h("button", { class: "btn ghost", type: "button", onclick: async () => {
    msg.textContent = "";
    try {
      const v = cpFromPlans(await api("/api/me/dca"));
      if (!v.monthly) { msg.textContent = "目前沒有進行中的定期定額計畫"; return; }
      for (const k in v) { p.cp[k] = v[k]; inputs[k].value = v[k]; }
      run();
    } catch (e) { msg.textContent = S.user ? e.message : "請先登入，才讀得到你的計畫"; }
  } }, "帶入我的計畫");
  body.append(h("div", { class: "cp" },
    h("section", { class: "five plain cp-form", "aria-label": "試算條件" },
      h("div", { class: "five-hd" }, h("h4", {}, "試算條件"), h("span", { class: "grow" }), msg, mine),
      h("div", { class: "cp-g" }, field("monthly", "每月投入", "元"), field("lump", "目前已有", "元"), field("years", "投資幾年", "年", { max: "50", step: "1" }), field("rate", "假設年報酬", "%", { max: "15" }),
        field("step", "每年加碼", "%", { max: "20" }), field("infl", "通膨", "%", { max: "10" }), field("goal", "目標金額（可不填）", "元"), field("mix", "用誰的歷史估波動", "", { placeholder: "0050，或 0050 60, VOO 40" })),
      h("p", { class: "muted" }, "年報酬是你的假設，不是預測。預設 6% 是保守值；標的只用來估漲跌有多劇烈。金額只在你的主機計算，不存檔，也不會給 AI。")), out));
  out.append(h("div", { class: "loading" }, "計算中"));
  run();
}

function cpSvg(d, W) {
  const H = Math.min(340, Math.max(230, W * .42)), L = 52, R = 10, T = 12, B = 26, rows = d.rows, n = rows.length - 1;
  const top = Math.max(...rows.map((r) => Math.max(r.p90, r.fixed)), (d.in.goal && d.in.goal < rows[n].p90 * 1.3 ? d.in.goal : 0)) * 1.04 || 1;
  const x = (y) => L + (W - L - R) * y / n, y = (v) => H - B - (H - T - B) * v / top;
  const path = (k) => rows.map((r, j) => `${j ? "L" : "M"}${x(r.y).toFixed(1)},${y(r[k]).toFixed(1)}`).join("");
  const raw = top / 4, mag = 10 ** Math.floor(Math.log10(raw)), st = [1, 2, 2.5, 5, 10].find((m) => m * mag >= raw) * mag;
  let g = "";
  for (let v = 0; v <= top; v += st) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="cp-grid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${v ? cpWan(v).replace(/ /g, "") : "0"}</text>`;
  const ys = Math.max(1, Math.ceil(n / (W < 500 ? 5 : 10)));
  for (let k = 0; k <= n; k += ys) g += `<text x="${x(k)}" y="${H - 8}" text-anchor="${k === n ? "end" : "middle"}">${k ? k + " 年" : "現在"}</text>`;
  const band = path("p90") + rows.slice().reverse().map((r) => `L${x(r.y).toFixed(1)},${y(r.p10).toFixed(1)}`).join("") + "Z";
  const goal = d.in.goal && d.in.goal <= top ? `<line x1="${L}" x2="${W - R}" y1="${y(d.in.goal)}" y2="${y(d.in.goal)}" class="cp-goal"/><text x="${L + 6}" y="${y(d.in.goal) - 5}">目標</text>` : "";
  return { x, svg: `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="每年的資產範圍">${g}<path d="${band}" class="cp-band"/><path d="${path("put")}" class="cp-put"/><path d="${path("p50")}" class="cp-mid"/>${goal}<line class="cp-cur" y1="${T}" y2="${H - B}" x1="-9" x2="-9"/></svg>` };
}

function cpDraw(out, d, v) {
  const I = d.in, e = d.end, m = e.mult, H = d.hist, W = cpWan, x1 = (k) => nf(k, 1) + " 倍", P = (p) => (p > 0 && p < .01 ? "不到 1%" : Math.round(p * 100) + "%");
  const kpi = (l, val, sub, c = "") => h("div", {}, h("span", { class: "muted" }, l), h("b", { class: c }, val), h("span", { class: "muted" }, sub));
  const read = h("div", { class: "cp-read" }), box = h("div", { class: "cp-chart" });
  const show = (r) => { read.replaceChildren(h("b", {}, r.y ? `第 ${r.y} 年` : "現在"), ...[["mid", "一般", r.p50], ["band", "範圍", `${W(r.p10)}～${W(r.p90)}`], ["put", "投入", r.put]].map(([c, l, val]) => h("span", {}, h("i", { class: "k-" + c }), `${l} ${typeof val === "string" ? val : W(val)}`))); };
  let g, wide = 0;
  const paint = () => { const w = Math.floor(box.clientWidth); if (w < 120 || w === wide) return; wide = w; g = cpSvg(d, w); box.innerHTML = g.svg; };
  const move = (ev) => {
    if (!g) return;
    const px = ev.clientX - box.getBoundingClientRect().left, r = d.rows.reduce((a, b) => (Math.abs(g.x(b.y) - px) < Math.abs(g.x(a.y) - px) ? b : a));
    const c = $(".cp-cur", box); c.setAttribute("x1", g.x(r.y)); c.setAttribute("x2", g.x(r.y)); show(r);
  };
  box.addEventListener("pointermove", move); box.addEventListener("pointerdown", move);
  show(e);
  const notes = h("div", { class: "cp-ai" }), err = h("span", { class: "five-err", role: "status" });
  const ask = h("button", { class: "btn ghost", type: "button", onclick: async () => {
    ask.disabled = true; ask.textContent = "本機 AI 解釋中…"; err.textContent = "";
    try { const a = await api("/api/compound/ai", { method: "POST", json: cpBody(v) }); notes.replaceChildren(...["summary", "compound", "range", "drop", "late", "remind"].map((k) => aiNote(a.notes[k])).filter(Boolean), aiFoot({ ...a, at: new Date().toLocaleString("sv-SE") })); ask.textContent = "重新解釋"; }
    catch (x) { err.textContent = x.message; ask.textContent = "再試一次"; }
    ask.disabled = false;
  } }, "請 AI 用白話解釋");
  const G = d.goal, card = (t, ...c) => h("section", { class: "five plain cp-c" }, h("h5", {}, t), ...c);
  const main = h("section", { class: "five plain", "aria-label": "複利預測結果" },
    h("div", { class: "five-hd" }, h("h4", {}, `${I.years} 年後大約 ${W(e.p50)}`), h("span", { class: "grow" }), err, ask),
    h("p", {}, `你自己總共投入 ${W(e.put)}。如果平均每年賺 ${I.rate}%，運氣普通時會變成本金的 ${x1(m.p50)}。真實市場每年漲跌不一樣，十次裡有八次會落在 ${W(e.p10)}～${W(e.p90)}。`),
    h("div", { class: "fx-kpis cp-k" }, kpi("投入本金", W(e.put), "你自己放進去的"), kpi("一般情況", W(e.p50), `本金的 ${x1(m.p50)}`), kpi("運氣差", W(e.p10), `${x1(m.p10)}，十次有一次更少`), kpi("運氣好", W(e.p90), `${x1(m.p90)}，十次有一次更多`),
      kpi("換成今天的購買力", W(e.real), `一般情況扣掉每年 ${I.infl}% 通膨`), kpi("最後還是賠錢", P(e.loss), "模擬結果低於本金的比例")),
    read, box, notes);
  const tb = (head, rows) => h("table", { class: "five-tb" }, h("thead", {}, h("tr", {}, ...head.map((t) => h("th", {}, t)))), h("tbody", {}, ...rows.map((r) => h("tr", {}, ...r.map((t) => h("td", {}, t))))));
  const cards = [
    G ? card(`${W(I.goal)} 的目標`, h("p", {}, h("b", {}, `達成機率約 ${P(G.prob)}`), "。", G.year ? `用固定報酬率算，${G.year <= 0 ? "現在就到了" : `第 ${G.year} 年會到`}。` : `用固定報酬率算，${I.years} 年內到不了。`),
      tb(["想要的把握", "每月要投"], [["一半機率", nf(Math.ceil(G.need50), 0) + " 元"], ["八成機率", nf(Math.ceil(G.need80), 0) + " 元"]])) : null,
    card("如果報酬率猜錯", h("p", {}, "這是影響最大的假設，用固定報酬率比一比："), tb(["每年平均賺", "最後金額", "本金的幾倍"], d.sens.map((s) => [`${nf(s.rate, 1)}%`, W(s.value), x1(s.value / e.put)]))),
    d.late ? card("如果每月投入晚 5 年才開始", h("p", {}, `少投入 ${W(d.late.put)}，但最後少了 ${W(d.late.value)}（${nf(d.late.pct, 0)}%）。`), h("p", { class: "muted" }, "少掉的是複利最快的最後幾年，不是最慢的前幾年。")) : null,
    card("複利什麼時候開始有感", h("p", {}, d.cross ? `第 ${d.cross} 年起，賺來的錢會超過你自己投入的錢。在那之前，資產大多是你存進去的。` : `這 ${I.years} 年裡，資產主要還是靠你自己存的錢。時間拉長或報酬率更高，複利才會變成主角。`)),
    card("途中會遇到的下跌", h("p", {}, `一般情況下，途中至少會有一次從高點跌掉約 ${nf(-d.dd.typical, 0)}%；運氣差時約 ${nf(-d.dd.bad, 0)}%。`), h("p", { class: "muted" }, "上面的結果都假設你在大跌時沒有停扣、沒有賣掉。用月底價格算，盤中會更深。")),
    card("歷史資料", h("p", {}, `波動取自 ${H.since} 以來 ${H.months} 個月（換算成台幣）：過去年化 ${pct(H.cagr, 1)}，最慘的 12 個月 ${pct(H.worst12, 0)}。`),
      H.cagr > I.rate + 2 ? h("p", {}, `過去比你假設的 ${I.rate}% 好，但好的年份不一定會重來，所以沒有直接拿來推算。`) : null,
      H.months < 120 ? h("p", { class: "five-vd" }, "歷史不到 10 年，可能沒遇過大空頭，實際的下跌和範圍可能更大。") : null,
      d.skipped.length ? h("p", { class: "five-vd" }, `${d.skipped.join("、")} 上市不到 3 年，沒有算進波動。`) : null)];
  const step = Math.max(1, Math.round(I.years / 10)), yr = d.rows.filter((r) => r.y && (r.y % step === 0 || r.y === I.years));
  out.replaceChildren(main, h("div", { class: "cp-cs" }, ...cards.filter(Boolean)),
    h("details", { class: "five plain cp-yr" }, h("summary", {}, "逐年數字"), h("div", { class: "cp-sc" }, tb(["", "投入", "固定報酬率", "一般", "運氣差", "運氣好"], yr.map((r) => [`第 ${r.y} 年`, W(r.put), W(r.fixed), W(r.p50), W(r.p10), W(r.p90)])))),
    h("p", { class: "five-ft" }, "每月月初投入，沒有扣手續費、稅和匯差。範圍來自 4,000 次模擬，不是保證。這不是投資建議。"));
  paint();
  new ResizeObserver(paint).observe(box);
}

/* ---------- 定期定額金額分配（skfolio 風險預算） */
function dcaSplitBox(i, dd) {
  const p = S.panes[i];
  const live = dd.plans.filter((r) => !r.error && (!r.end || r.end >= new Date().toLocaleDateString("sv-SE")));
  const per = (r) => r.amount * (r.freq === "monthly" ? String(r.days).split(",").length : r.freq === "weekly" ? 4.33 * String(r.days).split(",").length : 21);
  const total = Math.round(live.reduce((a, r) => a + per(r), 0));
  const method = h("select", {}, ...[["risk_parity", "風險平價"], ["hrp", "階層風險平價（HRP）"], ["inverse_vol", "反波動率"], ["min_cvar", "最小 CVaR"], ["equal", "等金額"]]
    .map(([v, l]) => h("option", { value: v, selected: (p.dcaM || "risk_parity") === v ? true : null }, l)));
  const tot = h("input", { type: "number", min: "100", step: "100", value: p.dcaT || total, title: "每月總金額（台幣）" });
  const out = h("div", {});
  const go = h("button", { class: "btn ghost" }, "分配");
  const box = h("div", { class: "dca-split" }, h("div", { class: "health-bar" }, h("span", { class: "muted" }, "每月總金額"), tot, method, go,
    h("span", { class: "muted" }, "依各標的過去 3 年的波動與相關性分配，並和目前的金額用同一段歷史回測比較（每月 6 日扣款）")), out);
  go.onclick = async () => {
    p.dcaM = method.value; p.dcaT = +tot.value; go.disabled = true;
    out.innerHTML = `<div class="loading">計算中</div>`;
    const start = live.map((r) => r.start).sort()[0];
    try {
      p.dcaSplit = await api("/api/dca/allocate", { method: "POST", json: { plans: live.map((r) => ({ symbol: r.symbol, amount: Math.round(per(r)) })), total: +tot.value, method: method.value, freq: "monthly", days: "6", start } });
    } catch (e) { out.innerHTML = `<div class="errbox">${esc(e.message)}</div>`; go.disabled = false; return; }
    go.disabled = false; drawSplit(out, p.dcaSplit);
  };
  if (p.dcaSplit) drawSplit(out, p.dcaSplit);
  return box;
}

function drawSplit(out, d) {
  const c = d.compare || {}, a = c.current || {}, b = c.suggested || {};
  const t = h("table", { class: "grid" });
  t.innerHTML = `<thead><tr><th>標的</th><th>目前每月</th><th>建議每月（${esc(d.label)}）</th><th>權重</th><th>風險貢獻</th><th>年化波動</th></tr></thead><tbody>${
    d.rows.map((r) => `<tr><td class="nm">${esc(r.symbol.replace(/\.TWO?$/, ""))} ${esc(r.name || "")}</td><td>${nf(r.current, 0)}</td><td><b>${nf(r.amount, 0)}</b></td><td>${nf(r.weight, 1)}%</td><td>${nf(r.risk, 1)}%</td><td>${nf(r.vol, 1)}%</td></tr>`).join("")}</tbody>`;
  const k = (x) => `投入 ${nf(x.invested, 0)}・市值 ${nf(x.value, 0)}・報酬 ${fmtp(x.ret)}・年化 ${fmtp(x.xirr)}`;
  out.innerHTML = "";
  out.append(h("div", { class: "hold-scroll" }, t),
    h("div", { class: "dca-cmp" }, h("div", {}, h("span", { class: "muted" }, "目前金額回測　"), k(a)), h("div", {}, h("span", { class: "muted" }, "建議金額回測　"), k(b))),
    h("div", { class: "muted dca-note" }, "回測期間從最早的計畫開始日起、每月 6 日扣款，兩種分配用同樣的日期與價格；過去的波動與相關性不保證未來。要採用就編輯各計畫的金額。"));
}

boot();
