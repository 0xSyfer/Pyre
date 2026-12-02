// Coach — score a draft reply before posting it, plus the playbook derived from your own data.

import { h, fmt, I } from '../ui.js';
import { D, CATS, TARGETS, TIER_KEYS } from '../data.js';
import { targetBuckets } from './overview.js';
import { categorize, CAT_INDEX } from '../../shared/lexicon.js';
import { heat, tierOf, F_QUESTION, F_URL, F_HASHTAGS, F_MENTIONS, F_CASHTAG, F_CA } from '../../shared/score.js';
import { featureNames, scoreOne, blend } from '../../shared/brain.js';

let draft = '', tgt = 3, root = null;

export function mount(el) {
  const R = D.report;
  const w7 = R.corr.words.find(b => b.label === '7–12') || { avgLikes: 0 }, w1 = R.corr.words.find(b => b.label === '1') || { avgLikes: 0 };
  root = h('div', { class: 'page' });
  const out = h('div');
  const ta = h('textarea', { class: 'input coach-in', rows: 4, placeholder: 'Write your reply here, Pyre scores it live…', value: draft, oninput: e => { draft = e.target.value; score(); } });
  const tg = h('div', { class: 'seg wrap' });
  const renderTg = () => tg.replaceChildren(...[3, 1, 2, 0].map(k => h('button', { class: tgt === k ? 'on' : '', onclick: () => { tgt = k; renderTg(); score(); } }, TARGETS[k].label)));
  renderTg();

  function score() {
    const body = draft.trim();
    if (!body) { out.replaceChildren(h('div', { class: 'muted', style: { padding: '18px 0' } }, 'The score shows up as soon as you type.')); return; }
    const urls = (body.match(/https?:\/\/\S+/g) || []).filter(u => !/(?:x|twitter)\.com/.test(u)).length;
    const { cat, lex } = categorize(body, { extUrls: urls });
    let flags = 0;
    if (lex.question) flags |= F_QUESTION; if (urls) flags |= F_URL; if (lex.cashtags) flags |= F_CASHTAG; if (lex.ca) flags |= F_CA;
    if ((body.match(/#\w+/g) || []).length >= 2) flags |= F_HASHTAGS;
    if ((body.match(/@\w+/g) || []).length >= 3) flags |= F_MENTIONS;
    // a draft has no likes yet: score it as the median reply would land (1 like), at a calm cadence
    // low-effort formulas are templates by nature (yours repeat thousands of times): count them as such
    const templated = ['gm', 'gn', 'smalltalk', 'hype', 'ack', 'emoji'].includes(cat);
    const f = { cat: CAT_INDEX[cat], likes: 1, rts: 0, tgt, b60: 10, b5: 2, tpl: templated ? 1000 : 1, toN: 0, flags };
    const hx = heat(f);
    const pn = D.w ? scoreOne(D.w, featureNames({ ...f, wc: lex.wc }, lex.toks, D.vocab)) : hx.score / 100;
    const score = blend(hx.score, pn);
    const tier = tierOf(score, false, D.thresholds);
    const color = ['var(--burn)', 'var(--review)', 'var(--keep)'][tier];
    const tips = [];
    if (['gm', 'gn', 'smalltalk', 'hype', 'ack', 'emoji'].includes(cat)) tips.push(['no', 'Hollow formula', 'Swap the greeting for a reaction to the post itself: a number, a counterpoint, a question.']);
    if (lex.wc < 7 && !lex.question) tips.push(['no', 'Too short to carry an idea', `Your 7–12 word replies average ${fmt.d2(w7.avgLikes)} likes, versus ${fmt.d2(w1.avgLikes)} at 1 word.`]);
    if (urls) tips.push(['no', 'External link', 'Links in replies cut reach and look like spam. Put it in your own thread or your bio.']);
    if (lex.ca) tips.push(['no', 'Contract address', 'A CA in someone else’s replies reads as shilling.']);
    if (flags & F_MENTIONS) tips.push(['no', 'Too many mentions', 'Past 2 mentions, a reply looks like tag spam.']);
    if (tgt === 0) tips.push(['no', 'Out-of-network account', 'Your reply will rank low in the conversation. It has to be clearly better than average to climb.']);
    if (lex.question) tips.push(['ok', 'Asks a question', 'A question invites the author to answer, the strongest signal a reply can get.']);
    if (lex.wc >= 7 && !['gm', 'gn', 'smalltalk'].includes(cat)) tips.push(['ok', 'Enough substance', 'Long enough to take a real position.']);
    if (tgt === 3) tips.push(['ok', 'Mutual', 'Replies to mutuals stay in your network and perform better for you.']);
    if (lex.cashtags && lex.wc >= 5) tips.push(['ok', 'Ticker in context', 'A $ticker with an argument is data, not shilling.']);
    out.replaceChildren(
      h('div', { class: 'row', style: { gap: '16px', margin: '18px 0 10px' } },
        h('div', { class: 'heat ' + TIER_KEYS[tier], style: { width: '64px', height: '44px', fontSize: '20px' } }, score),
        h('div', { class: 'grow' }, h('b', { style: { fontSize: '16px' } }, ['🔥 This reply would drag your account down', '⚠ So-so: add an angle', '✓ Good reply, post it'][tier]),
          h('div', { class: 'muted', style: { fontSize: '12.5px' } }, `${CATS[CAT_INDEX[cat]].label} · ${lex.wc} word${lex.wc === 1 ? '' : 's'} · Pyre Brain ${Math.round(pn * 100)}% noise · rules ${hx.score}/100`))),
      h('div', { class: 'meter' }, h('i', { style: { width: Math.max(4, score) + '%', background: color } })),
      h('div', { style: { marginTop: '16px' } }, tips.map(([k, t, s]) => h('div', { class: 'rule' }, h('div', { class: 'ic ' + k, html: k === 'ok' ? I.check : I.x }), h('div', null, h('b', null, t), h('span', null, s))))));
  }

  const b0 = R.corr.burst[0], b4 = R.corr.burst[R.corr.burst.length - 1];
  const tb = targetBuckets(R), mut = tb[0], oon = tb[3];
  const rules = [
    ['ok', 'One idea per reply, 7 to 20 words', `Your most-liked zone (${fmt.d2(w7.avgLikes)} avg likes, versus ${fmt.d2(w1.avgLikes)} for 1 word).`],
    ['ok', 'Reply to your mutuals first', `${fmt.d2(mut.avgLikes)} avg likes versus ${fmt.d2(oon.avgLikes)} out of network, and it stays in your graph.`],
    ['ok', 'Under 20 replies an hour', `At that pace your replies average ${fmt.d2(b0.avgLikes)} likes. Above 200/h: ${fmt.d2(b4.avgLikes)}.`],
    ['ok', 'Show up early on big accounts with a real angle', 'One early, specific reply on a post that’s about to take off beats 100 GMs.'],
    ['no', 'Never a bare greeting', 'GM, GN, hello, shalom, eeskeetit, “how are you”: zero information, nothing to like.'],
    ['no', 'Never the same text twice', 'Changing the emoji or the name doesn’t make a template unique.'],
    ['no', 'No links, CAs or tag spam in replies', 'Put them in your own posts and threads.'],
    ['no', 'Don’t farm the same account', 'A few quality replies beat 1,000 GMs to the same author.'],
  ];

  root.append(
    h('div', { class: 'head' }, h('div', null, h('div', { class: 'eyebrow' }, 'Coach'), h('h1', null, 'Test your reply before posting it'),
      h('p', null, 'Same engine as the Diagnosis (rules + your personal model), applied to a draft. Goal: every new reply lands on ✓ Keep. The extension shows this score right inside x.com as you type.'))),
    h('div', { class: 'grid g2' },
      h('div', { class: 'card' }, h('div', { class: 'cb' },
        h('div', { class: 'row wrap', style: { marginBottom: '10px' } }, h('span', { class: 'muted', style: { fontSize: '12.5px', fontWeight: 600 } }, 'You’re replying to:'), tg),
        ta, out)),
      h('div', { class: 'card' }, h('div', { class: 'ch' }, h('h3', null, 'Your playbook, from your own data')),
        h('div', { class: 'cb' }, rules.map(([k, t, s]) => h('div', { class: 'rule' }, h('div', { class: 'ic ' + k, html: k === 'ok' ? I.check : I.x }), h('div', null, h('b', null, t), h('span', null, s))))))),
    h('div', { class: 'card', style: { marginTop: '16px' } },
      h('div', { class: 'ch' }, h('h3', null, 'Examples worth copying, from your best replies')),
      h('div', { class: 'cb grid g2', style: { gap: '8px' } }, R.best.slice(0, 10).map(b => h('div', { class: 'quote', style: { cursor: 'pointer' }, title: 'Test this text', onclick: () => { ta.value = b.text.replace(/@…/g, '').trim(); draft = ta.value; score(); ta.focus(); window.scrollTo({ top: 0 }); } }, h('span', null, b.text), h('span', { class: 'lk' }, `♥ ${fmt.n(b.likes)}`))))));
  el.append(root);
  score();
}
export function unmount() { root = null; }
