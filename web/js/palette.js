// ⌘K command palette — every action one keystroke away.

import { h, I } from './ui.js';
import { D, CATS } from './data.js';

export function openPalette(ctx) {
  if (document.querySelector('.pal-bg')) return;
  const C = k => CATS.findIndex(c => c.key === k);
  const preset = p => ({ cats: new Set((p.cats || []).map(C)), tgts: new Set(p.tgts || []), signals: new Set(p.signals || []), tiers: new Set(p.tiers || []), likes: p.likes || 'all', status: p.status || 'active' });
  const go = (path, p) => () => ctx.navigate(path, p ? { preset: preset(p) } : {});
  const cmds = D.ready ? [
    { g: 'Go to', t: 'Diagnosis', k: 'G D', icon: 'grid', run: go('') },
    { g: 'Go to', t: 'Explorer', k: 'G E', icon: 'list', run: go('explorer') },
    { g: 'Go to', t: 'Triage: settle uncertain replies', k: 'G T', icon: 'swipe', run: go('triage') },
    { g: 'Go to', t: 'Burn: queue & Torch', k: 'G B', icon: 'torch', run: go('queue') },
    { g: 'Go to', t: 'Coach: score a draft', k: 'G C', icon: 'coach', run: go('coach') },
    { g: 'Actions', t: 'Autopilot: queue every sure reply to burn', icon: 'bolt', run: () => { ctx.navigate(''); setTimeout(() => document.querySelector('[data-autopilot]')?.click(), 350); } },
    { g: 'Filters', t: 'Show GM / greetings', icon: 'list', run: go('explorer', { cats: ['gm'] }) },
    { g: 'Filters', t: 'Show GN / goodbyes', icon: 'list', run: go('explorer', { cats: ['gn'] }) },
    { g: 'Filters', t: 'Show bursts (120+/h)', icon: 'list', run: go('explorer', { signals: ['burst'] }) },
    { g: 'Filters', t: 'Show templates reused 100×+', icon: 'list', run: go('explorer', { signals: ['template'] }) },
    { g: 'Filters', t: 'Show out of network', icon: 'list', run: go('explorer', { tgts: [0] }) },
    { g: 'Filters', t: 'Show protected replies', icon: 'shield', run: go('explorer', { signals: ['protected'] }) },
    { g: 'Filters', t: 'Show the burn queue', icon: 'flame', run: go('explorer', { status: 'queued' }) },
    { g: 'Filters', t: 'Show your best replies (10+ likes)', icon: 'heart', run: go('explorer', { likes: '10+' }) },
    { g: 'Data', t: 'Import a new archive', icon: 'drop', run: go('import') },
    { g: 'Display', t: 'Toggle light / dark theme', icon: 'moon', run: () => document.querySelector('[data-theme-toggle]')?.click() },
  ] : [{ g: 'Data', t: 'Import an archive', icon: 'drop', run: go('import') }];

  let sel = 0, list = cmds;
  const input = h('input', { class: 'pal-in', placeholder: 'What do you want to do? (or type a word, an @account)', 'aria-label': 'Command' });
  const ul = h('div', { class: 'pal-list', role: 'listbox' });
  const bg = h('div', { class: 'pal-bg', onclick: e => { if (e.target === bg) close(); } }, h('div', { class: 'pal', role: 'dialog', 'aria-modal': 'true' }, h('div', { class: 'pal-top' }, h('span', { html: I.search, style: { display: 'inline-flex' } }), input, h('kbd', null, 'esc')), ul));
  const close = () => { bg.remove(); document.removeEventListener('keydown', onKey, true); };
  function render() {
    const q = input.value.trim().toLowerCase();
    list = cmds.filter(c => !q || fuzzy(q, (c.g + ' ' + c.t).toLowerCase()));
    if (q && D.ready) list.push({ g: 'Search', t: `Search “${input.value.trim()}” in your replies`, icon: 'search', run: () => ctx.navigate('explorer', { preset: { ...preset({}), q: input.value.trim(), status: 'all' } }) });
    sel = Math.min(sel, Math.max(0, list.length - 1));
    let lastG = '';
    ul.replaceChildren(...list.flatMap((c, k) => {
      const out = [];
      if (c.g !== lastG) { lastG = c.g; out.push(h('div', { class: 'pal-g' }, c.g)); }
      out.push(h('div', { class: 'pal-it' + (k === sel ? ' on' : ''), role: 'option', 'aria-selected': String(k === sel), onmousemove: () => { if (sel !== k) { sel = k; render(); } }, onclick: () => { close(); c.run(); } },
        h('span', { html: I[c.icon] || I.bolt, style: { display: 'inline-flex' } }), h('span', { class: 'grow' }, c.t), c.k ? h('kbd', null, c.k) : null));
      return out;
    }));
    ul.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  }
  function onKey(e) {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); sel = Math.min(list.length - 1, sel + 1); render(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); sel = Math.max(0, sel - 1); render(); }
    else if (e.key === 'Enter') { e.preventDefault(); const c = list[sel]; if (c) { close(); c.run(); } }
  }
  input.addEventListener('input', () => { sel = 0; render(); });
  document.addEventListener('keydown', onKey, true);
  document.body.append(bg);
  render();
  input.focus();
}

function fuzzy(q, s) {
  // all query words must appear (accent-insensitive prefix-ish match)
  const n = x => x.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const S = n(s);
  return n(q).split(/\s+/).every(w => S.includes(w));
}
