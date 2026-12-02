// Pyre — shell, hash router, view transitions, live sync, command palette.

import { h, $, clear, toast, fmt, I, LOGO } from './ui.js';
import { D, loadAll, hasDataset, decide, restore, counts, applyResult, recomputeStatus } from './data.js';
import { kv, results as R } from '../shared/idb.js';
import { onBus, getAgent, inExtension } from './bridge.js';
import { openPalette } from './palette.js';
import * as landing from './views/landing.js';
import * as overview from './views/overview.js';
import * as explorer from './views/explorer.js';
import * as triage from './views/triage.js';
import * as queue from './views/queue.js';
import * as coach from './views/coach.js';

const ROUTES = {
  '': { view: overview, label: 'Diagnosis', icon: 'grid', key: 'd' },
  explorer: { view: explorer, label: 'Explorer', icon: 'list', key: 'e' },
  triage: { view: triage, label: 'Triage', icon: 'swipe', key: 't' },
  queue: { view: queue, label: 'Burn', icon: 'torch', key: 'b' },
  coach: { view: coach, label: 'Coach', icon: 'coach', key: 'c' },
};

export const ctx = {
  agent: null, current: null, explorerPreset: null,
  navigate(path, opts = {}) {
    if (opts.preset) ctx.explorerPreset = opts.preset;
    const target = '#/' + path.replace(/^[#/]+/, '');
    if (location.hash !== target) location.hash = target; else route();
  },
  /** Decide on rows, persist locally, offer undo. learn=true feeds the Brain (single, deliberate choices). */
  // quiet: the calling view repaints itself, only the sidebar is refreshed
  decide(idx, op, { silent, learn, quiet } = {}) {
    const changed = decide(idx, op, { learn });
    if (!changed.length) { if (!silent) toast('Nothing to change: these replies are already handled.'); return changed; }
    if (quiet) renderSide(); else ctx.refresh();
    if (!silent) {
      const verb = op === 'burn' ? 'queued to burn 🔥' : op === 'keep' ? 'kept ✓' : 'back to undecided';
      toast(`${fmt.n(changed.length)} ${changed.length > 1 ? 'replies' : 'reply'} ${verb}`, { action: 'Undo', onAction: () => { restore(changed); ctx.refresh(); toast('Undone'); } });
    }
    return changed;
  },
  refresh() { renderSide(); ctx.current?.view.onStatus?.(); },
};

// ───────────────────────── sidebar ─────────────────────────
let sideKey = '';
function renderSide() {
  const side = $('#side');
  if (!D.ready) { sideKey = ''; clear(side).append(brand()); return; }
  const c = counts();
  const a = D.report.account, ag = ctx.agent;
  const online = ag && Date.now() - (ag.lastSeen || 0) < 25000;
  const tstate = !inExtension ? ['', 'Web mode · analysis'] : !online ? ['', ag?.state === 'paused' ? 'Torch paused' : 'Torch ready']
    : ag.state === 'running' ? ['run', `Burning · ${fmt.n(ag.today || 0)} today`] : ['ratelimit', 'blocked'].includes(ag.state) ? ['warn', ag.state === 'ratelimit' ? 'X rate limit' : 'Torch blocked'] : ['on', 'Torch connected'];
  const badge = { explorer: fmt.c(D.n - c.deleted - c.gone - c.notmine), triage: c.reviewTodo ? fmt.c(c.reviewTodo) : '', queue: c.queued ? fmt.c(c.queued) : '' };
  const cur = location.hash.replace(/^#\/?/, '').split('?')[0];
  // live updates arrive every 250 ms during a burn: rebuild the sidebar only when it would change
  const key = JSON.stringify([tstate, badge, cur, isDark(), a.handle]);
  if (key === sideKey) return;
  sideKey = key;
  clear(side).append(
    brand(),
    h('nav', { class: 'nav' }, Object.entries(ROUTES).map(([p, r]) =>
      h('a', { href: '#/' + p, class: cur === p ? 'on' : '' },
        h('span', { html: I[r.icon], style: { display: 'inline-flex' } }), h('span', { class: 'lbl' }, r.label),
        badge[p] ? h('span', { class: 'count' }, badge[p]) : null))),
    h('div', { class: 'side-foot' },
      h('button', { class: 'cmdk', onclick: () => openPalette(ctx) }, h('span', { html: I.search, style: { display: 'inline-flex' } }), 'Commands', h('kbd', null, '⌘K')),
      h('a', { class: 'torch-pill', href: '#/queue' }, h('span', { class: 'dot ' + tstate[0] }), tstate[1]),
      h('div', { class: 'acct' },
        h('div', { class: 'av', 'aria-hidden': 'true' }, (a.name || a.handle || '?').trim().charAt(0).toUpperCase()),
        h('div', { style: { minWidth: 0, flex: 1 } }, h('b', null, '@' + a.handle), h('span', null, 'archive of ' + fmt.date(Date.parse(D.archiveDate) / 1000))),
        h('a', { class: 'btn ghost sm', href: '#/import', title: 'New archive / data', html: I.refresh }),
        h('button', { class: 'btn ghost sm', title: 'Light / dark theme', 'data-theme-toggle': '', onclick: toggleTheme, html: isDark() ? I.sun : I.moon }))));
}
const isDark = () => (document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')) === 'dark';
function toggleTheme() {
  const t = isDark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('pyre.theme', t); } catch {}
  renderSide();
}
const brand = () => h('a', { class: 'brand', href: '#/' }, h('span', { html: LOGO, style: { display: 'inline-flex' } }), h('div', null, h('b', null, 'PYRE'), h('small', null, 'burn the noise · feed the Phoenix')));

// ───────────────────────── router ─────────────────────────
let routing = false;
function route() {
  const run = () => {
    ctx.current?.view.unmount?.();
    const view = $('#view');
    clear(view); view.scrollTop = 0;
    const p = location.hash.replace(/^#\/?/, '').split('?')[0];
    if (!D.ready || p === 'import') {
      ctx.current = { view: landing };
      landing.mount(view, ctx);
      document.title = 'Pyre';
    } else {
      const r = ROUTES[p] || ROUTES[''];
      ctx.current = { view: r.view };
      r.view.mount(view, ctx);
      // entrance animation on navigation only — live updates must never replay it
      requestAnimationFrame(() => { const pg = view.querySelector('.page'); if (pg) { pg.classList.add('enter'); setTimeout(() => pg.classList.remove('enter'), 700); } });
      document.title = r === ROUTES[''] ? 'Pyre' : `${r.label} · Pyre`;
    }
    renderSide();
  };
  // fluid page changes where supported
  if (document.startViewTransition && !routing && D.ready) { routing = true; document.startViewTransition(run).finished.finally(() => { routing = false; }); }
  else run();
}
window.addEventListener('hashchange', route);

// ───────────────────────── live sync (extension engine → app) ─────────────────────────
let agentT = 0;
onBus(msg => {
  if (!D.ready) return;
  if (msg.type === 'result') { applyResult(msg.id, msg.r); schedule(); }
  if (msg.type === 'agent') { ctx.agent = msg.agent; schedule(); }
  if (msg.type === 'reset') location.reload();
});
function schedule() {
  if (agentT) return;
  agentT = setTimeout(() => { agentT = 0; renderSide(); ctx.current?.view.onStatus?.(); ctx.current?.view.onAgent?.(ctx.agent); }, 250);
}
// another tab may have changed decisions: re-read when we come back
document.addEventListener('visibilitychange', async () => {
  if (document.hidden || !D.ready) return;
  const [d, res, ag] = await Promise.all([kv.get('decisions'), R.all(), getAgent()]);
  if (d instanceof Map) D.decisions = d;
  D.results = res; ctx.agent = ag;
  recomputeStatus(); ctx.refresh();
});

export async function boot({ reload } = {}) {
  if (reload || !D.ready) {
    if (await hasDataset()) {
      const view = $('#view');
      clear(view).append(h('div', { class: 'boot' }, h('span', { class: 'boot-logo', html: LOGO }), h('div', { class: 'muted' }, 'Loading your replies…')));
      try { await loadAll(); } catch (e) { console.error(e); toast('Local data unreadable: import your archive again.', { kind: 'bad' }); }
      ctx.agent = await getAgent();
    }
  }
  route();
}
ctx.boot = boot;

// global keys: ⌘K palette, g + letter to jump
let gAt = 0;
document.addEventListener('keydown', e => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(ctx); return; }
  if (e.target.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('.modal-bg, .pal-bg')) return;
  if (e.key === 'g') { gAt = Date.now(); return; }
  if (Date.now() - gAt < 900) {
    const hit = Object.entries(ROUTES).find(([, r]) => r.key === e.key);
    if (hit) { e.preventDefault(); ctx.navigate(hit[0]); }
    gAt = 0;
  }
});

boot();
