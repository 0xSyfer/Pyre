// Torch scheduler — the background engine (extension service worker).
// Paces deletions, talks to the x.com tab, honors rate limits, test limit, daily cap and the
// account guard, records results. Dependencies are injected so it runs in Node tests too.
//
// store:  getConfig() · setConfig(patch) · getQueue() · allResults() → Map · putResult(id, rec)
//         getAgent() · setAgent(agent) · limit() → the plan's deletions a day (optional, Infinity on Pro)
// tabs:   ensure(prevTabId) → tabId|null · send(tabId, msg) → Promise<response>
// broadcast(msg)

const FINAL = new Set(['deleted', 'gone', 'notmine', 'failed']);
const LADDER = ['api', 'rest', 'ui'];
// X refusing the session or the account: never burn the queue into "failed", stop and say why
const STOP = {
  auth: 'X rejected your session: reload x.com, log in again, then Resume',
  locked: 'X temporarily locked your account: open x.com, complete its check, then Resume',
  automated: 'X flagged the requests as automated: wait a few hours, switch to Careful, then Resume',
};
const clock = t => new Date(t).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });

export function createScheduler({ store, tabs, verify = null, broadcast = () => {}, now = () => Date.now(), sleep = ms => new Promise(r => setTimeout(r, ms)), maxFailStreak = 12 }) {
  let running = false, queueDirty = true;
  let agent = null, agentSaveAt = 0;
  const day = () => new Date(now()).toISOString().slice(0, 10);

  async function setAgent(patch, force) {
    agent = { ...agent, ...patch, lastSeen: now() };
    agent.today = agent.daily?.[day()] || 0;
    broadcast({ type: 'agent', agent });
    if (force || now() - agentSaveAt > 1500) { agentSaveAt = now(); await store.setAgent(agent); }
  }
  function log(r, id, d) { agent.log = [...(agent.log || []).slice(-79), { t: now(), r, id: id || '', d: d ? String(d).slice(0, 160) : undefined }]; }
  async function stop(msg, logMsg) {
    if (logMsg) log('warn', '', logMsg);
    await store.setConfig({ command: 'pause' });
    await setAgent({ state: 'blocked', msg }, true);
  }

  async function run() {
    if (running) return;
    running = true;
    try {
      agent = { session: { deleted: 0, gone: 0, notmine: 0, failed: 0, dry: 0 }, daily: {}, log: [], ...(await store.getAgent()) };
      agent.session = { deleted: 0, gone: 0, notmine: 0, failed: 0, dry: 0 };
      const results = await store.allResults();
      let queue = [], cursor = 0, tabId = null, preflighted = false, lastAt = 0, until = agent.until || 0;
      const fails = new Map(), drySeen = new Set();
      let forced = null, verified = 0, failStreak = 0; // forced: method imposed after a failed cross-check
      let cfg = await store.getConfig();
      let runDeleted = cfg.startedAt && cfg.startedAt === agent.runStartedAt ? agent.runDeleted || 0 : 0;
      agent.runStartedAt = cfg.startedAt; agent.runDeleted = runDeleted;

      while (true) {
        cfg = await store.getConfig();
        if (cfg.command !== 'run') { await setAgent({ state: 'paused', msg: 'Paused' }, true); break; }
        if (until > now()) { await setAgent({ state: 'ratelimit', until, msg: `X rate limit: resuming at ${clock(until)}` }); await sleep(Math.min(20000, until - now() + 50)); continue; }
        const planCap = store.limit ? await store.limit() : Infinity;
        if (!cfg.dryRun && (agent.daily[day()] || 0) >= Math.min(cfg.dailyCap, planCap)) {
          const free = planCap < cfg.dailyCap;
          await setAgent({ state: 'idle', msg: free ? `Free plan: ${planCap} deletions a day. Resuming tomorrow, or go Pro for no limit.` : `Daily cap reached (${cfg.dailyCap}): resuming tomorrow` }, true);
          await sleep(60000); continue;
        }

        // x.com tab with the content script
        tabId = await tabs.ensure(tabId);
        if (!tabId) { await setAgent({ state: 'offline', msg: 'Opening x.com…' }); await sleep(3000); continue; }
        const hello = await tabs.send(tabId, { type: 'hello' }).catch(() => null);
        if (!hello) { tabId = null; await sleep(1500); continue; }
        if (cfg.accountId && hello.user && hello.user !== cfg.accountId) {
          await stop(`Log in on x.com as @${cfg.handle}`, `Logged-in account ≠ @${cfg.handle}: Torch won’t run`);
          await setAgent({ user: hello.user }, true);
          break;
        }
        if (!preflighted) {
          const pf = await tabs.send(tabId, { type: 'preflight' }).catch(e => ({ ok: false, d: e.message }));
          preflighted = true;
          log('info', '', `Torch ready · ${pf.d}`);
          await setAgent({ preflight: { ok: pf.ok, d: pf.d }, mode: pf.mode, user: hello.user }, true);
          if (pf.until) until = pf.until;
          if (!pf.ok) { await stop(pf.d); break; }
          continue;
        }

        if (queueDirty || cursor >= queue.length) { queue = await store.getQueue() || []; cursor = 0; queueDirty = false; }
        while (cursor < queue.length && (FINAL.has(results.get(queue[cursor])?.r) || (cfg.dryRun && drySeen.has(queue[cursor])))) cursor++;
        if (cursor >= queue.length) {
          if (cfg.dryRun && drySeen.size) { log('info', '', `Simulation finished: ${drySeen.size} replies checked, nothing deleted`); await store.setConfig({ command: 'pause' }); await setAgent({ state: 'paused', msg: 'Simulation finished' }, true); break; }
          await setAgent({ state: 'idle', msg: 'Queue empty' }, true); await sleep(4000); queueDirty = true; continue;
        }
        const id = queue[cursor];
        // pace = the chosen rhythm, but never more than 80 % of the budget X itself announces
        let gap = 60000 / Math.max(1, cfg.perMinute);
        const rl = agent.rl;
        if (rl && rl.limit && rl.resetAt > now()) {
          const usable = Math.max(0, rl.remaining - Math.ceil(rl.limit * 0.2));
          const minutesLeft = Math.max(0.25, (rl.resetAt - now()) / 60000);
          gap = usable > 0 ? Math.max(gap, 60000 / (usable / minutesLeft)) : Math.max(gap, rl.resetAt - now() + 1000);
        }
        const wait = lastAt + gap - now();
        await setAgent({ state: 'running', msg: cfg.dryRun ? 'Simulation: nothing is deleted' : 'Deleting', mode: agent.mode });
        if (wait > 0) await sleep(wait);
        lastAt = now();
        const res = await tabs.send(tabId, { type: 'delete', id, opts: { dryRun: cfg.dryRun, mode: forced || cfg.mode } }).catch(e => ({ r: 'transient', d: e.message, lost: true }));
        if (res.switched) { log('info', '', `Method switched → ${res.switched.toUpperCase()}`); agent.mode = res.switched; }
        if (res.rl && res.rl.limit) agent.rl = { ...res.rl, at: now() };

        if (res.r === 'ratelimit') { until = res.until || now() + 15 * 60e3; log('warn', '', `X rate limit: pausing until ${clock(until)}`); await setAgent({ until }, true); continue; }
        if (STOP[res.r]) { await stop(STOP[res.r], `${res.d || res.r}: Torch paused, the queue is untouched`); break; }
        if (res.r === 'navigate' || res.lost) { tabId = res.lost ? null : tabId; await sleep(2500); continue; }
        if (res.r === 'dry') {
          drySeen.add(id); agent.session.dry++; log('dry', id); cursor++;
          // a simulation is a quick end-to-end check, not a full pass over 200k replies
          const cap = cfg.testLimit > 0 ? cfg.testLimit : 20;
          if (drySeen.size >= cap) {
            log('info', '', `Simulation OK: ${drySeen.size} replies checked, session and method verified, nothing deleted`);
            await store.setConfig({ command: 'pause' });
            await setAgent({ state: 'paused', msg: 'Simulation passed: start the real burn when ready' }, true);
            break;
          }
          continue;
        }
        if (res.r === 'transient' || res.r === 'failed') {
          const n = (fails.get(id) || 0) + 1; fails.set(id, n);
          if (n < 3) { await sleep(2000 * n); continue; }
          res.r = 'failed';
          // the same error over and over is X saying no, not a bad reply: stop before the whole queue fails
          if (++failStreak >= maxFailStreak) { await stop(`${failStreak} failures in a row (${res.d || 'unknown error'}): check x.com, then Resume`, `Too many failures in a row: Torch paused, ${failStreak - 1} earlier ones can be retried`); break; }
        } else failStreak = 0;
        // X acknowledges deletes even for ids that do not exist: cross-check that the reply is really gone
        if (res.r === 'deleted' && verify && (verified < 3 || runDeleted % 250 === 0)) {
          await sleep(1500);
          const v = await verify(id).catch(() => 'unknown');
          if (v === 'exists') {
            const cur = forced || (agent.mode === 'rest' ? 'rest' : agent.mode === 'ui' ? 'ui' : 'api');
            const next = LADDER[LADDER.indexOf(cur) + 1];
            if (!next) { await stop('Deletions aren’t taking effect: Torch stopped for safety', 'X confirms but the reply stays online, whatever the method'); break; }
            forced = next; agent.mode = next;
            log('warn', id, `X confirmed but the reply is still online → method ${next.toUpperCase()}`);
            await setAgent({ mode: next }, true);
            continue; // retry the same reply with the next method
          }
          if (v === 'gone') { verified++; if (verified === 1) log('info', id, 'Verified: the reply is really gone from X'); }
        }
        // final outcome
        const rec = { r: res.r, t: now(), d: res.d };
        results.set(id, rec);
        await store.putResult(id, rec);
        agent.session[res.r] = (agent.session[res.r] || 0) + 1;
        if (res.r === 'deleted') { agent.daily[day()] = (agent.daily[day()] || 0) + 1; runDeleted++; agent.runDeleted = runDeleted; }
        log(res.r, id, res.d);
        broadcast({ type: 'result', id, r: res.r });
        cursor++;
        if (res.rl && res.rl.remaining != null && res.rl.remaining <= 1 && res.rl.resetAt) until = res.rl.resetAt + 2000;
        if (!cfg.dryRun && cfg.testLimit > 0 && runDeleted >= cfg.testLimit) {
          log('info', '', `Test finished: ${runDeleted} deletions. Check your profile, then start without a limit.`);
          await store.setConfig({ command: 'pause' });
          await setAgent({ state: 'paused', msg: `Test of ${runDeleted} finished: check, then start again` }, true);
          break;
        }
        await setAgent({});
      }
    } finally {
      running = false;
      if (agent) await store.setAgent(agent);
    }
  }

  return { run, isRunning: () => running, queueChanged: () => { queueDirty = true; } };
}
