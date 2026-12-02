// Triage — the replies Pyre is unsure about, one card at a time. ← burn · → keep · ↓ skip.
// Every choice is a label: the Brain retrains in a worker and reclassifies everything live.

import { h, fmt, I, toast } from '../ui.js';
import { D, CATS, TARGETS, TIER_KEYS, TIER_LABEL, triageNext, explainBrain, explainRules, handle, applyBrain, counts, TIER_BURN, saveGuard } from '../data.js';
import { kv } from '../../shared/idb.js';

let root = null, ctxRef = null, deck = [], skip = new Set(), history = [], sinceTrain = 0, worker = null, workerReady = null, busy = false, made = 0;

function brainWorker() {
  if (workerReady) return workerReady;
  worker = new Worker(new URL('../workers/brain.worker.js', import.meta.url), { type: 'module' });
  workerReady = new Promise(res => {
    worker.onmessage = ({ data }) => { if (data.type === 'ready') res(worker); };
    worker.postMessage({ type: 'init', F: D.F, n: D.n, w: D.ds_w0 || D.w, cols: { likes: D.likes, rts: D.rts, tgt: D.tgt, heat: D.heat, cat: D.cat } });
  });
  return workerReady;
}

async function retrain() {
  if (busy) return; busy = true;
  const before = Uint8Array.from(D.tier);
  const labels = [];
  for (const [id, y] of D.labels) { const i = D.idIndex.get(id); if (i !== undefined) labels.push([i, y]); }
  const w = await brainWorker();
  const out = await new Promise(res => { w.onmessage = ({ data }) => { if (data.type === 'trained') res(data); }; w.postMessage({ type: 'train', labels }); });
  if (!D.ds_w0) D.ds_w0 = D.w;
  applyBrain(out.w, out.pn, out.stats);
  await kv.set('brain', { dsId: D.id, w: out.w, stats: out.stats });
  saveGuard();
  let moved = 0, toBurn = 0;
  for (let i = 0; i < D.n; i++) if (before[i] !== D.tier[i]) { moved++; if (D.tier[i] === TIER_BURN) toBurn++; }
  busy = false;
  toast(`🧠 Pyre Brain learned from ${fmt.n(labels.length)} choices · ${fmt.n(moved)} replies reclassified (${fmt.n(toBurn)} to Burn) · ${out.stats.ms} ms`, { ms: 5000 });
  ctxRef?.refresh();
}

export function mount(el, ctx) {
  ctxRef = ctx; root = h('div', { class: 'page triage' });
  deck = []; skip = new Set(); history = []; made = 0;
  el.append(root);
  document.addEventListener('keydown', onKey);
  render();
  brainWorker(); // warm up
}
export function unmount() { document.removeEventListener('keydown', onKey); root = null; }
export function onStatus() {}

function fill() { while (deck.length < 3) { const nx = triageNext(1, new Set([...skip, ...deck])); if (!nx.length) break; deck.push(nx[0]); } }

function render() {
  if (!root) return;
  fill();
  const c = counts();
  const head = h('div', { class: 'head' },
    h('div', null, h('div', { class: 'eyebrow' }, 'Triage'), h('h1', null, 'The cases Pyre is unsure about'),
      h('p', null, `Decide with one gesture. Every choice trains the model, which then reclassifies all ${fmt.n(D.n)} replies.`)),
    h('div', { class: 'actions' }, h('span', { class: 'badge' }, h('span', { html: I.brain, style: { display: 'inline-flex', width: '14px' } }), `${fmt.n(D.labels.size)} choices learned`), h('span', { class: 'badge' }, `${fmt.n(c.reviewTodo)} to triage`)));
  if (!deck.length) {
    root.replaceChildren(head, h('div', { class: 'card empty-state' }, h('div', { style: { fontSize: '42px' } }, '🎉'), h('h3', null, 'Nothing uncertain left'), h('p', { class: 't2' }, 'Pyre is confident about every remaining reply. Head to Burn to start.'), h('button', { class: 'btn fire', onclick: () => ctxRef.navigate('queue') }, 'Open Burn →')));
    return;
  }
  const i = deck[0];
  const card = cardEl(i);
  const stack = h('div', { class: 'stack3' }, deck.slice(1, 3).reverse().map((j, k) => h('div', { class: 'ghost-card g' + (2 - k) })), card);
  root.replaceChildren(head,
    h('div', { class: 'tri-wrap' }, stack,
      h('div', { class: 'tri-btns' },
        h('button', { class: 'tri-b burn', onclick: () => choose('burn'), 'aria-label': 'Burn' }, h('span', { html: I.flame }), h('small', null, 'Burn'), h('kbd', null, '←')),
        h('button', { class: 'tri-b skip', onclick: () => choose('skip'), 'aria-label': 'Skip' }, h('span', { html: I.x }), h('small', null, 'Skip'), h('kbd', null, '↓')),
        h('button', { class: 'tri-b undo', onclick: undo, disabled: !history.length, 'aria-label': 'Undo' }, h('span', { html: I.undo }), h('small', null, 'Undo'), h('kbd', null, 'U')),
        h('button', { class: 'tri-b keep', onclick: () => choose('keep'), 'aria-label': 'Keep' }, h('span', { html: I.check }), h('small', null, 'Keep'), h('kbd', null, '→'))),
      h('div', { class: 'muted', style: { textAlign: 'center', fontSize: '12.5px', marginTop: '10px' } }, `${made} decided this session · the model retrains every 8 decisions`)));
  attachSwipe(card);
}

