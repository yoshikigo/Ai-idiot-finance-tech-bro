/* 走勢主圖：KLineChart（Apache 2.0，https://github.com/klinecharts/KLineChart）
 *
 * 其他小圖（淨值、匯率、定期定額、總經……）仍用 Lightweight Charts。這裡負責：
 *   K 線＋內建技術指標（主圖疊加／副圖）、繁中畫線工具（每檔記住）、量測、截圖，
 *   以及原本的疊加：TimesFM／Kronos 預測區間、大事與世界事件標記、MAX／BitoPro 比價線。
 * 依賴 app.js 的 h、esc、nf、pxd、pct、cls、cssVar、S、api、clip、paneEl、setPane、otherPane、toggleMax、EV_STYLE。
 */
"use strict";

const KC_MAIN = [["MA", "均線 MA"], ["EMA", "指數均線 EMA"], ["BOLL", "布林通道"], ["VWAP", "成交均價 VWAP"], ["SAR", "拋物線 SAR"], ["BBI", "多空指標 BBI"]];
const KC_SUB = [["VOL", "成交量"], ["MACD", "MACD"], ["KDJ", "KD（標出交叉）"], ["RSI", "RSI"], ["BIAS", "乖離率 BIAS"], ["OBV", "能量潮 OBV"],
  ["CCI", "CCI"], ["DMI", "DMI"], ["WR", "威廉 %R"], ["TRIX", "TRIX"], ["PSY", "心理線 PSY"], ["BRAR", "人氣意願 BRAR"], ["ROC", "變動率 ROC"]];
const KC_EMA_DAYS = [5, 10, 12, 20, 26, 50, 60, 120, 200];
const KC_EMA_SETS = [["經典", [12, 26]], ["短線", [5, 10, 20]], ["月季年", [20, 60, 120, 200]]];
/* 選好的 EMA 天數（所有標的共用，2～5 條） */
function kcEmaDays() {
  try { const v = JSON.parse(localStorage.getItem("ft.kEma") || "null"); if (Array.isArray(v) && v.length >= 2 && v.length <= 5 && v.every((n) => KC_EMA_DAYS.includes(n))) return v; } catch (e) {}
  return [12, 26];
}
const KC_PARAMS = { MA: [20, 60], EMA: [12, 26], RSI: [6, 14] };   // 台股常用參數；其他用預設
const KC_TOOLS = [
  ["segment", "╱", "趨勢線：點兩下（起點、終點）"],
  ["rayLine", "↗", "射線：從起點往一個方向延伸"],
  ["horizontalStraightLine", "─", "水平線（支撐、壓力）"],
  ["verticalStraightLine", "│", "垂直線"],
  ["priceChannelLine", "⫽", "平行通道：點三下"],
  ["fibonacciLine", "Fib", "費波納契回撤：點高點與低點"],
  ["ftAvwap", "⚓", "錨定均價：點一天，畫出從那天起所有成交的平均價（VWAP）"],
  ["ftFrvp", "▤", "框一段分價量：點起點和終點，看那段期間哪個價位成交最多"],
  ["ftMeasure", "📏", "量測：點兩下，顯示漲跌幅、價差與 K 棒數"],
  ["simpleAnnotation", "✎", "文字註記"],
  ["brush", "🖌", "自由畫筆（按住拖曳）"],
];

/* 畫線工具的圖示（線條，跟著文字顏色） */
const KC_ICON = {
  segment: '<path d="M5 19 19 5"/><circle cx="5" cy="19" r="1.8"/><circle cx="19" cy="5" r="1.8"/>',
  rayLine: '<path d="M5 19 20 4M13 4h7v7"/><circle cx="5" cy="19" r="1.8"/>',
  horizontalStraightLine: '<path d="M3 12h18"/><circle cx="12" cy="12" r="1.8"/>',
  verticalStraightLine: '<path d="M12 3v18"/><circle cx="12" cy="12" r="1.8"/>',
  priceChannelLine: '<path d="M3 15 15 5M9 19 21 9"/>',
  fibonacciLine: '<path d="M3 5h18M3 10h18M3 14h18M3 19h18"/>',
  ftAvwap: '<circle cx="12" cy="5" r="2"/><path d="M12 7v13M5 13a7 7 0 0 0 14 0M8 11h8"/>',
  ftFrvp: '<path d="M4 3v18M20 3v18" stroke-dasharray="2 2"/><path d="M4 7h5M4 11h11M4 15h8M4 19h4" stroke-width="2.4"/>',
  ftMeasure: '<path d="m3 16 13-13 5 5L8 21zM7 12l2 2M10 9l2 2M13 6l2 2"/>',
  simpleAnnotation: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  brush: '<path d="M4 20c3 0 5-1 5-4a2.5 2.5 0 0 1 4 2M10 14 19 4l2 2-9 10"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
  shot: '<path d="M4 8h4l1.5-3h5L16 8h4v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
};
const kcIcon = (n) => { const s = h("span", { class: "kc-ic", "aria-hidden": "true" }); s.innerHTML = `<svg viewBox="0 0 24 24">${KC_ICON[n]}</svg>`; return s; };

/* bar index of a timestamp (nearest bar at or before it; extrapolated past the last bar) */
function kcIndexOf(chart, ts) {
  const d = chart.getDataList(); if (!d.length || ts == null) return 0;
  let lo = 0, hi = d.length - 1;
  if (ts > d[hi].timestamp) { const per = d.length > 1 ? (d[hi].timestamp - d[0].timestamp) / (d.length - 1) : 864e5; return hi + Math.round((ts - d[hi].timestamp) / per); }
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (d[m].timestamp <= ts) lo = m; else hi = m - 1; }
  return lo;
}

/* 分價量：每根 K 棒的量平均分給最低到最高之間（和伺服器 vprofile.profile 同一套） */
function kcProfile(bars, n) {
  const a = Math.min(...bars.map((b) => b.low)), b = Math.max(...bars.map((x) => x.high)), w = (b - a) / n, v = new Array(n).fill(0);
  if (!(w > 0)) return null;
  for (const x of bars) {
    const vol = x.volume || 0, d = x.high - x.low; if (!vol) continue;
    if (!(d > 0)) { v[Math.min(n - 1, Math.floor((x.low - a) / w))] += vol; continue; }
    for (let q = Math.max(0, Math.floor((x.low - a) / w)); q < n && a + q * w < x.high; q++) v[q] += Math.max(0, Math.min(x.high, a + (q + 1) * w) - Math.max(x.low, a + q * w)) / d * vol;
  }
  const top = Math.max(...v); if (!(top > 0)) return null;
  return { lo: a, hi: b, bins: v.map((x) => x / top), poc: a + (v.indexOf(top) + 0.5) * w };
}
/* 一段的分價量：框、靠左的橫條、最大量價位的線（end＝線畫到哪裡） */
function kcRangeFigs(x1, x2, end, p, yAxis, col, live) {
  const Y = (v) => yAxis.convertToPixel(v), n = p.bins.length, h = (p.hi - p.lo) / n, W = Math.max(8, (x2 - x1) * 0.45), top = Y(p.hi), out = [];
  out.push({ type: "rect", attrs: { x: x1, y: top, width: Math.max(1, x2 - x1), height: Math.max(1, Y(p.lo) - top) }, styles: { style: "fill", color: col + "14" }, ignoreEvent: true });
  p.bins.forEach((s, q) => { const y = Y(p.lo + (q + 1) * h), w = W * s; if (w >= 0.5) out.push({ type: "rect", attrs: { x: x1, y: y + 0.5, width: w, height: Math.max(1, Y(p.lo + q * h) - y - 1) }, styles: { style: "fill", color: col + (s === 1 ? "d0" : "55") }, ignoreEvent: true }); });
  out.push({ type: "line", attrs: { coordinates: [{ x: x1, y: Y(p.poc) }, { x: Math.max(end, x2), y: Y(p.poc) }] }, styles: { color: col, size: live ? 1 : 1.5, style: live ? "dashed" : "solid", dashedValue: [4, 3] }, ignoreEvent: true });
  return out;
}
const kcRangeColor = () => (isLight() ? "#5b6ee0" : "#7d8cf0");

