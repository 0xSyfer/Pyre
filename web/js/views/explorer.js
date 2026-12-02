// Explorer — filter 300k replies live, decide in bulk or one by one with the keyboard.

import { h, fmt, I, debounce, confirmModal } from '../ui.js';
import {
  D, CATS, TARGETS, SIGNALS, TIER_KEYS, TIER_LABEL, STATUS, STATUS_LABEL, S,
  runQuery, defaultQuery, explainRules, explainBrain, handle, isFinal,
} from '../data.js';

const ROW_H = 58;
let Q = defaultQuery();
let res = null, sel = new Set(), focus = 0, ctxRef = null, root = null, drawerIdx = -1;
let els = {};

const PERIODS = [['all', 'All time', 0], ['7', 'Last 7 days', 7], ['30', '30 days', 30], ['90', '90 days', 90], ['180', '6 months', 180], ['365', '1 year', 365]];
let period = 'all';

export function mount(el, ctx) {
  ctxRef = ctx;
  if (ctx.explorerPreset) {
    const p = ctx.explorerPreset; ctx.explorerPreset = null;
    Q = { ...defaultQuery(), ...p }; period = 'all'; sel.clear(); focus = 0;
  }
  root = h('div', { class: 'page wide' });
  els.search = h('input', { class: 'input', placeholder: 'Search text, or @account…', value: Q.q, oninput: debounce(e => { Q.q = e.target.value; update(true); }, 110) });
  els.tiers = h('div', { class: 'seg', role: 'group', 'aria-label': 'Verdict' });
  els.cats = h('div', { class: 'chips' });
  els.tgts = h('div', { class: 'chips' });
  els.sigs = h('div', { class: 'chips' });
  els.status = select([['active', 'Active (not deleted)'], ['todo', 'Undecided'], ['queued', 'Queued to burn'], ['kept', 'Kept'], ['failed', 'Failed'], ['done', 'Already handled'], ['all', 'All statuses']], Q.status, v => { Q.status = v; update(true); });
  els.sort = select([['heat', 'Heat ↓'], ['recent', 'Newest'], ['old', 'Oldest'], ['likes', 'Likes ↓']], Q.sort, v => { Q.sort = v; update(true); });
  els.likes = select([['all', 'Any likes'], ['0', '0 likes'], ['1-2', '1–2 likes'], ['3+', '3+ likes'], ['10+', '10+ likes']], Q.likes, v => { Q.likes = v; update(true); });
  els.period = select(PERIODS.map(p => [p[0], p[1]]), period, v => { period = v; const d = PERIODS.find(p => p[0] === v)[2]; Q.since = d ? D.report.period.last - d * 86400 : 0; update(true); });
  els.heatv = h('b', { class: 'num', style: { minWidth: '22px', display: 'inline-block' } }, Q.heatMin);
  els.heat = h('input', { type: 'range', min: 0, max: 100, value: Q.heatMin, style: { width: '110px' }, oninput: e => { Q.heatMin = +e.target.value; els.heatv.textContent = Q.heatMin; update(true); } });
  els.reset = h('button', { class: 'btn ghost sm', onclick: () => { Q = defaultQuery(); period = 'all'; sel.clear(); remount(); } }, 'Reset');

  els.count = h('div', { class: 'cnt' });
  els.sumMeta = h('div', { class: 'muted', style: { fontSize: '12.5px' } });
  els.bulk = h('div', { class: 'bulk' });
  els.list = h('div', { class: 'vlist', tabindex: 0 });
  els.spacer = h('div', { class: 'spacer' });
  els.list.append(els.spacer);
  // one paint per frame, however many scroll events fire
  let painting = 0;
  els.list.addEventListener('scroll', () => { if (!painting) painting = requestAnimationFrame(() => { painting = 0; paint(); }); }, { passive: true });

  const xbar = h('div', { class: 'xbar' });
  const ftoggle = h('button', { class: 'btn sm only-mobile', onclick: () => { xbar.classList.toggle('open'); } , html: I.sliders + '<span>Filters</span>' });
  xbar.append(
      h('div', { class: 'r1' },
        h('div', { class: 'search' }, h('span', { html: I.search }), els.search, h('kbd', null, '/')),
        ftoggle, els.tiers, els.status, els.sort),
      h('div', { class: 'r1' }, h('span', { class: 'lab' }, 'Type'), els.cats),
      h('div', { class: 'r1' },
        h('span', { class: 'lab' }, 'Target'), els.tgts,
        h('span', { class: 'lab' }, 'Signals'), els.sigs),
      h('div', { class: 'r1' },
        els.likes, els.period,
        h('label', { class: 'row', style: { gap: '8px', fontSize: '12.5px', color: 'var(--text-2)' } }, 'Score ≥', els.heat, els.heatv),
        h('span', { style: { marginLeft: 'auto' } }, els.reset)));
  root.append(
    xbar,
    h('div', { class: 'xsum' }, h('div', null, els.count, els.sumMeta), els.bulk),
    h('div', { class: 'vhead' }, h('span'), h('span', null, 'Heat'), h('span', null, 'Reply'), h('span', { class: 'cat' }, 'Type'), h('span', { class: 'r lk' }, 'Likes'), h('span', { class: 'r' }, 'Status')),
    els.list,
    h('div', { class: 'kbd-help' },
      ...[['j / k', 'move'], ['b', 'burn'], ['v', 'keep'], ['u', 'reset'], ['x', 'select'], ['⇧ + j/k', 'extend'], ['o', 'open on X'], ['↵', 'details'], ['/', 'search']]
        .map(([k, l]) => h('span', null, h('kbd', null, k), l))));
  el.append(root);
  document.addEventListener('keydown', onKey);
  update(false);
  requestAnimationFrame(() => els.list.focus({ preventScroll: true }));
}

