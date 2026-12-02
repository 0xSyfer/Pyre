// Import worker: dropped files → ZIP read → analysis → Brain training → IndexedDB.
// Runs off the main thread so the UI stays fluid while gigabytes are scanned.

import { openZip } from '../../shared/zip.js';
import { analyze } from '../../shared/analyze.js';
import { kv } from '../../shared/idb.js';
import { sparse } from '../../shared/brain.js';
import { DEFAULT_THRESHOLDS } from '../../shared/score.js';

const WANTED = /(^|\/)data\/(account|follower|following|community-tweet|deleted-tweets|tweets(-part\d+)?)\.js$|(^|\/)(account|follower|following|community-tweet|deleted-tweets|tweets(-part\d+)?)\.js$/;

self.onmessage = async ({ data }) => {
  const step = (label, f) => self.postMessage({ type: 'step', label, f });
  try {
    step('Opening the archive', 0);
    // Build a unified source over every dropped item: zips (one or several parts) and loose .js files
    const map = new Map(); // logical name → () => Promise<text>
    for (const f of data.files) {
      if (/\.zip$/i.test(f.name) || f.type === 'application/zip') {
        const z = await openZip(f);
        for (const name of z.entries.keys()) if (WANTED.test(name)) {
          const logical = 'data/' + name.split('/').pop();
          if (!map.has(logical)) map.set(logical, onBytes => z.text(name, onBytes));
        }
      } else if (/\.js$/i.test(f.name)) {
        const logical = 'data/' + f.name.split('/').pop();
        if (WANTED.test(logical)) map.set(logical, () => f.text());
      }
    }
    if (![...map.keys()].some(n => /tweets(-part\d+)?\.js$/.test(n))) throw new Error('No tweets.js found. Drop your X archive .zip (or its data/ folder).');
    const source = { names: [...map.keys()], text: (name, onBytes) => map.get(name)?.(onBytes) ?? null };
    let lastPost = 0;
    const ds = await analyze(source, { onStep: (label, f) => { const now = Date.now(); if (now - lastPost > 80 || f === 1) { lastPost = now; step(label, f); } } });
    step('Saving locally', 0.97);
    const prev = await kv.get('meta');
    await kv.set('dataset', ds);
    await kv.del('brain');
    await kv.set('guard', { at: Date.now(), w: sparse(ds.brain.w), vocab: ds.brain.vocab, thresholds: DEFAULT_THRESHOLDS });
    await kv.set('meta', { id: ds.id, n: ds.n, account: ds.report.account, archiveDate: ds.archiveDate, importedAt: Date.now(), ms: ds.ms, prevId: prev?.id || null });
    self.postMessage({ type: 'done', id: ds.id, n: ds.n, ms: ds.ms });
  } catch (e) {
    self.postMessage({ type: 'error', message: e?.message || String(e) });
  }
};