/* 成交量加權均價。盤中：每個交易日重新算（用 UTC 日期分段，台股、美股的一個交易日都落在同一個 UTC 日期）；日線以上：最近 n 根 */
function kcVwap(list, n, intraday) {
  let pv = 0, vol = 0, day = null;
  return list.map((b, k) => {
    const v = b.volume || 0, tp = (b.high + b.low + b.close) / 3;
    if (intraday) { const d = Math.floor(b.timestamp / 864e5); if (d !== day) { day = d; pv = vol = 0; } }
    pv += tp * v; vol += v;
    if (!intraday && k >= n) { const o = list[k - n], ov = o.volume || 0; pv -= (o.high + o.low + o.close) / 3 * ov; vol -= ov; }
    return vol > 0 && (intraday || k >= n - 1) ? { vwap: pv / vol } : {};
  });
}

/* EMA：seed 是圖上第一根之前的 EMA 值（伺服器用更早的歷史算好），有的話就接著算；沒有就從第 n 根的平均開始 */
function kcEma(list, ns, seed) {
  const out = list.map(() => ({}));
  ns.forEach((n, j) => {
    let v = seed && seed[n] != null ? seed[n] : null, sum = 0;
    list.forEach((b, k) => {
      if (v == null) { sum += b.close; if (k === n - 1) v = sum / n; }
      else v += (b.close - v) * 2 / (n + 1);
      if (v != null) out[k][`ema${j + 1}`] = v;
    });
  });
  return out;
}

/* KD（9,3,3）。seed 是圖上第一根以前的 K、D 和最近 8 根高低點；沒有就從第 9 根、50 開始算（前 20 根還不準，不標交叉） */
function kcKd(list, n, seed) {
  const hs = seed ? seed.hi.slice() : [], ls = seed ? seed.lo.slice() : [];
  let k = seed ? seed.k : 50, d = seed ? seed.d : 50, side = seed ? Math.sign(+(k - d).toFixed(9)) : 0;
  return list.map((b, q) => {
    hs.push(b.high); ls.push(b.low); if (hs.length > n) { hs.shift(); ls.shift(); }
    if (hs.length < n) return {};
    const hi = Math.max(...hs), lo = Math.min(...ls), rsv = hi > lo ? (b.close - lo) / (hi - lo) * 100 : 50;
    k = k * 2 / 3 + rsv / 3; d = d * 2 / 3 + k / 3;
    const now = Math.sign(+(k - d).toFixed(9)), cross = now && side && now !== side && (seed || q >= 20) ? now : 0;
    side = now || side;
    return { k, d, cross };
  });
}

