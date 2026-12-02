// A synthetic X archive, zipped for real, read by Pyre's ZIP reader, analyzed, and scored by the Brain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openZip } from '../web/shared/zip.js';
import { analyze } from '../web/shared/analyze.js';
import { fileBlob } from '../src/fileblob.js';
import { tierOf } from '../web/shared/score.js';

const ME = '111', d = (i, min) => new Date(Date.UTC(2026, 5, 1 + Math.floor(i / 50), 9, min, i % 60)).toUTCString().replace(/^(\w+), (\d+) (\w+) (\d+) ([\d:]+) GMT$/, '$1 $3 $2 $5 +0000 $4');
const ytd = (name, arr) => `window.YTD.${name}.part0 = ${JSON.stringify(arr)}`;
const tw = (id, text, likes, to, toId, i, min) => ({ tweet: { id_str: id, full_text: `@${to} ${text}`, favorite_count: String(likes), retweet_count: '0', created_at: d(i, min), in_reply_to_status_id_str: '9' + id, in_reply_to_user_id_str: toId, in_reply_to_screen_name: to, entities: { hashtags: [], symbols: [], user_mentions: [{ screen_name: to }], urls: [] } } });

test('zip → analyze → brain: templates burn, substance stays', { timeout: 60000 }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pyre-arc-'));
  fs.mkdirSync(path.join(dir, 'data'));
  const tweets = [];
  const words = ['funding', 'flipped', 'negative', 'while', 'spot', 'volume', 'climbs', 'shorts', 'trapped', 'again', 'unlock', 'schedule', 'dumps', 'supply', 'next', 'week', 'careful', 'liquidity', 'thin', 'weekend'];
  for (let i = 0; i < 600; i++) {
    const to = 'acct' + (i % 40), toId = String(1000 + (i % 40));
    if (i % 3) tweets.push(tw(String(5000 + i), ['Gm fam 🫡', 'Shalom ! ☀️', 'gn legend 🌙', 'wesh 👋'][i % 4], 0, to, toId, i, (i * 7) % 60)); // templated, bursty, no likes
    else tweets.push(tw(String(5000 + i), Array.from({ length: 9 }, (_, k) => words[(i + k * 3) % words.length]).join(' '), 3 + (i % 5), to, toId, i, (i * 13) % 60));
  }
  fs.writeFileSync(path.join(dir, 'data/account.js'), ytd('account', [{ account: { accountId: ME, username: 'tester', accountDisplayName: 'T' } }]));
  fs.writeFileSync(path.join(dir, 'data/follower.js'), ytd('follower', [{ follower: { accountId: '1001' } }]));
  fs.writeFileSync(path.join(dir, 'data/following.js'), ytd('following', [{ following: { accountId: '1001' } }]));
  fs.writeFileSync(path.join(dir, 'data/tweets.js'), ytd('tweets', tweets));
  const zip = path.join(dir, 'archive.zip');
  const z = spawnSync('zip', ['-qr', zip, 'data'], { cwd: dir });
  if (z.status !== 0) return; // zip CLI unavailable
  return (async () => {
    const arc = await openZip(fileBlob(zip));
    assert.ok(arc.entries.has('data/tweets.js'));
    const ds = await analyze({ names: [...arc.entries.keys()], text: arc.text });
    assert.equal(ds.n, 600);
    const C = ds.cols;
    let gmBurn = 0, gmN = 0, ctxKeep = 0, ctxN = 0;
    for (let i = 0; i < ds.n; i++) {
      const t = tierOf(C.score[i], C.prot[i]);
      if (/^(Gm|Shalom|gn|wesh)/.test(C.text[i])) { gmN++; if (t === 0) gmBurn++; } else { ctxN++; if (t === 2) ctxKeep++; }
    }
    assert.ok(gmBurn / gmN > 0.9, `templates burn (${gmBurn}/${gmN})`);
    assert.ok(ctxKeep / ctxN > 0.9, `substance kept (${ctxKeep}/${ctxN})`);
    assert.ok(ds.report.learned.noise.length > 0, 'brain learned noise words');
    fs.rmSync(dir, { recursive: true, force: true });
  })();
});
