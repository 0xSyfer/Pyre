// Diagnosis — what Pyre found, what the Brain learned, and the one-click Autopilot.

import { h, fmt, I, confirmModal, countUp } from '../ui.js';
import { D, CATS, counts, qualityIndex, sureCandidates, rebuildQueue } from '../data.js';
import { inExtension, start } from '../bridge.js';
import { chartCard, stackedColumns, columns } from '../charts.js';

const C = k => CATS.findIndex(c => c.key === k);
const LOW = ['gm', 'gn', 'smalltalk', 'hype', 'ack', 'emoji', 'micro'];
// report.corr.target is always [mutual, following, follower, out of network] (labels may predate translation)
const TGT_LABELS = ['Mutual', 'Following', 'Follower', 'Out of network'];
export const targetBuckets = R => R.corr.target.map((b, k) => ({ ...b, label: TGT_LABELS[k] || b.label }));

const PATTERNS = {
  template_greet: { title: 'Copy-pasted greetings', why: r => `The same skeleton repeated thousands of times (“Gm {name} 🫡”, “Shalom'aleykum {name}!”), only the emoji or the name changes. ${fmt.p(r.zeroPct)} got zero likes.`, preset: { cats: ['gm', 'gn', 'smalltalk'], signals: ['template'] } },
  oon_low: { title: 'Low effort sent out of network', why: () => 'Empty replies to accounts that don’t follow you and that you don’t follow. They sink to the bottom of the thread or get collapsed.', preset: { tgts: [0], cats: LOW } },
  burst: { title: 'Bursts of 120+ replies an hour', why: r => `At that pace your average likes drop to ${fmt.d2(r.avgLikes)} and ${fmt.p(r.zeroPct)} stay at zero. It looks like automation.`, preset: { signals: ['burst'], cats: LOW } },
  cadence: { title: 'Machine cadence: 25+ replies in 5 min', why: () => 'One reply every ~10 seconds: the easiest behavioral signal for a spam filter to catch.', preset: { signals: ['cadence'] } },
  farming: { title: 'Farming the same account', why: () => 'Hundreds of replies to the same author: to them it looks like engagement bait (likely muted).', preset: { signals: ['farming'], cats: LOW } },
  shill: { title: 'Shill, contract addresses, links, mentions', why: () => 'Contract addresses, pump/dex links, external links, mass tagging: classic spam markers.', preset: { signals: ['spam'] } },
  hype_ack: { title: 'Empty hype & acknowledgements', why: () => '“LFG”, “WAGMI”, “based”, “yes”: no information, nothing to like.', preset: { cats: ['hype', 'ack'] } },
  micro_zero: { title: 'Zero-like micro replies', why: () => '1 to 3 words with no context, never liked: noise on your profile.', preset: { cats: ['micro', 'emoji'], likes: '0' } },
};

function goExplore(ctx, p) {
  ctx.navigate('explorer', { preset: { cats: new Set((p.cats || []).map(C)), tgts: new Set(p.tgts || []), signals: new Set(p.signals || []), likes: p.likes || 'all', tiers: new Set(p.tiers || []), status: p.status || 'active' } });
}

let page = null, ctxRef = null;

