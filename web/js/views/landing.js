// Landing — drop your X archive, watch Pyre read, learn and decide. Everything stays on this device.

import { h, fmt, I, LOGO, toast, confirmModal } from '../ui.js';
import { D } from '../data.js';
import { wipe, bus } from '../../shared/idb.js';

let root = null, worker = null;

export function mount(el, ctx) {
  root = h('div', { class: 'landing' });
  const fileIn = h('input', { type: 'file', accept: '.zip,.js,application/zip', multiple: true, hidden: true, onchange: e => go([...e.target.files]) });
  const dirIn = h('input', { type: 'file', hidden: true, webkitdirectory: true, onchange: e => go([...e.target.files]) });
  const zone = h('div', { class: 'drop', tabindex: 0, role: 'button', 'aria-label': 'Drop or choose your X archive', onclick: e => { if (!e.target.closest('button')) fileIn.click(); }, onkeydown: e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileIn.click(); } } },
    h('div', { class: 'drop-ic', html: I.drop }),
    h('div', { class: 'drop-t' }, 'Drop your X archive here'),
    h('div', { class: 'drop-s' }, 'The .zip file, even several GB, or its unzipped folder'),
    h('div', { class: 'row wrap', style: { justifyContent: 'center', marginTop: '14px', gap: '8px' } },
      h('button', { class: 'btn fire', onclick: () => fileIn.click() }, 'Choose file'),
      h('button', { class: 'btn', onclick: () => dirIn.click() }, 'Choose folder')),
    fileIn, dirIn);
  const progress = h('div', { class: 'imp', hidden: true });

  ['dragenter', 'dragover'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); zone.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => zone.addEventListener(ev, e => { e.preventDefault(); if (ev === 'dragleave' && zone.contains(e.relatedTarget)) return; zone.classList.remove('over'); }));
  zone.addEventListener('drop', async e => go(await filesFromDrop(e.dataTransfer)));
  // dropping anywhere on the page works too
  const pageDrop = async e => { if (!root || zone.contains(e.target)) return; e.preventDefault(); if (e.type === 'drop') go(await filesFromDrop(e.dataTransfer)); };
  document.addEventListener('dragover', pageDrop); document.addEventListener('drop', pageDrop);
  root._off = () => { document.removeEventListener('dragover', pageDrop); document.removeEventListener('drop', pageDrop); };

  function go(files) {
    files = files.filter(f => /\.(zip|js)$/i.test(f.name));
    if (!files.length) return toast('Drop your X archive .zip (or the .js files from its data folder).', { kind: 'bad' });
    zone.hidden = true; progress.hidden = false;
    const total = files.reduce((s, f) => s + f.size, 0);
    const steps = [];
    const bar = h('i', { class: 'done', style: { width: '2%' } });
    const label = h('div', { class: 'imp-l' }, 'Opening…');
    const list = h('div', { class: 'imp-steps' });
    const pctEl = h('b', { class: 'num' }, '0 %');
    progress.replaceChildren(
      h('div', { class: 'row' }, h('span', { class: 'imp-spin', html: LOGO }), h('div', { class: 'grow' }, h('div', { style: { fontWeight: 700 } }, files.length > 1 ? `${files.length} files` : files[0].name), h('div', { class: 'muted', style: { fontSize: '12.5px' } }, `${fmt.d1(total / 1e9)} GB · read locally, nothing is uploaded`)), pctEl),
      h('div', { class: 'progress', style: { margin: '14px 0 10px' } }, bar), label, list);
    worker?.terminate();
    worker = new Worker(new URL('../workers/import.worker.js', import.meta.url), { type: 'module' });
    const t0 = performance.now();
    worker.onmessage = async ({ data: m }) => {
      if (m.type === 'step') {
        bar.style.width = Math.max(2, m.f * 100) + '%'; pctEl.textContent = Math.round(m.f * 100) + ' %';
        const base = m.label.replace(/ · parsing$/, '');
        label.textContent = m.label;
        if (steps[steps.length - 1] !== base) {
          list.querySelector('.cur')?.classList.replace('cur', 'ok');
          steps.push(base); list.append(h('div', { class: 'cur' }, h('span', { class: 'ck', html: I.check }), base));
          while (list.children.length > 6) list.firstChild.remove();
        }
      }
      if (m.type === 'error') {
        worker.terminate(); worker = null;
        toast(m.message, { kind: 'bad', ms: 8000 });
        zone.hidden = false; progress.hidden = true;
      }
      if (m.type === 'done') {
        worker.terminate(); worker = null;
        list.querySelector('.cur')?.classList.replace('cur', 'ok');
        label.textContent = `${fmt.n(m.n)} replies analyzed in ${fmt.d1((performance.now() - t0) / 1000)} s`;
        bus.postMessage({ type: 'reset' });
        await ctx.boot({ reload: true });
        location.hash = '#/';
      }
    };
    worker.postMessage({ files });
  }

  root.append(
    h('div', { class: 'land-hero' },
      h('span', { class: 'land-logo', html: LOGO }),
      h('h1', null, 'Drop your archive.', h('br'), h('span', { class: 'grad' }, 'Pyre burns the noise.')),
      h('p', null, 'A model trains on your own replies, finds the ones dragging down your reach on X, then deletes them for you, automatically or one by one.')),
    zone, progress,
    h('div', { class: 'land-steps' },
      feat('drop', '1 · Drop', 'Your X archive is read right in the browser: 300,000 replies in a few seconds.'),
      feat('brain', '2 · Pyre Brain decides', 'Templates, bursts, small talk, farming: every reply gets a noise score and an explanation.'),
      feat('bolt', '3 · Autopilot burns', 'One click and everything certain goes. Doubtful cases are settled in Triage, and the model learns from you.')),
    h('div', { class: 'land-foot' },
      h('span', { class: 'badge', html: I.lock + '<span>100% local · no data uploaded</span>' }),
      h('details', { class: 'howto' }, h('summary', null, 'How do I get my X archive?'),
        h('ol', null, h('li', null, 'On x.com: Settings → Your account → Download an archive of your data.'), h('li', null, 'Confirm your password, then request the archive. X usually sends it within 24 h.'), h('li', null, 'Download the .zip and drop it here, without unzipping it.')))),
    D.ready ? h('div', { class: 'row wrap', style: { justifyContent: 'center', gap: '8px', marginTop: '18px' } },
      h('button', { class: 'btn ghost', onclick: () => ctx.navigate('') }, '← Back to diagnosis'),
      h('button', { class: 'btn ghost danger', onclick: async () => {
        if (!await confirmModal({ title: 'Erase all local data?', body: 'The analyzed archive, your decisions, the queue and Pyre’s history will be removed from this browser. Your posts on X are not touched.', ok: 'Erase everything' })) return;
        await wipe(); bus.postMessage({ type: 'reset' }); location.hash = '#/'; location.reload();
      }, html: I.trash + '<span>Erase my local data</span>' })) : null);
  el.append(root);
}
export function unmount() { root?._off?.(); root = null; }

const feat = (icon, t, s) => h('div', { class: 'feat' }, h('span', { class: 'feat-ic', html: I[icon] }), h('b', null, t), h('p', null, s));

/** Files from a drop: plain files, or every .zip/.js inside dropped folders. */
async function filesFromDrop(dt) {
  const items = [...(dt.items || [])].map(it => it.webkitGetAsEntry?.()).filter(Boolean);
  if (!items.length) return [...dt.files];
  const out = [];
  const walk = async entry => {
    if (entry.isFile) { const f = await new Promise((res, rej) => entry.file(res, rej)); if (/\.(zip|js)$/i.test(f.name)) out.push(f); return; }
    if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) { const batch = await new Promise((res, rej) => reader.readEntries(res, rej)); if (!batch.length) break; for (const e of batch) if (!/_media$/.test(e.name) && e.name !== 'assets') await walk(e); }
    }
  };
  for (const e of items) await walk(e);
  return out;
}
