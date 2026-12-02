// ==UserScript==
// @name         X Reply Cleaner (ID-list, throttled, resumable) v2
// @namespace    local.syfer.cleaner
// @version      2.0
// @description  Delete only the tweet IDs you load, via the native UI. v2: logs WHY it skips (gone/notmine/loadfail), retries failed loads instead of blindly advancing, slower pacing, exports unsure ids. Dry-run + test-limit ON by default.
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-idle
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_deleteValue
// ==/UserScript==

/*
  WHAT v2 FIXES (vs v1):
  - v1 marked a tweet "skipped" and moved on whenever the article didn't render.
    Under throttling / slow loads that wrongly ate tweets that were NOT deleted.
  - v2 only treats a tweet as GONE when X explicitly says it's unavailable/deleted.
    A page that just failed to load = LOADFAIL -> retried up to 3x (reload), never
    advanced blindly; after 3 tries it's parked in the "unsure" list for a later pass.
  - v2 shows a breakdown: deleted / gone(already) / notmine / loadfail / failed,
    so you can SEE why things are skipped instead of guessing.

  RECOVERY FROM v1 RUN:
  - Install v2, Load IDs file again, then click "Reset progress" (cursor -> 0) and
    re-run. Already-deleted tweets are detected as GONE (fast skip); tweets v1
    wrongly skipped will now be deleted. Deletion is idempotent, so re-running is safe.

  SAFETY DEFAULTS: DRY-RUN = ON, TEST LIMIT = 10. Verify, then turn dry-run off.
  Leave ONE tab open & focused. Use a dedicated window.
*/

