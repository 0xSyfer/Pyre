// Read an X (Twitter) data archive — from the .zip or from an extracted folder.
// Only the data files Pyre needs are extracted (the media folders can weigh many GB).

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const NEEDED = [
  'data/manifest.js', 'data/account.js', 'data/profile.js', 'data/verified.js',
  'data/follower.js', 'data/following.js', 'data/block.js', 'data/mute.js',
  'data/tweets.js', 'data/tweets-part*.js', 'data/community-tweet.js',
  'data/deleted-tweets.js', 'data/note-tweet.js',
];

/** Extract the needed files of `zipPath` into `destDir`. Resolves to the data/ folder. */
export function extractZip(zipPath, destDir, onLog = () => {}) {
  fs.mkdirSync(destDir, { recursive: true });
  return new Promise((resolve, reject) => {
    onLog(`Extraction des fichiers de données depuis ${path.basename(zipPath)}…`);
    const p = spawn('unzip', ['-o', '-q', zipPath, ...NEEDED, '-d', destDir], { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { err += d; });
    p.on('error', e => reject(new Error(`unzip introuvable (${e.message}). Décompresse l'archive puis importe le dossier.`)));
    p.on('close', code => {
      // 11 = some optional pattern matched nothing (e.g. no tweets-part files) — fine.
      if (code !== 0 && code !== 11) return reject(new Error(`unzip a échoué (code ${code}) : ${err.trim().slice(0, 400)}`));
      const data = path.join(destDir, 'data');
      if (!fs.existsSync(path.join(data, 'tweets.js'))) return reject(new Error("Aucun data/tweets.js dans l'archive — est-ce bien une archive X ?"));
      resolve(data);
    });
  });
}

/** Find the data/ folder of an extracted archive (accepts the root, data/ itself, or a zip). */
export function findDataDir(p) {
  const cands = [p, path.join(p, 'data')];
  for (const c of cands) if (fs.existsSync(path.join(c, 'tweets.js'))) return c;
  return null;
}

/** Parse a `window.YTD.xxx.partN = [...]` file. Missing file → []. */
export function readYTD(dataDir, name) {
  const f = path.join(dataDir, name);
  if (!fs.existsSync(f)) return [];
  const s = fs.readFileSync(f, 'utf8');
  const i = s.indexOf('[');
  if (i < 0) return [];
  return JSON.parse(s.slice(i));
}

export function tweetFiles(dataDir) {
  return fs.readdirSync(dataDir)
    .filter(f => /^tweets(-part\d+)?\.js$/.test(f))
    .sort((a, b) => (a === 'tweets.js' ? -1 : b === 'tweets.js' ? 1 : a.localeCompare(b, 'en', { numeric: true })));
}

/**
 * Suggest archives sitting in the usual places (Desktop, Downloads).
 * Async + time-boxed: on macOS the first access to these folders can wait on a privacy prompt,
 * and that must never freeze the server.
 */
export async function findArchiveCandidates(home, timeoutMs = 2500) {
  const scan = async () => {
    const out = [];
    for (const dir of ['Desktop', 'Downloads']) {
      const d = path.join(home, dir);
      let items = [];
      try { items = await fs.promises.readdir(d); } catch { continue; }
      for (const f of items) {
        if (/^twitter-.*\.zip$/i.test(f) || /^twitter-\d{4}-\d{2}-\d{2}/i.test(f)) {
          const full = path.join(d, f);
          try { const st = await fs.promises.stat(full); out.push({ path: full, size: st.size, mtime: st.mtimeMs, dir: st.isDirectory() }); } catch {}
        }
      }
    }
    return out.sort((a, b) => b.mtime - a.mtime);
  };
  return Promise.race([scan(), new Promise(r => setTimeout(() => r(null), timeoutMs))]);
}
