// Executor bridge. Inside the Pyre extension, the app drives the background engine directly;
// on the plain website, analysis works fully and burning is offered through the extension.

import { kv, bus } from '../shared/idb.js';

export const inExtension = !!(globalThis.chrome?.runtime?.id);
export const DEFAULT_CONFIG = { command: 'pause', perMinute: 10, dailyCap: 12000, pace: 'balanced', dryRun: false, testLimit: 0, mode: 'api', accountId: null, handle: null };
// X publishes no deletion quota for its website; its developer API allows 50 deletes / 15 min (≈ 4 800/day).
export const PACES = {
  safe: { label: 'Careful', perMinute: 4, dailyCap: 4800, hint: 'The pace of X’s official API (50 per 15 min). Minimal risk.' },
  balanced: { label: 'Balanced', perMinute: 10, dailyCap: 12000, hint: 'About 600/h, 12,000/day. A good middle ground.' },
  fast: { label: 'Fast', perMinute: 25, dailyCap: 30000, hint: 'Follows the limit measured at X. Use it after a few days without rate limits.' },
};

export async function getConfig() { return { ...DEFAULT_CONFIG, ...((await kv.get('config')) || {}) }; }
export async function setConfig(patch) {
  const c = await kv.update('config', cur => ({ ...DEFAULT_CONFIG, ...(cur || {}), ...patch }));
  bus.postMessage({ type: 'config', config: c });
  if (inExtension) chrome.runtime.sendMessage({ type: 'config' }).catch?.(() => {});
  return c;
}
/** kind: 'full' (the real cleanup) · 'test' (10 real deletions, then pause) · 'dry' (simulate 10, delete nothing) */
export async function start(account, kind = 'full') {
  const run = kind === 'dry' ? { dryRun: true, testLimit: 10 } : kind === 'test' ? { dryRun: false, testLimit: 10 } : { dryRun: false, testLimit: 0 };
  const c = await setConfig({ ...run, command: 'run', accountId: account?.id || null, handle: account?.handle || null, startedAt: Date.now() });
  if (inExtension) await chrome.runtime.sendMessage({ type: 'start' }).catch(() => {});
  return c;
}
export const pause = () => setConfig({ command: 'pause' });
export const getAgent = async () => (await kv.get('agent')) || null;
export function onBus(cb) { const h = e => cb(e.data); bus.addEventListener('message', h); return () => bus.removeEventListener?.('message', h); }
export function openX() { window.open('https://x.com/home', '_blank', 'noopener'); }
