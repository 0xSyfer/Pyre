// Client data engine — local-first. Columnar typed arrays from IndexedDB, single-pass filters
// with facet counts, decisions/labels persisted locally, the burn queue kept in priority order.
// Hot paths stay O(n) and allocation-free: sort orders are bucket sorts built on demand,
// and counts are memoized per data version, so live updates during a burn cost ~nothing.

import { kv, results as R, bus } from '../shared/idb.js';
import { CATS, TARGETS } from '../shared/lexicon.js';
import { heat as ruleHeat, tierOf, DEFAULT_THRESHOLDS, TIER_BURN, TIER_REVIEW, TIER_KEEP } from '../shared/score.js';
import { predict, blend, explain as brainExplain, sparse } from '../shared/brain.js';

export { CATS, TARGETS, TIER_BURN, TIER_REVIEW, TIER_KEEP };
export const TIER_KEYS = ['burn', 'review', 'keep'];
export const TIER_LABEL = ['Burn', 'Review', 'Keep'];
export const STATUS = ['none', 'queued', 'kept', 'deleted', 'gone', 'notmine', 'failed'];
export const STATUS_LABEL = { none: 'Undecided', queued: 'Queued', kept: 'Kept', deleted: 'Deleted', gone: 'Already gone', notmine: 'Not yours', failed: 'Failed' };
export const S = Object.fromEntries(STATUS.map((s, i) => [s, i]));
const R_CODE = { deleted: 3, gone: 4, notmine: 5, failed: 6 };
const FINAL = new Uint8Array([0, 0, 0, 1, 1, 1, 0]);
export const isFinal = c => !!FINAL[c];

export const D = {
  ready: false, n: 0, id: null, report: null, handles: [], ids: [], text: [], lower: null,
  ts: null, to: null, tgt: null, likes: null, rts: null, cat: null, wc: null, b60: null, b5: null, tpl: null, toN: null, flags: null,
  heat: null, pn: null, score: null, prot: null, tier: null, status: null,
  F: null, names: null, w: null, brainStats: null,
  decisions: new Map(), labels: new Map(), results: new Map(), idIndex: new Map(),
  thresholds: { ...DEFAULT_THRESHOLDS }, version: 0,
};

export async function hasDataset() { return !!(await kv.get('meta')); }

export async function loadAll() {
  const ds = await kv.get('dataset');
  if (!ds) return false;
  const c = ds.cols, n = ds.n;
  Object.assign(D, {
    n, id: ds.id, report: ds.report, handles: ds.handles, archiveDate: ds.archiveDate, generatedAt: ds.generatedAt,
    ids: c.id, text: c.text, lower: null, ts: c.ts, to: c.to, tgt: c.tgt, likes: c.likes, rts: c.rts, cat: c.cat, wc: c.wc,
    b60: c.b60, b5: c.b5, tpl: c.tpl, toN: c.toN, flags: c.flags, heat: c.heat, prot: c.prot, pn: c.pn, score: c.score,
    tier: new Uint8Array(n), status: new Uint8Array(n), F: ds.F, names: ds.names, w: ds.brain.w, brainStats: ds.brain.stats,
  });
  D.ds_w0 = ds.brain.w; D.vocab = new Set(ds.brain.vocab || []);
  resetOrders(true);
  D.idIndex = new Map(); for (let i = 0; i < n; i++) D.idIndex.set(D.ids[i], i);
  const [decisions, labels, brain, settings, res] = await Promise.all([kv.get('decisions'), kv.get('labels'), kv.get('brain'), kv.get('settings'), R.all()]);
  D.decisions = decisions instanceof Map ? decisions : new Map();
  D.labels = labels instanceof Map ? labels : new Map();
  D.results = res;
  if (settings?.thresholds) D.thresholds = settings.thresholds;
  if (brain?.dsId === D.id && brain.w) applyBrain(brain.w, null, brain.stats);
  else applyThresholds(D.thresholds);
  recomputeStatus();
  D.ready = true;
  // lowercase index for text search, built while the browser is idle: the first search is instant
  const idle = globalThis.requestIdleCallback || (f => setTimeout(f, 300));
  idle(() => { if (!D.lower && D.text) D.lower = D.text.map(t => t.toLowerCase()); });
  return true;
}

