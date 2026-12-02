// Pyre Brain — a personal model that learns, from YOUR archive, what a worthless reply looks like.
//
// • Features: hashed words + bigrams of the reply, its type, cadence, template reuse, farming,
//   target relationship, flags. No likes in the inputs: engagement is what it learns to predict.
// • Weak supervision from the archive: replies that earned likes/reposts = value, templated
//   zero-like noise = burn. Your own keep/burn choices are strong labels and weigh 8× more.
// • Logistic regression with AdaGrad on 2^18 hashed dims: trains in ~100 ms, scores 300k replies
//   in ~50 ms, so it retrains live while you triage.

import { CATS } from './lexicon.js';

export const DIM = 1 << 18;
const MASK = DIM - 1;

export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0) & MASK;
}

const bucket = (v, edges) => { let k = 0; while (k < edges.length && v > edges[k]) k++; return k; };
const FLAG_NAMES = ['media', 'url', 'hashtags', 'mentions', 'question', 'cashtag', 'ca'];

/** Feature names for one reply (strings, before hashing). */
export function featureNames(r, toks, vocab) {
  const f = ['bias', 'c=' + CATS[r.cat].key, 'g=' + r.tgt,
    'b=' + bucket(r.b60, [20, 60, 120, 200]), 'k=' + bucket(r.b5, [5, 12, 25]),
    'p=' + bucket(r.tpl, [1, 19, 99, 999]), 'n=' + bucket(r.toN, [5, 30, 100]),
    'w=' + bucket(r.wc, [0, 1, 2, 3, 6, 12])];
  for (let b = 0; b < FLAG_NAMES.length; b++) if (r.flags & (1 << b)) f.push('f=' + FLAG_NAMES[b]);
  // only real vocabulary: words used toward many different accounts (names and handles are not)
  const kept = vocab ? toks.filter(t => vocab.has(t)) : toks;
  const seen = new Set();
  for (let i = 0; i < kept.length && seen.size < 24; i++) {
    const t = kept[i].length > 24 ? kept[i].slice(0, 24) : kept[i];
    if (!seen.has(t)) { seen.add(t); f.push('u=' + t); }
  }
  for (let i = 0; i + 1 < kept.length && i < 12; i++) f.push('v=' + kept[i] + '_' + kept[i + 1]);
  if (vocab && kept.length < toks.length) f.push('x=' + Math.min(3, toks.length - kept.length)); // how many name-like words
  return f;
}

/** Vocabulary = tokens seen in ≥ minDf replies addressed to ≥ minTargets distinct accounts. */
export function buildVocab(rows, { minDf = 25, minTargets = 12 } = {}) {
  const st = new Map();
  for (const r of rows) {
    const uniq = new Set(r.toks);
    for (const t of uniq) {
      let o = st.get(t);
      if (!o) { o = { df: 0, tg: new Set() }; st.set(t, o); }
      o.df++;
      if (o.tg.size < minTargets && r.to) o.tg.add(r.to);
    }
  }
  const v = new Set();
  for (const [t, o] of st) if (o.df >= minDf && o.tg.size >= minTargets) v.add(t);
  return v;
}

/** Build the CSR feature matrix. names: optional Map hash→readable name (for explanations). */
export class FeatureBuilder {
  constructor(n) { this.off = new Uint32Array(n + 1); this.buf = []; this.names = new Map(); this.k = 0; }
  add(i, fnames) {
    const uniq = new Set();
    for (const s of fnames) { const h = hash(s); if (!uniq.has(h)) { uniq.add(h); this.buf.push(h); if (!this.names.has(h)) this.names.set(h, s); } }
    this.off[i + 1] = this.buf.length;
  }
  done() { return { off: this.off, idx: Uint32Array.from(this.buf), names: this.names }; }
}

function rng(seed) { let s = seed >>> 0 || 1; return () => ((s = Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) ^ Math.imul(s ^ (s >>> 7), 0x297a2d39) ^ (s >>> 13)) >>> 0) / 4294967296; }

/**
 * Weak labels from the archive + optional user labels.
 * cols: { likes, rts, tgt, heat } (typed arrays). userLabels: Map rowIndex → 0 (keep) | 1 (burn).
 */
// formula categories (gm, gn, small talk, hype, ack, emoji): likes on these are courtesy, not proof of value
const FORMULA = new Set(['gm', 'gn', 'smalltalk', 'hype', 'ack', 'emoji'].map(k => CATS.findIndex(c => c.key === k)));

