// Pyre Studio server — static UI, dataset API, decisions, and the Torch execution bridge.
// Zero dependencies. Binds to 127.0.0.1 only.

import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { Worker } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { State, S_QUEUED, S_FAILED, STATUS_NAMES } from './state.js';
import { findArchiveCandidates } from './archive.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const TORCH_FILE = path.join(ROOT, 'torch', 'pyre-torch.user.js');
const LEASE_MS = 3 * 60_000;

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

export function createServer({ port = 7973, workspace = path.join(ROOT, 'workspace') } = {}) {
  fs.mkdirSync(workspace, { recursive: true });
  const state = new State(path.join(workspace, 'state.json'));
  const DS_FILE = path.join(workspace, 'dataset.json');

  let ds = null;            // dataset (columns)
  let dsGz = null;          // gzipped payload for the Studio
  let idIndex = new Map();  // tweet id -> row index
  let priority = null;      // Uint32Array of row indices: hottest first, then most recent
  const leases = new Map(); // id -> expiry
  const drySeen = new Set();
  let imp = { running: false, log: [], error: null, startedAt: 0 };
  let agent = { lastSeen: 0 };
  let candidates = [];
  let scanning = false; // one scan at a time: a stalled folder must not exhaust the fs thread pool
  const refreshCandidates = () => {
    if (scanning) return;
    scanning = true;
    findArchiveCandidates(os.homedir(), 6e5).then(c => { if (c) candidates = c.slice(0, 6); }).catch(() => {}).finally(() => { scanning = false; });
  };
  let runDeleted = 0;

  function loadDataset() {
    if (!fs.existsSync(DS_FILE)) { ds = null; dsGz = null; return; }
    const raw = fs.readFileSync(DS_FILE);
    ds = JSON.parse(raw.toString('utf8'));
    dsGz = zlib.gzipSync(raw, { level: 6 });
    idIndex = new Map(ds.cols.id.map((id, i) => [id, i]));
    const n = ds.n, heat = ds.cols.heat, ts = ds.cols.ts;
    priority = Uint32Array.from({ length: n }, (_, i) => i).sort((a, b) => heat[b] - heat[a] || ts[b] - ts[a]);
    console.log(`[pyre] dataset ${ds.id} · ${n.toLocaleString('fr-FR')} replies`);
  }
  loadDataset();
  // a `pyre import` run from the terminal while the Studio is open is picked up automatically
  fs.watchFile(DS_FILE, { interval: 2000 }, (cur, prev) => {
    if (cur.mtimeMs !== prev.mtimeMs && !imp.running) { try { loadDataset(); state.version++; } catch (e) { console.error('[pyre] reload', e.message); } }
  });

  function statusArray() {
    const n = ds ? ds.n : 0;
    const a = new Uint8Array(n);
    if (!ds) return a;
    for (const [id, code] of state.status) { const i = idIndex.get(id); if (i !== undefined) a[i] = code; }
    return a;
  }

  function today() { return new Date().toISOString().slice(0, 10); }

  function claim(n) {
    const t = state.torch;
    if (t.command !== 'run') return { ids: [], reason: 'paused' };
    if (!t.dryRun && (state.daily[today()] || 0) >= t.dailyCap) return { ids: [], reason: 'dailyCap' };
    const now = Date.now();
    for (const [id, exp] of leases) if (exp < now) leases.delete(id);
    if (!t.dryRun) {
      // never hand out more than the test limit / daily cap can absorb (in-flight leases count)
      let room = t.dailyCap - (state.daily[today()] || 0) - leases.size;
      if (t.testLimit > 0) room = Math.min(room, t.testLimit - runDeleted - leases.size);
      if (room <= 0) return { ids: [], reason: leases.size ? 'busy' : 'limit' };
      n = Math.min(n, room);
    }
    const out = [];
    const take = id => {
      if (state.get(id) !== S_QUEUED || leases.has(id) || (t.dryRun && drySeen.has(id))) return;
      out.push(id); leases.set(id, now + LEASE_MS);
    };
    if (priority) for (let k = 0; k < priority.length && out.length < n; k++) take(ds.cols.id[priority[k]]);
    // ids queued from an imported list that are not in this archive
    if (out.length < n) for (const [id, code] of state.status) { if (out.length >= n) break; if (code === S_QUEUED && !idIndex.has(id)) take(id); }
    return { ids: out, reason: out.length ? null : 'empty' };
  }

  function torchView() {
    const c = state.counts();
    const left = c.queued;
    const rate = state.torch.perMinute;
    return {
      config: state.torch, counts: c, today: state.daily[today()] || 0, daily: state.daily,
      agent: { ...agent, online: Date.now() - agent.lastSeen < 20_000 },
      etaHours: rate ? left / (rate * 60) : null, runDeleted,
      log: state.log.slice(-60).reverse(), version: state.version, inflight: leases.size,
    };
  }

  function configForAgent() {
    const a = ds?.report?.account || {};
    return { ...state.torch, runDeleted, accountId: a.id || null, handle: a.handle || null };
  }

  function startImport(source) {
    if (imp.running) throw new Error('Un import est déjà en cours.');
    imp = { running: true, log: [], error: null, startedAt: Date.now(), source };
    const w = new Worker(new URL('./importer.js', import.meta.url), {
      workerData: { pyreImport: true, source, workspace },
      resourceLimits: { maxOldGenerationSizeMb: 6144 },
    });
    w.on('message', m => {
      if (m.log) imp.log.push({ t: Date.now(), m: m.log });
      if (m.error) { imp.error = m.error; imp.running = false; }
      if (m.done) {
        try { loadDataset(); imp.log.push({ t: Date.now(), m: 'Prêt.' }); } catch (e) { imp.error = e.message; }
        imp.running = false; imp.done = m.done;
      }
    });
    w.on('error', e => { imp.error = e.message; imp.running = false; });
    w.on('exit', code => { if (imp.running) { imp.running = false; imp.error ||= `Import interrompu (code ${code})`; } });
  }

  // ─────────────────────────────── HTTP ───────────────────────────────
  const allowedHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);

  function send(res, code, body, headers = {}) {
    const isBuf = Buffer.isBuffer(body);
    const payload = isBuf || typeof body === 'string' ? body : JSON.stringify(body);
    res.writeHead(code, {
      'content-type': isBuf || typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
      'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers,
    });
    res.end(payload);
  }

  function readBody(req, limit = 64 * 1024 * 1024) {
    return new Promise((resolve, reject) => {
      const chunks = []; let size = 0;
      req.on('data', c => { size += c.length; if (size > limit) { reject(new Error('payload trop gros')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }
  const json = async req => { const s = await readBody(req); return s ? JSON.parse(s) : {}; };

  function serveStatic(res, file, extraHeaders = {}) {
    if (!file.startsWith(WEB + path.sep) && file !== TORCH_FILE) return send(res, 403, 'forbidden');
    fs.readFile(file, (err, buf) => {
      if (err) return send(res, 404, 'not found');
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', ...extraHeaders });
      res.end(buf);
    });
  }

  const routes = {
    'GET /api/meta': () => ({
      hasDataset: !!ds,
      dataset: ds && { id: ds.id, n: ds.n, generatedAt: ds.generatedAt, archiveDate: ds.archiveDate, source: ds.source, account: ds.report.account },
      candidates: (refreshCandidates(), candidates),
      import: { running: imp.running, error: imp.error, log: imp.log.slice(-30), startedAt: imp.startedAt },
      thresholds: state.thresholds, version: state.version, port,
    }),
    'POST /api/import': async req => { const { path: p } = await json(req); if (!p) throw new Error('Chemin manquant'); startImport(String(p)); return { ok: true }; },
    'GET /api/status': () => ({ ds: ds?.id, version: state.version, b64: Buffer.from(statusArray()).toString('base64') }),
    'POST /api/decide': async req => {
      const b = await json(req);
      if (!['burn', 'keep', 'clear'].includes(b.op)) throw new Error('op invalide');
      if (b.ds && ds && b.ds !== ds.id) throw new Error('Dataset obsolète — recharge la page.');
      const ids = b.ids ? b.ids.map(String) : (b.idx || []).map(i => ds.cols.id[i]).filter(Boolean);
      const changed = state.decide(ids, b.op);
      return { changed, counts: state.counts(), version: state.version };
    },
    'POST /api/queue/import-ids': async req => {
      const txt = await readBody(req);
      const ids = [...new Set(txt.split(/[^0-9]+/).filter(x => /^\d{5,25}$/.test(x)))];
      const changed = state.decide(ids, 'burn');
      return { found: ids.length, inArchive: ids.filter(id => idIndex.has(id)).length, changed, counts: state.counts() };
    },
    'POST /api/queue/retry-failed': () => {
      let n = 0;
      for (const [id, code] of state.status) if (code === S_FAILED) { state.status.set(id, S_QUEUED); state.failCount.delete(id); n++; }
      state.save(); return { requeued: n, counts: state.counts() };
    },
    'POST /api/queue/clear': () => {
      let n = 0;
      for (const [id, code] of [...state.status]) if (code === S_QUEUED) { state.status.delete(id); n++; }
      state.save(); return { cleared: n, counts: state.counts() };
    },
    'POST /api/thresholds': async req => {
      const b = await json(req);
      const burn = Math.max(1, Math.min(100, +b.burn || 60)), review = Math.max(0, Math.min(burn - 1, +b.review || 35));
      state.thresholds = { burn, review }; state.save(); return state.thresholds;
    },
    'GET /api/torch': () => torchView(),
    'POST /api/torch/config': async req => {
      const b = await json(req), t = state.torch;
      if (b.command === 'run' && t.command !== 'run') { runDeleted = 0; drySeen.clear(); }
      if (b.command) t.command = b.command === 'run' ? 'run' : 'pause';
      if (b.perMinute != null) t.perMinute = Math.max(1, Math.min(120, +b.perMinute));
      if (b.dailyCap != null) t.dailyCap = Math.max(1, Math.min(200000, +b.dailyCap));
      if (b.dryRun != null) t.dryRun = !!b.dryRun;
      if (b.testLimit != null) t.testLimit = Math.max(0, +b.testLimit | 0);
      if (b.mode) t.mode = b.mode === 'ui' ? 'ui' : 'api';
      state.save(); return torchView();
    },
    // ── called by the Torch userscript on x.com
    'POST /api/torch/claim': async req => {
      const b = await json(req);
      if (b.hb) agent = { ...b.hb, lastSeen: Date.now() };
      const r = claim(Math.max(1, Math.min(200, +b.n || 25)));
      return { ...r, config: configForAgent() };
    },
    'POST /api/torch/report': async req => {
      const b = await json(req);
      if (b.hb) agent = { ...b.hb, lastSeen: Date.now() };
      for (const x of b.results || []) {
        const id = String(x.id);
        leases.delete(id);
        if (x.r === 'dry') { drySeen.add(id); state.log.push({ t: Date.now(), id, r: 'dry' }); continue; }
        if (x.r === 'retry') continue; // lease released, will be claimed again
        state.report(id, x.r, x.d);
        if (x.r === 'deleted') runDeleted++;
      }
      const t = state.torch;
      if (t.command === 'run' && t.testLimit > 0 && runDeleted >= t.testLimit) {
        t.command = 'pause';
        state.log.push({ t: Date.now(), id: '', r: 'info', d: `Test terminé : ${runDeleted} suppressions. Vérifie sur X puis relance sans limite.` });
      }
      state.save();
      return { ok: true, config: configForAgent() };
    },
    'POST /api/torch/heartbeat': async req => {
      const b = await json(req);
      agent = { ...(b.hb || {}), lastSeen: Date.now() };
      if (b.event) { state.log.push({ t: Date.now(), id: '', r: b.event.r || 'info', d: String(b.event.d || '').slice(0, 200) }); state.save(); }
      if (b.pause) { state.torch.command = 'pause'; state.save(); }
      return { config: configForAgent() };
    },
  };

  const server = http.createServer(async (req, res) => {
    try {
      if (!allowedHosts.has(req.headers.host)) return send(res, 421, 'Pyre écoute uniquement sur localhost.');
      const url = new URL(req.url, `http://${req.headers.host}`);
      const p = url.pathname;

      if (p.startsWith('/api/')) {
        if (req.method !== 'GET') {
          // CSRF guard: browsers cannot send this custom header cross-origin without a preflight we never grant.
          if (req.headers['x-pyre'] !== '1') return send(res, 403, { error: 'missing x-pyre header' });
          const o = req.headers.origin;
          if (o && !/^(https?:\/\/(127\.0\.0\.1|localhost):\d+|(chrome|moz|safari-web)-extension:\/\/.*)$/.test(o)) return send(res, 403, { error: 'origin refusée' });
        }
        if (p === '/api/dataset') {
          if (!ds) return send(res, 404, { error: 'no dataset' });
          if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
            res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip', 'cache-control': 'no-store', 'x-dataset-id': ds.id });
            return res.end(dsGz);
          }
          return send(res, 200, fs.readFileSync(DS_FILE), { 'content-type': 'application/json' });
        }
        if (p === '/api/queue/export') {
          const want = url.searchParams.get('status') || 'queued';
          const code = STATUS_NAMES.indexOf(want);
          const out = [];
          if (priority) for (const i of priority) { const id = ds.cols.id[i]; if (state.get(id) === code) out.push(id); }
          for (const [id, c] of state.status) if (c === code && !idIndex.has(id)) out.push(id);
          return send(res, 200, out.join('\n') + '\n', { 'content-disposition': `attachment; filename="pyre-${want}-${out.length}.txt"` });
        }
        const h = routes[`${req.method} ${p}`];
        if (!h) return send(res, 404, { error: 'route inconnue' });
        const out = await h(req, url);
        return send(res, 200, out);
      }

      if (p === '/torch/pyre-torch.user.js') {
        // Tampermonkey/Violentmonkey detect *.user.js and offer the install.
        const src = fs.readFileSync(TORCH_FILE, 'utf8').replaceAll('__PYRE_PORT__', String(port));
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' });
        return res.end(src);
      }
      if (p === '/' || !path.extname(p)) return serveStatic(res, path.join(WEB, 'index.html'));
      return serveStatic(res, path.join(WEB, path.normalize(decodeURIComponent(p)).replace(/^([/\\])+/, '')));
    } catch (e) {
      send(res, 400, { error: e.message });
    }
  });

  const flush = () => { try { state.save(true); } catch {} };
  process.once('SIGINT', () => { flush(); process.exit(0); });
  process.once('SIGTERM', () => { flush(); process.exit(0); });

  return {
    server, state,
    close: () => new Promise(r => { fs.unwatchFile(DS_FILE); state.save(true); server.close(() => r()); server.closeAllConnections?.(); }),
    listen: () => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => resolve(`http://127.0.0.1:${port}`));
    }),
  };
}