// ───────────────────────── sort orders (built lazily, O(n)) ─────────────────────────
const orderCache = {};
function resetOrders(all) {
  delete orderCache.heat; delete orderCache.doubt;
  if (all) { delete orderCache.recent; delete orderCache.old; delete orderCache.likes; }
}
/** Stable bucket sort of row indices by a small integer key in [0, K). */
function bucketOrder(n, K, keyOf) {
  const cnt = new Uint32Array(K + 1);
  for (let i = 0; i < n; i++) cnt[keyOf(i) + 1]++;
  for (let k = 0; k < K; k++) cnt[k + 1] += cnt[k];
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) out[cnt[keyOf(i)]++] = i;
  return out;
}
export function orderOf(name) {
  if (orderCache[name]) return orderCache[name];
  const n = D.n, sc = D.score;
  let o;
  if (name === 'recent') o = Uint32Array.from({ length: n }, (_, i) => i);
  else if (name === 'old') o = Uint32Array.from({ length: n }, (_, i) => n - 1 - i);
  else if (name === 'likes') o = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => D.likes[b] - D.likes[a] || a - b);
  else if (name === 'doubt') o = bucketOrder(n, 56, i => Math.abs(sc[i] - 55));
  else { name = 'heat'; o = bucketOrder(n, 101, i => 100 - sc[i]); }
  return (orderCache[name] = o);
}

/** New Brain weights (after triage retraining): rescore everything. */
export function applyBrain(w, pn, stats) {
  D.w = w;
  if (stats) D.brainStats = stats;
  if (pn) D.pn = pn; else predict(D.F, w, D.n, D.pn);
  const reliable = D.brainStats?.reliable !== false;
  for (let i = 0; i < D.n; i++) D.score[i] = blend(D.heat[i], D.pn[i], reliable);
  resetOrders(false);
  applyThresholds(D.thresholds);
}

export function applyThresholds(th) {
  D.thresholds = { ...th };
  for (let i = 0; i < D.n; i++) D.tier[i] = tierOf(D.score[i], D.prot[i], th);
  D.version++;
}
export async function saveThresholds(th) { applyThresholds(th); await kv.update('settings', s => ({ ...(s || {}), thresholds: th })); await saveGuard(); }

export function recomputeStatus() {
  const st = D.status; st.fill(0);
  for (const [id, code] of D.decisions) { const i = D.idIndex.get(id); if (i !== undefined) st[i] = code; }
  for (const [id, rec] of D.results) { const i = D.idIndex.get(id); const c = R_CODE[rec.r]; if (i !== undefined && c) st[i] = c; }
  D.version++;
}

/** A Torch result arrived (from the extension). */
export function applyResult(id, r) {
  D.results.set(id, { r });
  const i = D.idIndex.get(id), c = R_CODE[r];
  if (i !== undefined && c) D.status[i] = c;
  D.version++;
}

export const row = i => ({ cat: D.cat[i], likes: D.likes[i], rts: D.rts[i], tgt: D.tgt[i], b60: D.b60[i], b5: D.b5[i], tpl: D.tpl[i], toN: D.toN[i], flags: D.flags[i] });
export const explainRules = i => ruleHeat(row(i));
export const explainBrain = i => brainExplain(D.F, D.w, i, D.names, 6);
export const handle = i => (D.to[i] >= 0 ? D.handles[D.to[i]] : '');
/** "Sure" burns: model and rules agree — what Autopilot burns without asking. */
export const isSure = i => D.tier[i] === TIER_BURN && D.heat[i] >= 55 && D.pn[i] >= 0.6;

// ───────────────────────── decisions & queue ─────────────────────────
let saveT = null, queueT = null;
function persistSoon() {
  clearTimeout(saveT);
  saveT = setTimeout(async () => {
    await kv.set('decisions', D.decisions);
    await kv.set('labels', D.labels);
  }, 300);
  clearTimeout(queueT);
  queueT = setTimeout(rebuildQueue, 500);
}

export function decide(idx, op, { learn = false } = {}) {
  const changed = [];
  const code = op === 'burn' ? 1 : op === 'keep' ? 2 : 0;
  for (const i of idx) {
    const cur = D.status[i];
    if (FINAL[cur] || cur === code) continue;
    const id = D.ids[i];
    changed.push([i, cur]);
    if (code) D.decisions.set(id, code); else D.decisions.delete(id);
    D.status[i] = code;
    if (learn && code) D.labels.set(id, code === 1 ? 1 : 0);
    if (learn && !code) D.labels.delete(id);
  }
  if (changed.length) { D.version++; persistSoon(); }
  return changed;
}
/** Restore previous statuses (undo). */
export function restore(changed) {
  for (const [i, prev] of changed) {
    const id = D.ids[i];
    if (prev === 1 || prev === 2) D.decisions.set(id, prev); else D.decisions.delete(id);
    D.status[i] = prev;
  }
  D.version++; persistSoon();
}

