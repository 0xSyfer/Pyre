// Pyre analyzer — turns an X archive into a scored, columnar reply dataset + a diagnostic report.

import crypto from 'node:crypto';
import { readYTD, tweetFiles } from './archive.js';
import { CATS, CAT_INDEX, replyBody, categorize } from '../web/shared/lexicon.js';
import {
  heat, isProtected, tierOf, DEFAULT_THRESHOLDS,
  T_OON, T_FOLLOWER, T_FOLLOWING, T_MUTUAL, T_SELF,
  F_MEDIA, F_URL, F_HASHTAGS, F_MENTIONS, F_QUESTION, F_CASHTAG, F_CA,
  TIER_BURN, TIER_REVIEW, TIER_KEEP,
} from '../web/shared/score.js';

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
// "Sun Nov 08 20:52:21 +0000 2026" → unix seconds (archives are always +0000)
function parseDate(s) {
  const m = /^\w+ (\w+) (\d+) (\d+):(\d+):(\d+) \+0000 (\d+)$/.exec(s);
  if (!m) return Math.floor(Date.parse(s) / 1000);
  return Math.floor(Date.UTC(+m[6], MONTHS[m[1]], +m[2], +m[3], +m[4], +m[5]) / 1000);
}

const isExternal = u => u && !/^https?:\/\/(?:www\.)?(?:x|twitter)\.com\//i.test(u.expanded_url || '');

