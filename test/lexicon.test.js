// Classifier sanity on real-world shapes seen in archives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categorize, replyBody } from '../web/shared/lexicon.js';
import { heat } from '../web/shared/score.js';
import { CAT_INDEX } from '../web/shared/lexicon.js';

const cat = s => categorize(replyBody(s)).cat;

test('greetings with names and emoji variations are templates', () => {
  for (const s of ['@a Gm Ivan ✌🏻', "@a @b Shalom'aleykum degen ! ☀️", '@a GM familia ! 😁Eeskeetit cold 🫰🏻', '@x Good morning Kristal ☀️', '@x Top of the morning ! 🫶🏻', '@x Holà homie 🤚', '@x happy Thursday degen 👏🏻', '@x Grand rising fam\'ski !'])
    assert.equal(cat(s), 'gm', s);
  for (const s of ['@a Gn\'zer legend 🌔', '@a sweat dream fam\'ski 😴', '@a bye bye OG ⭐', '@a See you 🖐🏻']) assert.equal(cat(s), 'gn', s);
  for (const s of ['@a Wesh 👏🏻', '@a How are you buddy ? 😏', '@a Yo yo yo', '@a what\'s up? 🌄']) assert.equal(cat(s), 'smalltalk', s);
  for (const s of ['@a WAGMI 🫡', '@a LFG', '@a based']) assert.equal(cat(s), 'hype', s);
});

test('substance is not mistaken for noise', () => {
  assert.equal(cat('@a funding negative but volume tells the truth'), 'context');
  assert.equal(cat('@a gm, but the unlock schedule dumps 12% of supply next week, careful'), 'context');
  assert.equal(cat('@a bottom confirmed or we re dipping again ?'), 'context');
  assert.equal(cat('@a cheap gpus incoming no tears'), 'short');
  assert.equal(cat('@a 😂😂'), 'emoji');
  assert.equal(cat('@a solana:C5xph2yL6gMdxmuLGxJBkGpmuDFfyi5fqkBNhvL6pump'), 'shill');
});

test('heat: proof of value protects, templates and bursts burn', () => {
  const base = { cat: CAT_INDEX.gm, likes: 0, rts: 0, tgt: 0, b60: 250, b5: 30, tpl: 5000, toN: 200, flags: 0 };
  assert.equal(heat(base).score, 100);
  assert.ok(heat({ ...base, cat: CAT_INDEX.context, tpl: 1, b60: 5, b5: 1, toN: 1, likes: 12, tgt: 3 }).score === 0);
  assert.ok(heat({ ...base, likes: 50, rts: 3, tgt: 3 }).score < 60);
});