/** Import an arbitrary list of ids (e.g. a legacy filler_reply_ids.txt) into the burn queue. */
export function queueIds(ids) {
  let added = 0, inArchive = 0;
  for (const id of ids) {
    const i = D.idIndex.get(id);
    if (i !== undefined) { inArchive++; if (FINAL[D.status[i]] || D.status[i] === 1) continue; D.status[i] = 1; }
    else if (D.results.has(id)) continue;
    if (D.decisions.get(id) !== 1) { D.decisions.set(id, 1); added++; }
  }
  D.version++; persistSoon();
  return { added, inArchive };
}

export async function rebuildQueue() {
  const q = [];
  for (const i of orderOf('heat')) if (D.status[i] === 1) q.push(D.ids[i]);
  for (const [id, code] of D.decisions) if (code === 1 && !D.idIndex.has(id) && !D.results.has(id)) q.push(id);
  await kv.set('queue', q);
  bus.postMessage({ type: 'queue', n: q.length });
  return q.length;
}

export function clearQueued() {
  let n = 0;
  for (const [id, code] of [...D.decisions]) if (code === 1) { D.decisions.delete(id); n++; }
  recomputeStatus(); persistSoon();
  return n;
}
export async function retryFailed() {
  const ids = [...D.results].filter(([, r]) => r.r === 'failed').map(([id]) => id);
  await R.delMany(ids);
  for (const id of ids) { D.results.delete(id); D.decisions.set(id, 1); }
  recomputeStatus(); persistSoon();
  return ids.length;
}

// ───────────────────────── queries ─────────────────────────
export const STATUS_GROUPS = {
  active: c => !FINAL[c], todo: c => c === 0, queued: c => c === 1, kept: c => c === 2, done: c => !!FINAL[c], failed: c => c === 6, all: () => true,
};
export const LIKES_GROUPS = { all: () => true, '0': l => l === 0, '1-2': l => l >= 1 && l <= 2, '3+': l => l >= 3, '10+': l => l >= 10 };
export const SIGNALS = [
  { key: 'sure', label: '🤖 Sure (Autopilot)', test: i => isSure(i) },
  { key: 'template', label: 'Template 100×+', test: i => D.tpl[i] >= 100 },
  { key: 'burst', label: 'Burst 120+/h', test: i => D.b60[i] >= 120 },
  { key: 'cadence', label: 'Machine cadence', test: i => D.b5[i] >= 25 },
  { key: 'farming', label: 'Farming 100+', test: i => D.toN[i] >= 100 },
  { key: 'spam', label: 'Link / CA / mentions', test: i => (D.flags[i] & (2 | 4 | 8 | 64)) !== 0 },
  { key: 'question', label: 'Question', test: i => (D.flags[i] & 16) !== 0 },
  { key: 'protected', label: '🛡 Protected', test: i => D.prot[i] === 1 },
];
const SIG = Object.fromEntries(SIGNALS.map(s => [s.key, s.test]));

export function defaultQuery() {
  return { q: '', tiers: new Set(), cats: new Set(), tgts: new Set(), signals: new Set(), status: 'active', likes: 'all', since: 0, heatMin: 0, heatMax: 100, sort: 'heat' };
}