(function () {
  'use strict';
  if (window.top !== window.self) return;

  const hasGM = typeof GM_getValue === 'function';
  const store = {
    get(k, d) { try { return hasGM ? GM_getValue(k, d) : (JSON.parse(localStorage.getItem('xrc_' + k) ?? 'null') ?? d); } catch { return d; } },
    set(k, v) { try { hasGM ? GM_setValue(k, v) : localStorage.setItem('xrc_' + k, JSON.stringify(v)); } catch {} },
  };
  function getIds() { const s = store.get('ids', ''); return s ? s.split('\n') : []; }
  function setIdsText(txt) {
    const ids = txt.split(/\s+/).map(x => x.trim()).filter(x => /^\d{5,25}$/.test(x));
    store.set('ids', ids.join('\n')); return ids.length;
  }

  const defaults = {
    running: false, cursor: 0,
    dryRun: true, testLimit: 10, processedThisRun: 0,
    minDelay: 6, maxDelay: 12,
    dailyCap: 20000, todayCount: 0, todayDate: new Date().toISOString().slice(0,10),
    deleted: 0, gone: 0, notmine: 0, loadfail: 0, failed: 0,
    retryId: '', retryCount: 0, backoffUntil: 0,
    unsure: [],   // ids we couldn't confirm (loadfail x3 / failed) -> export & re-run later
  };
  const S = k => store.get(k, defaults[k]);
  const setS = (k, v) => store.set(k, v);

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const rand = (a, b) => a + Math.random() * (b - a);
  async function waitFor(fn, timeout = 15000, interval = 300) {
    const end = Date.now() + timeout;
    while (Date.now() < end) { try { const v = fn(); if (v) return v; } catch {} await sleep(interval); }
    return null;
  }
  function rollDay() {
    const d = new Date().toISOString().slice(0,10);
    if (S('todayDate') !== d) { setS('todayDate', d); setS('todayCount', 0); }
  }
  function pushUnsure(id) {
    const u = S('unsure'); if (u.length < 60000 && !u.includes(id)) { u.push(id); setS('unsure', u); }
  }

  // ---- DOM ----
  function allTweets() { return [...document.querySelectorAll('article[data-testid="tweet"]')]; }
  function targetArticle(id) {
    const arts = allTweets();
    // 1) article that links to this exact status id (timestamp/permalink)
    let a = arts.find(x => x.querySelector(`a[href*="/status/${id}"]`));
    if (a) return a;
    // 2) focused tweet fallback: the article marked focused, else the first one,
    //    but ONLY if the page URL is this id (so we never hit the wrong tweet)
    if (new RegExp(`/status/${id}(\\D|$)`).test(location.pathname)) {
      a = document.querySelector('article[data-testid="tweet"][tabindex="-1"]') || arts[0];
      return a || null;
    }
    return null;
  }
  function unavailableText() {
    const t = (document.body.innerText || '').toLowerCase();
    return /(post was deleted|post is unavailable|post isn.?t available|this post is from an account|account no longer exists|doesn.?t exist|hmm.*this page|something went wrong.*reload|ce post a été supprimé|indisponible|n.?existe plus|rien par ici|compte suspendu|suspended)/.test(t);
  }
  function rateLimited() {
    const t = (document.body.innerText || '').toLowerCase();
    return /(rate limit|limite de taux|too many requests|réessayez plus tard|try again later)/.test(t);
  }
  function pageHasAnyTweet() { return allTweets().length > 0; }

  const DEL_RE = /^\s*(delete|supprimer|eliminar|excluir|löschen|удалить|删除|削除|حذف)\b/i;

  async function deleteCurrent(id) {
    // wait for EITHER the target article OR an explicit unavailable/ratelimit signal
    const got = await waitFor(() => {
      if (targetArticle(id)) return 'art';
      if (rateLimited()) return 'rl';
      if (unavailableText() && !pageHasAnyTweet()) return 'gone';
      return null;
    }, 15000);

    if (got === 'rl') return 'ratelimit';
    if (got === 'gone') return 'gone';
    if (got !== 'art') {
      // nothing rendered and no explicit "gone" -> treat as load failure (retry), NOT gone
      if (unavailableText() && !pageHasAnyTweet()) return 'gone';
      return 'loadfail';
    }

    const art = targetArticle(id);
    const caret = art.querySelector('[data-testid="caret"]');
    if (!caret) return 'loadfail';
    caret.click();
    const menu = await waitFor(() => document.querySelector('[role="menu"]'), 6000);
    if (!menu) { document.body.click(); return 'loadfail'; }
    const del = [...menu.querySelectorAll('[role="menuitem"]')].find(mi => DEL_RE.test(mi.textContent.trim()));
    if (!del) { document.body.click(); return 'notmine'; } // no Delete item = not your tweet
    del.click();
    const confirm = await waitFor(() =>
      document.querySelector('[data-testid="confirmationSheetConfirm"]') ||
      [...document.querySelectorAll('[role="dialog"] [role="button"],[role="dialog"] button')].find(b => DEL_RE.test(b.textContent.trim())),
      6000);
    if (!confirm) return 'loadfail';
    if (S('dryRun')) { document.body.click(); return 'dry'; }
    confirm.click();
    const ok = await waitFor(() =>
      !document.querySelector('[data-testid="confirmationSheetConfirm"]') && !targetArticle(id), 9000);
    return ok ? 'deleted' : 'failed';
  }

  function gotoId(id) { location.href = `https://x.com/i/status/${id}`; }

  let ticking = false;
  async function tick() {
    if (ticking) return; ticking = true;
    try {
      if (!S('running')) return;
      rollDay();
      if (Date.now() < S('backoffUntil')) { render(); return; }
      const ids = getIds();
      let cur = S('cursor');
      if (cur >= ids.length) { setS('running', false); render(); return; }
      const tl = S('testLimit');
      if (tl > 0 && S('processedThisRun') >= tl) { setS('running', false); render(); return; }
      if (S('todayCount') >= S('dailyCap')) { render(); return; }

      const id = ids[cur];
      if (!new RegExp(`/status/${id}(\\D|$)`).test(location.pathname)) { gotoId(id); return; }

      await sleep(1200); // settle
      const res = await deleteCurrent(id);

      // outcomes that do NOT advance
      if (res === 'ratelimit') { setS('backoffUntil', Date.now() + 45*60000); render(); return; }
      if (res === 'loadfail') {
        let rc = (S('retryId') === id) ? S('retryCount') : 0;
        rc++;
        if (rc <= 3) { setS('retryId', id); setS('retryCount', rc); setS('loadfail', S('loadfail')+1); render();
          await sleep(rand(3,6)*1000); location.reload(); return; }
        // give up after 3 tries -> park and advance
        setS('retryId',''); setS('retryCount',0); pushUnsure(id);
      } else {
        setS('retryId',''); setS('retryCount',0);
      }

      // advancing outcomes
      if (res === 'deleted' || res === 'dry') setS('deleted', S('deleted')+1);
      else if (res === 'gone') setS('gone', S('gone')+1);
      else if (res === 'notmine') setS('notmine', S('notmine')+1);
      else if (res === 'failed') { setS('failed', S('failed')+1); pushUnsure(id); }

      setS('cursor', cur+1);
      setS('todayCount', S('todayCount')+1);
      setS('processedThisRun', S('processedThisRun')+1);
      render();

      await sleep(rand(S('minDelay'), S('maxDelay'))*1000);
      if (S('running')) {
        const next = getIds()[S('cursor')];
        if (next) gotoId(next); else { setS('running', false); render(); }
      }
    } finally { ticking = false; }
  }

  // ---- UI ----
  let panel;
  function render() {
    if (!panel) return;
    const ids = getIds(), bo = S('backoffUntil') - Date.now();
    panel.querySelector('#xrc-stat').innerHTML =
      `ids <b>${ids.length}</b> · done <b>${S('cursor')}</b> · thisRun <b>${S('processedThisRun')}</b><br>` +
      `<span style="color:#00ba7c">deleted ${S('deleted')}</span> · ` +
      `gone ${S('gone')} · notmine ${S('notmine')} · ` +
      `<span style="color:#f91880">loadfail ${S('loadfail')}</span> · failed ${S('failed')} · unsure ${S('unsure').length}<br>` +
      `today ${S('todayCount')}/${S('dailyCap')} · ` +
      `<span style="color:${S('running')?'#1d9bf0':'#888'}">${S('running')?'RUNNING':'paused'}</span>` +
      (bo>0?` · <span style="color:#f91880">backoff ${Math.ceil(bo/60000)}m</span>`:'') +
      (S('dryRun')?` · <span style="color:#ffd400">DRY-RUN</span>`:'') +
      (S('testLimit')>0?` · <span style="color:#ffd400">TEST ${S('testLimit')}</span>`:'');
  }
  function dl(name, text) {
    const b = new Blob([text], {type:'text/plain'}); const u = URL.createObjectURL(b);
    const a = document.createElement('a'); a.href=u; a.download=name; a.click(); URL.revokeObjectURL(u);
  }
  function buildPanel() {
    if (document.getElementById('xrc-panel')) return;
    panel = document.createElement('div'); panel.id='xrc-panel';
    panel.style.cssText = `position:fixed;z-index:2147483647;right:12px;bottom:12px;width:360px;
      background:#15202b;color:#e7e9ea;font:12px/1.5 system-ui;padding:12px;border:1px solid #38444d;
      border-radius:12px;box-shadow:0 8px 30px rgba(0,0,0,.5)`;
    panel.innerHTML = `
      <div style="font-weight:700;margin-bottom:6px">X Reply Cleaner v2</div>
      <div id="xrc-stat" style="margin-bottom:8px"></div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
        <button id="xrc-load">Load IDs file</button>
        <button id="xrc-start">Start</button>
        <button id="xrc-pause">Pause</button>
        <button id="xrc-reset">Reset progress</button>
        <button id="xrc-exp">Export unsure</button>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
        <label><input type="checkbox" id="xrc-dry"> dry-run</label>
        <label>test <input type="number" id="xrc-test" style="width:56px"></label>
        <label>delay <input type="number" id="xrc-min" style="width:44px">–<input type="number" id="xrc-max" style="width:44px">s</label>
      </div>
      <input type="file" id="xrc-file" accept=".txt" style="display:none">
      <div style="margin-top:6px;color:#8899a6">Leave this tab open & focused. If "loadfail" keeps climbing, X is throttling — raise the delay or pause a while.</div>`;
    panel.querySelectorAll('button').forEach(b=>b.style.cssText=
      'background:#1d9bf0;color:#fff;border:0;border-radius:999px;padding:5px 10px;cursor:pointer;font-weight:600');
    document.body.appendChild(panel);
    const $ = s => panel.querySelector(s);
    $('#xrc-dry').checked = S('dryRun'); $('#xrc-test').value = S('testLimit');
    $('#xrc-min').value = S('minDelay'); $('#xrc-max').value = S('maxDelay');
    $('#xrc-load').onclick = () => $('#xrc-file').click();
    $('#xrc-file').onchange = e => { const f=e.target.files[0]; if(!f) return;
      const r=new FileReader(); r.onload=()=>{const n=setIdsText(r.result); alert(`Loaded ${n} ids.`); render();}; r.readAsText(f); };
    $('#xrc-dry').onchange = e => { setS('dryRun', e.target.checked); render(); };
    $('#xrc-test').onchange = e => { setS('testLimit', Math.max(0, parseInt(e.target.value||'0'))); render(); };
    $('#xrc-min').onchange = e => setS('minDelay', Math.max(2, parseFloat(e.target.value||'6')));
    $('#xrc-max').onchange = e => setS('maxDelay', Math.max(S('minDelay'), parseFloat(e.target.value||'12')));
    $('#xrc-start').onclick = () => { if (getIds().length===0){alert('Load the IDs file first.');return;}
      setS('processedThisRun',0); setS('retryId',''); setS('retryCount',0); setS('backoffUntil',0);
      setS('running',true); render(); tick(); };
    $('#xrc-pause').onclick = () => { setS('running',false); render(); };
    $('#xrc-reset').onclick = () => { if(!confirm('Reset cursor to 0 and clear counters? (keeps loaded ids)')) return;
      ['cursor','deleted','gone','notmine','loadfail','failed','processedThisRun','todayCount','retryCount'].forEach(k=>setS(k,0));
      setS('retryId',''); setS('unsure',[]); render(); };
    $('#xrc-exp').onclick = () => { const u=S('unsure'); if(!u.length){alert('No unsure ids.');return;} dl('xrc_unsure_ids.txt', u.join('\n')); };
    render();
  }

  const boot = () => { buildPanel(); if (S('running')) setTimeout(tick, 1800); };
  if (document.body) boot();
  else new MutationObserver((_, o)=>{ if(document.body){o.disconnect(); boot();} }).observe(document.documentElement,{childList:true});
  setInterval(()=>{ if(!document.getElementById('xrc-panel')) buildPanel(); render(); }, 3000);
})();