function remount() { const parent = root.parentElement; unmount(); parent.replaceChildren(); mount(parent, ctxRef); }

export function unmount() { document.removeEventListener('keydown', onKey); closeDrawer(); root = null; }
// live updates (Torch results every 250 ms) only re-query when the data actually changed
export function onStatus() { if (root && res?.version !== D.version) { update(false, true); if (drawerIdx >= 0) openDrawer(drawerIdx); } }
export function onThresholds() { if (root) update(false); }

function select(opts, val, on) {
  return h('select', { class: 'input', onchange: e => on(e.target.value) }, opts.map(([v, l]) => h('option', { value: v, selected: v === val }, l)));
}

function update(resetScroll, keepFocus) {
  const t0 = performance.now();
  res = runQuery(Q);
  const ms = performance.now() - t0;
  if (resetScroll) { els.list.scrollTop = 0; focus = 0; }
  if (!keepFocus) focus = Math.min(focus, Math.max(0, res.n - 1));
  // drop selections that are no longer visible
  if (sel.size) { const vis = new Set(res.idx); for (const i of [...sel]) if (!vis.has(i)) sel.delete(i); }
  renderFacets();
  renderSummary(ms);
  els.spacer.style.height = res.n * ROW_H + 'px';
  paint();
}

function renderFacets() {
  const tot = res.tierCount[0] + res.tierCount[1] + res.tierCount[2];
  const tierBtn = (k, label, count, icon) => h('button', { class: (k === null ? Q.tiers.size === 0 : Q.tiers.has(k) && Q.tiers.size === 1) ? 'on' : '', onclick: () => { Q.tiers = k === null ? new Set() : new Set([k]); update(true); } },
    icon ? h('span', { class: 'sw ' + TIER_KEYS[k] }) : null, label, h('span', { class: 'c' }, fmt.c(count)));
  els.tiers.replaceChildren(tierBtn(null, 'All', tot), tierBtn(0, '🔥 Burn', res.tierCount[0], true), tierBtn(1, 'Review', res.tierCount[1], true), tierBtn(2, 'Keep', res.tierCount[2], true));
  const chip = (on, label, count, click) => h('span', { class: 'chip' + (on ? ' on' : ''), role: 'button', tabindex: 0, onclick: click, onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); click(); } } }, label, count != null ? h('span', { class: 'c' }, fmt.c(count)) : null);
  const toggle = (set, v) => { set.has(v) ? set.delete(v) : set.add(v); update(true); };
  els.cats.replaceChildren(...CATS.map((c, k) => (res.catCount[k] || Q.cats.has(k)) ? chip(Q.cats.has(k), c.short, res.catCount[k], () => toggle(Q.cats, k)) : null).filter(Boolean));
  els.tgts.replaceChildren(...TARGETS.map((t, k) => (res.tgtCount[k] || Q.tgts.has(k)) ? chip(Q.tgts.has(k), t.label, res.tgtCount[k], () => toggle(Q.tgts, k)) : null).filter(Boolean));
  els.sigs.replaceChildren(...SIGNALS.map(s => chip(Q.signals.has(s.key), s.label, null, () => toggle(Q.signals, s.key))));
}

