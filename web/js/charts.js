// Minimal SVG charts following the Pyre data-viz rules: thin marks (≤24px), 4px rounded
// data-ends square at the baseline, 2px surface gaps in stacks, hairline grid, hover tooltip
// on every mark, legend for ≥2 series, and a table-view twin for every chart.

import { h, fmt, I } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}) => { const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };

// ── tooltip (shared, textContent only)
const tip = () => document.getElementById('tip');
export function showTip(e, title, rows) {
  const t = tip(); t.replaceChildren();
  if (title) t.append(h('div', { class: 'tt' }, title));
  for (const r of rows) t.append(h('div', { class: 'tr' }, r.color ? h('i', { style: { background: r.color } }) : null, h('b', null, r.value), h('span', null, r.label)));
  t.hidden = false;
  const pad = 14, w = t.offsetWidth, hh = t.offsetHeight;
  let x = e.clientX + pad, y = e.clientY + pad;
  if (x + w > innerWidth - 8) x = e.clientX - w - pad;
  if (y + hh > innerHeight - 8) y = e.clientY - hh - pad;
  t.style.left = x + 'px'; t.style.top = y + 'px';
}
export function hideTip() { tip().hidden = true; }

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}
const axisFmt = v => (v >= 10000 ? fmt.c(v) : v % 1 ? fmt.d1(v) : fmt.n(v));

// column path: square at baseline, 4px rounded top
function colPath(x, y, w, hgt, r = 4) {
  if (hgt <= 0) return '';
  r = Math.min(r, w / 2, hgt);
  return `M${x},${y + hgt}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + hgt}Z`;
}

function observe(el, draw) {
  let last = 0;
  const ro = new ResizeObserver(() => { const w = el.clientWidth; if (w && Math.abs(w - last) > 2) { last = w; draw(w); } });
  ro.observe(el);
  return ro;
}

/**
 * Stacked columns. data: [{ label, tip, values: [..] }], series: [{ label, color }]
 */
export function stackedColumns(el, { data, series, height = 240, xEvery = 1, valueFmt = fmt.n }) {
  el.classList.add('chart');
  observe(el, W => {
    el.replaceChildren();
    const m = { l: 44, r: 8, t: 10, b: 26 };
    const iw = W - m.l - m.r, ih = height - m.t - m.b;
    const max = niceMax(Math.max(...data.map(d => d.values.reduce((a, b) => a + b, 0))));
    const svg = s('svg', { viewBox: `0 0 ${W} ${height}`, height, role: 'img' });
    for (let k = 0; k <= 4; k++) {
      const y = m.t + ih - (ih * k) / 4;
      svg.append(s('line', { x1: m.l, x2: W - m.r, y1: y, y2: y, class: k ? 'gl' : 'ax' }));
      const tx = s('text', { x: m.l - 8, y: y + 4, 'text-anchor': 'end' }); tx.textContent = axisFmt((max * k) / 4); svg.append(tx);
    }
    const band = iw / data.length, bw = Math.max(2, Math.min(24, band * 0.62));
    data.forEach((d, i) => {
      const g = s('g', { class: 'col' });
      const x = m.l + band * i + (band - bw) / 2;
      let y = m.t + ih;
      d.values.forEach((v, si) => {
        if (!v) return;
        const hh = (v / max) * ih;
        const top = si === d.values.length - 1 || d.values.slice(si + 1).every(z => !z);
        const gap = y < m.t + ih ? 2 : 0; // 2px surface gap between stacked segments
        const segH = Math.max(0, hh - gap);
        const p = top ? colPath(x, y - hh, bw, segH) : `M${x},${y - gap}V${y - hh}H${x + bw}V${y - gap}Z`;
        if (p) g.append(s('path', { d: p, fill: series[si].color, class: 'mk' }));
        y -= hh;
      });
      g.append(s('line', { x1: m.l + band * i + band / 2, x2: m.l + band * i + band / 2, y1: m.t, y2: m.t + ih, class: 'xh' }));
      const hit = s('rect', { x: m.l + band * i, y: m.t, width: band, height: ih, class: 'hit', tabindex: 0 });
      const show = e => showTip(e, d.tip || d.label, [
        { value: valueFmt(d.values.reduce((a, b) => a + b, 0)), label: 'total' },
        ...series.map((sr, si) => ({ color: sr.color, value: valueFmt(d.values[si]), label: sr.label })).reverse()]);
      hit.addEventListener('pointermove', show);
      hit.addEventListener('pointerleave', hideTip);
      hit.addEventListener('focus', () => { const b = hit.getBoundingClientRect(); show({ clientX: b.right, clientY: b.top + 20 }); });
      hit.addEventListener('blur', hideTip);
      g.append(hit);
      if (i % xEvery === 0) { const tx = s('text', { x: m.l + band * i + band / 2, y: height - 6, 'text-anchor': 'middle' }); tx.textContent = d.label; g.append(tx); }
      svg.append(g);
    });
    el.append(svg);
  });
}

