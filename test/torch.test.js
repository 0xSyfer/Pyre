// Torch end-to-end: the real scheduler + the real x.com client, against a simulated x.com API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScheduler } from '../extension/scheduler.js';
import { makeClient } from '../extension/xclient.js';

const ACCOUNT = '1611773956670775296';
const ids = ['900000000000000001', '900000000000000002', '900000000000000003', '900000000000000004', '900000000000000005'];
const resp = (status, body, headers = {}) => ({ status, ok: status >= 200 && status < 300, headers: { get: k => headers[k.toLowerCase()] ?? null }, json: async () => body });

function fakeX({ rateLimitId = null } = {}) {
  const calls = []; let limited = false;
  const fetch = async (url, init) => {
    const m = /\/graphql\/([\w-]+)\/DeleteTweet$/.exec(url);
    if (!m) return resp(404, null);
    assert.equal(m[1], 'QID_FROM_BUNDLE');
    assert.match(init.headers.authorization, /^Bearer AAAA/);
    assert.equal(init.headers['x-csrf-token'], 'csrf123');
    const id = JSON.parse(init.body).variables.tweet_id;
    calls.push(id);
    if (id === '1' || id === ids[1]) return resp(200, { errors: [{ code: 144, message: 'No status found with that ID.' }] });
    if (id === ids[2]) return resp(200, { errors: [{ code: 183, message: "You may not delete another user's status." }] });
    if (id === rateLimitId && !limited) { limited = true; return resp(429, null, { 'x-rate-limit-reset': String(Math.ceil(Date.now() / 1000) + 1) }); }
    return resp(200, { data: { delete_tweet: { tweet_results: {} } } }, { 'x-rate-limit-remaining': '400' });
  };
  return { fetch, calls, wasLimited: () => limited };
}

function harness({ user = ACCOUNT, config = {}, x = fakeX(), verify = null, sleepCap = 1200, maxFailStreak } = {}) {
  const client = makeClient({
    fetch: x.fetch, cookie: n => ({ ct0: 'csrf123', twid: `u%3D${user}` }[n]),
    scripts: () => ['https://abs.twimg.com/responsive-web/client-web/main.abc123.js'],
    fetchText: async () => 'a={queryId:"QID_FROM_BUNDLE",operationName:"DeleteTweet"};b="AAAAAAAAAAAAAAAAAAAAAtestbearertestbearertestbearertestbearer00"',
  });
  const kv = { config: { command: 'run', perMinute: 6000, dailyCap: 1000, dryRun: false, testLimit: 0, mode: 'api', accountId: ACCOUNT, handle: 'tester', startedAt: 1, ...config }, queue: ids.slice(), agent: null };
  const results = new Map(), events = [];
  const store = {
    getConfig: async () => ({ ...kv.config }), setConfig: async p => (kv.config = { ...kv.config, ...p }),
    getQueue: async () => kv.queue.slice(), allResults: async () => new Map(results), putResult: async (id, r) => { results.set(id, r); },
    getAgent: async () => kv.agent, setAgent: async a => { kv.agent = JSON.parse(JSON.stringify(a)); },
  };
  const tabs = {
    ensure: async () => 7,
    send: async (_t, m) => m.type === 'hello' ? { user: client.loggedInId() } : m.type === 'preflight' ? client.preflight() : client.del(m.id, m.opts),
  };
  const torch = createScheduler({ store, tabs, verify, broadcast: m => events.push(m), sleep: ms => new Promise(r => setTimeout(r, Math.min(ms, sleepCap))), maxFailStreak });
  return { torch, kv, results, events, x };
}

