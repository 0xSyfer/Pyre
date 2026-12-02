// Pyre Heat — how much a reply drags the account down (0 = clean, 100 = pure noise).
// Shared by the analyzer (Node) and the Studio (browser) so "why" is always explainable.

import { CATS } from './lexicon.js';

export const DEFAULT_THRESHOLDS = { burn: 70, review: 40 };

// Target relationship codes (see TARGETS in lexicon.js)
export const T_OON = 0, T_FOLLOWER = 1, T_FOLLOWING = 2, T_MUTUAL = 3, T_SELF = 4;

// Flag bits
export const F_MEDIA = 1, F_URL = 2, F_HASHTAGS = 4, F_MENTIONS = 8, F_QUESTION = 16, F_CASHTAG = 32, F_CA = 64;

/**
 * f = { cat: index, likes, rts, tgt, b60, b5, tpl, toN, flags }
 *  b60: own replies in a ±30 min window   b5: own replies in a ±2.5 min window
 *  tpl: how many replies share this skeleton   toN: replies sent to this same account
 */
export function heat(f) {
  const parts = [];
  const add = (k, label, v) => { if (v) parts.push({ k, label, v }); };
  const cat = CATS[f.cat];
  add('cat', `Type: ${cat.label}`, cat.base);

  if (f.tpl >= 1000) add('tpl', `Template reused ${fmt(f.tpl)}×`, 15);
  else if (f.tpl >= 100) add('tpl', `Template reused ${fmt(f.tpl)}×`, 10);
  else if (f.tpl >= 20) add('tpl', `Template reused ${fmt(f.tpl)}×`, 5);

  if (f.b60 >= 200) add('burst', `Burst: ${f.b60} replies / hour`, 15);
  else if (f.b60 >= 120) add('burst', `Burst : ${f.b60} replies / heure`, 10);
  else if (f.b60 >= 60) add('burst', `Burst: ${f.b60} replies / hour`, 5);
  if (f.b5 >= 25) add('cadence', `Machine cadence: ${f.b5} replies in 5 min`, 5);

  if (f.likes === 0) add('eng', '0 likes', 10);
  else if (f.likes === 1) add('eng', '1 like', 4);
  else if (f.likes >= 10) add('eng', `${f.likes} likes (social proof)`, -40);
  else if (f.likes >= 3) add('eng', `${f.likes} likes`, -15);
  if (f.rts >= 1) add('rt', `${f.rts} repost${f.rts > 1 ? 's' : ''}`, -10);

  if (f.tgt === T_OON) add('tgt', 'Target out of network', 8);
  else if (f.tgt === T_FOLLOWER) add('tgt', 'Target: follower you don’t follow', 3);
  else if (f.tgt === T_MUTUAL) add('tgt', 'Target: mutual', -8);
  else if (f.tgt === T_SELF) add('tgt', 'Own thread', -60);

  if (f.toN >= 100) add('farm', `Farming: ${fmt(f.toN)} replies to the same account`, 5);
  if (f.flags & F_MENTIONS) add('ment', '3+ mentions', 5);
  if (f.flags & F_HASHTAGS) add('hash', '2+ hashtags', 5);
  if (f.flags & F_URL) add('url', 'External link', 5);
  if (f.flags & F_QUESTION && cat.base <= 12) add('q', 'Asks a question', -5);

  const raw = parts.reduce((s, p) => s + p.v, 0);
  return { score: Math.max(0, Math.min(100, Math.round(raw))), parts };
}

/** A reply is protected when it carries real proof of value — never auto-burned. */
export function isProtected(f) {
  return f.likes >= 10 || f.rts >= 2 || f.tgt === T_SELF;
}

export const TIER_BURN = 0, TIER_REVIEW = 1, TIER_KEEP = 2;
export function tierOf(score, prot, th = DEFAULT_THRESHOLDS) {
  if (prot) return TIER_KEEP;
  if (score >= th.burn) return TIER_BURN;
  if (score >= th.review) return TIER_REVIEW;
  return TIER_KEEP;
}

function fmt(n) { return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n); }
