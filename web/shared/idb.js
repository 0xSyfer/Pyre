// Tiny IndexedDB layer shared by the app, its workers and the extension service worker
// (same origin inside the extension). Everything Pyre knows lives here, on this device.
//
//   kv       dataset · decisions · labels · queue · config · brain · agent
//   results  tweet id → { r: 'deleted'|'gone'|'notmine'|'failed', t, d, n }

const DB = 'pyre', VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('results')) db.createObjectStore('results');
    };
    req.onsuccess = () => { const db = req.result; db.onversionchange = () => { db.close(); dbp = null; }; resolve(db); };
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

function tx(store, mode, fn) {
  return open().then(db => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let out;
    Promise.resolve(fn(s)).then(v => { out = v; });
    t.oncomplete = () => resolve(out);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('transaction abort'));
  }));
}
const req2p = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export const kv = {
  get: key => tx('kv', 'readonly', s => req2p(s.get(key))),
  set: (key, val) => tx('kv', 'readwrite', s => { s.put(val, key); }),
  del: key => tx('kv', 'readwrite', s => { s.delete(key); }),
  /** read-modify-write in one transaction */
  update: (key, fn) => tx('kv', 'readwrite', async s => { const cur = await req2p(s.get(key)); const next = fn(cur); s.put(next, key); return next; }),
};

export const results = {
  put: (id, rec) => tx('results', 'readwrite', s => { s.put(rec, id); }),
  putMany: list => tx('results', 'readwrite', s => { for (const [id, rec] of list) s.put(rec, id); }),
  get: id => tx('results', 'readonly', s => req2p(s.get(id))),
  delMany: ids => tx('results', 'readwrite', s => { for (const id of ids) s.delete(id); }),
  /** Map id → record */
  all: () => tx('results', 'readonly', async s => {
    const [keys, vals] = await Promise.all([req2p(s.getAllKeys()), req2p(s.getAll())]);
    const m = new Map(); keys.forEach((k, i) => m.set(k, vals[i])); return m;
  }),
  clear: () => tx('results', 'readwrite', s => { s.clear(); }),
  count: () => tx('results', 'readonly', s => req2p(s.count())),
};

export async function wipe() {
  await tx('kv', 'readwrite', s => { s.clear(); });
  await results.clear();
}

/** Live channel between the app tabs, the workers and the extension service worker. */
export const bus = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('pyre') : { postMessage() {}, addEventListener() {} };