test('burns the queue hottest-first, records every outcome, rides through a rate limit', { timeout: 20000 }, async () => {
  const x = fakeX({ rateLimitId: ids[3] });
  const H = harness({ x, config: {} });
  const done = H.torch.run();
  // stop once the queue is drained
  for (let k = 0; k < 200 && H.results.size < 5; k++) await new Promise(r => setTimeout(r, 50));
  H.kv.config.command = 'pause'; await done;
  const by = r => [...H.results.values()].filter(v => v.r === r).length;
  assert.deepEqual({ deleted: by('deleted'), gone: by('gone'), notmine: by('notmine') }, { deleted: 3, gone: 1, notmine: 1 });
  assert.ok(x.wasLimited(), '429 exercised');
  assert.equal(x.calls[0], '1', 'preflight probes a non-existent id');
  assert.deepEqual(x.calls.filter(c => c !== '1').slice(0, 3), ids.slice(0, 3));
  assert.equal(x.calls.filter(c => c === ids[3]).length, 2, 'rate-limited id retried after reset');
  assert.ok(H.events.some(e => e.type === 'result' && e.r === 'deleted'), 'app is notified live');
  assert.equal(H.kv.agent.preflight.ok, true);
});

test('refuses to run when another account is logged in', { timeout: 10000 }, async () => {
  const H = harness({ user: '42' });
  await H.torch.run();
  assert.equal(H.kv.config.command, 'pause');
  assert.equal(H.kv.agent.state, 'blocked');
  assert.equal(H.x.calls.length, 0, 'nothing reached x.com');
});

test('dry-run deletes nothing and stops by itself', { timeout: 10000 }, async () => {
  const H = harness({ config: { dryRun: true } });
  await H.torch.run();
  assert.deepEqual(H.x.calls, ['1'], 'only the harmless preflight probe');
  assert.equal(H.results.size, 0);
  assert.equal(H.kv.config.command, 'pause');
  assert.equal(H.kv.agent.session.dry, 5);
});

test('test limit pauses after exactly N deletions', { timeout: 10000 }, async () => {
  const H = harness({ config: { testLimit: 2 } });
  H.kv.queue = [ids[0], ids[3], ids[4]]; // all deletable
  await H.torch.run();
  assert.equal([...H.results.values()].filter(v => v.r === 'deleted').length, 2);
  assert.equal(H.kv.config.command, 'pause');
});

test('GraphQL endpoint gone → falls back to REST transparently', { timeout: 10000 }, async () => {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push(url);
    if (url.includes('/graphql/')) return resp(404, null);
    const id = decodeURIComponent(init.body.split('=')[1]);
    if (id === '1') return resp(404, { errors: [{ code: 144, message: 'No status found with that ID.' }] });
    return resp(200, { id_str: id });
  };
  const H = harness({ x: { fetch, calls, wasLimited: () => false } });
  H.kv.queue = [ids[0]];
  const done = H.torch.run();
  for (let k = 0; k < 100 && !H.results.size; k++) await new Promise(r => setTimeout(r, 30));
  H.kv.config.command = 'pause'; await done;
  assert.equal(H.results.get(ids[0])?.r, 'deleted');
  assert.equal(H.kv.agent.mode, 'rest');
});

test('simulation stops after a short sample (test limit, else 20)', { timeout: 10000 }, async () => {
  const H = harness({ config: { dryRun: true, testLimit: 3 } });
  await H.torch.run();
  assert.equal(H.kv.agent.session.dry, 3);
  assert.equal(H.kv.config.command, 'pause');
  assert.equal(H.results.size, 0);
});

test('preflight: X answering an idempotent success for the probe still means API mode', { timeout: 10000 }, async () => {
  const calls = [];
  const fetch = async (url, init) => { calls.push(JSON.parse(init.body).variables.tweet_id); return resp(200, { data: { delete_tweet: { tweet_results: {} } } }); };
  const H = harness({ x: { fetch, calls, wasLimited: () => false } });
  H.kv.queue = [ids[0]];
  const done = H.torch.run();
  for (let k = 0; k < 100 && !H.results.size; k++) await new Promise(r => setTimeout(r, 30));
  H.kv.config.command = 'pause'; await done;
  assert.equal(H.kv.agent.mode, 'api');
  assert.equal(H.kv.agent.preflight.d, 'Web API OK');
  assert.equal(H.results.get(ids[0])?.r, 'deleted');
});

