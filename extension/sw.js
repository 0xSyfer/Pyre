// Pyre extension — service worker: opens the app, runs Torch (the scheduler), feeds the Guard.
import { kv, results as R, bus } from './shared/idb.js';
import { DEFAULT_CONFIG } from './js/bridge.js';
import { createScheduler } from './scheduler.js';
import './shared/syfer-pro.js';

// Free plan and Pro (store builds only: an unpacked build has everything)
const P = globalThis.SyferPro;
P.listen();

const APP = chrome.runtime.getURL('index.html');

const store = {
  getConfig: async () => ({ ...DEFAULT_CONFIG, ...((await kv.get('config')) || {}) }),
  setConfig: async patch => { const c = await kv.update('config', cur => ({ ...DEFAULT_CONFIG, ...(cur || {}), ...patch })); bus.postMessage({ type: 'config', config: c }); return c; },
  getQueue: () => kv.get('queue'),
  allResults: () => R.all(),
  putResult: (id, rec) => R.put(id, rec),
  getAgent: () => kv.get('agent'),
  setAgent: a => kv.set('agent', a),
  limit: async () => { await P.ready(); return P.cap('burn'); }, // the free plan's deletions a day
};

const isX = u => /^https:\/\/(x|twitter)\.com\//.test(u || '');
function waitComplete(tabId, ms = 30000) {
  return new Promise(resolve => {
    const done = () => { chrome.tabs.onUpdated.removeListener(on); clearTimeout(t); resolve(); };
    const on = (id, info) => { if (id === tabId && info.status === 'complete') done(); };
    const t = setTimeout(done, ms);
    chrome.tabs.onUpdated.addListener(on);
  });
}
const tabs = {
  async ensure(prev) {
    if (prev) { try { const t = await chrome.tabs.get(prev); if (isX(t.url)) return prev; } catch {} }
    const list = await chrome.tabs.query({ url: ['https://x.com/*', 'https://twitter.com/*'] });
    if (list.length) return (list.find(t => t.active) || list[0]).id;
    const t = await chrome.tabs.create({ url: 'https://x.com/home', active: false, pinned: true });
    await waitComplete(t.id);
    return t.id;
  },
  async send(tabId, msg) {
    const attempt = () => Promise.race([chrome.tabs.sendMessage(tabId, msg), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 60000))]);
    try { return await attempt(); }
    catch (e) {
      if (!/Receiving end|Could not establish/i.test(e.message)) throw e;
      await chrome.scripting.executeScript({ target: { tabId }, files: ['content.js'] });
      await new Promise(r => setTimeout(r, 800));
      return attempt();
    }
  },
};

// Independent check through X's public embed CDN: is this reply still online?
async function verify(id) {
  const token = ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
  const r = await fetch(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&token=${token}&lang=en`, { cache: 'no-store' });
  if (r.status === 404) return 'gone';
  if (!r.ok) return 'unknown';
  const j = await r.json().catch(() => null);
  if (!j || j.__typename === 'TweetTombstone' || j.tombstone) return 'gone';
  return j.id_str === id ? 'exists' : 'unknown';
}

const torch = createScheduler({ store, tabs, verify, broadcast: m => bus.postMessage(m) });
const maybeRun = async () => { const c = await store.getConfig(); if (c.command === 'run' && !torch.isRunning()) torch.run(); };

bus.addEventListener('message', e => { if (e.data?.type === 'queue') torch.queueChanged(); if (e.data?.type === 'config') maybeRun(); });

async function openApp() {
  const [t] = await chrome.tabs.query({ url: APP + '*' });
  if (t) { await chrome.tabs.update(t.id, { active: true }); await chrome.windows.update(t.windowId, { focused: true }); }
  else await chrome.tabs.create({ url: APP });
}
chrome.action.onClicked.addListener(openApp);
chrome.runtime.onInstalled.addListener(d => { if (d.reason === 'install') openApp(); chrome.alarms.create('pyre-tick', { periodInMinutes: 0.5 }); });
chrome.runtime.onStartup.addListener(() => { chrome.alarms.create('pyre-tick', { periodInMinutes: 0.5 }); maybeRun(); });
chrome.alarms.onAlarm.addListener(a => { if (a.name === 'pyre-tick') maybeRun(); });

let guardCache = null;
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.__syferPro) return false; // Syfer Pro's own messages
  (async () => {
    if (msg?.type === 'start' || msg?.type === 'config') { await maybeRun(); return { ok: true }; }
    if (msg?.type === 'fetchText') {
      if (!/^https:\/\/abs\.twimg\.com\//.test(msg.url)) return { ok: false, error: 'url refused' };
      const r = await fetch(msg.url); return r.ok ? { ok: true, text: await r.text() } : { ok: false, error: 'HTTP ' + r.status };
    }
    if (msg?.type === 'guard') {
      await P.ready();
      if (!P.can('guard')) return null; // Guard comes with Pro
      const g = await kv.get('guard');
      if (!g) return null;
      if (!guardCache || guardCache.at !== g.at) guardCache = g;
      return guardCache;
    }
    return undefined;
  })().then(reply, e => reply({ ok: false, error: e.message }));
  return true;
});
