// Small DOM + formatting toolkit. Strings are always inserted as text, never as HTML,
// except the trusted icon constants below.

// Conditional rendering (`cond ? el : null`) everywhere: make append/replaceChildren skip
// null/false and flatten arrays instead of printing "null".
for (const proto of [Element.prototype, DocumentFragment.prototype]) {
  for (const m of ['append', 'prepend', 'replaceChildren']) {
    const orig = proto[m];
    proto[m] = function (...a) { return orig.apply(this, a.flat(Infinity).filter(x => x != null && x !== false)); };
  }
}

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v; // trusted constants only (icons)
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, kids);
  return el;
}
function append(el, kids) {
  for (const k of kids.flat(Infinity)) {
    if (k == null || k === false) continue;
    el.append(k instanceof Node ? k : document.createTextNode(String(k)));
  }
}
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }

const NF = new Intl.NumberFormat('en-US');
const NF1 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 1 });
const NF2 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
export const fmt = {
  n: x => NF.format(Math.round(x)),
  d1: x => NF1.format(x),
  d2: x => NF2.format(x),
  c: x => (Math.abs(x) >= 1e6 ? NF1.format(x / 1e6) + 'M' : Math.abs(x) >= 1e4 ? NF1.format(x / 1e3) + 'k' : NF.format(Math.round(x))),
  p: (x, d = 0) => (x * 100).toFixed(d) + '%',
  date: ts => new Date(ts * 1000).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' }),
  dt: ts => new Date(ts * 1000).toLocaleString('en-US', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
  month: m => { const [y, mo] = m.split('-'); return new Date(Date.UTC(+y, +mo - 1, 1)).toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' }); },
  hm: t => new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }),
  time: t => new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
  dur: hours => (hours == null ? '—' : hours < 1 ? `${Math.max(1, Math.round(hours * 60))} min` : hours < 48 ? `${NF1.format(hours)} h` : `${NF1.format(hours / 24)} days`),
  x: r => (r >= 10 ? NF.format(Math.round(r)) : NF1.format(r)) + '×',
};

export async function api(path, body, opts = {}) {
  const init = { headers: { 'x-pyre': '1' } };
  if (body !== undefined) {
    init.method = 'POST';
    if (typeof body === 'string') init.body = body;
    else { init.body = JSON.stringify(body); init.headers['content-type'] = 'application/json'; }
  }
  const r = await fetch(path, { ...init, ...opts });
  const ct = r.headers.get('content-type') || '';
  const out = ct.includes('json') ? await r.json() : await r.text();
  if (!r.ok) throw new Error((out && out.error) || `HTTP ${r.status}`);
  return out;
}

export function toast(msg, { kind, action, onAction, ms = 3800 } = {}) {
  const box = $('#toasts');
  while (box.children.length >= 3) box.firstChild.remove(); // never a wall of toasts
  const t = h('div', { class: 'toast' + (kind === 'bad' ? ' bad' : '') }, msg,
    action && h('button', { onclick: () => { onAction?.(); t.remove(); } }, action));
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

export function confirmModal({ title, body, ok = 'Confirm', cancel = 'Cancel', danger }) {
  return new Promise(resolve => {
    const close = v => { bg.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') { e.stopPropagation(); close(false); } if (e.key === 'Enter') { e.stopPropagation(); close(true); } };
    const bg = h('div', { class: 'modal-bg', onclick: e => { if (e.target === bg) close(false); } },
      h('div', { class: 'modal', role: 'dialog', 'aria-modal': 'true' },
        h('h3', null, title),
        typeof body === 'string' ? h('p', null, body) : body,
        h('div', { class: 'ma' },
          h('button', { class: 'btn', onclick: () => close(false) }, cancel),
          h('button', { class: 'btn fire', onclick: () => close(true) }, ok))));
    document.body.append(bg);
    document.addEventListener('keydown', onKey, true);
    bg.querySelector('.btn.fire').focus();
  });
}

export function download(name, text) {
  const u = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const a = h('a', { href: u, download: name }); document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u), 1000);
}

export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }

// ── Icons (trusted constant markup)
const S = (p, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" ${extra}>${p}</svg>`;
export const I = {
  flame: S('<path d="M12 3c1.3 3.4-.5 5.3-2.1 7.1C8.4 11.9 7 13.6 7 16a5 5 0 0 0 10 0c0-1.9-.8-3.3-1.8-4.5.1 1.5-.5 2.8-1.5 3.3.4-3.6-1-7.3-1.7-11.8Z"/>'),
  grid: S('<rect x="3.5" y="3.5" width="7" height="7" rx="2"/><rect x="13.5" y="3.5" width="7" height="7" rx="2"/><rect x="3.5" y="13.5" width="7" height="7" rx="2"/><rect x="13.5" y="13.5" width="7" height="7" rx="2"/>'),
  list: S('<path d="M8 6h12M8 12h12M8 18h12"/><circle cx="4" cy="6" r=".9" fill="currentColor"/><circle cx="4" cy="12" r=".9" fill="currentColor"/><circle cx="4" cy="18" r=".9" fill="currentColor"/>'),
  torch: S('<path d="M9 21h6M10 17h4l1-6H9l1 6Z"/><path d="M12 3c.9 2-.3 3-.9 3.9-.5.8-.6 1.6-.1 2.1h2c.6-.6.6-1.6-.1-2.7-.4-.7-.7-1.7-.9-3.3Z"/>'),
  coach: S('<path d="M12 3l2.5 5.2 5.5.8-4 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4-3.9 5.5-.8L12 3Z"/>'),
  search: S('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
  check: S('<path d="m5 12.5 4.2 4.2L19 7"/>'),
  x: S('<path d="M6 6l12 12M18 6 6 18"/>'),
  undo: S('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  ext: S('<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/>'),
  play: S('<path d="M7 5v14l12-7L7 5Z" fill="currentColor"/>'),
  pause: S('<path d="M8 5v14M16 5v14"/>'),
  download: S('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  upload: S('<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>'),
  warn: S('<path d="M12 4 2.8 19.5h18.4L12 4Z"/><path d="M12 10v4.2M12 17.2v.1"/>'),
  info: S('<circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.8v.1"/>'),
  shield: S('<path d="M12 3 5 6v5.5c0 4.4 3 8 7 9.5 4-1.5 7-5.1 7-9.5V6l-7-3Z"/>'),
  sun: S('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"/>'),
  moon: S('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"/>'),
  refresh: S('<path d="M20 11a8 8 0 0 0-14.3-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.5L20 16"/><path d="M20 20v-4h-4"/>'),
  sliders: S('<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>'),
  table: S('<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M3.5 14.5h17M9.5 9.5v10"/>'),
  chart: S('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  heart: S('<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/>'),
  swipe: S('<rect x="6" y="4" width="12" height="16" rx="3"/><path d="M3 9 1.5 12 3 15M21 9l1.5 3L21 15"/>'),
  brain: S('<path d="M9 4.5a3 3 0 0 0-3 3v.3A3 3 0 0 0 4 10.5a3 3 0 0 0 1 2.2A3 3 0 0 0 6.5 18 3 3 0 0 0 12 19V5.7A3 3 0 0 0 9 4.5Z"/><path d="M15 4.5a3 3 0 0 1 3 3v.3a3 3 0 0 1 2 2.7 3 3 0 0 1-1 2.2A3 3 0 0 1 17.5 18 3 3 0 0 1 12 19"/>'),
  bolt: S('<path d="M13 3 5 13.5h6L10 21l9-11h-6l0-7Z"/>'),
  drop: S('<path d="M12 3v12M7 10l5 5 5-5"/><path d="M4 16v2.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V16"/>'),
  lock: S('<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
  puzzle: S('<path d="M9 4h3a2 2 0 1 1 4 0h3v5a2 2 0 1 0 0 4v6h-5a2 2 0 1 0-4 0H5v-5a2 2 0 1 1 0-4V4h4Z"/>'),
  trash: S('<path d="M4 7h16M9 7V4.5h6V7M6.5 7l1 13h9l1-13"/>'),
};
export const icon = (name, cls) => h('span', { class: 'ic' + (cls ? ' ' + cls : ''), style: { display: 'inline-flex' }, html: I[name] });

export const LOGO = `<svg viewBox="6 2 108 108"><defs><linearGradient id="pyb" x1=".3" y1="1" x2=".6" y2="0"><stop offset="0" stop-color="#E8380F"/><stop offset=".55" stop-color="#FF6A26"/><stop offset="1" stop-color="#FFA63A"/></linearGradient><linearGradient id="pyc" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#FFC94A"/><stop offset="1" stop-color="#FFF2BF"/></linearGradient></defs><path fill="url(#pyb)" d="M60 108C40.5 108 26 93.5 26 75c0-10 4-18 9-25-1-7-3-13-6-19 8 3 14 8 17 15 1-14 7-25 18-38 1 11 3 19 7 26 1 3 1 7 0 11 4-5 10-8 17-9-3 7-3 13-1 20 4 6 7 12 7 20C94 93.5 79.5 108 60 108Z"/><ellipse cx="53" cy="36" rx="3.6" ry="9" fill="#fff" opacity=".32" transform="rotate(24 53 36)"/><path fill="url(#pyc)" d="M60 101c-12 0-20.5-8.8-20.5-20.5 0-9.4 5.6-15.5 11.2-21.6 1 5.6 3.8 8.4 7.5 9.4-1-6.6 1.9-12.2 6.6-16 7.5 7.5 16 15 16 28.2 0 11.7-8.8 20.5-20.8 20.5Z"/><circle cx="51" cy="81" r="5.2" fill="#2A1208"/><circle cx="69" cy="81" r="5.2" fill="#2A1208"/><circle cx="52.8" cy="79" r="1.9" fill="#fff"/><circle cx="70.8" cy="79" r="1.9" fill="#fff"/><ellipse cx="46.5" cy="89" rx="4.2" ry="2.6" fill="#FF7A4D" opacity=".55"/><ellipse cx="73.5" cy="89" rx="4.2" ry="2.6" fill="#FF7A4D" opacity=".55"/><path d="M55.5 90q4.5 4.5 9 0" fill="none" stroke="#7A2508" stroke-width="2.6" stroke-linecap="round"/></svg>`;

/** Animate a number into an element (respects reduced motion). */
export function countUp(el, to, { ms = 900, format = fmt.n, from = 0 } = {}) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = format(to); return; }
  const t0 = performance.now();
  const step = t => { const k = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - k, 3); el.textContent = format(from + (to - from) * e); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}