let KC_READY = false;
function kcRegister() {
  if (KC_READY || !window.klinecharts) return;
  KC_READY = true;
  const k = klinecharts;
  k.registerLocale("zh-TW", { time: "時間：", open: "開：", high: "高：", low: "低：", close: "收：", volume: "量：", turnover: "成交額：",
    change: "漲跌：", second: "秒", minute: "分", hour: "小時", day: "日", week: "週", month: "月", year: "年" });

  k.registerIndicator({ name: "VWAP", shortName: "VWAP", series: "price", precision: 2, calcParams: [20], shouldOhlc: false,
    figures: [{ key: "vwap", title: "VWAP: ", type: "line" }],
    styles: { lines: [{ color: "#e08a1e", size: 2, style: "solid", smooth: false, dashedValue: [2, 2] }] },
    calc: (list, ind) => kcVwap(list, ind.calcParams[0], !!(ind.extendData && ind.extendData.intraday)) });

  k.registerIndicator({ name: "EMA", shortName: "EMA", series: "price", precision: 2, calcParams: [12, 26], shouldOhlc: true,
    figures: [12, 26].map((n, j) => ({ key: `ema${j + 1}`, title: `EMA${n}: `, type: "line" })),
    regenerateFigures: (ns) => ns.map((n, j) => ({ key: `ema${j + 1}`, title: `EMA${n}: `, type: "line" })),
    calc: (list, ind) => kcEma(list, ind.calcParams, ind.extendData && ind.extendData.seed) });

  // KD：兩條線、20／80 參考線，和標出來的黃金交叉、死亡交叉（漲跌的顏色跟著設定）
  k.registerIndicator({ name: "KDJ", shortName: "KD", precision: 1, calcParams: [9, 3, 3], minValue: 0, maxValue: 100,
    figures: [{ key: "k", title: "K: ", type: "line" }, { key: "d", title: "D: ", type: "line" }],
    calc: (list, ind) => kcKd(list, ind.calcParams[0], ind.extendData && ind.extendData.seed),
    draw: ({ ctx, chart, indicator, bounding, xAxis, yAxis }) => {
      const r = indicator.result, vr = chart.getVisibleRange(), mut = cssVar("--muted"), bg = cssVar("--bg") || "#000", W = bounding.width;
      ctx.save(); ctx.font = `11px ${getComputedStyle(document.body).fontFamily}`; ctx.textAlign = "left"; ctx.textBaseline = "bottom";
      for (const v of [20, 80]) { const y = yAxis.convertToPixel(v); ctx.strokeStyle = mut; ctx.globalAlpha = 0.5; ctx.setLineDash([4, 4]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
      ctx.globalAlpha = 1;
      ctx.setLineDash([]); ctx.textAlign = "center";
      const base = ctx.font, marks = [], used = { up: [], dn: [] };
      for (let q = Math.max(0, Math.floor(vr.from)); q < Math.min(r.length, Math.ceil(vr.to)); q++) {
        const p = r[q]; if (!p || !p.cross) continue;
        const up = p.cross > 0, key = up ? p.d < 20 : p.d > 80, x = xAxis.convertToPixel(q), y = yAxis.convertToPixel((p.k + p.d) / 2);
        marks.push({ up, key, x, y });
        ctx.fillStyle = cssVar(up ? "--up" : "--down");
        if (key) { ctx.globalAlpha = 0.28; ctx.beginPath(); ctx.arc(x, y, 9, 0, 7); ctx.fill(); ctx.globalAlpha = 1; }
        ctx.beginPath(); ctx.arc(x, y, key ? 4.5 : 3, 0, 7); ctx.fill();
        if (key) { ctx.strokeStyle = "#fff"; ctx.lineWidth = 1.5; ctx.stroke(); }
      }
      // 每個交叉都寫字：黃金寫在上面、死亡寫在下面；太擠時先寫有光圈的
      for (const m of marks.sort((a, b) => b.key - a.key)) {
        const row = used[m.up ? "up" : "dn"], off = m.key ? 11 : 6; if ((!m.key && marks.length > W / 18) || row.some((x) => Math.abs(x - m.x) < 28)) continue;
        row.push(m.x);
        ctx.font = m.key ? "600 " + base : base; ctx.textBaseline = m.up ? "bottom" : "top"; ctx.fillStyle = cssVar(m.up ? "--up" : "--down");
        const at = [m.up ? "黃金" : "死亡", Math.max(16, Math.min(W - 16, m.x)), m.up ? Math.max(13, m.y - off) : m.y + off];
        ctx.strokeStyle = bg; ctx.lineWidth = 4; ctx.lineJoin = "round"; ctx.strokeText(...at); ctx.fillText(...at);
      }
      ctx.restore();
      return false;
    } });

  // 錨定均價：從點的那一天算到最後一根
  k.registerOverlay({
    name: "ftAvwap", totalStep: 2, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: false,
    createPointFigures: ({ overlay, xAxis, yAxis, chart }) => {
      const p = overlay.points[0]; if (!p || !xAxis || !yAxis) return [];
      const d = chart.getDataList(); let pv = 0, vol = 0, last = null; const pts = [];
      for (let q = kcIndexOf(chart, p.timestamp); q < d.length; q++) {
        const b = d[q]; pv += (b.high + b.low + b.close) / 3 * (b.volume || 0); vol += b.volume || 0;
        if (vol > 0) { last = pv / vol; pts.push({ x: xAxis.convertTimestampToPixel(b.timestamp), y: yAxis.convertToPixel(last) }); }
      }
      if (!pts.length) return [];
      const e = pts[pts.length - 1];
      return [{ type: "line", attrs: { coordinates: pts.length > 1 ? pts : [e, e] }, styles: { color: "#e08a1e", size: 2, style: "dashed", dashedValue: [6, 3] } },
        { type: "text", attrs: { x: e.x - 4, y: e.y - 6, text: `⚓ ${nf(last, pxd(last))}`, align: "right", baseline: "bottom" },
          styles: { color: "#fff", backgroundColor: "#9a5b0c", borderRadius: 3, paddingLeft: 5, paddingRight: 5, paddingTop: 3, paddingBottom: 3, size: 11 }, ignoreEvent: true }];
    },
  });

  // 框一段分價量：兩個點決定期間，拖曳可以改
  k.registerOverlay({
    name: "ftFrvp", totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay, chart, yAxis, bounding }) => {
      if (coordinates.length < 2 || !yAxis) return [];
      const d = chart.getDataList(), q = overlay.points.map((p) => kcIndexOf(chart, p.timestamp)), a = Math.max(0, Math.min(...q)), b = Math.min(d.length - 1, Math.max(...q));
      const p = b >= a && kcProfile(d.slice(a, b + 1), 40); if (!p) return [];
      const x1 = Math.min(coordinates[0].x, coordinates[1].x), x2 = Math.max(coordinates[0].x, coordinates[1].x), px = d[d.length - 1].close, g = (p.poc / px - 1) * 100;
      return [...kcRangeFigs(x1, x2, bounding.width, p, yAxis, kcRangeColor(), false),
        { type: "text", attrs: { x: Math.max(4, x1), y: yAxis.convertToPixel(p.hi) - 4, text: `${b - a + 1} 根，成交最多 ${nf(p.poc, pxd(p.poc))}（${Math.abs(g) < 0.5 ? "就在現價附近" : `比現價${g > 0 ? "高" : "低"} ${Math.abs(g).toFixed(1)}%`}）`, align: "left", baseline: "bottom" },
          styles: { color: "#fff", backgroundColor: isLight() ? "#4a5bd0" : "#5262c9", borderRadius: 4, paddingLeft: 6, paddingRight: 6, paddingTop: 3, paddingBottom: 3, size: 11 } }];
    },
  });

  // 分段分價量：伺服器切好的每一段；線畫到下一段結束為止，最後幾段畫到右邊
  k.registerOverlay({
    name: "ftLegs", totalStep: 2, lock: true, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ overlay, chart, xAxis, yAxis, bounding }) => {
      const e = overlay.extendData; if (!e || !xAxis || !yAxis) return [];
      const X = (t) => xAxis.convertToPixel(kcIndexOf(chart, kcTs(t))), L = e.legs;
      return L.flatMap((g, q) => { const x1 = X(g.from), x2 = X(g.to), col = cssVar(g.dir > 0 ? "--up" : "--down"), nx = L[q + 1];
        const f = kcRangeFigs(x1, x2, nx && !nx.live ? X(nx.to) : bounding.width, g, yAxis, e.color, g.live);
        if (x2 - x1 > 46) f.push({ type: "text", attrs: { x: (x1 + x2) / 2, y: yAxis.convertToPixel(g.hi) - 3, text: `${g.ret > 0 ? "+" : ""}${g.ret.toFixed(1)}%`, align: "center", baseline: "bottom" }, styles: { color: col, size: 11, backgroundColor: "transparent", paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 }, ignoreEvent: true });
        return f; });
    },
  });

  // 兩點量測：漲跌幅、價差、K 棒數
  k.registerOverlay({
    name: "ftMeasure", totalStep: 3, needDefaultPointFigure: true, needDefaultXAxisFigure: true, needDefaultYAxisFigure: true,
    createPointFigures: ({ coordinates, overlay, chart }) => {
      if (coordinates.length < 2) return [];
      const [a, b] = coordinates; const [pa, pb] = overlay.points;
      const d = pb.value - pa.value, r = pa.value ? d / pa.value * 100 : 0;
      const up = d >= 0, col = up ? cssVar("--up") : cssVar("--down");
      const bars = Math.abs(kcIndexOf(chart, pb.timestamp) - kcIndexOf(chart, pa.timestamp));
      const txt = `${d >= 0 ? "+" : ""}${nf(d, pxd(Math.abs(pa.value)))}（${pct(r)}）· ${bars} 根`;
      return [
        { type: "rect", attrs: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }, styles: { style: "fill", color: col + "22" }, ignoreEvent: true },
        { type: "line", attrs: { coordinates: [a, b] }, styles: { color: col, style: "dashed" } },
        { type: "text", attrs: { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - 6, text: txt, align: "center", baseline: "bottom" },
          styles: { color: "#fff", backgroundColor: col, borderRadius: 3, paddingLeft: 5, paddingRight: 5, paddingTop: 3, paddingBottom: 3, size: 11 }, ignoreEvent: true },
      ];
    },
  });

  // 事件標記：一個時間點一個；hover 顯示說明、點擊開「大事」頁
  k.registerOverlay({
    name: "ftMark", totalStep: 2, lock: true, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, overlay }) => {
      const e = overlay.extendData || {}; const c = coordinates[0]; if (!c) return [];
      const below = e.pos === "belowBar", dy = below ? 10 : -10, s = 5;
      const y = c.y + dy;
      let shape;
      if (e.shape === "arrowUp") shape = { type: "polygon", attrs: { coordinates: [{ x: c.x, y: y - s }, { x: c.x - s, y: y + s }, { x: c.x + s, y: y + s }] } };
      else if (e.shape === "arrowDown") shape = { type: "polygon", attrs: { coordinates: [{ x: c.x, y: y + s }, { x: c.x - s, y: y - s }, { x: c.x + s, y: y - s }] } };
      else if (e.shape === "square") shape = { type: "rect", attrs: { x: c.x - 4, y: y - 4, width: 8, height: 8 } };
      else shape = { type: "circle", attrs: { x: c.x, y, r: 4 } };
      shape.styles = { style: "fill", color: e.color };
      const out = [shape];
      if (e.text) out.push({ type: "text", attrs: { x: c.x, y: below ? y + 8 : y - 8, text: e.text, align: "center", baseline: below ? "top" : "bottom" },
        styles: { color: e.color, size: 10, backgroundColor: "transparent", paddingLeft: 0, paddingRight: 0, paddingTop: 0, paddingBottom: 0 } });
      return out;
    },
  });

  // 預測區間（TimesFM）：P10–P90 色帶＋中位數虛線；點都放在 extendData（時間戳、值）
  k.registerOverlay({
    name: "ftBand", totalStep: 2, lock: true, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ overlay, xAxis, yAxis }) => {
      const e = overlay.extendData; if (!e || !xAxis || !yAxis) return [];
      const P = (arr) => arr.map(([t, v]) => ({ x: xAxis.convertTimestampToPixel(t), y: yAxis.convertToPixel(v) }));
      const hi = P(e.hi), lo = P(e.lo), out = [];
      out.push({ type: "polygon", attrs: { coordinates: [...hi, ...lo.slice().reverse()] }, styles: { style: "fill", color: e.color + "33" }, ignoreEvent: true });
      out.push({ type: "line", attrs: { coordinates: hi }, styles: { color: e.color + "99", size: 1 }, ignoreEvent: true });
      out.push({ type: "line", attrs: { coordinates: lo }, styles: { color: e.color + "99", size: 1 }, ignoreEvent: true });
      if (e.med) out.push({ type: "line", attrs: { coordinates: P(e.med) }, styles: { color: e.medColor || (S.clean ? cssVar("--text") : "#ffa028"), size: 2, style: "dashed", dashedValue: [5, 4] }, ignoreEvent: true });
      return out;
    },
  });

  // Kronos：中位路徑的半透明 K 棒＋收盤 P10／P90 點線
  k.registerOverlay({
    name: "ftCandles", totalStep: 2, lock: true, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ overlay, xAxis, yAxis, chart }) => {
      const e = overlay.extendData; if (!e || !xAxis || !yAxis) return [];
      const up = cssVar("--up"), dn = cssVar("--down");
      const w = Math.max(1, (chart.getBarSpace().gapBar || 6) * 0.8);
      const out = [];
      for (const b of e.bars) {
        const x = xAxis.convertTimestampToPixel(b.t);
        const yo = yAxis.convertToPixel(b.o), yc = yAxis.convertToPixel(b.c), yh = yAxis.convertToPixel(b.h), yl = yAxis.convertToPixel(b.l);
        const col = b.c >= b.o ? up : dn;
        out.push({ type: "line", attrs: { coordinates: [{ x, y: yh }, { x, y: yl }] }, styles: { color: col + "aa", size: 1 }, ignoreEvent: true });
        out.push({ type: "rect", attrs: { x: x - w / 2, y: Math.min(yo, yc), width: w, height: Math.max(1, Math.abs(yc - yo)) },
          styles: { style: "stroke_fill", color: col + "55", borderColor: col, borderSize: 1 }, ignoreEvent: true });
      }
      for (const key of ["p90", "p10"]) {
        out.push({ type: "line", attrs: { coordinates: e[key].map(([t, v]) => ({ x: xAxis.convertTimestampToPixel(t), y: yAxis.convertToPixel(v) })) },
          styles: { color: "#c084fc", size: 1, style: "dashed", dashedValue: [2, 3] }, ignoreEvent: true });
      }
      return out;
    },
  });

  // 分價量：靠右的橫條，越長成交越多；最大量那一格加一條橫虛線
  k.registerOverlay({
    name: "ftVol", totalStep: 2, lock: true, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ overlay, yAxis, bounding }) => {
      const e = overlay.extendData; if (!e || !yAxis || !bounding) return [];
      const top = Math.max(...e.bins.map((b) => b.share)), W = bounding.width * 0.24, out = [];
      for (const b of e.bins) {
        const y1 = yAxis.convertToPixel(b.hi), y2 = yAxis.convertToPixel(b.lo), w = W * b.share / top;
        if (w < 0.5) continue;
        out.push({ type: "rect", attrs: { x: bounding.width - w, y: y1 + 0.5, width: w, height: Math.max(1, y2 - y1 - 1) }, styles: { style: "fill", color: e.color + (b.share === top ? "b0" : b.area ? "55" : "26") }, ignoreEvent: true });
      }
      const y = yAxis.convertToPixel(e.poc);
      out.push({ type: "line", attrs: { coordinates: [{ x: 0, y }, { x: bounding.width, y }] }, styles: { color: e.color, size: 1, style: "dashed", dashedValue: [5, 4] }, ignoreEvent: true });
      return out;
    },
    createYAxisFigures: ({ overlay, yAxis }) => {
      const e = overlay.extendData; if (!e || !yAxis) return [];
      return [{ type: "text", attrs: { x: 0, y: yAxis.convertToPixel(e.poc), text: nf(e.poc, pxd(e.poc)), align: "left", baseline: "middle" },
        styles: { color: "#fff", backgroundColor: e.color, paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2, size: 11, borderRadius: 2 } }];
    },
  });

  // 選擇權牆：靠右的橫條（每個履約價 Call、Put 接在一起），上下最大的牆加橫虛線
  k.registerOverlay({
    name: "ftWall", totalStep: 2, lock: true, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ overlay, yAxis, bounding }) => {
      const e = overlay.extendData; if (!e || !yAxis || !bounding) return [];
      const top = Math.max(1, ...e.bars.map((b) => b.c + b.p)), W = bounding.width * 0.24, out = [];
      const ys = e.bars.map((b) => yAxis.convertToPixel(b.k)), gap = ys.length > 1 ? Math.abs(ys[0] - ys[ys.length - 1]) / (ys.length - 1) : 6, H = Math.max(1, Math.min(9, gap - 1));
      e.bars.forEach((b, q) => {
        if (ys[q] < 0 || ys[q] > bounding.height) return;
        let x = bounding.width;
        for (const [v, col] of [[b.c, e.colors[0]], [b.p, e.colors[1]]]) {
          const w = W * v / top; x -= w;
          if (w >= 0.5) out.push({ type: "rect", attrs: { x, y: ys[q] - H / 2, width: w, height: H }, styles: { style: "fill", color: col + "99" }, ignoreEvent: true });
        }
      });
      for (const l of e.lines) { const y = yAxis.convertToPixel(l.v);
        out.push({ type: "line", attrs: { coordinates: [{ x: 0, y }, { x: bounding.width, y }] }, styles: { color: l.color, size: 1, style: "dashed", dashedValue: [5, 4] }, ignoreEvent: true });
        if (l.tag) out.push({ type: "text", attrs: { x: 8, y: y + (l.below ? 3 : -3), text: l.tag, align: "left", baseline: l.below ? "top" : "bottom" }, styles: { color: "#fff", backgroundColor: l.color, paddingLeft: 7, paddingRight: 7, paddingTop: 3, paddingBottom: 3, size: 12, borderRadius: 4 }, ignoreEvent: true }); }
      return out;
    },
    createYAxisFigures: ({ overlay, yAxis }) => {
      const e = overlay.extendData; if (!e || !yAxis) return [];
      return e.lines.map((l) => ({ type: "text", attrs: { x: 0, y: yAxis.convertToPixel(l.v), text: nf(l.v, pxd(l.v)), align: "left", baseline: "middle" },
        styles: { color: "#fff", backgroundColor: l.color, paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2, size: 11, borderRadius: 2 } }));
    },
  });

  // 一條線（比價）
  k.registerOverlay({
    name: "ftPath", totalStep: 2, lock: true, needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: ({ overlay, xAxis, yAxis }) => {
      const e = overlay.extendData; if (!e || !xAxis || !yAxis) return [];
      return [{ type: "line", attrs: { coordinates: e.pts.map(([t, v]) => ({ x: xAxis.convertTimestampToPixel(t), y: yAxis.convertToPixel(v) })) },
        styles: { color: e.color, size: 2 }, ignoreEvent: true }];
    },
    createYAxisFigures: ({ overlay, yAxis, bounding }) => {
      const e = overlay.extendData; if (!e || !yAxis || !e.pts.length) return [];
      const v = e.pts[e.pts.length - 1][1];
      return [{ type: "text", attrs: { x: 0, y: yAxis.convertToPixel(v), text: e.label || nf(v, pxd(v)), align: "left", baseline: "middle" },
        styles: { color: "#fff", backgroundColor: e.color, paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2, size: 11, borderRadius: 2 } }];
    },
  });
}

