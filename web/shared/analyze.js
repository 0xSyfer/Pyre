// Pyre analyzer — X archive → scored, columnar reply dataset + diagnostic report + trained Brain.
// Pure & async: runs in a browser Web Worker (drag & drop) and in Node (CLI / tests).

import { CATS, CAT_INDEX, replyBody, categorize } from './lexicon.js';
import {
  heat, isProtected, tierOf, DEFAULT_THRESHOLDS,
  T_OON, T_FOLLOWER, T_FOLLOWING, T_MUTUAL, T_SELF,
  F_MEDIA, F_URL, F_HASHTAGS, F_MENTIONS, F_QUESTION, F_CASHTAG, F_CA, TIER_BURN, TIER_REVIEW,
} from './score.js';
import { FeatureBuilder, featureNames, buildVocab, makeExamples, train, predict, blend, DIM } from './brain.js';

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
function parseDate(s) {
  const m = /^\w+ (\w+) (\d+) (\d+):(\d+):(\d+) \+0000 (\d+)$/.exec(s);
  if (!m) return Math.floor(Date.parse(s) / 1000);
  return Math.floor(Date.UTC(+m[6], MONTHS[m[1]], +m[2], +m[3], +m[4], +m[5]) / 1000);
}
const isExternal = u => u && !/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i.test(u.expanded_url || '');
export const parseYTD = s => { const i = s ? s.indexOf('[') : -1; return i < 0 ? [] : JSON.parse(s.slice(i)); };
export const isTweetFile = n => /(^|\/)tweets(-part\d+)?\.js$/.test(n);

function fnv(s) { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(36); }

/**
 * source: { names: string[], text(name, onBytes?) → Promise<string|null> }
 * onStep(label, fraction 0..1)
 */
