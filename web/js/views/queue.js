// Burn — the burn queue and Torch, the background engine of the Pyre extension.
// Built once, then each live part (numbers, Torch state, journal) is patched only when what it
// shows actually changed: no flicker, no lost focus or swallowed clicks while Torch is running.

import { h, fmt, I, toast, confirmModal, download } from '../ui.js';
import { D, counts, queueIds, clearQueued, retryFailed, rebuildQueue } from '../data.js';
import { inExtension, getConfig, setConfig, start, getAgent, PACES } from '../bridge.js';
import { kv } from '../../shared/idb.js';
import { columns } from '../charts.js';

let root = null, ctxRef = null, cfg = null, boxes = null, keys = {};
const R_LABEL = { deleted: 'Deleted', gone: 'Already gone', notmine: 'Not yours', failed: 'Failed', dry: 'Simulated', info: 'Info', warn: 'Alert' };
const R_CLASS = { deleted: 'deleted', gone: 'gone', notmine: 'notmine', failed: 'failed', dry: 'queued', info: 'kept', warn: 'failed' };

export async function mount(el, ctx) {
  ctxRef = ctx;
  root = h('div', { class: 'page' });
  boxes = { progress: h('div', { class: 'card' }), torch: h('div', { class: 'card' }), controls: h('div', { class: 'card' }), log: h('div', { class: 'card' }), tools: h('div', { class: 'card' }) };
  keys = {};
  root.append(
    h('div', { class: 'head' },
      h('div', null, h('div', { class: 'eyebrow' }, 'Burn'), h('h1', null, 'Burn queue'),
        h('p', null, 'Torch deletes the queue from your x.com session, in the background, most harmful reply first. It respects X’s limits, checks that deletions are real, pauses itself if X rejects your session, and picks up where it left off.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => ctxRef.navigate('explorer', { preset: { status: 'queued', tiers: new Set(), cats: new Set(), tgts: new Set(), signals: new Set() } }) }, 'View queue'))),
    h('div', { class: 'q-top' }, boxes.progress, boxes.torch),
    h('div', { class: 'q-bottom' }, boxes.controls, boxes.log, boxes.tools),
    inExtension ? null : installCard());
  el.append(root);
  cfg = await getConfig();
  ctx.agent = (await getAgent()) || ctx.agent;
  update();
}
export function unmount() { root = null; boxes = null; }
export function onStatus() { if (root) update(); }
export async function onAgent() { if (root) { cfg = await getConfig(); update(); } }

async function set(patch) { cfg = await setConfig(patch); update(); }

/** Run `fn` only when `key` differs from the last render of that part. */
function patch(part, key, fn) { if (keys[part] === key) return; keys[part] = key; fn(); }

function update() {
  if (!root || !cfg) return;
  const c = counts(), ag = ctxRef.agent || {};
  patch('progress', JSON.stringify([c.queued, c.deleted, c.gone, c.notmine, c.failed, ag.today, cfg.perMinute, cfg.dailyCap, cfg.pace]), () => patchProgress(c, ag));
  patch('torch', JSON.stringify([cfg.command, cfg.dryRun, cfg.testLimit, ag.state, ag.msg, ag.mode, ag.preflight, ag.rl?.remaining, ag.rl?.limit, c.queued]), () => patchTorch(c, ag));
  patch('controls', JSON.stringify([cfg.perMinute, cfg.dailyCap, cfg.mode, ag.rl?.limit, ag.rl?.resetAt]), () => patchControls(ag));
  patch('log', (ag.log || []).length + ':' + (ag.log?.[ag.log.length - 1]?.t || 0), () => patchLog(ag));
  patch('tools', JSON.stringify(ag.daily || {}) + c.queued + ':' + c.failed, () => patchTools(c, ag));
}

function patchProgress(c, ag) {
  const done = c.deleted + c.gone + c.notmine, total = done + c.queued + c.failed;
  const perDay = Math.min(cfg.dailyCap, cfg.perMinute * 60 * 24), days = c.queued ? Math.ceil(c.queued / perDay) : 0;
  boxes.progress.replaceChildren(h('div', { class: 'cb' },
    h('div', { class: 'row wrap', style: { alignItems: 'flex-end', gap: '28px', marginBottom: '14px' } },
      big('Queued', c.queued, 'waiting'), big('Deleted', c.deleted, `${fmt.n(ag.today || 0)} today`),
      big('Already gone', c.gone, 'deleted elsewhere'), big('Not yours', c.notmine, 'skipped'),
      big('Failed', c.failed, c.failed ? h('a', { href: '#', onclick: async e => { e.preventDefault(); const n = await retryFailed(); toast(`${fmt.n(n)} failures queued again`); ctxRef.refresh(); } }, 'retry') : '—')),
    h('div', { class: 'progress' }, h('i', { class: 'done', style: { width: (total ? c.deleted / total : 0) * 100 + '%' } }), h('i', { class: 'gone', style: { width: (total ? (c.gone + c.notmine) / total : 0) * 100 + '%' } })),
    h('div', { class: 'row wrap', style: { marginTop: '8px', fontSize: '12.5px' } },
      h('span', { class: 't2' }, `${fmt.p(total ? done / total : 0, 1)} done`),
      h('span', { class: 'muted', style: { marginLeft: 'auto' } }, c.queued ? `≈ ${days} day${days > 1 ? 's' : ''} at the ${(PACES[cfg.pace]?.label || 'custom').toLowerCase()} pace (${fmt.n(perDay)}/day)` : 'Queue empty'))));
}

// Free plan and Pro (store builds only: the website and unpacked builds have everything)
const pro = () => !globalThis.SyferPro || globalThis.SyferPro.can();
const goPro = why => globalThis.SyferPro?.sheet(why);

function patchTorch(c, ag) {
  const running = cfg.command === 'run';
  const kind = cfg.dryRun ? 'Simulation' : cfg.testLimit ? `Test of ${cfg.testLimit}` : 'Burn';
  const st = !inExtension ? ['', 'Extension required', 'The website analyzes everything. Automatic deletion goes through the Pyre extension.']
    : running && ag.state === 'running' ? ['run', `${kind} in progress`, ag.msg]
    : ag.state === 'ratelimit' ? ['warn', 'Paused: X limit', ag.msg]
    : ag.state === 'blocked' ? ['warn', 'Stopped', ag.msg]
    : running ? ['on', 'Starting…', 'Connecting to x.com in the background']
    : ['', 'Paused', ag.msg || (c.queued ? 'Ready to burn' : 'Queue replies from the Diagnosis or the Explorer')];
  const badges = [
    ag.mode ? h('span', { class: 'badge' }, 'method ' + String(ag.mode).toUpperCase()) : null,
    ag.preflight ? h('span', { class: 'badge ' + (ag.preflight.ok ? '' : 'ember') }, (ag.preflight.ok ? '✓ ' : '⚠ ') + ag.preflight.d) : null,
    ag.rl?.limit ? h('span', { class: 'badge' }, `X: ${fmt.n(ag.rl.remaining)}/${fmt.n(ag.rl.limit)} left`) : null,
  ].filter(Boolean);
  const resume = ag.state === 'blocked' ? 'Resume' : 'Start burning';
  boxes.torch.replaceChildren(
    h('div', { class: 'ch' }, h('h3', null, 'Torch')),
    h('div', { class: 'cb' },
      h('div', { class: 'state-big' }, h('span', { class: 'dot ' + st[0] }), h('div', { style: { minWidth: 0 } }, h('b', null, st[1]), h('div', { class: 'muted', style: { fontSize: '12.5px' } }, st[2] || ''))),
      badges.length ? h('div', { class: 'row wrap', style: { gap: '6px', marginTop: '10px' } }, badges) : null,
      /^Free plan/.test(ag.msg || '') ? h('button', { class: 'btn fire', style: { marginTop: '12px' }, onclick: () => goPro('burn'), html: I.flame + '<span>Go Pro: no daily limit</span>' }) : null,
      !inExtension
        ? h('div', { class: 'stack', style: { gap: '8px', marginTop: '14px' } },
          h('button', { class: 'btn fire lg', onclick: () => document.getElementById('install')?.scrollIntoView({ behavior: 'smooth' }), html: I.puzzle + '<span>Install the Pyre extension</span>' }),
          h('button', { class: 'btn', disabled: !c.queued, onclick: exportQueue, html: I.download + '<span>Export the queue (.txt)</span>' }))
        : running
          ? h('div', { class: 'launch' }, h('button', { class: 'btn lg', onclick: () => set({ command: 'pause' }), html: I.pause + '<span>Pause</span>' }))
          : h('div', { class: 'launch' },
            h('button', { class: 'btn fire lg', disabled: !c.queued, onclick: () => go('full', c), html: I.flame + `<span>${resume}${c.queued ? ` · ${fmt.c(c.queued)}` : ''}</span>` }),
            h('div', { class: 'alt' }, 'Try it first:',
              h('button', { class: 'btn ghost sm', disabled: !c.queued, onclick: () => go('dry', c) }, 'simulation'),
              h('button', { class: 'btn ghost sm', disabled: !c.queued, onclick: () => go('test', c) }, '10 deletions')))));
}

async function go(kind, c) {
  if (kind === 'full') {
    const ok = await confirmModal({
      title: `Burn ${fmt.n(c.queued)} replies?`,
      body: h('div', null,
        h('p', null, 'Torch deletes the queue continuously, most harmful first, at the chosen pace. A reply deleted on X can’t be restored. You can pause anytime.'),
        h('div', { class: 'callout ok', html: I.shield + '<div>Safeguards on: logged-in account checked, X’s limits respected, first deletions cross-checked (automatic stop otherwise), automatic pause if X rejects your session or failures pile up.</div>' })),
      ok: 'Start burning',
    });
    if (!ok) return;
  }
  await rebuildQueue();
  cfg = await start(D.report.account, kind);
  toast(kind === 'dry' ? 'Simulation started' : kind === 'test' ? 'Test of 10 started' : 'Burn started 🔥');
  update();
}

function patchControls(ag) {
  const paceKey = Object.keys(PACES).find(k => PACES[k].perMinute === cfg.perMinute && PACES[k].dailyCap === cfg.dailyCap) || 'custom';
  const rl = ag.rl && ag.rl.limit ? ag.rl : null;
  boxes.controls.replaceChildren(h('div', { class: 'ch' }, h('h3', null, 'Settings')),
    h('div', { class: 'cb' },
      h('div', { class: 'pace', style: { borderTop: 0, paddingTop: 0 } },
        h('div', { class: 'lb' }, 'Pace', h('small', null, `${fmt.n(cfg.perMinute * 60)} / hour · ${fmt.n(cfg.dailyCap)} / day max`)),
        h('div', { class: 'seg pace-seg', role: 'group', 'aria-label': 'Pace' }, Object.entries(PACES).map(([k, p]) =>
          h('button', { class: paceKey === k ? 'on' : '', onclick: () => (k === 'fast' && !pro() ? goPro('fast') : set({ pace: k, perMinute: p.perMinute, dailyCap: p.dailyCap })) }, p.label + (k === 'fast' && !pro() ? ' · Pro' : '')))),
        h('div', { class: 'muted pace-hint' }, (paceKey === 'custom' ? 'Custom pace.' : PACES[paceKey].hint) + (pro() ? '' : ` Free plan: ${globalThis.SyferPro.cap('burn')} deletions a day.`)),
        h('details', { class: 'pace-more' }, h('summary', null, 'Customize'),
          ctrl('Per minute', '', h('input', { type: 'range', min: 2, max: 60, value: cfg.perMinute, onchange: e => set({ pace: 'custom', perMinute: +e.target.value }), oninput: e => { e.target.closest('.ctrl').querySelector('.vv').textContent = e.target.value + '/min'; } }), `${cfg.perMinute}/min`),
          ctrl('Daily cap', '', h('input', { class: 'input', type: 'number', min: 100, max: 200000, step: 500, value: cfg.dailyCap, onchange: e => set({ pace: 'custom', dailyCap: Math.max(1, +e.target.value | 0) }) })))),
      ctrl('Method', 'Auto = web API, then REST, then clicks', h('select', { class: 'input', onchange: e => set({ mode: e.target.value }) }, h('option', { value: 'api', selected: cfg.mode !== 'ui' }, 'Auto (fast)'), h('option', { value: 'ui', selected: cfg.mode === 'ui' }, 'Clicks (slow)'))),
      h('p', { class: 'muted', style: { fontSize: '12px', margin: '12px 0 0' } }, rl
        ? `Limit X announces for your account: ${fmt.n(rl.limit)} deletions per window (resets at ${fmt.hm(rl.resetAt)}). Torch stays under 80% of that budget, whatever the pace.`
        : 'X publishes no deletion quota for its website (its official API: 50 per 15 min). From the first deletion, Torch reads the limit announced for your account and stays under 80% of that budget.')));
}

function patchLog(ag) {
  boxes.log.replaceChildren(h('div', { class: 'ch' }, h('h3', null, 'Live log')),
    h('div', { class: 'cb' }, ag.log?.length ? h('div', { class: 'log' }, ag.log.slice().reverse().slice(0, 60).map(l => h('div', { class: 'li' },
      h('span', { class: 'tm' }, fmt.time(l.t)), h('span', null, h('span', { class: 'status ' + (R_CLASS[l.r] || 'none') }, R_LABEL[l.r] || l.r)),
      h('span', { class: 't2', style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }, title: l.d || '' }, l.id ? h('a', { class: 'mono', href: `https://x.com/${D.report.account.handle}/status/${l.id}`, target: '_blank', rel: 'noopener noreferrer' }, l.id) : null, l.d ? ' ' + l.d : ''))))
      : h('div', { class: 'muted', style: { fontSize: '13px' } }, 'No events yet.')));
}

function patchTools(c, ag) {
  const daily = Object.entries(ag.daily || {}).sort().slice(-14);
  const chart = daily.length ? h('div') : null;
  boxes.tools.replaceChildren(h('div', { class: 'ch' }, h('h3', null, 'Tools')),
    h('div', { class: 'cb stack', style: { gap: '10px' } },
      h('div', { class: 'row wrap' },
        h('button', { class: 'btn sm', disabled: !c.queued, onclick: exportQueue, html: I.download + '<span>Export queue</span>' }),
        h('label', { class: 'btn sm', html: I.upload + '<span>Import IDs</span>' }, h('input', { type: 'file', accept: '.txt,.csv', hidden: true, onchange: importIds })),
        h('button', { class: 'btn sm danger', disabled: !c.queued, onclick: async () => { if (await confirmModal({ title: 'Clear the queue?', body: 'Queued replies go back to “Undecided”. Nothing is deleted.', ok: 'Clear' })) { toast(`${fmt.n(clearQueued())} replies removed`); ctxRef.refresh(); } } }, 'Clear queue')),
      h('p', { class: 'muted', style: { fontSize: '12px', margin: 0 } }, 'Import accepts any list of IDs (e.g. an old filler_reply_ids.txt), including IDs missing from the archive.'),
      chart ? h('div', null, h('div', { style: { fontWeight: 650, fontSize: '13px', margin: '6px 0' } }, 'Deletions per day'), chart) : null));
  if (chart) requestAnimationFrame(() => columns(chart, { data: daily.map(([d, v]) => ({ label: d.slice(5).replace('-', '/'), value: v, tip: d })), height: 150, valueFmt: v => fmt.c(v), color: 'var(--ember)' }));
}

function installCard() {
  return h('div', { class: 'card', id: 'install', style: { marginTop: '16px' } },
    h('div', { class: 'ch' }, h('span', { class: 'brain-ic', html: I.puzzle }), h('div', null, h('h3', null, 'Install the Pyre extension'), h('div', { class: 'sub' }, 'It contains the whole app and adds Torch (background deletion) and the Guard (your reply’s score inside x.com before you send).'))),
    h('div', { class: 'cb' }, h('div', { class: 'steps' },
      step('Download the extension', [h('a', { class: 'btn sm fire', href: '/pyre-extension.zip', download: '', style: { marginTop: '6px' }, html: I.download + '<span>pyre-extension.zip</span>' }), ' then unzip it.']),
      step('Open chrome://extensions', ['Turn on “Developer mode” at the top right, then drop the unzipped folder onto the page.']),
      step('Click the 🔥 Pyre icon', ['The app opens inside the extension. Drop your archive: your data stays in your browser.']),
      step('Start burning', ['Keep x.com logged in in Chrome: Torch works in a background tab.']))));
}

async function exportQueue() {
  const n = await rebuildQueue();
  const q = await kv.get('queue');
  download(`pyre-queue-${n}.txt`, q.join('\n') + '\n');
}
async function importIds(e) {
  const f = e.target.files[0]; if (!f) return;
  const ids = [...new Set((await f.text()).split(/[^0-9]+/).filter(x => /^\d{5,25}$/.test(x)))];
  const r = queueIds(ids);
  toast(`${fmt.n(ids.length)} IDs read · ${fmt.n(r.added)} queued · ${fmt.n(r.inArchive)} in the archive`, { ms: 6000 });
  ctxRef.refresh();
}
const big = (label, v, note) => h('div', null, h('div', { class: 'muted', style: { fontSize: '12px', fontWeight: 600 } }, label), h('div', { style: { fontSize: '26px', fontWeight: 750, letterSpacing: '-.02em' } }, fmt.n(v)), h('div', { class: 'muted', style: { fontSize: '11.5px' } }, note));
const ctrl = (label, sub, input, val) => h('div', { class: 'ctrl' }, h('div', { class: 'lb' }, label, sub ? h('small', null, sub) : null), h('div', { class: 'cv' }, input), h('div', { class: 'vv' }, val || ''));
const step = (title, body) => h('div', { class: 'step' }, h('div', null, h('b', null, title), h('p', null, ...body)));