/* indicator line colours: never the accent (it means "selected / primary action"), never red or green
   (they mean up and down); darker variants on the light appearance so lines keep about 3:1 against white */
function kcSeriesColors() {
  const light = isLight();
  return light ? ["#2f6fb8", "#8b3fd1", "#0f7c8c", "#9a6b00", "#56616a"] : ["#5b9bd5", "#c084fc", "#3ad6d6", "#e2b86b", "#9aa6ad"];
}

/* EMA 另用一組顏色，和均線 MA 同時開也分得出來 */
const kcEmaColors = () => (isLight() ? ["#b25000", "#c2185b", "#00798c", "#3f7d20", "#5a5a60"] : ["#ff9f0a", "#ff6fae", "#64d2ff", "#a4d65e", "#d1d1d6"]);

/* ---------- styles that follow the terminal theme and the up/down colour setting */
function kcStyles() {
  const UP = cssVar("--up"), DN = cssVar("--down"), MUT = S.clean ? cssVar("--muted") : "#8a939c", LINE = S.clean ? cssVar("--row-line") : "#1f252c";
  const font = getComputedStyle(document.body).fontFamily;
  const ch = S.clean ? { color: cssVar("--line-3"), bg: cssVar("--text-2") } : { color: "#a8661a", bg: "#a8661a" };
  const dir = { show: true, line: { show: true, style: "dashed", dashedValue: [4, 3], size: 1, color: ch.color },
    text: { show: true, color: S.clean ? cssVar("--on-text") : "#fff", backgroundColor: ch.bg, borderColor: ch.bg, family: font, size: 11 } };
  return {
    grid: { show: true, horizontal: { show: true, color: S.clean ? cssVar("--row-line") : "#11161b" }, vertical: { show: !S.clean, color: "#11161b" } },
    candle: {
      bar: { compareRule: "current_open", upColor: UP, downColor: DN, noChangeColor: MUT, upBorderColor: UP, downBorderColor: DN, noChangeBorderColor: MUT,
        upWickColor: UP, downWickColor: DN, noChangeWickColor: MUT },
      priceMark: { high: { color: MUT, textFamily: font }, low: { color: MUT, textFamily: font },
        last: { upColor: UP, downColor: DN, noChangeColor: MUT, compareRule: "previous_close", text: { family: font } } },
      tooltip: { title: { show: false }, legend: { color: MUT, size: 11, family: font } },
    },
    indicator: {
      ohlc: { compareRule: "current_open", upColor: UP + "aa", downColor: DN + "aa", noChangeColor: MUT },
      bars: [{ upColor: UP + "88", downColor: DN + "88", noChangeColor: MUT + "88", style: "fill", borderSize: 1, borderStyle: "solid", borderColor: "transparent", borderDashedValue: [2, 2] }],
      lines: kcSeriesColors().map((color) => ({ color, size: 1, style: "solid", smooth: false, dashedValue: [2, 2] })),
      tooltip: { title: { color: MUT, size: 11, family: font }, legend: { color: MUT, size: 11, family: font } },
      lastValueMark: { show: false },
    },
    xAxis: { axisLine: { color: LINE }, tickLine: { color: LINE }, tickText: { color: MUT, family: font, size: 11 } },
    yAxis: { axisLine: { color: LINE }, tickLine: { color: LINE }, tickText: { color: MUT, family: font, size: 11 } },
    separator: { color: LINE, size: 1, activeBackgroundColor: "rgba(255,160,40,.15)" },
    crosshair: { horizontal: dir, vertical: dir },
    overlay: { line: { color: "#ffa028", size: 1 }, point: { color: "#ffa028", borderColor: "#ffa02866", activeColor: "#ffa028", activeBorderColor: "#ffa02866" },
      text: { color: "#ffa028", family: font }, rect: { color: "rgba(255,160,40,.12)", borderColor: "#ffa028" }, polygon: { color: "#ffa028" } },
  };
}