export async function analyze(source, { onStep = () => {} } = {}) {
  const t0 = Date.now();
  const find = base => source.names.find(n => n === 'data/' + base || n.endsWith('/' + base) || n === base);
  const read = async (base, step, frac) => { const n = find(base); if (!n) return []; onStep(step, frac); return parseYTD(await source.text(n)); };

  const acc = (await read('account.js', 'Reading account', 0.01))[0]?.account || {};
  if (!acc.accountId) throw new Error('account.js not found: is this really an X archive?');
  const me = acc.accountId;
  const followers = new Set((await read('follower.js', 'Reading followers', 0.02)).map(x => x.follower.accountId));
  const following = new Set((await read('following.js', 'Reading following', 0.03)).map(x => x.following.accountId));
  let mutuals = 0; for (const id of following) if (followers.has(id)) mutuals++;

  const tweetNames = source.names.filter(isTweetFile).sort((a, b) => (/tweets\.js$/.test(a) ? -1 : /tweets\.js$/.test(b) ? 1 : a.localeCompare(b, 'en', { numeric: true })));
  if (!tweetNames.length) throw new Error('No tweets.js file found in the archive.');

  // ── stream every tweets part, keep only compact reply rows
  const seen = new Set(), rows = [], toksOf = [];
  let retweets = 0, originals = 0, totalTweets = 0;
  const origLikes = [];
  const ingest = t => {
    if (!t || seen.has(t.id_str)) return;
    seen.add(t.id_str); totalTweets++;
    const text = t.full_text || '';
    if (text.startsWith('RT @')) { retweets++; return; }
    if (!t.in_reply_to_status_id_str) { originals++; origLikes.push(+t.favorite_count || 0); return; }
    const ent = t.entities || {};
    const uid = t.in_reply_to_user_id_str;
    const tgt = uid === me ? T_SELF : followers.has(uid) && following.has(uid) ? T_MUTUAL : following.has(uid) ? T_FOLLOWING : followers.has(uid) ? T_FOLLOWER : T_OON;
    const body = replyBody(text);
    const media = !!(t.extended_entities?.media?.length || ent.media?.length);
    const extUrls = (ent.urls || []).filter(isExternal).length;
    const { cat, lex } = categorize(body, { self: tgt === T_SELF, media, extUrls });
    let flags = 0;
    if (media) flags |= F_MEDIA; if (extUrls) flags |= F_URL; if ((ent.hashtags || []).length >= 2) flags |= F_HASHTAGS;
    if ((ent.user_mentions || []).length >= 3) flags |= F_MENTIONS; if (lex.question) flags |= F_QUESTION;
    if (lex.cashtags) flags |= F_CASHTAG; if (lex.ca) flags |= F_CA;
    rows.push({ id: t.id_str, ts: parseDate(t.created_at), body, to: t.in_reply_to_screen_name || '', tgt, likes: +t.favorite_count || 0, rts: +t.retweet_count || 0, cat: CAT_INDEX[cat], wc: lex.wc, skel: `${cat}|${lex.skeleton}`, flags, b60: 0, b5: 0, tpl: 0, toN: 0, toks: lex.toks });
  };
  for (let k = 0; k < tweetNames.length; k++) {
    const name = tweetNames[k];
    const label = `Reading ${name.split('/').pop()} (${k + 1}/${tweetNames.length})`;
    onStep(label, 0.05 + 0.6 * (k / tweetNames.length));
    const txt = await source.text(name, (r, tot) => onStep(label, 0.05 + 0.6 * ((k + r / tot * 0.7) / tweetNames.length)));
    onStep(label + ' · parsing', 0.05 + 0.6 * ((k + 0.8) / tweetNames.length));
    for (const x of parseYTD(txt)) ingest(x.tweet);
  }
  const community = await read('community-tweet.js', 'Reading community posts', 0.66);
  for (const x of community) ingest(x.tweet);
  const deletedInArchive = (await read('deleted-tweets.js', 'Reading deleted tweets', 0.67)).length;
  const N = rows.length;
  if (!N) throw new Error('No replies in this archive: nothing to clean 🎉');

  // ── cadence (two pointers over time)
  onStep('Measuring cadence', 0.7);
  const byTime = rows.slice().sort((a, b) => a.ts - b.ts);
  const win = (w, key) => { let lo = 0, hi = 0; for (let i = 0; i < N; i++) { const t = byTime[i].ts; while (byTime[lo].ts < t - w) lo++; while (hi < N && byTime[hi].ts <= t + w) hi++; byTime[i][key] = hi - lo; } };
  win(1800, 'b60'); win(150, 'b5');

  // ── templates & farming
  const skelCount = new Map(), toCount = new Map(), skelExample = new Map();
  for (const r of rows) {
    skelCount.set(r.skel, (skelCount.get(r.skel) || 0) + 1);
    if (!skelExample.has(r.skel)) skelExample.set(r.skel, r.body);
    if (r.to) { const k = r.to.toLowerCase(); toCount.set(k, (toCount.get(k) || 0) + 1); }
  }
  for (const r of rows) {
    r.tpl = /[a-z0-9]/.test(r.skel.slice(r.skel.indexOf('|') + 1)) ? skelCount.get(r.skel) : 1;
    r.toN = r.to ? toCount.get(r.to.toLowerCase()) : 0;
    r.heat = heat(r).score;
    r.prot = isProtected(r);
  }
  rows.sort((a, b) => b.ts - a.ts || (a.id < b.id ? 1 : -1));

  // ── columns
  onStep('Building the dataset', 0.74);
  const handles = [], handleIdx = new Map();
  const C = {
    id: new Array(N), text: new Array(N), ts: new Uint32Array(N), to: new Int32Array(N), tgt: new Uint8Array(N), likes: new Uint32Array(N), rts: new Uint32Array(N),
    cat: new Uint8Array(N), wc: new Uint16Array(N), b60: new Uint16Array(N), b5: new Uint16Array(N), tpl: new Uint32Array(N), toN: new Uint32Array(N),
    flags: new Uint8Array(N), heat: new Uint8Array(N), prot: new Uint8Array(N), pn: new Float32Array(N), score: new Uint8Array(N),
  };
  const vocab = buildVocab(rows);
  const FB = new FeatureBuilder(N);
  for (let i = 0; i < N; i++) {
    const r = rows[i];
    let h = -1;
    if (r.to) { h = handleIdx.get(r.to); if (h === undefined) { h = handles.length; handles.push(r.to); handleIdx.set(r.to, h); } }
    C.id[i] = r.id; C.text[i] = r.body; C.ts[i] = r.ts; C.to[i] = h; C.tgt[i] = r.tgt; C.likes[i] = Math.min(r.likes, 4e9); C.rts[i] = r.rts;
    C.cat[i] = r.cat; C.wc[i] = Math.min(r.wc, 65535); C.b60[i] = Math.min(r.b60, 65535); C.b5[i] = Math.min(r.b5, 65535); C.tpl[i] = r.tpl; C.toN[i] = r.toN;
    C.flags[i] = r.flags; C.heat[i] = r.heat; C.prot[i] = r.prot ? 1 : 0;
    FB.add(i, featureNames(r, r.toks, vocab));
    r.toks = null;
  }
  const F = FB.done();
  // keep readable names only for non-bigram features (explanations), bounded
  const names = new Map();
  for (const [hsh, s] of F.names) if (!s.startsWith('v=')) names.set(hsh, s);

  // ── train the personal model
  onStep('Training Pyre Brain on your replies', 0.8);
  const exs = makeExamples(C, N);
  const w = train(F, exs.ex);
  onStep('Scoring replies', 0.9);
  predict(F, w, N, C.pn);
  for (let i = 0; i < N; i++) C.score[i] = blend(C.heat[i], C.pn[i], exs.reliable);

  const account = { id: me, handle: acc.username, name: acc.accountDisplayName, createdAt: acc.createdAt, followers: followers.size, following: following.size, mutuals };
  const report = buildReport({ rows, byTime, C, skelCount, skelExample, toCount, account, origLikes, w, names,
    totals: { tweets: totalTweets, replies: N, originals, retweets, deletedInArchive, community: community.length }, brain: exs });

  onStep('Ready', 1);
  return {
    v: 2, id: fnv(C.id[0] + ':' + C.id[N - 1] + ':' + N), generatedAt: new Date().toISOString(),
    archiveDate: new Date(C.ts[0] * 1000).toISOString(), n: N, handles, cols: C, F: { off: F.off, idx: F.idx }, names,
    brain: { w, dim: DIM, vocab: [...vocab], stats: { nPos: exs.nPos, nNeg: exs.nNeg, nUser: 0, reliable: exs.reliable, trainedAt: Date.now() } },
    report, ms: Date.now() - t0,
  };
}