export function runQuery(q) {
  const n = D.n, order = orderOf(q.sort);
  let needle = q.q.trim().toLowerCase(), hNeedle = null;
  if (needle.startsWith('@')) { hNeedle = needle.slice(1); needle = ''; }
  if (needle && !D.lower) D.lower = D.text.map(t => t.toLowerCase());
  let handleOk = null;
  if (hNeedle) { handleOk = new Uint8Array(D.handles.length); D.handles.forEach((h, k) => { if (h.toLowerCase().includes(hNeedle)) handleOk[k] = 1; }); }
  const stOk = STATUS_GROUPS[q.status] || STATUS_GROUPS.all, lkOk = LIKES_GROUPS[q.likes] || LIKES_GROUPS.all;
  const sigs = [...(q.signals || [])].map(k => SIG[k]).filter(Boolean);
  const tiers = q.tiers.size ? q.tiers : null, cats = q.cats.size ? q.cats : null, tgts = q.tgts.size ? q.tgts : null;
  const catCount = new Uint32Array(CATS.length), tierCount = new Uint32Array(3), tgtCount = new Uint32Array(TARGETS.length);
  const out = new Uint32Array(n); let m = 0, likesSum = 0, scoreSum = 0;
  const { ts, score, likes, cat, tier, tgt, status, to } = D;
  for (let k = 0; k < n; k++) {
    const i = order[k];
    if (q.since && ts[i] < q.since) continue;
    if (score[i] < q.heatMin || score[i] > q.heatMax) continue;
    if (!stOk(status[i]) || !lkOk(likes[i])) continue;
    if (needle && !D.lower[i].includes(needle)) continue;
    if (handleOk && (to[i] < 0 || !handleOk[to[i]])) continue;
    if (sigs.length && !sigs.every(f => f(i))) continue;
    const c = cat[i], t = tier[i], g = tgt[i];
    const okC = !cats || cats.has(c), okT = !tiers || tiers.has(t), okG = !tgts || tgts.has(g);
    if (okT && okG) catCount[c]++;
    if (okC && okG) tierCount[t]++;
    if (okC && okT) tgtCount[g]++;
    if (okC && okT && okG) { out[m++] = i; likesSum += likes[i]; scoreSum += score[i]; }
  }
  return { idx: out.subarray(0, m), n: m, catCount, tierCount, tgtCount, likesSum, avgScore: m ? scoreSum / m : 0, version: D.version };
}

let countsMemo = null;
export function counts() {
  if (countsMemo && countsMemo.v === D.version) return countsMemo.c;
  const st = new Uint32Array(7), tiers = [0, 0, 0];
  let sure = 0, sureTodo = 0, reviewTodo = 0;
  for (let i = 0; i < D.n; i++) {
    st[D.status[i]]++; tiers[D.tier[i]]++;
    const s = isSure(i);
    if (s) { sure++; if (D.status[i] === 0) sureTodo++; }
    else if (D.tier[i] !== TIER_KEEP && D.status[i] === 0) reviewTodo++;
  }
  let extraQueued = 0;
  for (const [id, code] of D.decisions) if (code === 1 && !D.idIndex.has(id)) extraQueued++;
  const c = { ...Object.fromEntries(STATUS.map((s, k) => [s, st[k]])), queued: st[1] + extraQueued, tiers, sure, sureTodo, reviewTodo };
  countsMemo = { v: D.version, c };
  return c;
}

/** Reply Quality Index: 100 − mean noise score, over the replies still online. */
const qiMemo = {};
export function qualityIndex({ afterBurn = false } = {}) {
  const key = afterBurn ? 'a' : 'n';
  if (qiMemo[key]?.v === D.version) return qiMemo[key].q;
  let s = 0, n = 0;
  for (let i = 0; i < D.n; i++) {
    const st = D.status[i];
    if (FINAL[st] && st !== 5) continue;                       // gone from the profile
    if (afterBurn && (st === 1 || (st === 0 && D.tier[i] === TIER_BURN))) continue;
    s += D.score[i]; n++;
  }
  const q = n ? Math.round(100 - s / n) : 100;
  qiMemo[key] = { v: D.version, q };
  return q;
}

export const sureCandidates = () => { const o = []; for (let i = 0; i < D.n; i++) if (D.status[i] === 0 && isSure(i)) o.push(i); return o; };
export const burnCandidates = () => { const o = []; for (let i = 0; i < D.n; i++) if (D.status[i] === 0 && D.tier[i] === TIER_BURN) o.push(i); return o; };
/** Most informative replies to ask about next: closest to the decision boundary, undecided. */
export function triageNext(k = 1, skip = new Set()) {
  const o = [];
  for (const i of orderOf('doubt')) {
    if (D.status[i] !== 0 || D.prot[i] || skip.has(i) || isSure(i) || D.score[i] < 30) continue;
    o.push(i); if (o.length >= k) break;
  }
  return o;
}

/** Publish the current model to the in-page Guard (extension). */
export function saveGuard() {
  return kv.set('guard', { at: Date.now(), w: sparse(D.w), vocab: [...(D.vocab || [])], thresholds: D.thresholds });
}