/* ---------- saved indicator choice (all charts) and drawings (per symbol) */
function kcIndCfg() {
  try {   // KD 加上交叉標記後，第一次自動打開；之後照使用者的勾選
    if (!localStorage.getItem("ft.kdMark")) { localStorage.setItem("ft.kdMark", "1"); const o = JSON.parse(localStorage.getItem("ft.kInd") || "null"), c = o && Array.isArray(o.main) && Array.isArray(o.sub) ? o : { main: ["MA"], sub: ["VOL"] }; if (!c.sub.includes("KDJ")) c.sub.push("KDJ"); kcSaveIndCfg(c); }
  } catch (e) {}
  try { const v = JSON.parse(localStorage.getItem("ft.kInd") || "null"); if (v && Array.isArray(v.main) && Array.isArray(v.sub)) return v; } catch (e) {}
  return { main: ["MA"], sub: ["VOL"] };
}
function kcSaveIndCfg(c) { try { localStorage.setItem("ft.kInd", JSON.stringify(c)); } catch (e) {} }
const kcDrawKey = (sec, intraday) => `ft.draw.${sec}${intraday ? ".i" : ""}`;
function kcLoadDraw(sec, intraday) { try { return JSON.parse(localStorage.getItem(kcDrawKey(sec, intraday)) || "[]"); } catch (e) { return []; } }
function kcSaveDraw(kc, sec, intraday) {
  const list = kc.getOverlays({ groupId: "draw" }).filter((o) => o.currentStep === -1 && o.points && o.points.length)
    .map((o) => ({ name: o.name, points: o.points.map((p) => ({ timestamp: p.timestamp, value: p.value })), extendData: typeof o.extendData === "string" ? o.extendData : undefined }));
  try { localStorage.setItem(kcDrawKey(sec, intraday), JSON.stringify(list.slice(-200))); } catch (e) {}
}

