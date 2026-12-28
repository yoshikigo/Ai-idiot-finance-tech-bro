/* 名詞小字典的圖解：讀一份簡短的規格，畫成可以一步一步看的 SVG；有 p 的再加上可以拉的滑桿。
   規格的欄位說明寫在每一種圖的函式上面。畫面大小固定 360×210，手機上剛好一比一。 */
const W = 360, H = 210, BLUE = "#0a84ff", ORG = "#ff9f0a", PUR = "#8b5cf6", MUT = "var(--muted)", TXT = "var(--text)";
const COL = { b: BLUE, o: ORG, p: PUR, m: MUT, t: TXT, u: "var(--up)", d: "var(--down)", g: "#30a14e" };
const col = (c, k = 0) => COL[c] || [BLUE, ORG, PUR, MUT][k % 4];
const X = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const tw = (s, f = 13) => [...String(s)].reduce((a, c) => a + (c.charCodeAt(0) > 255 ? f : f * 0.57), 0);
function wrap(s, w, f = 13) {
  const out = [];
  for (const part of String(s).split("\n")) { let l = ""; for (const c of part) { if (tw(l + c, f) > w && l && !"，。、；：）％%".includes(c)) { out.push(l); l = ""; } l += c; } out.push(l); }
  return out;
}
const text = (x, y, s, o = {}) => `<text x="${x}" y="${y}" text-anchor="${o.a || "start"}" style="fill:${o.c || TXT};font-size:${o.f || 13}px${o.b ? ";font-weight:600" : ""}">${X(s)}</text>`;
const lines = (x, y, s, w, o = {}) => { const L = wrap(s, w, o.f || 13), h = (o.f || 13) * 1.35; return L.map((l, k) => text(x, y + (k - (o.mid ? (L.length - 1) / 2 : 0)) * h, l, o)).join(""); };
/* 標籤：有底色，超出邊界時自動往內推 */
const tag = (x, y, s, c, o = {}) => { const w = tw(s, 12.5) + 12, l = Math.max(2, Math.min(W - w - 2, x - w / 2)), t = Math.max(2, Math.min(H - 22, y - 10)); return `<rect x="${l}" y="${t}" width="${w}" height="20" rx="5" style="fill:${c};opacity:${o.op || 1}"/><text x="${l + w / 2}" y="${t + 14.5}" text-anchor="middle" style="fill:#fff;font-size:12.5px;font-weight:600">${X(s)}</text>`; };
const nice = (v) => (Math.abs(v) >= 1000 ? Math.round(v).toLocaleString("en-US") : String(+(+v).toFixed(Math.abs(v) < 10 ? 1 : 0)));
function rnd(seed) { let a = seed; return () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());