function targetSet() {
  // selection wins; otherwise everything matching the filter
  return sel.size ? [...sel] : Array.from(res.idx);
}

function renderSummary(ms) {
  els.count.textContent = `${fmt.n(res.n)} replies`;
  els.sumMeta.textContent = `Avg score ${fmt.d1(res.avgScore)} · ${fmt.n(res.likesSum)} likes total · filtered in ${ms < 1 ? '<1' : Math.round(ms)} ms` + (sel.size ? ` · ${fmt.n(sel.size)} selected` : '');
  const scope = sel.size ? `${fmt.n(sel.size)} selected` : `all ${fmt.n(res.n)}`;
  const disabled = !res.n;
  els.bulk.replaceChildren(...[
    sel.size ? h('button', { class: 'btn ghost sm', onclick: () => { sel.clear(); update(false, true); } }, 'Deselect') : null,
    h('button', { class: 'btn sm', disabled, onclick: () => bulk('clear'), html: I.undo + '<span>Reset</span>' }),
    h('button', { class: 'btn sm keep', disabled, onclick: () => bulk('keep'), html: I.check + `<span>Keep ${scope}</span>` }),
    h('button', { class: 'btn sm fire', disabled, onclick: () => bulk('burn'), html: I.flame + `<span>Burn ${scope}</span>` })].filter(Boolean));
}

async function bulk(op) {
  const idx = targetSet();
  if (!idx.length) return;
  if (op === 'burn' && !sel.size) {
    const prot = idx.filter(i => D.prot[i]).length;
    if (idx.length > 500 || prot) {
      const ok = await confirmModal({
        title: `Queue ${fmt.n(idx.length)} replies to burn?`,
        body: prot ? `Heads up: ${fmt.n(prot)} of them are protected (likes, reposts or threads). You can narrow the filter with “Keep” first. Nothing is deleted until Torch runs.` : 'They join the queue, most harmful first. Nothing is deleted until Torch runs.',
        ok: 'Queue to burn',
      });
      if (!ok) return;
    }
  }
  ctxRef.decide(idx, op, { quiet: true });
  sel.clear();
  update(false, true);
}

function paint() {
  if (!res) return;
  const list = els.list, top = list.scrollTop, hgt = list.clientHeight;
  const first = Math.max(0, Math.floor(top / ROW_H) - 6), last = Math.min(res.n, Math.ceil((top + hgt) / ROW_H) + 6);
  const frag = document.createDocumentFragment();
  if (!res.n) {
    frag.append(h('div', { class: 'empty' }, h('div', { style: { fontSize: '28px' } }, '∅'), 'No reply matches. Loosen a filter or reset.'));
  }
  for (let k = first; k < last; k++) frag.append(rowEl(res.idx[k], k));
  els.spacer.replaceChildren(frag);
}

function rowEl(i, k) {
  const t = D.tier[i], st = STATUS[D.status[i]];
  const hd = handle(i);
  const el = h('div', {
    class: 'vrow' + (k === focus ? ' focus' : '') + (sel.has(i) ? ' sel' : ''), style: { top: k * ROW_H + 'px' },
    onclick: e => {
      if (e.target.closest('input')) return;
      if (e.shiftKey) { rangeSelect(k); return; }
      focus = k; paint(); openDrawer(i);
    },
  },
  h('input', { type: 'checkbox', checked: sel.has(i), 'aria-label': 'Select', onclick: e => { e.stopPropagation(); if (e.shiftKey) { rangeSelect(k); return; } toggleSel(i); focus = k; } }),
  h('div', { class: 'heat ' + TIER_KEYS[t], title: `Score ${D.score[i]} · ${TIER_LABEL[t]}` }, D.score[i]),
  h('div', { class: 'tx' },
    h('div', { class: 't' }, D.text[i] || h('span', { class: 'muted' }, '(empty: media or emoji)')),
    h('div', { class: 'm' }, hd ? h('span', null, '→ @' + hd) : null, h('span', null, fmt.dt(D.ts[i])), h('span', null, TARGETS[D.tgt[i]].label), D.prot[i] ? h('span', { style: { color: 'var(--keep-ink)' } }, '🛡 protected') : null)),
  h('div', { class: 'cat' }, h('span', { class: 'badge' }, CATS[D.cat[i]].short)),
  h('div', { class: 'lk' }, D.likes[i] ? `♥ ${fmt.n(D.likes[i])}` : '—'),
  h('div', { class: 'st' }, h('span', { class: 'status ' + st }, STATUS_LABEL[st])));
  return el;
}