export function mount(el, ctx) {
  ctxRef = ctx;
  const R = D.report, a = R.account, e = R.engagement, pr = R.period, n = D.n;
  const L = R.learned || { noise: [], value: [] };
  const tgt = targetBuckets(R);
  page = h('div', { class: 'page' });

  page.append(h('div', { class: 'head' }, h('div', null,
    h('div', { class: 'eyebrow' }, `Diagnosis · @${a.handle}`),
    h('h1', null, 'Your replies are costing you reach.'),
    h('p', null, `${fmt.n(n)} replies from ${fmt.date(pr.first)} to ${fmt.date(pr.last)}, scored by Pyre Brain: a model trained on your account that combines what we know about X’s algorithm with what works (or doesn’t) for you.`))));

  // ── hero: quality index + autopilot
  const hero = h('div', { class: 'hero2' });
  page.append(hero);
  let heroKey = '';
  const renderHero = (animate) => {
    const c = counts(), qNow = qualityIndex(), qAfter = qualityIndex({ afterBurn: true });
    const key = [qNow, qAfter, c.sureTodo, c.queued, c.reviewTodo, c.tiers[0]].join();
    if (!animate && key === heroKey) return; // nothing visible changed: keep the DOM (and focus) intact
    heroKey = key;
    const now = h('span'), after = h('span');
    hero.replaceChildren(
      h('div', { class: 'card main' },
        h('div', { class: 'row', style: { gap: '22px', alignItems: 'center', flexWrap: 'wrap' } },
          gauge(qNow, 'Quality now', now), h('div', { class: 'arrow' }, '→'), gauge(qAfter, 'After cleanup', after, true),
          h('div', { class: 'grow', style: { minWidth: '240px' } },
            h('div', { class: 'eyebrow' }, 'Reply quality index'),
            h('p', { class: 'verdict', style: { margin: '6px 0 0' } },
              h('b', null, fmt.p(c.tiers[0] / n)), ' of your replies are noise. Your original posts average ', h('b', null, `${fmt.d1(e.origAvgLikes)} likes`), ', your replies ', h('b', null, fmt.d2(e.replyAvgLikes)),
              `. You post ${fmt.n(pr.perDayP50)} replies a day, one every ${pr.gapP50} s.`))),
        h('div', { class: 'auto' },
          h('div', { class: 'auto-l' },
            h('div', { class: 'auto-t' }, h('span', { html: I.bolt }), 'Autopilot'),
            h('div', { class: 't2', style: { fontSize: '13px' } }, c.sureTodo
              ? [h('b', null, fmt.n(c.sureTodo)), ' replies where rules and model agree. Pyre can burn them without bothering you.']
              : [h('b', null, fmt.n(c.queued)), ' replies queued to burn. ', c.reviewTodo ? `${fmt.n(c.reviewTodo)} cases left to triage.` : 'Everything is decided.'])),
          h('div', { class: 'row wrap', style: { gap: '8px' } },
            c.sureTodo ? h('button', { class: 'btn fire lg', 'data-autopilot': '', onclick: autopilot, html: I.bolt + `<span>Burn the ${fmt.c(c.sureTodo)} sure ones</span>` })
              : h('button', { class: 'btn fire lg', onclick: () => ctxRef.navigate('queue'), html: I.torch + '<span>Open Burn</span>' }),
            c.reviewTodo ? h('button', { class: 'btn lg', onclick: () => ctxRef.navigate('triage'), html: I.swipe + `<span>Triage ${fmt.c(c.reviewTodo)} uncertain</span>` }) : null,
            h('button', { class: 'btn lg ghost', onclick: () => goExplore(ctxRef, { tiers: [0], status: 'todo' }) }, 'Review all')))));
    if (animate) { countUp(now, qNow); countUp(after, qAfter, { from: qNow, ms: 1400 }); }
    else { now.textContent = qNow; after.textContent = qAfter; }
  };
  renderHero(true);
  page._hero = () => renderHero(false);

  // ── tiles
  const oon = tgt[3] || { n: 0 }, mutual = tgt[0] || { n: 0 };
  const tplShare = R.corr.template.filter(b => /^100|^1000/.test(b.label)).reduce((s, b) => s + b.n, 0) / n;
  page.append(h('div', { class: 'grid g4', style: { margin: '16px 0' } },
    tile('Replies with zero likes', fmt.p(e.replyZeroPct), [h('b', null, fmt.n(e.replyZeroPct * n)), ' replies at zero']),
    tile('From templates', fmt.p(tplShare), ['same skeleton reused 100×+']),
    tile('Aimed out of network', fmt.p(oon.n / n), ['mutuals: ', h('b', null, fmt.p(mutual.n / n))]),
    tile('Activity peak', `${fmt.n(pr.perDayMax)}/day`, [`on ${fmt.date(Date.parse(pr.topDay) / 1000)}`])));

  // ── what the brain learned
  page.append(h('div', { class: 'card', style: { marginBottom: '16px' } },
    h('div', { class: 'ch' }, h('span', { class: 'brain-ic', html: I.brain }), h('div', null, h('h3', null, 'What Pyre Brain learned from your account'),
      h('div', { class: 'sub' }, `Trained on ${fmt.n(L.nPos || 0)} replies that found their audience and ${fmt.n(L.nNeg || 0)} noise replies${D.labels.size ? `, plus ${fmt.n(D.labels.size)} of your choices` : ''}. It reads words, cadence, repetition and target, but not likes: it predicts value without cheating.`))),
    h('div', { class: 'cb grid g2' },
      h('div', null, h('div', { class: 'lbl-sm burn' }, '🔥 Signs of noise'), h('div', { class: 'words' }, L.noise.slice(0, 14).map(w => h('span', { class: 'wchip pos', style: { '--w': Math.min(1, w.v / 5) } }, w.t)))),
      h('div', null, h('div', { class: 'lbl-sm keep' }, '✓ Signs of value'), h('div', { class: 'words' }, L.value.slice(0, 14).map(w => h('span', { class: 'wchip neg', style: { '--w': Math.min(1, -w.v / 3) } }, w.t)))))));

  // ── patterns
  page.append(h('div', { class: 'card', style: { marginBottom: '16px' } },
    h('div', { class: 'ch' }, h('div', null, h('h3', null, 'Toxic patterns, ranked by impact'), h('div', { class: 'sub' }, 'Impact = volume × severity. Click “View” to open them in the Explorer.'))),
    h('div', { class: 'cb' }, R.patterns.filter(p => PATTERNS[p.id]).map((p, k) => {
      const P = PATTERNS[p.id];
      return h('div', { class: 'pattern' }, h('div', { class: 'rk' }, k + 1),
        h('div', null, h('h4', null, P.title), h('p', null, P.why(p)),
          h('div', { class: 'stats' }, h('span', null, h('b', null, fmt.n(p.n)), ' replies'), h('span', null, h('b', null, fmt.p(p.share, 1)), ' of total'), h('span', null, h('b', null, fmt.d2(p.avgLikes)), ' avg likes'), h('span', null, h('b', null, fmt.p(p.zeroPct)), ' at zero'))),
        h('button', { class: 'btn sm', onclick: () => goExplore(ctxRef, P.preset) }, 'View →'));
    }))));

  // ── charts
  const series = [{ label: 'Keep', color: 'var(--keep)' }, { label: 'Review', color: 'var(--review)' }, { label: 'Burn', color: 'var(--burn)' }];
  const months = R.monthly.filter(m => m.n > 0), first = Math.max(0, months.findIndex(m => m.n >= 50)), mshow = months.slice(first);
  const cats = R.cats.filter(c => c.n).sort((x, y) => y.n - x.n), max = cats[0]?.n || 1;
  const catOf = c => CATS[C(c.key)] || { label: c.label, short: c.label };
  page.append(h('div', { class: 'grid g2', style: { marginBottom: '16px' } },
    chartCard({
      title: 'Monthly volume by verdict', sub: 'Replies posted each month, split by verdict',
      legend: [...series].reverse().map(s => h('span', null, h('i', { class: 'sw', style: { background: s.color } }), s.label)),
      chart: box => stackedColumns(box, { data: mshow.map(m => ({ label: fmt.month(m.m), tip: fmt.month(m.m), values: [m.keep, m.review, m.burn] })), series, height: 250, xEvery: Math.ceil(mshow.length / 9) }),
      table: () => ({ head: ['Month', 'Burn', 'Review', 'Keep', 'Total', 'Avg likes'], numeric: new Set([1, 2, 3, 4, 5]), rows: mshow.map(m => [fmt.month(m.m), fmt.n(m.burn), fmt.n(m.review), fmt.n(m.keep), fmt.n(m.n), fmt.d2(m.avgLikes)]) }),
    }),
    h('div', { class: 'card' }, h('div', { class: 'ch' }, h('div', null, h('h3', null, 'Breakdown by type'), h('div', { class: 'sub' }, 'Click a type to open it'))),
      h('div', { class: 'cb' }, h('div', { class: 'hbars' }, cats.map(c => h('div', { class: 'hbar', tabindex: 0, role: 'button', title: `${catOf(c).label}: ${fmt.n(c.n)} · ${fmt.p(c.burnPct)} in Burn`, onclick: () => goExplore(ctxRef, { cats: [c.key] }), onkeydown: ev => { if (ev.key === 'Enter') goExplore(ctxRef, { cats: [c.key] }); } },
        h('div', { class: 'nm' }, h('span', { class: 'sw ' + (c.burnPct > 0.6 ? 'burn' : c.burnPct > 0.05 ? 'review' : 'keep') }), catOf(c).short),
        h('div', { class: 'tr' }, h('i', { style: { width: (c.n / max) * 100 + '%' } })),
        h('div', { class: 'vv' }, h('b', null, fmt.c(c.n)), ` · ${fmt.p(c.share, c.share < 0.01 ? 1 : 0)}`))))))));

  const cm = (title, sub, data, key) => chartCard({ title, sub,
    chart: box => columns(box, { data: data.map(b => ({ label: b.label, value: b.avgLikes, tip: b.label, n: b.n, z: b.zeroPct })), height: 180, tipRows: d => [{ value: fmt.d2(d.value), label: 'avg likes' }, { value: fmt.p(d.z), label: 'no likes' }, { value: fmt.n(d.n), label: 'replies' }] }),
    table: () => ({ head: [key, 'Replies', 'Avg likes', 'No likes'], numeric: new Set([1, 2, 3]), rows: data.map(b => [b.label, fmt.n(b.n), fmt.d2(b.avgLikes), fmt.p(b.zeroPct)]) }) });
  page.append(h('div', { class: 'head', style: { margin: '28px 0 12px' } }, h('div', null, h('h1', { style: { fontSize: '19px' } }, 'What correlates with engagement'), h('p', null, 'Average likes per reply, by factor.'))));
  page.append(h('div', { class: 'grid g2', style: { marginBottom: '16px' } },
    cm('By cadence', 'Your replies per hour around each reply', R.corr.burst, 'Replies / hour'),
    cm('By length', 'Word count', R.corr.words, 'Words'),
    cm('By target', 'Your relationship with the post’s author', tgt, 'Target'),
    cm('By repetition', 'Times the same template was posted', R.corr.template, 'Template')));

  page.append(h('div', { class: 'grid g2' },
    h('div', { class: 'card' }, h('div', { class: 'ch' }, h('div', null, h('h3', null, 'Most reused templates'), h('div', { class: 'sub' }, 'Detected skeleton (≈ = name or filler) and a real example'))),
      h('div', { class: 'cb' }, h('table', { class: 'tview tpl-table' }, h('thead', null, h('tr', null, h('th', null, 'Example'), h('th', null, 'Skeleton'), h('th', { class: 'n' }, 'Times'))),
        h('tbody', null, R.skeletons.slice(0, 10).map(s => h('tr', null, h('td', { title: s.example }, s.example || '—'), h('td', { class: 'mono t2' }, s.skeleton.replaceAll('~', '≈')), h('td', { class: 'n' }, fmt.n(s.n)))))))),
    h('div', { class: 'card' }, h('div', { class: 'ch' }, h('div', null, h('h3', null, 'Your replies that worked'), h('div', { class: 'sub' }, 'Worth copying: a specific opinion, a contextual punchline'))),
      h('div', { class: 'cb stack', style: { gap: '8px' } }, R.best.slice(0, 7).map(b => h('div', { class: 'quote' }, h('span', null, b.text), h('span', { class: 'lk' }, `♥ ${fmt.n(b.likes)}`)))))));

  page.append(h('div', { class: 'card', style: { marginTop: '16px' } }, h('div', { class: 'ch' }, h('h3', null, 'How Pyre decides')),
    h('div', { class: 'cb grid g2' },
      h('div', { class: 't2', style: { fontSize: '13px' } },
        h('p', { style: { marginTop: 0 } }, h('b', null, 'Noise score (0–100)'), ' = 40% rules + 60% Pyre Brain.'),
        h('ul', { style: { paddingLeft: '18px', margin: 0 } },
          h('li', null, h('b', null, 'Rules'), ': reply type, template, burst, cadence, likes, target, farming, links.'),
          h('li', null, h('b', null, 'Brain'), ': logistic regression on the words, phrases and behaviors in your archive. It retrains live on your Triage choices.'),
          h('li', null, h('b', null, 'Autopilot'), ' only burns when rules and model agree (score ≥ 70, rules ≥ 55, model ≥ 60%).'),
          h('li', null, h('b', null, 'Protected'), ': 10+ likes, 2+ reposts and your own threads are never burned automatically.'))),
      h('div', { class: 'stack', style: { gap: '10px' } },
        h('div', { class: 'callout info', html: I.lock + '<div><b>100% local.</b> The archive is read in your browser and stored on this device. Only deletion requests go to x.com, from your own session.</div>' }),
        h('div', { class: 'callout warn', html: I.warn + '<div><b>Limits.</b> X doesn’t export impressions. Phoenix’s code is public and confirms negative weights on block, mute and report, but the exact constants aren’t: thresholds stay adjustable.</div>' })))));

  el.append(page);
}
export function onStatus() { page?._hero?.(); }
export function unmount() { page = null; }