/* 每一種圖回傳一串「零件」，照順序在第 1、2、3… 步出現（at 可以指定） */
const KIND = {
  /* l 線（數字陣列）、n 線名、c 顏色、dash 虛線的線、h 橫線[值,字,色]、z 區段[起,迄,字,色]、m 標記[第幾條線,第幾點,字,上下 t/b,色]、fill 線下填色 */
  line(s) {
    const all = [...s.l.flat(), ...(s.h || []).map((q) => q[0])], lo = s.lo ?? Math.min(...all), hi = s.hi ?? Math.max(...all), pad = (hi - lo) * 0.16 || 1, a = lo - pad, b = hi + pad, n = Math.max(...s.l.map((q) => q.length));
    const x = (k, m = n) => 14 + (W - 28) * k / (m - 1), y = (v) => 14 + (H - 34) * (b - v) / (b - a), out = [];
    s.l.forEach((q, k) => { const c = col((s.c || "")[k], k), d = q.map((v, t) => `${t ? "L" : "M"}${x(t).toFixed(1)} ${y(v).toFixed(1)}`).join("");
      out.push(`${s.fill && !k ? `<path d="${d}L${x(q.length - 1)} ${H - 20}L${x(0)} ${H - 20}Z" style="fill:${c};opacity:.13"/>` : ""}<path d="${d}" style="fill:none;stroke:${c};stroke-width:2.5;stroke-linejoin:round${(s.dash || []).includes(k) ? ";stroke-dasharray:6 5" : ""}"/>${s.n && s.n[k] ? text(k % 2 && s.l.length > 1 ? W - 14 : 14, H - 4, s.n[k], { c, a: k % 2 && s.l.length > 1 ? "end" : "start", b: 1 }) : ""}`); });
    (s.h || []).forEach(([v, t, c]) => out.push(`<line x1="10" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}" style="stroke:${col(c || "m")};stroke-width:1.5;stroke-dasharray:5 4"/>${text(W - 12, y(v) - 5, t, { a: "end", c: col(c || "m"), b: 1 })}`));
    (s.z || []).forEach(([p, q, t, c]) => out.push(`<rect x="${x(p)}" y="6" width="${x(q) - x(p)}" height="${H - 26}" rx="6" style="fill:${col(c || "o")};opacity:.14"/>${text((x(p) + x(q)) / 2, 20, t, { a: "middle", c: col(c || "o"), b: 1 })}`));
    (s.m || []).forEach(([k, t, w, pos, c]) => { const px = x(t), py = y(s.l[k][t]), cc = col(c || "t"), dy = pos === "b" ? 22 : -22; out.push(`<line x1="${px}" x2="${px}" y1="${py}" y2="${py + dy * 0.55}" style="stroke:${c ? cc : MUT}"/><circle cx="${px}" cy="${py}" r="5" style="fill:${c ? cc : BLUE};stroke:var(--panel);stroke-width:2"/>${tag(px, py + dy, w, c ? cc : "#5b6370")}`); });
    return out;
  },
  /* b 長條[名稱,值,色,顯示的字]、u 單位 */
  bar(s) {
    const n = s.b.length, vs = s.b.map((q) => q[1]), hi = Math.max(0, ...vs), lo = Math.min(0, ...vs), sp = (W - 20) / n, bw = Math.min(64, sp * 0.62), y = (v) => 26 + (H - 72) * (hi - v) / ((hi - lo) || 1);
    return s.b.map(([t, v, c, w], k) => { const cx = 10 + sp * (k + 0.5), a = y(Math.max(v, 0)), b = y(Math.min(v, 0));
      return `<rect x="${cx - bw / 2}" y="${a}" width="${bw}" height="${Math.max(2, b - a)}" rx="4" style="fill:${col(c, 0)}"/>${text(cx, v < 0 ? b + 15 : a - 6, w ?? nice(v) + (s.u || ""), { a: "middle", b: 1 })}${lines(cx, v < 0 && lo < 0 ? a - 8 : H - 28 + (lo < 0 ? 14 : 0), t, sp - 4, { a: "middle", c: MUT })}`; });
  },
  /* n 方塊、e 箭頭上的字、loop 最後繞回第一個、c 顏色 */
  flow(s) {
    const n = s.n.length, gap = s.e ? 44 : 24, bw = (W - 12 - gap * (n - 1)) / n, bh = 78, y = s.loop ? 40 : 62;
    const out = s.n.map((t, k) => { const x = 6 + k * (bw + gap), c = col((s.c || "")[k] || "b");
      return `${k ? `<path d="M${x - gap + 4} ${y + bh / 2}H${x - 8}" style="stroke:${MUT};stroke-width:2"/><path d="M${x - 10} ${y + bh / 2 - 5}l7 5l-7 5z" style="fill:${MUT}"/>${s.e && s.e[k - 1] ? lines(x - gap / 2, y + bh / 2 - 20, s.e[k - 1], gap + 4, { a: "middle", c: MUT, f: 11.5, mid: 1 }) : ""}` : ""}<rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="12" style="fill:${c};opacity:.16"/><rect x="${x}" y="${y}" width="${bw}" height="${bh}" rx="12" style="fill:none;stroke:${c};stroke-width:1.5"/>${lines(x + bw / 2, y + bh / 2 + 5, t, bw - 10, { a: "middle", mid: 1, b: 1 })}`; });
    if (s.loop) out.push(`<path d="M${W - 6 - bw / 2} ${y + bh + 6}V${y + bh + 34}H${6 + bw / 2}V${y + bh + 12}" style="fill:none;stroke:${MUT};stroke-width:2"/><path d="M${6 + bw / 2 - 5} ${y + bh + 14}l5 -8l5 8z" style="fill:${MUT}"/>${text(W / 2, y + bh + 52, s.loop, { a: "middle", c: MUT })}`);
    return out;
  },
  /* a、b 兩張卡：[標題, 一行, 一行…] */
  vs(s) {
    const need = (q) => 66 + q.slice(1).reduce((a, t) => a + wrap(t, (W - 24) / 2 - 24).length * 18 + 8, 0) - 8, bh = Math.max(need(s.a), need(s.b)), top = (H - bh) / 2;
    return [s.a, s.b].map((q, k) => { const c = col((s.c || "bo")[k]), w = (W - 24) / 2, x = 6 + k * (w + 12); let y = top + 50, g = "";
      for (const t of q.slice(1)) { const L = wrap(t, w - 24); g += L.map((l, j) => text(x + 12, y + j * 18, l)).join(""); y += L.length * 18 + 8; }
      return `<rect x="${x}" y="${top}" width="${w}" height="${bh}" rx="14" style="fill:${c};opacity:.12"/><rect x="${x}" y="${top}" width="${w}" height="${bh}" rx="14" style="fill:none;stroke:${c}"/>${text(x + 12, top + 25, q[0], { b: 1, c, f: 15 })}${g}`; });
  },
  /* b 一條分成幾段[名稱,值,色] */
  stack(s) {
    const sum = s.b.reduce((a, q) => a + q[1], 0); let x = 10;
    return s.b.map(([t, v, c], k) => { const w = (W - 20) * v / sum, cc = col(c, k), g = `<rect x="${x + 1}" y="34" width="${Math.max(2, w - 2)}" height="44" rx="5" style="fill:${cc}"/>${w > 34 ? `<text x="${x + w / 2}" y="61" text-anchor="middle" style="fill:#fff;font-size:13px;font-weight:600">${X(nice(v) + (s.u ?? "%"))}</text>` : ""}<circle cx="18" cy="${104 + k * 23}" r="6" style="fill:${cc}"/>${text(32, 109 + k * 23, `${t}　${nice(v)}${s.u ?? "%"}`)}`; x += w; return g; });
  },
  /* c 蠟燭[開,高,低,收]、l 疊在上面的線、h 橫線、m 標記[第幾根,字,t/b,色]、v 成交量 */
  candle(s) {
    const vh = s.v ? 40 : 0, all = [...s.c.flat(), ...(s.h || []).map((q) => q[0]), ...(s.l || []).flat().filter((v) => v != null)], lo = Math.min(...all), hi = Math.max(...all), p = (hi - lo) * 0.17, n = s.c.length, sp = (W - 28) / n, bw = Math.min(26, sp * 0.62);
    const x = (k) => 14 + sp * (k + 0.5), y = (v) => 12 + (H - 26 - vh) * (hi + p - v) / (hi - lo + 2 * p);
    const out = [s.c.map(([o, h, l, c], k) => { const cc = c >= o ? COL.u : COL.d; return `<line x1="${x(k)}" x2="${x(k)}" y1="${y(h)}" y2="${y(l)}" style="stroke:${cc};stroke-width:1.5"/><rect x="${x(k) - bw / 2}" y="${y(Math.max(o, c))}" width="${bw}" height="${Math.max(2, Math.abs(y(o) - y(c)))}" style="fill:${cc}"/>${s.v ? `<rect x="${x(k) - bw / 2}" y="${H - 8 - vh * s.v[k] / Math.max(...s.v)}" width="${bw}" height="${vh * s.v[k] / Math.max(...s.v)}" style="fill:${cc};opacity:.5"/>` : ""}`; }).join("")];
    (s.l || []).forEach((q, k) => out.push(`<path d="${q.map((v, t) => (v == null ? "" : `${t && q[t - 1] != null ? "L" : "M"}${x(t)} ${y(v)}`)).join("")}" style="fill:none;stroke:${col((s.lc || "")[k], k)};stroke-width:2.5"/>${s.n && s.n[k] ? text(k % 2 ? W - 12 : 12, H - 3, s.n[k], { a: k % 2 ? "end" : "start", c: col((s.lc || "")[k], k), b: 1 }) : ""}`));
    (s.h || []).forEach(([v, t, c]) => out.push(`<line x1="10" x2="${W - 10}" y1="${y(v)}" y2="${y(v)}" style="stroke:${col(c || "o")};stroke-width:1.8;stroke-dasharray:6 4"/>${text(12, y(v) - 5, t, { c: col(c || "o"), b: 1 })}`));
    (s.m || []).forEach(([k, t, pos, c]) => { const [, h, l] = s.c[k]; out.push(tag(x(k), pos === "b" ? y(l) + 16 : y(h) - 16, t, col(c || "p"))); });
    return out;
  },
  /* 鐘形圖。m 標記[幾個標準差,字]、sh 塗色範圍[起,迄,字]、fat 厚尾、two 第二條[中心,寬] */
  bell(s) {
    const x = (z) => W / 2 + z * 40, f = (z) => Math.exp(-z * z / 2), y = (v) => H - 34 - v * 140, path = (g) => { let d = ""; for (let z = -4.3; z <= 4.31; z += 0.1) d += `${d ? "L" : "M"}${x(z).toFixed(1)} ${y(g(z)).toFixed(1)}`; return d; };
    const out = [`<path d="${path(f)}" style="fill:none;stroke:${BLUE};stroke-width:2.5"/><line x1="8" x2="${W - 8}" y1="${H - 34}" y2="${H - 34}" style="stroke:var(--line-2,#888)"/>${s.n ? text(10, 20, s.n[0], { c: BLUE, b: 1 }) : ""}`];
    if (s.fat) out.push(`<path d="${path((z) => 0.93 / (1 + z * z * 0.62) ** 1.55 + 0.012)}" style="fill:none;stroke:${ORG};stroke-width:2.5"/>${s.n && s.n[1] ? text(W - 10, 20, s.n[1], { a: "end", c: ORG, b: 1 }) : ""}`);
    if (s.two) { const [c, w] = s.two; out.push(`<path d="${path((z) => f((z - c) / w) / w * (w < 1 ? 0.8 : 1))}" style="fill:none;stroke:${ORG};stroke-width:2.5"/>${s.n && s.n[1] ? text(W - 10, 20, s.n[1], { a: "end", c: ORG, b: 1 }) : ""}`); }
    (s.sh || []).forEach(([a, b, t, c]) => { let d = `M${x(a)} ${y(0)}`; for (let z = a; z <= b + 0.01; z += 0.1) d += `L${x(z)} ${y(f(z))}`; out.push(`<path d="${d}L${x(b)} ${y(0)}Z" style="fill:${col(c || "o")};opacity:.35"/>${text((x(a) + x(b)) / 2, H - 14, t, { a: "middle", c: col(c || "o"), b: 1 })}`); });
    (s.m || []).forEach(([z, t, c]) => out.push(`<line x1="${x(z)}" x2="${x(z)}" y1="${H - 34}" y2="${H - 62}" style="stroke:${col(c || "o")};stroke-width:2"/>${tag(x(z), H - 72, t, col(c || "o"))}`));
    return out;
  },
  /* 散布圖。g 一群點[數量,中心x,中心y,斜率,寬,雜訊,色,名稱]（0～100 座標）、f 直線[x1,y1,x2,y2,色,虛線,字]、ax 軸名[橫,直]、cut 只有 x+y 超過它的點才上色 */
  dots(s) {
    const x = (v) => 24 + (W - 34) * v / 100, y = (v) => H - 26 - (H - 38) * v / 100, r = rnd(s.seed || 7), out = [], c = (v) => Math.max(1, Math.min(99, v));
    const ax = `<path d="M24 8V${H - 26}H${W - 8}" style="fill:none;stroke:var(--line-2,#888)"/>${s.ax ? text(W - 8, H - 8, s.ax[0] + " →", { a: "end", c: MUT }) + text(28, 18, "↑ " + s.ax[1], { c: MUT }) : ""}`;
    s.g.forEach(([n, cx, cy, k, w, e, cc, nm], q) => { let g = q ? "" : ax; for (let t = 0; t < n; t++) { const dx = (r() * 2 - 1) * w, px = c(cx + dx), py = c(cy + dx * k + gauss(r) * e), on = s.cut == null || px + py > s.cut; g += `<circle cx="${x(px).toFixed(1)}" cy="${y(py).toFixed(1)}" r="4" style="fill:${on ? col(cc, q) : MUT};opacity:${on ? 0.8 : 0.3}"/>`; } out.push(g + (nm ? text(x(cx), y(Math.min(96, cy + Math.abs(k) * w + e * 1.5 + 6)), nm, { a: "middle", c: col(cc, q), b: 1 }) : "")); });
    (s.f || []).forEach(([a, b, d, e, cc, dash, t]) => out.push(`<line x1="${x(a)}" y1="${y(b)}" x2="${x(d)}" y2="${y(e)}" style="stroke:${col(cc || "t")};stroke-width:2.8${dash ? ";stroke-dasharray:7 5" : ""}"/>${t ? tag(x((a + d) / 2), y((b + e) / 2) + (e > b ? 26 : -20), t, cc && cc !== "t" ? col(cc) : "#5b6370") : ""}`));
    return out;
  },
  /* 方格。b [數量,色,名稱]…，照順序排 */
  grid(s) {
    const n = s.b.reduce((a, q) => a + q[0], 0), per = s.per || 20, sz = Math.min(16, (W - 20) / per), rows = Math.ceil(n / per); let i = 0;
    return s.b.map(([m, c, t], k) => { let g = ""; for (let q = 0; q < m; q++, i++) g += `<rect x="${(W - per * sz) / 2 + (i % per) * sz + 1}" y="${8 + Math.floor(i / per) * sz + 1}" width="${sz - 2.5}" height="${sz - 2.5}" rx="3" style="fill:${col(c, k)}"/>`; const y = Math.max(8 + rows * sz + 24, 120) + k * 24; return g + `<rect x="14" y="${y - 11}" width="13" height="13" rx="3" style="fill:${col(c, k)}"/>${text(34, y, t)}`; });
  },
  /* 尺規。lo、hi、z 區段[起,迄,名稱,色]、v 指針[值,字] */
  gauge(s) {
    const x = (v) => 16 + (W - 32) * (v - s.lo) / (s.hi - s.lo), out = [s.z.map(([a, b, t, c], k) => `<rect x="${x(a) + 1}" y="84" width="${x(b) - x(a) - 2}" height="30" rx="4" style="fill:${col(c, k)};opacity:.75"/>${lines((x(a) + x(b)) / 2, 138, t, x(b) - x(a) + 8, { a: "middle", f: 12.5 })}`).join("") + (s.nt ? "" : text(16, 78, nice(s.lo), { c: MUT }) + text(W - 16, 78, nice(s.hi), { a: "end", c: MUT }))];
    (s.v || []).forEach(([v, t, c]) => out.push(`<path d="M${x(v)} 82l-7 -12h14z" style="fill:${col(c || "t")}"/>${tag(x(v), 54, t, c ? col(c) : "#5b6370")}`));
    return out;
  },
  /* 中心和周圍。c 中心、n 周圍 */
  hub(s) {
    const cx = W / 2, cy = H / 2, n = s.n.length, out = [`<circle cx="${cx}" cy="${cy}" r="37" style="fill:${ORG};opacity:.2"/><circle cx="${cx}" cy="${cy}" r="37" style="fill:none;stroke:${ORG};stroke-width:2"/>${lines(cx, cy + 5, s.c, 62, { a: "middle", mid: 1, b: 1 })}`];
    s.n.forEach((t, k) => { const a = -Math.PI / 2 + (k + 0.5) * 2 * Math.PI / n, x = cx + Math.cos(a) * 128, y = cy + Math.sin(a) * 72, w = Math.min(92, Math.max(56, tw(t) + 16)); out.push(`<line x1="${cx + Math.cos(a) * 40}" y1="${cy + Math.sin(a) * 38}" x2="${cx + Math.cos(a) * 88}" y2="${cy + Math.sin(a) * 52}" style="stroke:${MUT}"/><rect x="${x - w / 2}" y="${y - 19}" width="${w}" height="38" rx="10" style="fill:var(--panel);stroke:${BLUE};stroke-width:1.5"/>${lines(x, y + 5, t, w - 8, { a: "middle", mid: 1 })}`); });
    return s.all ? [out.join("")] : out;
  },
};