let anchor = null;
function toggleSel(i) { sel.has(i) ? sel.delete(i) : sel.add(i); anchor = i; update(false, true); }
function rangeSelect(k) {
  const a = anchor != null ? res.idx.indexOf(anchor) : focus;
  const [lo, hi] = a < 0 ? [k, k] : [Math.min(a, k), Math.max(a, k)];
  for (let x = lo; x <= hi; x++) sel.add(res.idx[x]);
  focus = k; update(false, true);
}

function scrollToFocus() {
  const list = els.list, y = focus * ROW_H;
  if (y < list.scrollTop) list.scrollTop = y;
  else if (y + ROW_H > list.scrollTop + list.clientHeight) list.scrollTop = y + ROW_H - list.clientHeight;
  paint();
}

async function act(op) {
  if (!res.n) return;
  const idx = sel.size ? [...sel] : [res.idx[focus]];
  ctxRef.decide(idx, op, { silent: idx.length === 1, learn: idx.length === 1, quiet: true });
  sel.clear();
  // keep moving forward through the list — triage at keyboard speed (one query per keystroke)
  res = runQuery(Q);
  if (idx.length === 1 && focus < res.n - 1 && res.idx[focus] === idx[0]) focus++;
  focus = Math.min(focus, Math.max(0, res.n - 1));
  renderFacets(); renderSummary(0); els.spacer.style.height = res.n * ROW_H + 'px'; scrollToFocus();
  if (drawerIdx >= 0 && res.n) openDrawer(res.idx[focus]);
}