test('cross-check: API says deleted but the reply is still online → switches to REST', { timeout: 15000 }, async () => {
  const calls = [], gone = new Set();
  const fetch = async (url, init) => {
    if (url.includes('/graphql/')) { calls.push('gql'); return resp(200, { data: { delete_tweet: { tweet_results: {} } } }); } // silently ignored
    const id = decodeURIComponent(init.body.split('=')[1]);
    calls.push('rest'); gone.add(id); return resp(200, { id_str: id });
  };
  const H = harness({ x: { fetch, calls, wasLimited: () => false }, verify: async id => (gone.has(id) ? 'gone' : 'exists') });
  H.kv.queue = [ids[0], ids[3]];
  const done = H.torch.run();
  for (let k = 0; k < 200 && H.results.size < 2; k++) await new Promise(r => setTimeout(r, 30));
  H.kv.config.command = 'pause'; await done;
  assert.equal(H.results.get(ids[0])?.r, 'deleted');
  assert.equal(H.results.get(ids[3])?.r, 'deleted');
  assert.ok(gone.has(ids[0]) && gone.has(ids[3]), 'really removed via REST');
  assert.equal(H.kv.agent.mode, 'rest');
  assert.ok(H.kv.agent.log.some(l => /still online/.test(l.d || '')), 'user is told why');
});

test('X rejects the session mid-run (HTTP 401) → Torch pauses, the rest of the queue stays queued', { timeout: 10000 }, async () => {
  const calls = []; let n = 0;
  const fetch = async (url, init) => {
    const id = JSON.parse(init.body).variables.tweet_id; calls.push(id);
    if (id === '1') return resp(200, { errors: [{ code: 144, message: 'No status found with that ID.' }] });
    if (++n <= 1) return resp(200, { data: { delete_tweet: { tweet_results: {} } } });
    return resp(401, { errors: [{ code: 32, message: 'Could not authenticate you.' }] });
  };
  const H = harness({ x: { fetch, calls, wasLimited: () => false } });
  H.kv.queue = [ids[0], ids[3], ids[4]];
  await H.torch.run();
  assert.equal(H.results.get(ids[0])?.r, 'deleted');
  assert.equal(H.results.size, 1, 'nothing marked failed');
  assert.equal(H.kv.config.command, 'pause');
  assert.equal(H.kv.agent.state, 'blocked');
  assert.match(H.kv.agent.msg, /rejected your session/);
});

test('preflight refused by X (401) → never starts, nothing deleted', { timeout: 10000 }, async () => {
  const fetch = async () => resp(401, { errors: [{ code: 32, message: 'Could not authenticate you.' }] });
  const H = harness({ x: { fetch, calls: [], wasLimited: () => false } });
  await H.torch.run();
  assert.equal(H.results.size, 0);
  assert.equal(H.kv.agent.preflight.ok, false);
  assert.equal(H.kv.agent.state, 'blocked');
  assert.equal(H.kv.config.command, 'pause');
});

test('the same failure over and over → Torch pauses instead of failing the whole queue', { timeout: 10000 }, async () => {
  const fetch = async (url, init) => {
    const id = JSON.parse(init.body).variables.tweet_id;
    if (id === '1') return resp(200, { errors: [{ code: 144, message: 'No status found with that ID.' }] });
    return resp(200, { errors: [{ code: 999, message: 'Something went wrong.' }] });
  };
  const H = harness({ x: { fetch, calls: [], wasLimited: () => false }, sleepCap: 5, maxFailStreak: 3 });
  H.kv.queue = ids.slice();
  await H.torch.run();
  assert.equal([...H.results.values()].filter(v => v.r === 'failed').length, 2, 'stops on the 3rd failure in a row');
  assert.equal(H.kv.config.command, 'pause');
  assert.equal(H.kv.agent.state, 'blocked');
});