async function autopilot() {
  const idx = sureCandidates();
  if (!idx.length) return;
  const ok = await confirmModal({
    title: `Autopilot: burn ${fmt.n(idx.length)} replies?`,
    body: h('div', null,
      h('p', null, 'Pyre queues every reply where rules and model agree, and Torch deletes them on x.com, most harmful first. Protected replies and the ones you kept are never included. A deleted reply can’t be restored; you can pause anytime from Burn.'),
      inExtension
        ? h('div', { class: 'callout ok', html: I.shield + '<div>Safeguards on: account checked, X’s limits respected, first deletions cross-checked (automatic stop if they aren’t real), automatic pause if X rejects your session.</div>' })
        : h('div', { class: 'callout info', html: I.puzzle + '<div>To burn automatically, install the Pyre extension (Burn → Install). You can also export the list.</div>' })),
    ok: inExtension ? 'Start Autopilot' : 'Queue to burn',
  });
  if (!ok) return;
  ctxRef.decide(idx, 'burn');
  if (inExtension) { await rebuildQueue(); await start(D.report.account, 'full'); }
  ctxRef.navigate('queue');
}

function gauge(v, label, numEl, accent) {
  const r = 34, c = 2 * Math.PI * r, col = v >= 70 ? 'var(--keep)' : v >= 45 ? 'var(--review)' : 'var(--burn)';
  numEl.className = 'g-num';
  return h('div', { class: 'gauge' + (accent ? ' accent' : '') },
    h('span', { class: 'g-svg', html: `<svg viewBox="0 0 80 80" width="84" height="84"><circle cx="40" cy="40" r="${r}" fill="none" stroke="var(--line-2)" stroke-width="7"/><circle cx="40" cy="40" r="${r}" fill="none" stroke="${col}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(c * v) / 100} ${c}" transform="rotate(-90 40 40)"/></svg>` }),
    h('div', { class: 'g-in' }, numEl, h('small', null, '/100')), h('div', { class: 'g-l' }, label));
}
function tile(label, value, note) { return h('div', { class: 'card tile' }, h('div', { class: 'label' }, label), h('div', { class: 'value' }, value), h('div', { class: 'note' }, note)); }