const kcTs = (t) => (typeof t === "number" ? t * 1000 : Date.parse(t + "T00:00:00Z"));
const kcPeriod = (iv) => ({ "1d": { type: "day", span: 1 }, "1wk": { type: "week", span: 1 }, "1mo": { type: "month", span: 1 },
  "5m": { type: "minute", span: 5 }, "15m": { type: "minute", span: 15 }, "60m": { type: "hour", span: 1 }, "1h": { type: "hour", span: 1 } }[iv] || { type: "day", span: 1 });

/* ---------- the chart */
function kcCreate(i, box, rows, ctx) {
  kcRegister();
  const intraday = ctx.intraday;
  const kc = klinecharts.init(box, { locale: "zh-TW", timezone: intraday ? Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC", styles: kcStyles(),
    thousandsSeparator: { sign: "," }, decimalFold: { threshold: 6 } });
  const data = rows.map((r) => ({ timestamp: kcTs(r.time), open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume || 0 }));
  const last = data[data.length - 1];
  kc.setSymbol({ ticker: ctx.sec, pricePrecision: pxd(last.close), volumePrecision: 0 });
  const per = kcPeriod(ctx.interval);
  kc.setPeriod(per);
  const live = {};
  kc.setDataLoader({ getBars: ({ callback }) => callback(data.slice(), false), subscribeBar: ({ callback }) => { live.cb = callback; }, unsubscribeBar: () => {} });
  const st = { kc, box, data, sec: ctx.sec, intraday, interval: ctx.interval, extra: { lo: Infinity, hi: -Infinity, right: 0 }, ind: {},
    periodMs: per.span * { minute: 6e4, hour: 36e5, day: 864e5, week: 6048e5, month: 2592e6 }[per.type] };
  // y range also covers forecasts / peer line drawn as overlays (overlays don't take part in auto-scaling)
  kc.overrideYAxis({ paneId: "candle_pane", createRange: ({ defaultRange }) => {
    const e = st.extra; if (!(e.hi > e.lo)) return defaultRange;
    const vr = kc.getVisibleRange(); if (vr.realTo < data.length - 2) return defaultRange;
    const from = Math.min(defaultRange.from, e.lo), to = Math.max(defaultRange.to, e.hi);
    if (from === defaultRange.from && to === defaultRange.to) return defaultRange;
    const pad = (to - from) * 0.04;
    const a = from - pad, b = to + pad;
    return { ...defaultRange, from: a, to: b, range: b - a, realFrom: a, realTo: b, realRange: b - a, displayFrom: a, displayTo: b, displayRange: b - a };
  } });
  const cfg = ctx.mini ? { main: ["MA"], sub: [] } : kcIndCfg();   // 總覽的小圖固定只有均線
  for (const n of cfg.main) kcAddInd(st, n, true);
  for (const n of cfg.sub) kcAddInd(st, n, false);
  // drawings saved for this symbol
  const onChange = ctx.noDraw ? () => {} : () => kcSaveDraw(kc, ctx.sec, intraday);   // 時光機：以前畫的線會洩漏後來的走勢
  st.push = (r) => { const b = { timestamp: kcTs(r.time), open: r.open, high: r.high, low: r.low, close: r.close, volume: r.volume || 0 }; data.push(b); if (live.cb) live.cb(b); };
  for (const d of ctx.noDraw ? [] : kcLoadDraw(ctx.sec, intraday)) kc.createOverlay({ ...d, groupId: "draw", onPressedMoveEnd: onChange, onRemoved: onChange });
  st.onChange = onChange;
  st.fit = (right = st.extra.right) => {
    const w = box.clientWidth - 70; if (w <= 0) return;
    const space = Math.max(1, Math.min(40, w / (data.length + right + 2)));
    kc.setBarSpace(space); kc.setOffsetRightDistance(space * (right + 1)); kc.scrollToRealTime(0);
  };
  requestAnimationFrame(() => st.fit());
  let boxH = box.clientHeight;                                         // 只在圖的高度變了才重算，不蓋掉自己拖的副圖高度
  const ro = new ResizeObserver(() => { kc.resize(); if (Math.abs(box.clientHeight - boxH) > 2) { boxH = box.clientHeight; kcPanes(st); } });
  ro.observe(box);
  S.charts.set(i, { chart: { remove: () => klinecharts.dispose(box) }, ro, kc: st, fit: () => st.fit() });
  return st;
}