export function makeExamples(cols, n, userLabels = new Map(), { maxNoise = 40000, seed = 7 } = {}) {
  const pos = [], neg = [];
  for (let i = 0; i < n; i++) {
    if (userLabels.has(i)) continue;
    if (cols.tgt[i] === 4) { pos.push(i); continue; }               // own threads = value
    const earned = cols.likes[i] >= 10 || ((cols.likes[i] >= 3 || cols.rts[i] >= 1) && !FORMULA.has(cols.cat[i]));
    if (earned) pos.push(i);
    else if (cols.likes[i] === 0 && cols.heat[i] >= 70) neg.push(i);
  }
  // quieter accounts have little obvious spam: fall back to their noisiest zero-like replies
  if (neg.length < 200) {
    const cand = [];
    for (let i = 0; i < n; i++) if (!userLabels.has(i) && cols.likes[i] === 0 && cols.tgt[i] !== 4 && cols.heat[i] >= 45) cand.push(i);
    cand.sort((a, b) => cols.heat[b] - cols.heat[a]);
    const have = new Set(neg);
    for (const i of cand.slice(0, Math.max(200, Math.floor(n * 0.15)))) if (!have.has(i)) neg.push(i);
  }
  const r = rng(seed);
  for (let k = neg.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [neg[k], neg[j]] = [neg[j], neg[k]]; }
  if (neg.length > maxNoise) neg.length = maxNoise;
  const wPos = pos.length ? Math.min(20, neg.length / pos.length) : 1;
  const ex = [];
  for (const i of pos) ex.push([i, 0, wPos]);
  for (const i of neg) ex.push([i, 1, 1]);
  const uw = Math.max(8, wPos);
  for (const [i, y] of userLabels) ex.push([i, y, uw]);
  // too little signal to trust a learned model → Pyre leans on its rules
  const reliable = (pos.length >= 30 && neg.length >= 100) || userLabels.size >= 40;
  return { ex, nPos: pos.length, nNeg: neg.length, nUser: userLabels.size, reliable };
}

/** AdaGrad logistic regression. Returns Float32Array weights. */
export function train(F, ex, { epochs = 4, lr = 0.25, l2 = 1e-6, seed = 11, init } = {}) {
  const w = init ? Float32Array.from(init) : new Float32Array(DIM);
  const G = new Float32Array(DIM).fill(1e-2);
  const order = ex.map((_, k) => k);
  const r = rng(seed);
  for (let e = 0; e < epochs; e++) {
    for (let k = order.length - 1; k > 0; k--) { const j = Math.floor(r() * (k + 1)); [order[k], order[j]] = [order[j], order[k]]; }
    for (const k of order) {
      const [i, y, wt] = ex[k];
      const a = F.off[i], b = F.off[i + 1];
      let z = 0;
      for (let q = a; q < b; q++) z += w[F.idx[q]];
      const p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
      const g = (p - y) * wt;
      for (let q = a; q < b; q++) {
        const j = F.idx[q];
        const gj = g + l2 * w[j];
        G[j] += gj * gj;
        w[j] -= (lr * gj) / Math.sqrt(G[j]);
      }
    }
  }
  return w;
}

/** p(noise) for every row → Float32Array. */
export function predict(F, w, n, out = new Float32Array(n)) {
  for (let i = 0; i < n; i++) {
    let z = 0;
    for (let q = F.off[i], b = F.off[i + 1]; q < b; q++) z += w[F.idx[q]];
    out[i] = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
  }
  return out;
}

/** Final 0–100 score: rule-based Heat (what we know about X) blended with the personal model. */
export function blend(heat, pn, reliable = true) { return reliable ? Math.round(100 * (0.4 * (heat / 100) + 0.6 * pn)) : heat; }

/** The strongest reasons the model sees in one reply. */
export function explain(F, w, i, names, k = 6) {
  const out = [];
  for (let q = F.off[i], b = F.off[i + 1]; q < b; q++) {
    const j = F.idx[q], name = names.get ? names.get(j) : names[j];
    if (!name || name === 'bias') continue;
    out.push({ name: humanize(name), v: w[j] });
  }
  return out.sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, k);
}

function humanize(s) {
  const [k, v] = [s.slice(0, 2), s.slice(2)];
  const L = {
    'u=': () => `word “${v}”`, 'v=': () => `phrase “${v.replace('_', ' ')}”`,
    'c=': () => `type ${CATS.find(c => c.key === v)?.short || v}`,
    'g=': () => ['target out of network', 'target follower', 'target following', 'target mutual', 'own thread'][+v],
    'b=': () => ['calm cadence', 'cadence 21–60/h', 'cadence 61–120/h', 'burst 121–200/h', 'burst 200+/h'][+v],
    'k=': () => ['', '5–12 in 5 min', '12–25 in 5 min', '25+ in 5 min'][+v] || '5-min cadence',
    'p=': () => ['unique text', 'reused 2–19×', 'template 20–99×', 'template 100–999×', 'template 1,000×+'][+v],
    'n=': () => ['few replies to this account', '6–30 replies to this account', '31–100 replies to this account', 'farming 100+'][+v],
    'w=': () => ['empty', '1 word', '2 words', '3 words', '4–6 words', '7–12 words', '13+ words'][+v],
    'x=': () => 'name / handle inserted',
    'f=': () => ({ media: 'media', url: 'external link', hashtags: 'hashtags', mentions: 'mentions', question: 'question', cashtag: '$ticker', ca: 'contract address' }[v] || v),
  }[k];
  return L ? L() : s;
}

/** Sparse export of trained weights (for the in-page Guard). */
export function sparse(w, eps = 1e-3) {
  const i = [], v = [];
  for (let j = 0; j < w.length; j++) if (Math.abs(w[j]) > eps) { i.push(j); v.push(+w[j].toFixed(4)); }
  return { i, v };
}
export function fromSparse(s) { const w = new Float32Array(DIM); s.i.forEach((j, k) => { w[j] = s.v[k]; }); return w; }

/** Score one draft (Coach / Guard). */
export function scoreOne(w, fnames) {
  let z = 0; const seen = new Set();
  for (const s of fnames) { const h = hash(s); if (!seen.has(h)) { seen.add(h); z += w[h]; } }
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, z))));
}