/* 可以拉的：sl 滑桿[代號,名稱,最小,最大,間隔,一開始,單位]，f 回傳 [規格, 說明] */
const years = (n, f) => Array.from({ length: n + 1 }, (_, k) => f(k));
const PLAY = {
  compound: { sl: [["r", "每年賺", 1, 15, 1, 7, "%"], ["n", "放幾年", 5, 40, 1, 30, " 年"]], f: ({ r, n }) => { const a = years(n, (k) => 10 * (1 + r / 100) ** k), b = years(n, (k) => 10 + 10 * r / 100 * k); return [{ k: "line", l: [a, b], n: [`複利 ${nice(a[n])} 萬`, `不滾 ${nice(b[n])} 萬`], fill: 1 }, `一開始放 10 萬，${n} 年後複利是 ${nice(a[n])} 萬；每年把賺的錢拿走，加起來是 ${nice(b[n])} 萬。時間越長，差越多。`]; } },
  drawdown: { sl: [["d", "跌了", 5, 90, 5, 50, "%"]], f: ({ d }) => { const u = d / (100 - d) * 100; return [{ k: "bar", b: [["一開始", 100, "m", "100"], [`跌 ${d}%`, 100 - d, "o", String(100 - d)], ["要漲這麼多才回本", Math.min(u, 300), "b", "+" + nice(u) + "%"]] }, `100 元跌 ${d}% 剩 ${100 - d} 元，要漲 ${nice(u)}% 才回到 100 元。`]; } },
  leverage: { sl: [["m", "市場漲跌", -40, 40, 5, -20, "%"], ["x", "槓桿", 1, 5, 0.5, 2, " 倍"]], f: ({ m, x }) => { const v = Math.max(-100, m * x); return [{ k: "bar", b: [["沒有借錢", m, "b"], [`${x} 倍槓桿`, v, "o"]], u: "%" }, v <= -100 ? `市場跌 ${-m}%，${x} 倍槓桿就賠光了，還可能欠錢。` : `市場${m >= 0 ? "漲" : "跌"} ${Math.abs(m)}%，${x} 倍槓桿大約${v >= 0 ? "賺" : "賠"} ${nice(Math.abs(v))}%（沒算借錢的利息）。`]; } },
  multi: { sl: [["n", "試了幾種方法", 1, 100, 1, 14, " 種"]], f: ({ n }) => { const f = (k) => (1 - 0.95 ** k) * 100; return [{ k: "line", l: [years(100, f)], lo: 0, hi: 100, c: "o", fill: 1, m: [[0, n, `${n} 種：${nice(f(n))}%`, f(n) > 60 ? "b" : "t", "o"]] }, `每種方法其實都沒用，但各有 5% 的機會碰巧過關。試 ${n} 種，至少有一種看起來有用的機會是 ${nice(f(n))}%。`]; } },
  base: { sl: [["p", "真的有用的策略", 1, 50, 1, 1, "%"]], f: ({ p }) => { const a = p * 10 * 0.95, b = (1000 - p * 10) * 0.05, q = a / (a + b) * 100, A = Math.round(a / (a + b) * 60); return [{ k: "grid", b: [[A, "g", `真的有用：約 ${Math.round(a)} 個`], [60 - A, "o", `碰巧過關：約 ${Math.round(b)} 個`]] }, `1,000 個策略裡有 ${p * 10} 個真的有用，考試準確度 95%。過關的大約 ${Math.round(a + b)} 個，只有 ${nice(q)}% 是真的。`]; } },
  drag: { sl: [["v", "每次漲跌幅度", 5, 60, 5, 30, "%"]], f: ({ v }) => { const a = [100]; for (let k = 0; k < 10; k++) a.push(a[k] * (k % 2 ? 1 - v / 100 : 1 + v / 100)); return [{ k: "line", l: [a, a.map(() => 100)], dash: [1], c: "bm", n: ["實際的錢", "平均是 0%"] }, `一次漲 ${v}%、一次跌 ${v}%，平均是 0%。來回 5 趟後，100 元剩 ${nice(a[10])} 元。震盪越大，被吃掉越多。`]; } },
  yield: { sl: [["p", "股價", 20, 120, 5, 100, " 元"]], f: ({ p }) => [{ k: "bar", b: [["每年配息", 4, "m", "4 元"], ["殖利率", 400 / p, "o", nice(400 / p) + "%"]] }, `配息一樣是 4 元，股價 ${p} 元時殖利率是 ${nice(400 / p)}%。股價越跌，殖利率看起來越高，但領到的錢沒有變多。`] },
  pe: { sl: [["p", "股價", 50, 600, 10, 200, " 元"], ["e", "每股一年賺", 2, 40, 1, 10, " 元"]], f: ({ p, e }) => [{ k: "bar", b: [["股價", p, "b", p + " 元"], ["一年賺", e, "g", e + " 元"]] }, `股價 ${p} ÷ 每股賺 ${e} ＝ 本益比 ${nice(p / e)} 倍。照現在的賺錢速度，大約 ${nice(p / e)} 年賺回股價。`] },
  ev: { sl: [["p", "贏的機會", 5, 95, 5, 50, "%"], ["w", "贏了賺", 10, 500, 10, 100, " 元"], ["l", "輸了賠", 10, 500, 10, 100, " 元"]], f: ({ p, w, l }) => { const a = p / 100 * w, b = (1 - p / 100) * l, e = a - b; return [{ k: "bar", b: [["機會 × 賺", a, "b", "+" + nice(a)], ["機會 × 賠", -b, "o", "-" + nice(b)], ["每次平均", e, "p", (e > 0 ? "+" : "") + nice(e)]] }, `平均每玩一次${Math.abs(e) > 0.05 ? `${e > 0 ? "賺" : "賠"} ${nice(Math.abs(e))} 元` : "不賺不賠"}。${p > 50 && e < 0 ? "贏的次數比較多，長期卻是賠的。" : ""}`]; } },
  fee: { sl: [["f", "每年費用", 0.1, 3, 0.1, 1.5, "%"], ["n", "放幾年", 5, 40, 1, 30, " 年"]], f: ({ f, n }) => { const g = (x) => years(n, (k) => 100 * (1 + (7 - x) / 100) ** k), a = g(0.1), b = g(f); return [{ k: "line", l: [a, b], n: [`費用 0.1%：${nice(a[n])} 萬`, `費用 ${f}%：${nice(b[n])} 萬`] }, `一樣每年賺 7%，100 萬放 ${n} 年，費用 ${f}% 比 0.1% 少拿 ${nice(a[n] - b[n])} 萬。`]; } },
  inflation: { sl: [["r", "每年通膨", 0, 10, 0.5, 2, "%"], ["n", "過幾年", 5, 40, 1, 20, " 年"]], f: ({ r, n }) => { const a = years(n, (k) => 100 / (1 + r / 100) ** k); return [{ k: "line", l: [a], lo: 0, hi: 100, c: "o", fill: 1, m: [[0, n, `剩 ${nice(a[n])} 元的東西`, "t", "o"]] }, `現金 100 元放著不動，${n} 年後只買得到現在 ${nice(a[n])} 元的東西。`]; } },
  bond: { sl: [["r", "市場利率變成", 1, 8, 0.5, 5, "%"]], f: ({ r }) => { const y = r / 100, p = 3 * (1 - (1 + y) ** -10) / y + 100 / (1 + y) ** 10; return [{ k: "bar", b: [["原本的價格", 100, "m", "100 元"], [`利率 ${r}% 時`, p, "o", nice(p) + " 元"]] }, `你有一張 10 年、每年付 3% 的債券。市場利率變成 ${r}% 時，它大約值 ${nice(p)} 元。利率上升，舊債券的價格就下跌。`]; } },
  clt: { sl: [["n", "平均幾天", 1, 30, 1, 1, " 天"]], f: ({ n }) => { const r = rnd(5), b = Array(17).fill(0); for (let k = 0; k < 4000; k++) { let s = 0; for (let j = 0; j < n; j++) s += -Math.log(1 - r()); const q = Math.floor(s / n / 0.2); if (q < 17) b[q]++; } return [{ k: "bar", b: b.map((v, k) => ["", v, "b", ""]) }, n < 3 ? "只看單獨一天，形狀歪一邊，偶爾有很大的數字。" : n < 12 ? `把 ${n} 天平均起來，形狀開始往中間集中。` : `把 ${n} 天平均起來，就很像鐘形了。但單獨一天還是原本歪的樣子。`]; } },
  beta: { sl: [["m", "大盤漲跌", -20, 20, 1, -10, "%"], ["b", "Beta", 0, 2.5, 0.1, 1.5, ""]], f: ({ m, b }) => [{ k: "bar", b: [["大盤", m, "m"], ["這檔（大約）", m * b, "b"]], u: "%" }, `大盤${m >= 0 ? "漲" : "跌"} ${Math.abs(m)}%，Beta ${b} 的股票通常${m >= 0 ? "漲" : "跌"}大約 ${nice(Math.abs(m * b))}%。這是平均，每次不一定。`] },
  corr: { sl: [["c", "相關性", -1, 1, 0.1, 0.8, ""]], f: ({ c }) => { const r = rnd(11), g = []; for (let k = 0; k < 70; k++) { const a = gauss(r), b = c * a + Math.sqrt(Math.max(0, 1 - c * c)) * gauss(r); g.push([1, 50 + a * 17, 50 + b * 17, 0, 0, 0, "b"]); } return [{ k: "dots", g, ax: ["甲的漲跌", "乙的漲跌"], one: 1 }, c > 0.7 ? "幾乎一起漲跌，買兩檔跟買一檔差不多。" : c > 0.2 ? "常常一起動，但不是每次。" : c > -0.2 ? "看不出關係，各走各的。" : "常常一個漲、一個跌，可以互相抵掉一部分。"]; } },
  martin: { sl: [["n", "連輸幾次", 1, 12, 1, 6, " 次"]], f: ({ n }) => { const lost = 2 ** n - 1; return [{ k: "bar", b: Array.from({ length: Math.min(n + 1, 8) }, (_, k) => { const q = n + 1 - Math.min(n + 1, 8) + k; return [`第${q + 1}次`, 2 ** q, q === n ? "o" : "b", nice(2 ** q)]; }) }, `第一次押 100 元，連輸 ${n} 次已經賠 ${nice(lost * 100)} 元。下一次要押 ${nice(2 ** n * 100)} 元，就算贏了，總共也只賺 100 元。`]; } },
};