/* 副圖高度跟著圖的大小：全部副圖加起來最多占 45%，K 線才不會被擠扁；KD 比別的高一點 */
function kcPanes(st) {
  const H = st.box.clientHeight, subs = Object.entries(st.ind).filter(([, x]) => !x.main).map(([n]) => n); if (!H || !subs.length) return;
  const want = (n) => (n === "KDJ" ? 150 : 100), k = Math.min(1, H * 0.45 / subs.reduce((a, n) => a + want(n), 0));
  for (const n of subs) { const id = (st.kc.getIndicators({ name: n })[0] || {}).paneId; if (id) st.kc.setPaneOptions({ id, height: Math.round(want(n) * k), minHeight: 24 }); }
}
function kcAddInd(st, name, main) {
  if (name === "EMA") return kcAddEma(st);
  if (name === "KDJ") return kcAddKd(st);
  const v = { name, ...(KC_PARAMS[name] ? { calcParams: KC_PARAMS[name] } : {}), ...(name === "VWAP" ? { extendData: { intraday: st.intraday }, calcParams: st.intraday ? [] : [20] } : {}) };
  const id = main ? st.kc.createIndicator({ ...v, paneId: "candle_pane" }, true) : st.kc.createIndicator(v, false);
  st.ind[name] = { main, id };
  if (!main) kcPanes(st);
}
function kcAddEma(st) {
  const ns = kcEmaDays(), draw = (seed) => {
    if (st.ind.EMA) st.kc.removeIndicator({ paneId: "candle_pane", name: "EMA" });
    st.ind.EMA = { main: true, id: st.kc.createIndicator({ name: "EMA", calcParams: ns, extendData: { seed }, styles: { lines: kcEmaColors().map((color) => ({ color, size: 1.5, style: "solid", smooth: false, dashedValue: [2, 2] })) }, paneId: "candle_pane" }, true) };
  };
  draw(null);
  if (st.intraday || typeof api !== "function") return;
  const day = new Date(st.data[0].timestamp).toISOString().slice(0, 10), tag = (st.emaTag = ns.join(","));
  api(`/api/ema/seed?s=${encodeURIComponent(st.sec)}&before=${day}&n=${tag}&interval=${st.interval}`)
    .then((seed) => { if (st.ind.EMA && st.emaTag === tag && st.box.isConnected) draw(seed); }).catch(() => {});
}
function kcAddKd(st) {
  const lines = (isLight() ? ["#b8860b", "#2f6fb8"] : ["#f5c542", "#5b9bd5"]).map((color) => ({ color, size: 1.6, style: "solid", smooth: false, dashedValue: [2, 2] }));
  const id = st.kc.createIndicator({ name: "KDJ", calcParams: [9, 3, 3], extendData: {}, styles: { lines } }, false);
  st.ind.KDJ = { main: false, id };
  kcPanes(st);
  if (st.intraday || typeof api !== "function") return;
  const day = new Date(st.data[0].timestamp).toISOString().slice(0, 10);
  api(`/api/kd/seed?${new URLSearchParams({ s: st.sec, before: day, interval: st.interval })}`).then((seed) => {
    if (!seed || !st.ind.KDJ || !st.box.isConnected) return;
    st.kc.overrideIndicator({ name: "KDJ", extendData: { seed }, calc: (list, ind) => kcKd(list, ind.calcParams[0], seed) });   // 換掉 calc 才會重算
  }).catch(() => {});
}
function kcRemoveInd(st, name) {
  const x = st.ind[name]; if (!x) return;
  st.kc.removeIndicator(x.main ? { paneId: "candle_pane", name } : { name });
  delete st.ind[name];
  if (!x.main) kcPanes(st);
}
function kcExtend(st, lo, hi, right) {
  const e = st.extra;
  e.lo = Math.min(e.lo, lo); e.hi = Math.max(e.hi, hi); e.right = Math.max(e.right, right || 0);
  st.fit();
}

/* 下拉選單：點按鈕開關，點外面或按 Esc 關 */
function kcDrop(label, title, menu) {
  const btn = h("button", { class: "kc-btn", type: "button", title, "aria-haspopup": "true", "aria-expanded": "false" }, label + " ▾");
  const set = (on) => { if (on) document.querySelectorAll(".kc-menu").forEach((m) => { if (m !== menu) m.classList.add("hidden"); }); menu.classList.toggle("hidden", !on); btn.setAttribute("aria-expanded", String(on)); };
  btn.addEventListener("click", () => set(menu.classList.contains("hidden")));
  const wrap = h("span", { class: "kc-wrap" }, btn, menu);
  const off = (ev) => { if (!wrap.isConnected) { document.removeEventListener("click", off); return; } if (ev.target.isConnected && !wrap.contains(ev.target)) set(false); };
  setTimeout(() => document.addEventListener("click", off));
  wrap.addEventListener("keydown", (ev) => { if (ev.key === "Escape") { set(false); btn.focus(); } });
  return wrap;
}

/* ---------- toolbar: indicators, drawing tools, clear, screenshot */
function kcToolbar(i, getSt) {
  const bar = h("div", { class: "kc-rail", role: "toolbar", "aria-label": "畫線工具" });
  const cfg = kcIndCfg();
  const menu = h("div", { class: "kc-menu hidden" });
  const mk = (list, main) => list.map(([n, label]) => {
    const on = (main ? cfg.main : cfg.sub).includes(n);
    return h("label", { class: "kc-opt" }, h("input", { type: "checkbox", "data-n": n, checked: on ? true : null, onchange: (ev) => {
      const c = kcIndCfg(); const arr = main ? c.main : c.sub; const st = getSt();
      if (ev.target.checked) { if (!arr.includes(n)) arr.push(n); if (st) kcAddInd(st, n, main); }
      else { arr.splice(arr.indexOf(n), 1); if (st) kcRemoveInd(st, n); }
      kcSaveIndCfg(c);
      if (n === "EMA") { paintEma(); refreshEma(i); }
    } }), label);
  });
  // EMA 天數：點選就畫，至少 2 條、最多 5 條
  const emaBox = h("div", { class: "kc-ema", role: "group", "aria-label": "EMA 天數" });
  const setEma = (ns) => {
    try { localStorage.setItem("ft.kEma", JSON.stringify(ns)); } catch (e) {}
    const c = kcIndCfg(), st = getSt();
    if (!c.main.includes("EMA")) { c.main.push("EMA"); kcSaveIndCfg(c); }
    if (st) kcAddEma(st);
    paintEma(); refreshEma(i);
  };
  const paintEma = () => {
    const ns = kcEmaDays(), on = kcIndCfg().main.includes("EMA");
    const box = menu.querySelector('input[data-n="EMA"]'); if (box) box.checked = on;
    emaBox.replaceChildren(
      h("div", { class: "kc-er" }, ...KC_EMA_SETS.map(([l, v]) => h("button", { type: "button", "aria-pressed": String(on && v.join() === ns.join()), onclick: () => setEma(v) }, l))),
      h("div", { class: "kc-er" }, ...KC_EMA_DAYS.map((n) => h("button", { type: "button", "aria-pressed": String(on && ns.includes(n)), title: `EMA${n}`, onclick: () => {
        const cur = on ? ns : [], next = cur.includes(n) ? cur.filter((x) => x !== n) : [...cur, n].sort((a, b) => a - b);
        if (on && next.length < 2) return flash("至少留 2 條 EMA，才能比較快慢");
        if (next.length > 5) return flash("最多 5 條 EMA");
        setEma(next.length < 2 ? [...new Set([n, ...ns])].sort((a, b) => a - b).slice(0, 5) : next);
      } }, n))));
  };
  menu.append(h("div", { class: "kc-mh" }, "疊在 K 線上"), ...mk(KC_MAIN, true).flatMap((el, k) => (KC_MAIN[k][0] === "EMA" ? [el, emaBox] : [el])), h("div", { class: "kc-mh" }, "副圖"), ...mk(KC_SUB, false),
    h("div", { class: "muted kc-mnote" }, "設定會套用到所有標的。均線預設 20／60 日。EMA 選好天數後，圖下方會出現「EMA 現象」說明。RSI 預設 6／14 日。VWAP 在盤中圖每天重新算，日線以上用最近 20 根 K 棒。"));
  paintEma();
  const ind = kcDrop("指標", "技術指標：均線、KD、成交量……", menu);
  for (const [name, , tip] of KC_TOOLS) {
    bar.append(h("button", { class: "kc-btn kc-draw", type: "button", title: tip, "aria-label": tip, onclick: () => {
      const st = getSt(); if (!st) return;
      let extendData;
      if (name === "simpleAnnotation") { extendData = (window.prompt("註記文字", "") || "").slice(0, 40); if (!extendData) return; }
      st.kc.createOverlay({ name, groupId: "draw", extendData, onDrawEnd: st.onChange, onPressedMoveEnd: st.onChange, onRemoved: st.onChange });
    } }, kcIcon(name)));
  }
  bar.append(h("span", { class: "kc-sep" }),
    h("button", { class: "kc-btn", title: "清除這檔的所有畫線（右鍵點一條線只刪那一條）", onclick: () => {
      const st = getSt(); if (!st) return;
      if (!st.kc.getOverlays({ groupId: "draw" }).length) return;
      st.kc.removeOverlay({ groupId: "draw" }); st.onChange();
    } }, kcIcon("trash")),
    h("button", { class: "kc-btn", title: "下載圖表 PNG", onclick: () => {
      const st = getSt(); if (!st) return;
      const a = document.createElement("a");
      a.href = st.kc.getConvertPictureUrl(true, "png", cssVar("--bg") || "#000");
      a.download = `${st.sec}-${new Date().toISOString().slice(0, 10)}.png`; a.click();
    } }, kcIcon("shot")));
  return { ind, rail: bar };
}