// ───────────────────────────────── report ─────────────────────────────────
const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const pct = (a, p) => { if (!a.length) return 0; const s = Float64Array.from(a).sort(); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const anon = s => s.replace(/@\w+/g, '@…').slice(0, 140);

function bucketStats(rows, keyFn, buckets) {
  const acc = buckets.map(b => ({ ...b, n: 0, likes: 0, zero: 0 }));
  for (const r of rows) { const b = acc.find(x => x.test(keyFn(r))); if (!b) continue; b.n++; b.likes += r.likes; if (r.likes === 0) b.zero++; }
  return acc.map(({ test, likes, zero, ...b }) => ({ ...b, avgLikes: b.n ? likes / b.n : 0, zeroPct: b.n ? zero / b.n : 0 }));
}
function sample(arr, k, seed = 7) {
  if (arr.length <= k) return arr.slice();
  let s = seed; const out = [], picked = new Set();
  while (out.length < k) { s = (s * 16807) % 2147483647; const i = s % arr.length; if (!picked.has(i)) { picked.add(i); out.push(arr[i]); } }
  return out;
}

function buildReport({ rows, byTime, C, skelCount, skelExample, toCount, account, totals, origLikes, w, names, brain }) {
  const N = rows.length;
  const likes = rows.map(r => r.likes);
  const gaps = []; for (let i = 1; i < byTime.length; i++) gaps.push(byTime[i].ts - byTime[i - 1].ts);
  const perDay = new Map();
  for (const r of rows) { const d = new Date(r.ts * 1000).toISOString().slice(0, 10); perDay.set(d, (perDay.get(d) || 0) + 1); }
  const topDay = [...perDay.entries()].sort((a, b) => b[1] - a[1])[0] || ['', 0];
  const tierAt = i => tierOf(C.score[i], C.prot[i], DEFAULT_THRESHOLDS);

  const cats = CATS.map(c => ({ key: c.key, label: c.label, n: 0, likes: 0, zero: 0, score: 0, burn: 0, all: [] }));
  const months = new Map();
  rows.forEach((r, i) => {
    const c = cats[r.cat], t = tierAt(i);
    c.n++; c.likes += r.likes; if (r.likes === 0) c.zero++; c.score += C.score[i]; if (t === TIER_BURN) c.burn++; if (r.body) c.all.push(r.body);
    const m = new Date(r.ts * 1000).toISOString().slice(0, 7);
    const o = months.get(m) || { m, n: 0, burn: 0, review: 0, keep: 0, likes: 0 };
    o.n++; o.likes += r.likes; if (t === TIER_BURN) o.burn++; else if (t === TIER_REVIEW) o.review++; else o.keep++;
    months.set(m, o);
  });
  const catOut = cats.map(c => ({ key: c.key, label: c.label, n: c.n, share: c.n / N, avgLikes: c.n ? c.likes / c.n : 0, zeroPct: c.n ? c.zero / c.n : 0, avgScore: c.n ? c.score / c.n : 0, burnPct: c.n ? c.burn / c.n : 0, samples: sample(c.all, 6).map(anon) }));

  const rng = (a, b) => k => k >= a && k <= b;
  const corr = {
    burst: bucketStats(rows, r => r.b60, [{ label: '≤20', test: rng(0, 20) }, { label: '21–60', test: rng(21, 60) }, { label: '61–120', test: rng(61, 120) }, { label: '121–200', test: rng(121, 200) }, { label: '>200', test: rng(201, 1e9) }]),
    target: bucketStats(rows, r => r.tgt, [{ key: 'mutual', label: 'Mutual', test: k => k === T_MUTUAL }, { key: 'following', label: 'Following', test: k => k === T_FOLLOWING }, { key: 'follower', label: 'Follower', test: k => k === T_FOLLOWER }, { key: 'oon', label: 'Out of network', test: k => k === T_OON }]),
    words: bucketStats(rows, r => r.wc, [{ label: '0', test: rng(0, 0) }, { label: '1', test: rng(1, 1) }, { label: '2', test: rng(2, 2) }, { label: '3', test: rng(3, 3) }, { label: '4–6', test: rng(4, 6) }, { label: '7–12', test: rng(7, 12) }, { label: '13+', test: rng(13, 1e9) }]),
    template: bucketStats(rows, r => r.tpl, [{ label: 'Unique', test: rng(0, 1) }, { label: '2–19', test: rng(2, 19) }, { label: '20–99', test: rng(20, 99) }, { label: '100–999', test: rng(100, 999) }, { label: '1000+', test: rng(1000, 1e12) }]),
  };
  const skeletons = [...skelCount.entries()].filter(([s, n]) => n >= 20 && /[a-z0-9]/.test(s.slice(s.indexOf('|') + 1)))
    .sort((a, b) => b[1] - a[1]).slice(0, 24).map(([s, n]) => ({ cat: s.split('|')[0], skeleton: s.split('|')[1], n, example: anon(skelExample.get(s) || '') }));

  const P = [];
  const pattern = (id, pred, severity) => { let n = 0, l = 0, z = 0; for (const r of rows) if (pred(r)) { n++; l += r.likes; if (!r.likes) z++; } if (n) P.push({ id, n, share: n / N, avgLikes: l / n, zeroPct: z / n, severity, impact: n * severity }); };
  const greet = new Set([CAT_INDEX.gm, CAT_INDEX.gn, CAT_INDEX.smalltalk]);
  const low = new Set(['gm', 'gn', 'smalltalk', 'hype', 'ack', 'emoji', 'micro'].map(k => CAT_INDEX[k]));
  pattern('template_greet', r => greet.has(r.cat) && r.tpl >= 100, 1.0);
  pattern('burst', r => r.b60 >= 120 && low.has(r.cat), 0.9);
  pattern('cadence', r => r.b5 >= 25, 0.85);
  pattern('oon_low', r => r.tgt === T_OON && low.has(r.cat), 0.8);
  pattern('farming', r => r.toN >= 100 && low.has(r.cat), 0.7);
  pattern('shill', r => r.cat === CAT_INDEX.shill || (r.flags & (F_URL | F_HASHTAGS | F_MENTIONS | F_CA)), 0.75);
  pattern('hype_ack', r => r.cat === CAT_INDEX.hype || r.cat === CAT_INDEX.ack, 0.6);
  pattern('micro_zero', r => (r.cat === CAT_INDEX.micro || r.cat === CAT_INDEX.emoji) && r.likes === 0, 0.55);
  P.sort((a, b) => b.impact - a.impact);

  // what the Brain learned: strongest words both ways
  const words = [];
  for (const [h, s] of names) if (s.startsWith('u=') && Math.abs(w[h]) > 0.05) words.push([s.slice(2), w[h]]);
  words.sort((a, b) => b[1] - a[1]);
  const learned = { noise: words.slice(0, 14).map(([t, v]) => ({ t, v })), value: words.slice(-14).reverse().map(([t, v]) => ({ t, v })), ...brain };
  delete learned.ex;

  return {
    account, totals,
    period: { first: byTime[0].ts, last: byTime[N - 1].ts, activeDays: perDay.size, perDayP50: pct([...perDay.values()], 0.5), perDayMax: topDay[1], topDay: topDay[0], gapP50: pct(gaps, 0.5), gapP10: pct(gaps, 0.1) },
    engagement: { replyAvgLikes: mean(likes), replyZeroPct: likes.filter(x => !x).length / N, origAvgLikes: mean(origLikes), origMedianLikes: pct(origLikes, 0.5) },
    cats: catOut, monthly: [...months.values()].sort((a, b) => a.m.localeCompare(b.m)).map(o => ({ ...o, avgLikes: o.likes / o.n })),
    corr, skeletons, targets: [...toCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([h, n]) => ({ h, n })), patterns: P,
    best: rows.filter(r => r.likes >= 5 && r.tgt !== T_SELF).sort((a, b) => b.likes - a.likes).slice(0, 12).map(r => ({ text: anon(r.body), likes: r.likes })),
    learned,
  };
}
