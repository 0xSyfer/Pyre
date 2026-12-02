// Pyre state — decisions (burn/keep) and execution results, keyed by tweet id so they
// survive re-imports. Persisted atomically to workspace/state.json.

import fs from 'node:fs';
import path from 'node:path';

// Status codes, aligned with web/js/data.js
export const S_NONE = 0, S_QUEUED = 1, S_KEPT = 2, S_DELETED = 3, S_GONE = 4, S_NOTMINE = 5, S_FAILED = 6;
export const STATUS_NAMES = ['none', 'queued', 'kept', 'deleted', 'gone', 'notmine', 'failed'];
const FINAL = new Set([S_DELETED, S_GONE, S_NOTMINE]);

export const DEFAULT_TORCH = {
  command: 'pause',      // 'run' | 'pause' — what the Torch userscript should be doing
  perMinute: 20,         // pacing (≈ 1 200 / h). Raised/lowered from the Studio.
  dailyCap: 12000,
  dryRun: true,          // safe by default: the first run only simulates
  testLimit: 10,         // stop after N deletions on a run (0 = no limit)
  mode: 'api',           // 'api' (fast, GraphQL) | 'ui' (fallback: clicks through x.com)
};

export class State {
  constructor(file) {
    this.file = file;
    this.status = new Map();   // id -> code
    this.failCount = new Map();
    this.thresholds = { burn: 60, review: 35 };
    this.torch = { ...DEFAULT_TORCH };
    this.log = [];             // recent execution events (ring)
    this.daily = {};           // yyyy-mm-dd -> deleted count
    this.version = 0;
    this._t = null;
    this.load();
  }

  load() {
    if (!fs.existsSync(this.file)) return;
    try {
      const j = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      for (const [name, ids] of Object.entries(j.byStatus || {})) {
        const code = STATUS_NAMES.indexOf(name);
        if (code > 0) for (const id of ids) this.status.set(id, code);
      }
      this.failCount = new Map(Object.entries(j.failCount || {}));
      Object.assign(this.thresholds, j.thresholds || {});
      Object.assign(this.torch, j.torch || {}, { command: 'pause' }); // never auto-resume after a restart
      this.log = j.log || [];
      this.daily = j.daily || {};
      this.version = j.version || 0;
    } catch (e) {
      console.error('[pyre] state.json illisible, sauvegarde conservée :', e.message);
      fs.copyFileSync(this.file, this.file + '.corrupt-' + Date.now());
    }
  }

  save(now = false) {
    this.version++;
    clearTimeout(this._t);
    const write = () => {
      const byStatus = {};
      for (const [id, code] of this.status) (byStatus[STATUS_NAMES[code]] ||= []).push(id);
      const j = {
        v: 1, version: this.version, savedAt: new Date().toISOString(), byStatus,
        failCount: Object.fromEntries(this.failCount), thresholds: this.thresholds, torch: this.torch,
        log: this.log.slice(-300), daily: this.daily,
      };
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(j));
      fs.renameSync(tmp, this.file);
    };
    if (now) write(); else this._t = setTimeout(write, 800);
  }

  get(id) { return this.status.get(id) || S_NONE; }

  /** Apply a Studio decision. Final states (already deleted…) are never overwritten. */
  decide(ids, op) {
    let changed = 0;
    for (const id of ids) {
      const cur = this.get(id);
      if (FINAL.has(cur)) continue;
      const next = op === 'burn' ? S_QUEUED : op === 'keep' ? S_KEPT : S_NONE;
      if (cur === next) continue;
      if (next === S_NONE) this.status.delete(id); else this.status.set(id, next);
      if (op !== 'burn') this.failCount.delete(id);
      changed++;
    }
    if (changed) this.save();
    return changed;
  }

  /** Record a Torch result. */
  report(id, result, detail) {
    const cur = this.get(id);
    if (FINAL.has(cur)) return;
    const map = { deleted: S_DELETED, gone: S_GONE, notmine: S_NOTMINE };
    if (map[result]) {
      this.status.set(id, map[result]);
      this.failCount.delete(id);
      if (result === 'deleted') { const d = new Date().toISOString().slice(0, 10); this.daily[d] = (this.daily[d] || 0) + 1; }
    } else if (result === 'failed') {
      const n = (+this.failCount.get(id) || 0) + 1;
      this.failCount.set(id, n);
      if (n >= 3) this.status.set(id, S_FAILED); // parked — "Réessayer les échecs" puts it back
    }
    this.log.push({ t: Date.now(), id, r: result, d: detail ? String(detail).slice(0, 160) : undefined });
    if (this.log.length > 600) this.log.splice(0, this.log.length - 300);
  }

  counts() {
    const c = { queued: 0, kept: 0, deleted: 0, gone: 0, notmine: 0, failed: 0 };
    for (const code of this.status.values()) c[STATUS_NAMES[code]]++;
    return c;
  }
}