/* ---------- overlays ported from the old chart */
function kcBand(st, d, color) {
  const start = [kcTs(d.last_date), d.last];
  const ts = (x) => kcTs(x.date);
  const hi = [start, ...d.forecast.map((x) => [ts(x), x.p90])], lo = [start, ...d.forecast.map((x) => [ts(x), x.p10])];
  const med = [start, ...d.forecast.map((x) => [ts(x), x.median])];
  st.kc.createOverlay({ name: "ftBand", groupId: "ft", lock: true, points: [{ timestamp: start[0], value: d.last }], extendData: { hi, lo, med, color } });
  const vals = [...hi, ...lo].map((x) => x[1]);
  kcExtend(st, Math.min(...vals), Math.max(...vals), kcBarsAhead(st, hi[hi.length - 1][0]));
}
function kcBarsAhead(st, ts) {
  // past the last bar KLineChart spaces time by the chart period (calendar days for daily), not by trading days
  const last = st.data[st.data.length - 1].timestamp;
  return Math.ceil((ts - last) / st.periodMs) + 2;
}
function kcKronos(st, d) {
  const start = [kcTs(d.last_date), d.last];
  const bars = d.forecast.map((x) => ({ t: kcTs(x.date), o: x.open, h: x.high, l: x.low, c: x.close }));
  const p90 = [start, ...d.forecast.map((x) => [kcTs(x.date), x.p90])], p10 = [start, ...d.forecast.map((x) => [kcTs(x.date), x.p10])];
  st.kc.createOverlay({ name: "ftCandles", groupId: "ft", lock: true, points: [{ timestamp: start[0], value: d.last }], extendData: { bars, p90, p10 } });
  const vals = [...p90, ...p10].map((x) => x[1]).concat(bars.flatMap((b) => [b.h, b.l]));
  kcExtend(st, Math.min(...vals), Math.max(...vals), kcBarsAhead(st, bars[bars.length - 1].t));
}
function kcPeer(st, pts, color, label, gid = "ft") {
  const P = pts.map((r) => [kcTs(r.time), r.close]);
  st.kc.createOverlay({ name: "ftPath", groupId: gid, lock: true, points: [{ timestamp: P[0][0], value: P[0][1] }], extendData: { pts: P, color, label } });
  const vals = P.map((x) => x[1]);
  kcExtend(st, Math.min(...vals), Math.max(...vals), 0);
}

function kcLegs(st, d) {
  st.kc.removeOverlay({ groupId: "legs" });
  const last = st.data[st.data.length - 1];
  st.kc.createOverlay({ name: "ftLegs", groupId: "legs", lock: true, zLevel: -1, points: [{ timestamp: last.timestamp, value: last.close }], extendData: { legs: d.legs, color: kcRangeColor() } });
}
function kcVolume(st, d) {
  st.kc.removeOverlay({ groupId: "vp" });
  const last = st.data[st.data.length - 1];
  st.kc.createOverlay({ name: "ftVol", groupId: "vp", lock: true, zLevel: -1, points: [{ timestamp: last.timestamp, value: last.close }], extendData: { bins: d.bins, poc: d.poc, color: isLight() ? "#5b6ee0" : "#7d8cf0" } });
}

const kcWallColors = () => (isLight() ? ["#0f7c8c", "#8b3fd1"] : ["#2aa3ad", "#a566e8"]);   // Call、Put；不用紅綠，那是漲跌
function kcWalls(st, d) {
  st.kc.removeOverlay({ groupId: "wall" });
  const last = st.data[st.data.length - 1], colors = kcWallColors();
  st.kc.createOverlay({ name: "ftWall", groupId: "wall", lock: true, zLevel: -1, points: [{ timestamp: last.timestamp, value: last.close }],
    extendData: { bars: d.bars, colors, lines: [d.call && { v: d.call.strike, color: colors[0] }, d.put && { v: d.put.strike, color: colors[1] }].filter(Boolean) } });
}

/* 開倉線、停損線：線的顏色不用紅綠，那是漲跌 */
const kcBoxColors = () => ["#7a3ff2", "#c2570c"];
function kcBox(st, entry, stop) {
  st.kc.removeOverlay({ groupId: "box" });
  const last = st.data[st.data.length - 1], [a, b] = kcBoxColors();
  st.kc.createOverlay({ name: "ftWall", groupId: "box", lock: true, points: [{ timestamp: last.timestamp, value: last.close }], extendData: { bars: [], colors: [a, b], lines: [{ v: entry, color: a, tag: "開倉" }, { v: stop, color: b, tag: "停損", below: true }] } });
}

/* markers: {time:"YYYY-MM-DD", position, color, shape, text, evs?} — placed on that bar's high/low */
function kcMarkers(i, st, markers, onHover, onClick) {
  const byTs = new Map(st.data.map((b) => [b.timestamp, b]));
  for (const m of markers) {
    const ts = kcTs(m.time), b = byTs.get(ts); if (!b) continue;
    st.kc.createOverlay({ name: "ftMark", groupId: "ft", lock: true, points: [{ timestamp: ts, value: m.position === "belowBar" ? b.low : b.high }],
      extendData: { ...m, pos: m.position },
      onMouseEnter: (ev) => { onHover && onHover(m, ev); return false; },
      onMouseLeave: () => { onHover && onHover(null); return false; },
      onClick: () => { onClick && onClick(m); return false; } });
  }
}

function kcFocus(st, date) {
  const ts = kcTs(date);
  const w = st.box.clientWidth - 70;
  st.kc.setBarSpace(Math.max(2, Math.min(30, w / 105)));
  st.kc.scrollToTimestamp(ts + 45 * 864e5, 0);
}
