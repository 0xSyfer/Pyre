// Import pipeline: archive (.zip or folder) → workspace/dataset.json
// Runs inside a worker thread when launched from the Studio so the server stays responsive.

import fs from 'node:fs';
import path from 'node:path';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import { extractZip, findDataDir } from './archive.js';
import { analyze } from './analyze.js';

export async function runImport(source, workspace, onLog = () => {}) {
  const src = path.resolve(source.replace(/^~(?=$|\/)/, process.env.HOME || '~'));
  if (!fs.existsSync(src)) throw new Error(`Introuvable : ${src}`);
  let dataDir;
  if (fs.statSync(src).isDirectory()) {
    dataDir = findDataDir(src);
    if (!dataDir) throw new Error(`Pas de tweets.js dans ${src} (ni dans ${src}/data)`);
  } else if (/\.zip$/i.test(src)) {
    const dest = path.join(workspace, 'archive', path.basename(src).replace(/\.zip$/i, '').slice(0, 40));
    dataDir = await extractZip(src, dest, onLog);
  } else {
    throw new Error('Donne le chemin du .zip de ton archive X ou du dossier décompressé.');
  }
  onLog('Analyse et scoring des replies…');
  const ds = analyze(dataDir, { onLog });
  ds.source = src;
  fs.mkdirSync(workspace, { recursive: true });
  const out = path.join(workspace, 'dataset.json');
  fs.writeFileSync(out + '.tmp', JSON.stringify(ds));
  fs.renameSync(out + '.tmp', out);
  onLog(`Dataset écrit : ${ds.n.toLocaleString('fr-FR')} replies`);
  return { file: out, n: ds.n, id: ds.id };
}

if (!isMainThread && workerData?.pyreImport) {
  runImport(workerData.source, workerData.workspace, m => parentPort.postMessage({ log: m }))
    .then(r => parentPort.postMessage({ done: r }))
    .catch(e => parentPort.postMessage({ error: e.message }));
}