export function analyze(dataDir, { onLog = () => {} } = {}) {
  const t0 = Date.now();
  const acc = readYTD(dataDir, 'account.js')[0]?.account || {};
  const me = acc.accountId;
  const profile = readYTD(dataDir, 'profile.js')[0]?.profile || {};
  const followers = new Set(readYTD(dataDir, 'follower.js').map(x => x.follower.accountId));
  const following = new Set(readYTD(dataDir, 'following.js').map(x => x.following.accountId));
  const blocks = readYTD(dataDir, 'block.js').length;
  let mutuals = 0; for (const id of following) if (followers.has(id)) mutuals++;
  onLog(`Compte @${acc.username} · ${followers.size} followers · ${following.size} following · ${mutuals} mutuals`);

  // ── Load every tweet (main parts + community posts), dedupe by id
  const seen = new Set();
  const replies = [];
  let retweets = 0, originals = 0, origLikes = [], selfReplies = 0, totalTweets = 0;
  const ingest = (t) => {
    if (!t || seen.has(t.id_str)) return;
    seen.add(t.id_str); totalTweets++;
    const text = t.full_text || '';
    if (text.startsWith('RT @')) { retweets++; return; }
    if (!t.in_reply_to_status_id_str) { originals++; origLikes.push(+t.favorite_count || 0); return; }
    replies.push(t);
  };
  for (const f of tweetFiles(dataDir)) {
    const arr = readYTD(dataDir, f);
    for (const x of arr) ingest(x.tweet);
    onLog(`${f} : ${arr.length.toLocaleString('fr-FR')} tweets`);
  }
  const community = readYTD(dataDir, 'community-tweet.js');
  for (const x of community) ingest(x.tweet);
  const deletedInArchive = readYTD(dataDir, 'deleted-tweets.js').length;
  onLog(`${replies.length.toLocaleString('fr-FR')} replies extraites (${originals} posts originaux, ${retweets} RT)`);

  // ── Per-reply features
  const N = replies.length;
  const rows = new Array(N);
  for (let i = 0; i < N; i++) {
    const t = replies[i];
    const ent = t.entities || {};
    const uid = t.in_reply_to_user_id_str;
    const tgt = uid === me ? T_SELF : followers.has(uid) && following.has(uid) ? T_MUTUAL
      : following.has(uid) ? T_FOLLOWING : followers.has(uid) ? T_FOLLOWER : T_OON;
    if (tgt === T_SELF) selfReplies++;
    const body = replyBody(t.full_text);
    const media = !!(t.extended_entities?.media?.length || ent.media?.length);
    const extUrls = (ent.urls || []).filter(isExternal).length;
    const { cat, lex } = categorize(body, { self: tgt === T_SELF, media, extUrls });
    const mentions = (ent.user_mentions || []).length;
    let flags = 0;
    if (media) flags |= F_MEDIA;
    if (extUrls) flags |= F_URL;
    if ((ent.hashtags || []).length >= 2) flags |= F_HASHTAGS;
    if (mentions >= 3) flags |= F_MENTIONS;
    if (lex.question) flags |= F_QUESTION;
    if (lex.cashtags) flags |= F_CASHTAG;
    if (lex.ca) flags |= F_CA;
    rows[i] = {
      id: t.id_str, ts: parseDate(t.created_at), body, to: t.in_reply_to_screen_name || '',
      tgt, likes: +t.favorite_count || 0, rts: +t.retweet_count || 0,
      cat: CAT_INDEX[cat], wc: lex.wc, skel: `${cat}|${lex.skeleton}`, flags, b60: 0, b5: 0, tpl: 0, toN: 0,
    };
  }
  replies.length = 0; // free raw objects

  // ── Burst density (two pointers over time-sorted replies)
  const byTime = rows.slice().sort((a, b) => a.ts - b.ts);
  const win = (w, key) => {
    let lo = 0, hi = 0;
    for (let i = 0; i < N; i++) {
      const t = byTime[i].ts;
      while (byTime[lo].ts < t - w) lo++;
      while (hi < N && byTime[hi].ts <= t + w) hi++;
      byTime[i][key] = hi - lo;
    }
  };
  win(1800, 'b60');
  win(150, 'b5');

  // ── Template + farming counts
  const skelCount = new Map(), toCount = new Map(), skelExample = new Map();
  for (const r of rows) {
    skelCount.set(r.skel, (skelCount.get(r.skel) || 0) + 1);
    if (!skelExample.has(r.skel)) skelExample.set(r.skel, r.body);
    if (r.to) toCount.set(r.to.toLowerCase(), (toCount.get(r.to.toLowerCase()) || 0) + 1);
  }
  for (const r of rows) {
    // only skeletons built on known low-effort phrases are templates; free text is unique content
    r.tpl = /[a-z0-9]/.test(r.skel.slice(r.skel.indexOf('|') + 1)) ? skelCount.get(r.skel) : 1;
    r.toN = r.to ? toCount.get(r.to.toLowerCase()) : 0;
    const h = heat(r);
    r.heat = h.score;
    r.prot = isProtected(r);
    r.tier = tierOf(r.heat, r.prot, DEFAULT_THRESHOLDS);
  }

  // Display order: most recent first
  rows.sort((a, b) => b.ts - a.ts || (a.id < b.id ? 1 : -1));

  // ── Columnar dataset
  const handles = [], handleIdx = new Map();
  const cols = { id: [], ts: [], text: [], to: [], tgt: [], likes: [], rts: [], cat: [], wc: [], b60: [], b5: [], tpl: [], toN: [], flags: [], heat: [] };
  for (const r of rows) {
    let h = -1;
    if (r.to) { h = handleIdx.get(r.to); if (h === undefined) { h = handles.length; handles.push(r.to); handleIdx.set(r.to, h); } }
    cols.id.push(r.id); cols.ts.push(r.ts); cols.text.push(r.body); cols.to.push(h); cols.tgt.push(r.tgt);
    cols.likes.push(r.likes); cols.rts.push(r.rts); cols.cat.push(r.cat); cols.wc.push(r.wc);
    cols.b60.push(r.b60); cols.b5.push(r.b5); cols.tpl.push(r.tpl); cols.toN.push(r.toN);
    cols.flags.push(r.flags); cols.heat.push(r.heat);
  }

  const report = buildReport({
    rows, byTime, skelCount, skelExample, toCount,
    account: {
      id: me, handle: acc.username, name: acc.accountDisplayName, createdAt: acc.createdAt,
      avatar: profile.avatarMediaUrl, followers: followers.size, following: following.size, mutuals, blocks,
    },
    totals: { tweets: totalTweets, replies: N, originals, retweets, selfReplies, deletedInArchive, community: community.length },
    origLikes,
  });

  const hash = crypto.createHash('sha1').update(cols.id.join(',')).digest('hex').slice(0, 12);
  onLog(`Analyse terminée en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  return {
    v: 1, id: hash, generatedAt: new Date().toISOString(),
    archiveDate: rows.length ? new Date(rows[0].ts * 1000).toISOString() : null,
    n: N, handles, cols, report,
  };
}

// ───────────────────────────────── report ─────────────────────────────────

const mean = a => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
const pct = (a, p) => { if (!a.length) return 0; const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const anon = s => s.replace(/@\w+/g, '@…').slice(0, 140);

function bucketStats(rows, keyFn, buckets) {
  const acc = buckets.map(b => ({ ...b, n: 0, likes: 0, zero: 0, burn: 0 }));
  for (const r of rows) {
    const k = keyFn(r);
    const b = acc.find(x => x.test(k));
    if (!b) continue;
    b.n++; b.likes += r.likes; if (r.likes === 0) b.zero++; if (r.tier === TIER_BURN) b.burn++;
  }
  return acc.map(({ test, likes, zero, burn, ...b }) => ({ ...b, avgLikes: b.n ? likes / b.n : 0, zeroPct: b.n ? zero / b.n : 0, burnPct: b.n ? burn / b.n : 0 }));
}

function seededSample(arr, k, seed = 7) {
  let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out = [], n = arr.length;
  if (n <= k) return arr.slice();
  const picked = new Set();
  while (out.length < k) { const i = Math.floor(rnd() * n); if (!picked.has(i)) { picked.add(i); out.push(arr[i]); } }
  return out;
}

function buildReport({ rows, byTime, skelCount, skelExample, toCount, account, totals, origLikes }) {
  const N = rows.length;
  const likes = rows.map(r => r.likes);
  // cadence
  const gaps = [];
  for (let i = 1; i < byTime.length; i++) gaps.push(byTime[i].ts - byTime[i - 1].ts);
  const perDay = new Map();
  for (const r of rows) { const d = new Date(r.ts * 1000).toISOString().slice(0, 10); perDay.set(d, (perDay.get(d) || 0) + 1); }
  const dayVals = [...perDay.values()];
  const topDay = [...perDay.entries()].sort((a, b) => b[1] - a[1])[0] || ['', 0];

  // categories
  const cats = CATS.map((c, i) => ({ key: c.key, label: c.label, n: 0, likes: 0, zero: 0, heat: 0, oon: 0, burn: 0, all: [] }));
  for (const r of rows) {
    const c = cats[r.cat];
    c.n++; c.likes += r.likes; if (r.likes === 0) c.zero++; c.heat += r.heat; if (r.tgt === T_OON) c.oon++;
    if (r.tier === TIER_BURN) c.burn++;
    if (r.body) c.all.push(r.body);
  }
  const catOut = cats.map(c => ({
    key: c.key, label: c.label, n: c.n, share: N ? c.n / N : 0,
    avgLikes: c.n ? c.likes / c.n : 0, zeroPct: c.n ? c.zero / c.n : 0, avgHeat: c.n ? c.heat / c.n : 0,
    oonPct: c.n ? c.oon / c.n : 0, burnPct: c.n ? c.burn / c.n : 0,
    samples: seededSample(c.all, 6).map(anon),
  }));

  // tiers
  const tiers = { burn: 0, review: 0, keep: 0, protected: 0 };
  for (const r of rows) {
    if (r.prot) tiers.protected++;
    if (r.tier === TIER_BURN) tiers.burn++; else if (r.tier === TIER_REVIEW) tiers.review++; else tiers.keep++;
  }

  // monthly volume by tier
  const months = new Map();
  for (const r of rows) {
    const m = new Date(r.ts * 1000).toISOString().slice(0, 7);
    const o = months.get(m) || { m, n: 0, burn: 0, review: 0, keep: 0, likes: 0 };
    o.n++; o.likes += r.likes;
    if (r.tier === TIER_BURN) o.burn++; else if (r.tier === TIER_REVIEW) o.review++; else o.keep++;
    months.set(m, o);
  }
  const monthly = [...months.values()].sort((a, b) => a.m.localeCompare(b.m)).map(o => ({ ...o, avgLikes: o.n ? o.likes / o.n : 0 }));

  // correlations
  const rng = (a, b) => k => k >= a && k <= b;
  const corr = {
    burst: bucketStats(rows, r => r.b60, [
      { label: '≤20', test: rng(0, 20) }, { label: '21–60', test: rng(21, 60) },
      { label: '61–120', test: rng(61, 120) }, { label: '121–200', test: rng(121, 200) },
      { label: '>200', test: rng(201, 1e9) }]),
    target: bucketStats(rows, r => r.tgt, [
      { label: 'Mutual', test: k => k === T_MUTUAL }, { label: 'Following', test: k => k === T_FOLLOWING },
      { label: 'Follower', test: k => k === T_FOLLOWER }, { label: 'Hors réseau', test: k => k === T_OON },
      { label: 'Thread', test: k => k === T_SELF }]),
    words: bucketStats(rows, r => r.wc, [
      { label: '0', test: rng(0, 0) }, { label: '1', test: rng(1, 1) }, { label: '2', test: rng(2, 2) },
      { label: '3', test: rng(3, 3) }, { label: '4–6', test: rng(4, 6) }, { label: '7–12', test: rng(7, 12) },
      { label: '13+', test: rng(13, 1e9) }]),
    template: bucketStats(rows, r => r.tpl, [
      { label: 'Unique', test: rng(0, 1) }, { label: '2–19', test: rng(2, 19) }, { label: '20–99', test: rng(20, 99) },
      { label: '100–999', test: rng(100, 999) }, { label: '1000+', test: rng(1000, 1e12) }]),
    category: catOut.filter(c => c.n).map(c => ({ label: c.label, key: c.key, n: c.n, avgLikes: c.avgLikes, zeroPct: c.zeroPct, burnPct: c.burnPct })),
  };

  // templates (skeletons) — the copy-paste families
  const skeletons = [...skelCount.entries()]
    .filter(([s, n]) => n >= 20 && /[a-z0-9]/.test(s.slice(s.indexOf('|') + 1)))
    .sort((a, b) => b[1] - a[1]).slice(0, 24)
    .map(([s, n]) => ({ cat: s.split('|')[0], skeleton: s.split('|')[1], n, example: anon(skelExample.get(s) || '') }));

  const targets = [...toCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([h, n]) => ({ h, n }));

  // prioritized toxic patterns (measured on this archive)
  const P = [];
  const pattern = (id, pred, severity) => {
    let n = 0, l = 0, z = 0;
    for (const r of rows) if (pred(r)) { n++; l += r.likes; if (r.likes === 0) z++; }
    P.push({ id, n, share: N ? n / N : 0, avgLikes: n ? l / n : 0, zeroPct: n ? z / n : 0, severity, impact: n * severity });
  };
  const greet = new Set([CAT_INDEX.gm, CAT_INDEX.gn, CAT_INDEX.smalltalk]);
  const lowEffort = new Set([CAT_INDEX.gm, CAT_INDEX.gn, CAT_INDEX.smalltalk, CAT_INDEX.hype, CAT_INDEX.ack, CAT_INDEX.emoji, CAT_INDEX.micro]);
  pattern('template_greet', r => greet.has(r.cat) && r.tpl >= 100, 1.0);
  pattern('burst', r => r.b60 >= 120 && lowEffort.has(r.cat), 0.9);
  pattern('cadence', r => r.b5 >= 25, 0.85);
  pattern('oon_low', r => r.tgt === T_OON && lowEffort.has(r.cat), 0.8);
  pattern('farming', r => r.toN >= 100 && lowEffort.has(r.cat), 0.7);
  pattern('hype_ack', r => r.cat === CAT_INDEX.hype || r.cat === CAT_INDEX.ack, 0.6);
  pattern('micro_zero', r => (r.cat === CAT_INDEX.micro || r.cat === CAT_INDEX.emoji) && r.likes === 0, 0.55);
  pattern('shill', r => r.cat === CAT_INDEX.shill || (r.flags & (F_URL | F_HASHTAGS | F_MENTIONS | F_CA)), 0.75);
  P.sort((a, b) => b.impact - a.impact);

  // value benchmark — the replies worth imitating
  const best = rows.filter(r => r.likes >= 5 && r.tgt !== T_SELF).sort((a, b) => b.likes - a.likes).slice(0, 12)
    .map(r => ({ text: anon(r.body), likes: r.likes, cat: CATS[r.cat].key, wc: r.wc }));
  const ctx = rows.filter(r => r.cat === CAT_INDEX.context || r.cat === CAT_INDEX.short);
  const lowE = rows.filter(r => lowEffort.has(r.cat));

  return {
    account, totals,
    period: {
      first: byTime[0]?.ts || 0, last: byTime[byTime.length - 1]?.ts || 0, activeDays: perDay.size,
      perDayP50: pct(dayVals, 0.5), perDayP90: pct(dayVals, 0.9), perDayMax: topDay[1], topDay: topDay[0],
      gapP10: pct(gaps, 0.1), gapP50: pct(gaps, 0.5), burstP50: pct(rows.map(r => r.b60), 0.5), burstP90: pct(rows.map(r => r.b60), 0.9),
    },
    engagement: {
      replyAvgLikes: mean(likes), replyZeroPct: N ? likes.filter(x => x === 0).length / N : 0,
      replyP99: pct(likes, 0.99), origAvgLikes: mean(origLikes), origMedianLikes: pct(origLikes, 0.5),
      lowEffortAvgLikes: mean(lowE.map(r => r.likes)), contextAvgLikes: mean(ctx.map(r => r.likes)),
    },
    tiers, cats: catOut, monthly, corr, skeletons, targets, patterns: P, best,
    uniqueTexts: new Set(rows.map(r => r.body.toLowerCase())).size,
  };
}