function onKey(e) {
  if (!root) return;
  const inField = e.target.closest('input[type=text], input:not([type]), textarea, select');
  if (e.key === '/' && !inField) { e.preventDefault(); els.search.focus(); els.search.select(); return; }
  if (e.key === 'Escape') { if (drawerIdx >= 0) closeDrawer(); else if (inField) e.target.blur(); else if (sel.size) { sel.clear(); update(false, true); } return; }
  if (inField || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.modal-bg')) return;
  const k = e.key;
  if (k === 'j' || k === 'ArrowDown' || k === 'J') { e.preventDefault(); if (e.shiftKey) sel.add(res.idx[focus]); focus = Math.min(res.n - 1, focus + 1); if (e.shiftKey) { sel.add(res.idx[focus]); update(false, true); } scrollToFocus(); if (drawerIdx >= 0) openDrawer(res.idx[focus]); }
  else if (k === 'k' || k === 'ArrowUp' || k === 'K') { e.preventDefault(); if (e.shiftKey) sel.add(res.idx[focus]); focus = Math.max(0, focus - 1); if (e.shiftKey) { sel.add(res.idx[focus]); update(false, true); } scrollToFocus(); if (drawerIdx >= 0) openDrawer(res.idx[focus]); }
  else if (k === 'b') { e.preventDefault(); act('burn'); }
  else if (k === 'v') { e.preventDefault(); act('keep'); }
  else if (k === 'u') { e.preventDefault(); act('clear'); }
  else if (k === 'x' || k === ' ') { e.preventDefault(); if (res.n) toggleSel(res.idx[focus]); }
  else if (k === 'o') { e.preventDefault(); if (res.n) window.open(tweetUrl(res.idx[focus]), '_blank', 'noopener'); }
  else if (k === 'Enter') { e.preventDefault(); if (res.n) openDrawer(res.idx[focus]); }
}

const tweetUrl = i => `https://x.com/${D.report.account.handle}/status/${D.ids[i]}`;

// ───────────────────────── drawer ─────────────────────────
function openDrawer(i) {
  drawerIdx = i;
  const dr = document.getElementById('drawer'), bg = document.getElementById('drawer-bg');
  const ex = explainRules(i), br = explainBrain(i), t = D.tier[i], st = STATUS[D.status[i]];
  const hd = handle(i);
  dr.replaceChildren(
    h('div', { class: 'dh' },
      h('div', { class: 'heat ' + TIER_KEYS[t], style: { width: '48px', height: '32px', fontSize: '15px' } }, D.score[i]),
      h('div', { class: 'grow' }, h('b', null, TIER_LABEL[t]), D.prot[i] ? ' · 🛡 protected' : '', h('div', { class: 'muted', style: { fontSize: '12px' } }, CATS[D.cat[i]].label)),
      h('span', { class: 'status ' + st }, STATUS_LABEL[st]),
      h('button', { class: 'btn ghost sm', 'aria-label': 'Close', html: I.x, onclick: closeDrawer })),
    h('div', { class: 'db' },
      h('div', { class: 'muted', style: { fontSize: '12.5px' } }, hd ? `Replying to @${hd} · ` : '', fmt.dt(D.ts[i])),
      h('div', { class: 'tweet' }, D.text[i] || '(no text: media or emoji only)'),
      h('a', { class: 'btn sm', href: tweetUrl(i), target: '_blank', rel: 'noopener noreferrer', html: I.ext + '<span>Open on X</span>' }),
      h('div', { class: 'sep' }),
      h('div', { class: 'kv' },
        kv('Likes', fmt.n(D.likes[i])), kv('Reposts', fmt.n(D.rts[i])),
        kv('Target', TARGETS[D.tgt[i]].label), kv('Words', fmt.n(D.wc[i])),
        kv('Cadence (±30 min)', `${fmt.n(D.b60[i])} replies/h`), kv('Template reused', D.tpl[i] > 1 ? `${fmt.n(D.tpl[i])}×` : 'unique'),
        kv('Replies to this account', fmt.n(D.toN[i])), kv('Within 5 min', `${fmt.n(D.b5[i])} replies`)),
      h('div', { class: 'sep' }),
      h('div', { style: { fontWeight: 700, marginBottom: '4px' } }, `Why ${D.score[i]}?`),
      h('div', { class: 'muted', style: { fontSize: '12px', marginBottom: '10px' } }, `Pyre Brain: ${Math.round(D.pn[i] * 100)}% noise · Rules: ${D.heat[i]}/100 · score = 40% rules + 60% model`),
      h('div', { class: 'lbl-sm', style: { marginBottom: '6px' } }, '🧠 What the model sees'),
      h('div', { class: 'parts', style: { marginBottom: '14px' } }, br.length ? br.map(b => h('div', { class: 'part' }, h('span', { class: 'pl' }, b.name), h('span', { class: 'pv ' + (b.v > 0 ? 'pos' : 'neg') }, (b.v > 0 ? '+' : '') + b.v.toFixed(1)))) : h('div', { class: 'muted' }, '—')),
      h('div', { class: 'lbl-sm', style: { marginBottom: '6px' } }, '📏 Rules'),
      h('div', { class: 'parts' }, ex.parts.map(p => h('div', { class: 'part' }, h('span', { class: 'pl' }, p.label), h('span', { class: 'pv ' + (p.v > 0 ? 'pos' : 'neg') }, (p.v > 0 ? '+' : '') + p.v))))),
    h('div', { class: 'df' },
      h('button', { class: 'btn', disabled: isFinal(D.status[i]), onclick: () => act('clear'), html: I.undo + '<span>Reset</span>' }),
      h('button', { class: 'btn keep', disabled: isFinal(D.status[i]), onclick: () => act('keep'), html: I.check + '<span>Keep (v)</span>' }),
      h('button', { class: 'btn fire', disabled: isFinal(D.status[i]), onclick: () => act('burn'), html: I.flame + '<span>Burn (b)</span>' })));
  dr.classList.add('open'); bg.classList.add('open'); dr.setAttribute('aria-hidden', 'false');
  bg.onclick = closeDrawer;
}
function closeDrawer() {
  drawerIdx = -1;
  const dr = document.getElementById('drawer'), bg = document.getElementById('drawer-bg');
  dr?.classList.remove('open'); bg?.classList.remove('open'); dr?.setAttribute('aria-hidden', 'true');
}
const kv = (k, v) => h('div', null, h('span', null, k), h('b', null, v));
