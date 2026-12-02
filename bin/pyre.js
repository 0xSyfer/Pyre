#!/usr/bin/env node
// Pyre CLI
//   pyre / pyre serve [--port 7973] [--no-open]   → serve the web app locally (the same app the extension embeds)
//   pyre build                                     → dist/extension (load unpacked) + dist/pyre-extension.zip
//   pyre analyze <archive.zip|dir>                 → print the diagnostic in the terminal (dev)

import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web'), EXT = path.join(ROOT, 'extension'), DIST = path.join(ROOT, 'dist'), RELEASE = path.join(ROOT, 'release');
const args = process.argv.slice(2);
const cmd = args[0] && !args[0].startsWith('-') ? args.shift() : 'serve';
const flag = (name, def) => { const i = args.indexOf(name); return i >= 0 ? (args[i + 1] && !args[i + 1].startsWith('-') ? args[i + 1] : true) : def; };
const ember = s => `\x1b[38;5;208m${s}\x1b[0m`, dim = s => `\x1b[2m${s}\x1b[0m`;

function build() {
  // dist/ IS the extension: drop that folder on chrome://extensions (manifest.json at its root)
  const out = DIST;
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  fs.cpSync(WEB, out, { recursive: true });
  fs.cpSync(EXT, out, { recursive: true });
  fs.mkdirSync(RELEASE, { recursive: true });
  const zip = path.join(RELEASE, 'pyre-extension.zip');
  fs.rmSync(zip, { force: true });
  const z = spawnSync('zip', ['-qr', '-X', zip, '.'], { cwd: out });
  const files = fs.readdirSync(out, { recursive: true }).filter(f => fs.statSync(path.join(out, f)).isFile()).length;
  console.log(`${ember('🔥 Extension ready')}  ${files} files\n  ${path.relative(process.cwd(), out) || '.'}/   ← drop this folder on chrome://extensions (Developer mode on)`);
  if (z.status === 0) console.log(`  ${path.relative(process.cwd(), zip)}   ← to share`); else console.log(dim('  (zip unavailable: folder only)'));
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.zip': 'application/zip' };
function serve() {
  const port = +flag('--port', process.env.PYRE_PORT || 7973);
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const server = http.createServer((req, res) => {
    if (!hosts.has(req.headers.host)) { res.writeHead(421); return res.end('localhost only'); }
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p === '/pyre-extension.zip') {
      const z = path.join(RELEASE, 'pyre-extension.zip');
      if (!fs.existsSync(z)) build();
      res.writeHead(200, { 'content-type': MIME['.zip'], 'content-disposition': 'attachment; filename="pyre-extension.zip"' });
      return fs.createReadStream(z).pipe(res);
    }
    if (p === '/') p = '/index.html';
    const file = path.join(WEB, path.normalize(p).replace(/^([/\\])+/, ''));
    if (!file.startsWith(WEB + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache', 'x-content-type-options': 'nosniff' });
      res.end(buf);
    });
  });
  server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `✖ Port ${port} in use: Pyre may already be running at http://127.0.0.1:${port}` : '✖ ' + e.message); process.exit(1); });
  server.listen(port, '127.0.0.1', () => {
    const url = `http://127.0.0.1:${port}`;
    console.log(`\n  ${ember('▲ PYRE')}  ${dim('burn the noise · feed the Phoenix')}\n\n  App        ${url}\n  Extension  npm run build → dist/\n\n  ${dim('Everything runs in the browser. Ctrl+C to stop.')}\n`);
    if (!flag('--no-open', false) && process.platform === 'darwin') spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  });
}

async function analyzeCmd() {
  const src = args.find(a => !a.startsWith('-'));
  if (!src) { console.error('Usage: pyre analyze <archive.zip | folder>'); process.exit(1); }
  const { analyze } = await import('../web/shared/analyze.js');
  const { openZip } = await import('../web/shared/zip.js');
  const { fileBlob } = await import('../src/fileblob.js');
  let source;
  if (fs.statSync(src).isDirectory()) {
    const dir = fs.existsSync(path.join(src, 'data')) ? path.join(src, 'data') : src;
    source = { names: fs.readdirSync(dir).map(f => 'data/' + f), text: async n => fs.readFileSync(path.join(dir, n.split('/').pop()), 'utf8') };
  } else { const z = await openZip(fileBlob(src)); source = { names: [...z.entries.keys()], text: z.text }; }
  let last = '';
  const d = await analyze(source, { onStep: l => { if (l !== last) { last = l; process.stdout.write(dim('· ' + l + '\n')); } } });
  const { tierOf } = await import('../web/shared/score.js');
  const t = [0, 0, 0]; for (let i = 0; i < d.n; i++) t[tierOf(d.cols.score[i], d.cols.prot[i])]++;
  const pct = x => (100 * x / d.n).toFixed(1) + '%';
  console.log(`\n${ember('▲ PYRE')} @${d.report.account.handle} · ${d.n.toLocaleString('en-US')} replies · ${(d.ms / 1000).toFixed(1)} s`);
  console.log(`  Burn ${t[0].toLocaleString('en-US')} (${pct(t[0])}) · Review ${t[1].toLocaleString('en-US')} (${pct(t[1])}) · Keep ${t[2].toLocaleString('en-US')} (${pct(t[2])})`);
  console.log('  Learned noise: ' + d.report.learned.noise.slice(0, 10).map(w => w.t).join(', '));
  console.log('  Learned value: ' + d.report.learned.value.slice(0, 10).map(w => w.t).join(', '));
}

if (cmd === 'build') build();
else if (cmd === 'serve') serve();
else if (cmd === 'analyze') await analyzeCmd();
else console.log('Commands: pyre serve [--port 7973] · pyre build · pyre analyze <archive>');
