// Pyre Guard — scores what you type in x.com's composer, live, before you hit Reply.
import { replyBody, categorize, CAT_INDEX } from './shared/lexicon.js';
import { heat, tierOf } from './shared/score.js';
import { featureNames, scoreOne, blend, fromSparse } from './shared/brain.js';

const FORMULA = ['gm', 'gn', 'smalltalk', 'hype', 'ack', 'emoji'];

export async function start() {
  let model = null;
  try { model = await chrome.runtime.sendMessage({ type: 'guard' }); } catch {}
  const w = model && model.w ? fromSparse(model.w) : null;
  const vocab = new Set((model && model.vocab) || []);
  const th = (model && model.thresholds) || { burn: 70, review: 40 };

  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;display:none';
  const sh = host.attachShadow({ mode: 'open' });
  sh.innerHTML = `<style>
    .c{font:600 12px/1.2 ui-sans-serif,system-ui,-apple-system,sans-serif;display:flex;gap:7px;align-items:center;padding:6px 10px;border-radius:99px;
       background:rgba(20,14,11,.92);color:#f4eee8;box-shadow:0 6px 20px rgba(0,0,0,.35);border:1px solid rgba(255,122,48,.35);white-space:nowrap}
    b{font-size:13px} .burn b{color:#ff8a80} .review b{color:#ffcb5c} .keep b{color:#4ad064} span{opacity:.85;font-weight:500}
  </style><div class="c"><b></b><span></span></div>`;
  document.documentElement.append(host);
  const box = sh.querySelector('.c'), num = sh.querySelector('b'), msg = sh.querySelector('span');

  let raf = 0;
  const update = () => {
    raf = 0;
    const ed = document.activeElement && document.activeElement.closest && document.activeElement.closest('[data-testid^="tweetTextarea_"]');
    const text = ed ? ed.innerText.trim() : '';
    if (!ed || !text) { host.style.display = 'none'; return; }
    const { cat, lex } = categorize(replyBody(text), {});
    const f = { cat: CAT_INDEX[cat], likes: 1, rts: 0, tgt: 1, b60: 10, b5: 2, tpl: FORMULA.includes(cat) ? 1000 : 1, toN: 0, flags: lex.question ? 16 : 0 };
    const hx = heat(f).score;
    const pn = w ? scoreOne(w, featureNames({ ...f, wc: lex.wc }, lex.toks, vocab)) : hx / 100;
    const s = blend(hx, pn), t = tierOf(s, false, th);
    box.className = 'c ' + ['burn', 'review', 'keep'][t];
    num.textContent = (t === 0 ? '🔥 ' : t === 1 ? '⚠ ' : '✓ ') + s;
    msg.textContent = t === 2 ? 'good reply' : FORMULA.includes(cat) ? 'hollow formula: react to the post' : lex.wc < 7 ? 'too short: add an angle' : 'add an argument or a question';
    const r = ed.getBoundingClientRect();
    host.style.display = 'block';
    host.style.top = Math.min(innerHeight - 40, r.bottom + 8) + 'px';
    host.style.left = Math.max(8, r.right - host.offsetWidth) + 'px';
  };
  const schedule = () => { if (!raf) raf = requestAnimationFrame(update); };
  document.addEventListener('input', schedule, true);
  document.addEventListener('focusin', schedule, true);
  document.addEventListener('focusout', () => setTimeout(schedule, 120), true);
  addEventListener('scroll', schedule, true);
}