/**
 * Single-series columns with the value on the cap. data: [{ label, value, tip?, sub? }]
 */
export function columns(el, { data, height = 170, color = 'var(--series)', valueFmt = v => fmt.d2(v), tipRows }) {
  el.classList.add('chart');
  observe(el, W => {
    el.replaceChildren();
    const m = { l: 6, r: 6, t: 20, b: 30 };
    const iw = W - m.l - m.r, ih = height - m.t - m.b;
    const max = Math.max(...data.map(d => d.value)) * 1.08 || 1;
    const svg = s('svg', { viewBox: `0 0 ${W} ${height}`, height, role: 'img' });
    svg.append(s('line', { x1: m.l, x2: W - m.r, y1: m.t + ih, y2: m.t + ih, class: 'ax' }));
    const band = iw / data.length, bw = Math.min(24, band * 0.5);
    data.forEach((d, i) => {
      const g = s('g', { class: 'bar' });
      const x = m.l + band * i + (band - bw) / 2, hh = (d.value / max) * ih;
      g.append(s('path', { d: colPath(x, m.t + ih - hh, bw, hh), fill: d.color || color, class: 'mk' }));
      const v = s('text', { x: x + bw / 2, y: m.t + ih - hh - 6, 'text-anchor': 'middle', class: 'v' }); v.textContent = valueFmt(d.value); g.append(v);
      const lb = s('text', { x: x + bw / 2, y: height - 14, 'text-anchor': 'middle' }); lb.textContent = d.label; g.append(lb);
      if (d.sub) { const sb = s('text', { x: x + bw / 2, y: height - 2, 'text-anchor': 'middle', style: 'font-size:10px;opacity:.75' }); sb.textContent = d.sub; g.append(sb); }
      const hit = s('rect', { x: m.l + band * i, y: m.t - 14, width: band, height: ih + 14, class: 'hit' });
      hit.addEventListener('pointermove', e => showTip(e, d.tip || d.label, tipRows ? tipRows(d) : [{ value: valueFmt(d.value), label: '' }]));
      hit.addEventListener('pointerleave', hideTip);
      g.append(hit);
      svg.append(g);
    });
    el.append(svg);
  });
}

/** Card with a chart ⇄ table toggle. table() → { head: [...], rows: [[...]], numeric: Set(colIdx) } */
export function chartCard({ title, sub, legend, right, chart, table, cls = '' }) {
  const body = h('div', { class: 'cb' });
  const chartBox = h('div');
  const tableBox = h('div', { hidden: true });
  let showTable = false;
  const toggle = h('button', { class: 'btn ghost sm', title: 'Table view', 'aria-pressed': 'false', html: I.table, onclick: () => {
    showTable = !showTable; toggle.setAttribute('aria-pressed', String(showTable));
    chartBox.hidden = showTable; tableBox.hidden = !showTable;
    toggle.innerHTML = showTable ? I.chart : I.table;
    if (showTable && !tableBox.firstChild) {
      const t = table();
      tableBox.append(h('table', { class: 'tview' },
        h('thead', null, h('tr', null, t.head.map((c, k) => h('th', { class: t.numeric?.has(k) ? 'n' : '' }, c)))),
        h('tbody', null, t.rows.map(r => h('tr', null, r.map((c, k) => h('td', { class: t.numeric?.has(k) ? 'n' : '' }, c)))))));
    }
  } });
  if (legend) body.append(h('div', { class: 'legend', style: { marginBottom: '10px' } }, legend));
  body.append(chartBox, tableBox);
  const card = h('div', { class: 'card ' + cls },
    h('div', { class: 'ch' }, h('div', null, h('h3', null, title), sub ? h('div', { class: 'sub' }, sub) : null), h('div', { class: 'right' }, right, table ? toggle : null)),
    body);
  requestAnimationFrame(() => chart(chartBox));
  return card;
}