const el = (t, a = {}, ...k) => { const e = document.createElement(t); for (const [n, v] of Object.entries(a)) if (n.startsWith("on")) e.addEventListener(n.slice(2), v); else if (v != null) e.setAttribute(n, v); e.append(...k.filter((x) => x != null)); return e; };
const parts = (s) => { const p = KIND[s.k](s); return s.one ? [p.join("")] : p; };
export const kinds = Object.keys(KIND), plays = Object.keys(PLAY);
export function draw(box, f, name) {
  if (f.k) {
    const P = parts(f), n = f.s.length, at = P.map((_, k) => Math.min(n - 1, f.at ? f.at[k] ?? n - 1 : k));
    const fig = el("div", { class: "tg-fig", role: "img", "aria-label": `${name}的圖解：${f.s.join("")}` }), cap = el("p", { class: "tg-cap", "aria-live": "polite" }), dot = el("span", { class: "tg-dots", "aria-hidden": "true" });
    fig.innerHTML = `<svg viewBox="0 0 ${W} ${H}">${P.map((g, k) => `<g data-k="${at[k]}">${g}</g>`).join("")}</svg>`;
    let i = 0; const back = el("button", { type: "button", class: "mini", onclick: () => go(i - 1) }, "上一步"), next = el("button", { type: "button", class: "mini tg-next", onclick: () => go(i === n - 1 ? 0 : i + 1) });
    const go = (k) => { i = Math.max(0, Math.min(n - 1, k)); fig.querySelectorAll("g[data-k]").forEach((g) => g.classList.toggle("off", +g.dataset.k > i)); cap.textContent = f.s[i]; back.disabled = !i; next.textContent = i === n - 1 ? "從頭看" : "下一步"; dot.replaceChildren(...f.s.map((_, q) => el("i", { class: q === i ? "on" : "" }))); };
    fig.addEventListener("click", () => go(i === n - 1 ? 0 : i + 1));
    box.append(el("div", { class: "tg-step" }, fig, cap, el("div", { class: "tg-nav" }, back, dot, next))); go(0);
  }
  if (f.p) {
    const p = PLAY[f.p], v = {}, fig = el("div", { class: "tg-fig" }), cap = el("p", { class: "tg-cap", "aria-live": "polite" });
    const paint = () => { const [s, say] = p.f(v); fig.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${X(say)}">${parts(s).join("")}</svg>`; cap.textContent = say; };
    const sl = p.sl.map(([k, t, lo, hi, st, d, u]) => { v[k] = d; const b = el("b", {}, d + u); return el("label", { class: "bs-f" }, el("span", {}, t, b), el("input", { type: "range", min: lo, max: hi, step: st, value: d, "aria-label": t, oninput: (e) => { v[k] = +e.target.value; b.textContent = v[k] + u; paint(); } })); });
    box.append(el("div", { class: "tg-play" }, el("p", { class: "tg-h" }, "動手試試（可以拉）"), ...sl, fig, cap)); paint();
  }
}