function cardEl(i) {
  const t = D.tier[i], hd = handle(i);
  const brain = explainBrain(i).slice(0, 4), rules = explainRules(i).parts.filter(p => p.k !== 'cat').slice(0, 3);
  const pnPct = Math.round(D.pn[i] * 100);
  return h('div', { class: 'tcard', tabindex: -1 },
    h('div', { class: 'tc-top' },
      h('span', { class: 'badge' }, CATS[D.cat[i]].label), h('span', { class: 'badge' }, TARGETS[D.tgt[i]].label),
      h('span', { class: 'muted', style: { marginLeft: 'auto', fontSize: '12px' } }, fmt.dt(D.ts[i]))),
    h('div', { class: 'tc-to muted' }, hd ? `Replying to @${hd}` : ''),
    h('div', { class: 'tc-text' }, D.text[i] || '(media or emoji only)'),
    h('div', { class: 'tc-meta' }, h('span', null, `♥ ${fmt.n(D.likes[i])}`), h('span', null, `${fmt.n(D.b60[i])} replies/h around it`), D.tpl[i] > 1 ? h('span', null, `template ×${fmt.n(D.tpl[i])}`) : h('span', null, 'unique text')),
    h('div', { class: 'tc-verdict' },
      h('div', { class: 'heat ' + TIER_KEYS[t], style: { width: '52px', height: '34px', fontSize: '16px' } }, D.score[i]),
      h('div', { class: 'grow' }, h('b', null, `Pyre leans: ${TIER_LABEL[t]}`), h('div', { class: 'muted', style: { fontSize: '12px' } }, `model ${pnPct}% noise · rules ${D.heat[i]}/100`)),
      h('a', { class: 'btn ghost sm', href: `https://x.com/${D.report.account.handle}/status/${D.ids[i]}`, target: '_blank', rel: 'noopener noreferrer', html: I.ext })),
    h('div', { class: 'tc-why' },
      brain.map(b => h('span', { class: 'why ' + (b.v > 0 ? 'pos' : 'neg') }, `${b.v > 0 ? '↑' : '↓'} ${b.name}`)),
      rules.map(p => h('span', { class: 'why ' + (p.v > 0 ? 'pos' : 'neg') }, p.label))));
}

function choose(op) {
  const i = deck.shift();
  if (i === undefined) return;
  if (op === 'skip') { skip.add(i); history.push({ i, op }); }
  else {
    ctxRef.decide([i], op, { silent: true, learn: true });
    history.push({ i, op }); made++; sinceTrain++;
    if (sinceTrain >= 8) { sinceTrain = 0; retrain(); }
  }
  render();
}
function undo() {
  const last = history.pop();
  if (!last) return;
  if (last.op === 'skip') skip.delete(last.i);
  else { ctxRef.decide([last.i], 'clear', { silent: true, learn: true }); made = Math.max(0, made - 1); }
  deck.unshift(last.i);
  render();
}

function onKey(e) {
  if (!root || e.target.closest('input, textarea') || e.metaKey || e.ctrlKey || document.querySelector('.modal-bg, .pal-bg')) return;
  const k = e.key;
  if (k === 'ArrowLeft' || k === 'b') { e.preventDefault(); fling('burn'); }
  else if (k === 'ArrowRight' || k === 'v') { e.preventDefault(); fling('keep'); }
  else if (k === 'ArrowDown' || k === ' ') { e.preventDefault(); choose('skip'); }
  else if (k === 'u' || k === 'Backspace') { e.preventDefault(); undo(); }
}

function fling(op) {
  const card = root?.querySelector('.tcard');
  if (!card || matchMedia('(prefers-reduced-motion: reduce)').matches) return choose(op);
  card.style.transition = 'transform .22s ease, opacity .22s ease';
  card.style.transform = `translateX(${op === 'burn' ? -120 : 120}%) rotate(${op === 'burn' ? -14 : 14}deg)`;
  card.style.opacity = '0';
  setTimeout(() => choose(op), 180);
}

function attachSwipe(card) {
  let x0 = null, dx = 0;
  card.addEventListener('pointerdown', e => { if (e.target.closest('a, button')) return; x0 = e.clientX; dx = 0; card.setPointerCapture(e.pointerId); card.style.transition = 'none'; });
  card.addEventListener('pointermove', e => {
    if (x0 === null) return;
    dx = e.clientX - x0;
    card.style.transform = `translateX(${dx}px) rotate(${dx / 22}deg)`;
    card.classList.toggle('to-burn', dx < -60); card.classList.toggle('to-keep', dx > 60);
  });
  const end = () => {
    if (x0 === null) return; x0 = null;
    if (dx < -110) fling('burn'); else if (dx > 110) fling('keep');
    else { card.style.transition = 'transform .2s ease'; card.style.transform = ''; card.classList.remove('to-burn', 'to-keep'); }
  };
  card.addEventListener('pointerup', end); card.addEventListener('pointercancel', end);
}
