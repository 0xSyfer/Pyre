// ==UserScript==
// @name         Pyre Torch
// @namespace    pyre.studio
// @version      1.0.0
// @description  Exécute ta file Pyre sur x.com : suppression rapide via l'API web (GraphQL) avec repli UI, respect des rate limits, reprise automatique, piloté depuis Pyre Studio.
// @match        https://x.com/*
// @match        https://twitter.com/*
// @run-at       document-idle
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      127.0.0.1
// @connect      localhost
// @connect      abs.twimg.com
// ==/UserScript==

/*
  PYRE TORCH — the executor half of Pyre.
  • Pulls the burn queue from Pyre Studio (http://127.0.0.1:__PYRE_PORT__), hottest replies first.
  • Deletes through the same web API the X app uses (DeleteTweet), with your logged-in session.
    Nothing leaves your machine except the delete requests to x.com.
  • Honors X rate limits: reads x-rate-limit-* headers and waits for the reset — never hammers.
  • Safety: dry-run + test limit ON by default, refuses to run if the logged-in account
    is not the archive's account, final states are never re-processed.
  • Fallbacks: if the API path breaks (X ships a new queryId…), it refreshes it from X's own
    bundle; then tries the legacy REST endpoint; then switches to UI mode (menu → Delete).
*/

(function () {
  'use strict';
  const STUDIO = 'http://127.0.0.1:__PYRE_PORT__';
  const W = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const VERSION = '1.0.0';
  if (W.__pyreTorch) return; W.__pyreTorch = true;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const now = () => Date.now();

  // ───────────────────────────── Studio bridge ─────────────────────────────
  function studio(path, body) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'POST', url: STUDIO + path, timeout: 15000,
        headers: { 'content-type': 'application/json', 'x-pyre': '1' },
        data: JSON.stringify(body || {}),
        onload: r => {
          let j = null; try { j = JSON.parse(r.responseText); } catch {}
          if (r.status >= 200 && r.status < 300 && j) resolve(j);
          else reject(new Error((j && j.error) || `Studio HTTP ${r.status}`));
        },
        onerror: () => reject(new Error('Studio injoignable')),
        ontimeout: () => reject(new Error('Studio timeout')),
      });
    });
  }
  function gmGet(url) {
    return new Promise((resolve, reject) => GM_xmlhttpRequest({
      method: 'GET', url, timeout: 20000,
      onload: r => (r.status === 200 ? resolve(r.responseText) : reject(new Error('HTTP ' + r.status))),
      onerror: () => reject(new Error('network')), ontimeout: () => reject(new Error('timeout')),
    }));
  }

  // ───────────────────────────── X session ─────────────────────────────
  const cookie = name => (document.cookie.match(new RegExp('(?:^|;\\s*)' + name + '=([^;]+)')) || [])[1];
  const loggedInId = () => { const t = decodeURIComponent(cookie('twid') || ''); const m = /u=(\d+)/.exec(t); return m ? m[1] : null; };

  const creds = { bearer: null, qid: null, source: null };
  try { // learn the web bearer from X's own requests (secondary source)
    const XP = W.XMLHttpRequest.prototype, orig = XP.setRequestHeader;
    XP.setRequestHeader = function (k, v) {
      if (!creds.bearer && /^authorization$/i.test(k) && /^Bearer AAAA/.test(v)) creds.bearer = v.slice(7);
      return orig.apply(this, arguments);
    };
  } catch {}
  const FALLBACK_QID = 'VaenaVgh5q5ih7kvyVjgtg'; // DeleteTweet queryId used for years; refreshed from X's bundle when possible

  async function refreshCreds() {
    const isMain = u => (/\/main\.[\w]+\.js/.test(u) ? 1 : 0);
    const scripts = [...new Set([...document.querySelectorAll('script[src]')].map(s => s.src))]
      .filter(u => /abs\.twimg\.com\/responsive-web\/client-web[^/]*\/[\w.~-]+\.js/.test(u))
      .sort((a, b) => isMain(b) - isMain(a)).slice(0, 10);
    for (const u of scripts) {
      try {
        const js = await gmGet(u);
        const q = /queryId:"([\w-]+)",operationName:"DeleteTweet"/.exec(js);
        const b = /"(AAAAAAAAAAAAAAAAAAAAA[\w%]{40,})"/.exec(js);
        if (q) creds.qid = q[1];
        if (b && !creds.bearer) creds.bearer = b[1];
        if (creds.qid && creds.bearer) { creds.source = 'bundle'; return true; }
      } catch {}
    }
    creds.qid ||= FALLBACK_QID;
    return !!creds.bearer;
  }

  function xHeaders(json = true) {
    const h = {
      authorization: 'Bearer ' + creds.bearer,
      'x-csrf-token': cookie('ct0') || '',
      'x-twitter-auth-type': 'OAuth2Session',
      'x-twitter-active-user': 'yes',
      'x-twitter-client-language': document.documentElement.lang || 'en',
    };
    h['content-type'] = json ? 'application/json' : 'application/x-www-form-urlencoded';
    return h;
  }

  function rateInfo(res) {
    const rem = res.headers.get('x-rate-limit-remaining');
    const reset = res.headers.get('x-rate-limit-reset');
    return { remaining: rem == null ? null : +rem, resetAt: reset ? +reset * 1000 : null };
  }

  function classifyErrors(errors) {
    const e = errors[0] || {}; const msg = String(e.message || '');
    if (e.code === 144 || /no status found|not found|does not exist|n.?existe/i.test(msg)) return 'gone';
    if (e.code === 88 || /rate limit/i.test(msg)) return 'ratelimit';
    if (e.code === 183 || e.code === 179 || /another user|not authori[sz]ed|forbidden|may not delete/i.test(msg)) return 'notmine';
    if (e.code === 353 || /csrf/i.test(msg)) return 'auth';
    return 'failed';
  }

  /** One delete through the GraphQL endpoint. Returns { r, d?, until? }. */
  async function apiDelete(id) {
    if (!cookie('ct0')) return { r: 'auth', d: 'Cookie de session absent — connecte-toi sur x.com' };
    const res = await W.fetch(`${location.origin}/i/api/graphql/${creds.qid}/DeleteTweet`, {
      method: 'POST', credentials: 'include', headers: xHeaders(true),
      body: JSON.stringify({ variables: { tweet_id: id, dark_request: false }, queryId: creds.qid }),
    });
    const rl = rateInfo(res);
    let j = null; try { j = await res.json(); } catch {}
    if (res.status === 429) return { r: 'ratelimit', until: rl.resetAt || now() + 15 * 60e3 };
    if (res.status === 404 && !(j && j.errors)) return { r: 'endpoint', d: 'GraphQL 404' };
    if (res.status === 401 || res.status === 403) return { r: j && j.errors ? classifyErrors(j.errors) : 'auth', d: `HTTP ${res.status}` };
    if (j && j.data && j.data.delete_tweet) return { r: 'deleted', rl };
    if (j && j.errors && j.errors.length) {
      const r = classifyErrors(j.errors);
      return { r, d: j.errors[0].message, until: r === 'ratelimit' ? rl.resetAt || now() + 15 * 60e3 : undefined, rl };
    }
    if (res.status >= 500) return { r: 'transient', d: `HTTP ${res.status}` };
    return { r: 'failed', d: `Réponse inattendue (HTTP ${res.status})` };
  }

  /** Legacy REST fallback. */
  async function restDelete(id) {
    const res = await W.fetch(`${location.origin}/i/api/1.1/statuses/destroy.json`, {
      method: 'POST', credentials: 'include', headers: xHeaders(false), body: 'id=' + encodeURIComponent(id),
    });
    const rl = rateInfo(res);
    let j = null; try { j = await res.json(); } catch {}
    if (res.status === 429) return { r: 'ratelimit', until: rl.resetAt || now() + 15 * 60e3 };
    if (res.ok && j && j.id_str) return { r: 'deleted', rl };
    if (j && j.errors) return { r: classifyErrors(j.errors), d: j.errors[0].message, rl };
    if (res.status === 404) return { r: 'endpoint', d: 'REST 404' };
    if (res.status >= 500) return { r: 'transient', d: `HTTP ${res.status}` };
    return { r: 'failed', d: `REST HTTP ${res.status}` };
  }

  // ───────────────────────────── UI fallback ─────────────────────────────
  const DEL_RE = /^\s*(delete|supprimer|eliminar|excluir|löschen|удалить|删除|削除|حذف|elimina|verwijderen)\b/i;
  async function waitFor(fn, timeout = 12000, every = 250) {
    const end = now() + timeout;
    while (now() < end) { try { const v = fn(); if (v) return v; } catch {} await sleep(every); }
    return null;
  }
  const articles = () => [...document.querySelectorAll('article[data-testid="tweet"]')];
  function targetArticle(id) {
    const a = articles().find(x => x.querySelector(`a[href*="/status/${id}"]`));
    if (a) return a;
    if (new RegExp(`/status/${id}(\\D|$)`).test(location.pathname)) return document.querySelector('article[data-testid="tweet"][tabindex="-1"]') || null;
    return null;
  }
  const pageText = () => (document.body.innerText || '').toLowerCase();
  const isUnavailable = () => /(post was deleted|post is unavailable|isn.?t available|account no longer exists|doesn.?t exist|ce post a été supprimé|indisponible|n.?existe plus|suspended|suspendu)/.test(pageText());
  const isRateLimited = () => /(rate limit|too many requests|try again later|réessayez plus tard)/.test(pageText());

  function spaGo(id) {
    if (new RegExp(`/status/${id}(\\D|$)`).test(location.pathname)) return;
    W.history.pushState({}, '', `/i/status/${id}`);
    W.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
  }

  async function uiDelete(id, dry) {
    spaGo(id);
    let got = await waitFor(() => targetArticle(id) ? 'art' : isRateLimited() ? 'rl' : (isUnavailable() && !articles().length) ? 'gone' : null, 12000);
    if (!got) return { r: 'navigate' }; // SPA navigation didn't render — loop hard-navigates and resumes after reload
    if (got === 'rl') return { r: 'ratelimit', until: now() + 20 * 60e3 };
    if (got === 'gone') return { r: 'gone' };
    const art = targetArticle(id);
    const caret = art && art.querySelector('[data-testid="caret"]');
    if (!caret) return { r: 'transient', d: 'menu introuvable' };
    caret.click();
    const menu = await waitFor(() => document.querySelector('[role="menu"]'), 5000);
    if (!menu) { document.body.click(); return { r: 'transient', d: 'menu non ouvert' }; }
    const del = [...menu.querySelectorAll('[role="menuitem"]')].find(mi => DEL_RE.test(mi.textContent.trim()));
    if (!del) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.body.click(); return { r: 'notmine' }; }
    if (dry) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); document.body.click(); return { r: 'dry' }; }
    del.click();
    const confirm = await waitFor(() => document.querySelector('[data-testid="confirmationSheetConfirm"]'), 5000);
    if (!confirm) return { r: 'transient', d: 'confirmation absente' };
    confirm.click();
    const ok = await waitFor(() => !document.querySelector('[data-testid="confirmationSheetConfirm"]') && !targetArticle(id), 8000);
    return ok ? { r: 'deleted' } : { r: 'failed', d: 'suppression non confirmée' };
  }

  // ───────────────────────────── Engine ─────────────────────────────
  const T = {
    state: 'idle', msg: 'Connexion au Studio…', mode: 'api', until: 0, studioOk: false,
    config: null, session: { deleted: 0, gone: 0, notmine: 0, failed: 0, dry: 0 },
    lastAt: 0, preflight: null, endpointStrikes: 0, restOk: null, recent: [],
  };
  const pending = [];
  let lastFlush = 0;

  function hb() {
    return {
      state: T.state, msg: T.msg, mode: T.mode, until: T.until, version: VERSION, session: T.session,
      user: loggedInId(), preflight: T.preflight, qidSource: creds.source, url: location.pathname,
    };
  }
  async function flush(force) {
    if (!pending.length || (!force && pending.length < 5 && now() - lastFlush < 8000)) return;
    const results = pending.splice(0);
    lastFlush = now();
    try { const r = await studio('/api/torch/report', { results, hb: hb() }); T.config = r.config; T.studioOk = true; }
    catch (e) { pending.unshift(...results); T.studioOk = false; }
  }
  async function event(r, d, extra = {}) {
    try { const res = await studio('/api/torch/heartbeat', { hb: hb(), event: { r, d }, ...extra }); T.config = res.config; } catch {}
  }

  async function preflight() {
    T.msg = 'Préflight : récupération des paramètres X…'; render();
    await refreshCreds();
    if (!creds.bearer) { T.preflight = { ok: false, d: 'Jeton web introuvable dans les scripts X' }; T.mode = 'ui'; return; }
    try {
      const r = await apiDelete('1'); // id inexistant : prouve que l'endpoint et la session répondent, ne supprime rien
      if (r.r === 'gone' || r.r === 'notmine') { T.preflight = { ok: true, d: 'API OK' }; T.mode = 'api'; }
      else if (r.r === 'endpoint') {
        const r2 = await restDelete('1');
        T.restOk = r2.r === 'gone' || r2.r === 'notmine';
        T.preflight = { ok: T.restOk, d: T.restOk ? 'GraphQL indisponible → REST OK' : 'API indisponible → mode UI' };
        T.mode = T.restOk ? 'rest' : 'ui';
      } else if (r.r === 'ratelimit') { T.preflight = { ok: true, d: 'API OK (rate limit actif)' }; T.until = r.until; }
      else { T.preflight = { ok: false, d: `Préflight : ${r.r} ${r.d || ''}` }; T.mode = 'ui'; }
    } catch (e) { T.preflight = { ok: false, d: 'Préflight réseau : ' + e.message }; T.mode = 'ui'; }
    event('info', `Torch prêt · ${T.preflight.d} · mode ${T.mode.toUpperCase()}`);
  }

  async function deleteOne(id, cfg) {
    const mode = cfg.mode === 'ui' ? 'ui' : T.mode;
    if (mode === 'ui') return uiDelete(id, cfg.dryRun);
    if (cfg.dryRun) return { r: 'dry' };
    let r = mode === 'rest' ? await restDelete(id) : await apiDelete(id);
    if (r.r === 'auth' || r.r === 'endpoint') {
      await refreshCreds();
      r = mode === 'rest' ? await restDelete(id) : await apiDelete(id);
      if (r.r === 'endpoint' && mode === 'api') {
        r = await restDelete(id);
        if (r.r !== 'endpoint' && r.r !== 'auth') { T.mode = 'rest'; event('info', 'GraphQL a changé → bascule sur REST'); }
      }
      if (r.r === 'endpoint') { T.mode = 'ui'; event('warn', 'API indisponible → bascule en mode UI (plus lent)'); return uiDelete(id, cfg.dryRun); }
    }
    return r;
  }

  async function loop() {
    // resume a hard navigation from UI mode
    const resumeId = sessionStorage.getItem('pyre.pending'); sessionStorage.removeItem('pyre.pending');
    let booted = false;
    while (true) {
      // 1 · sync with the Studio (config + presence) — nothing is claimed until we are ready to burn
      try {
        const r = await studio('/api/torch/heartbeat', { hb: hb() });
        T.config = r.config; T.studioOk = true;
      } catch (e) {
        T.studioOk = false; T.state = 'offline'; T.msg = 'Studio injoignable — lance `npm start` dans le dossier pyre'; render();
        await sleep(5000); continue;
      }
      const cfg = T.config;
      // 2 · account guard
      const me = loggedInId();
      if (cfg.accountId && me && me !== cfg.accountId) {
        T.state = 'blocked'; T.msg = `Compte connecté ≠ compte de l'archive (@${cfg.handle}). Torch refuse de tourner.`;
        render(); await event('warn', T.msg, { pause: true }); await sleep(10000); continue;
      }
      // 3 · one preflight per page load
      if (!booted) { booted = true; await preflight(); }
      // 4 · honor X rate limits
      if (T.until > now()) {
        T.state = 'ratelimit'; T.msg = `Rate limit X — reprise à ${new Date(T.until).toLocaleTimeString()}`; render();
        await sleep(Math.max(250, Math.min(5000, T.until - now()))); continue;
      }
      if (cfg.command !== 'run') {
        T.state = 'paused'; T.msg = 'En pause — lance depuis le Studio ou ici'; render();
        await flush(true); await sleep(3000); continue;
      }
      // 5 · claim a small batch
      let claim;
      try { claim = await studio('/api/torch/claim', { n: 10, hb: hb() }); T.config = claim.config; }
      catch (e) { await sleep(3000); continue; }
      if (!claim.ids.length) {
        T.state = 'idle';
        T.msg = claim.reason === 'dailyCap' ? 'Plafond journalier atteint — reprise demain'
          : claim.reason === 'empty' ? 'File vide — ajoute des replies au bûcher dans le Studio' : 'En attente';
        render(); await flush(true); await sleep(4000); continue;
      }
      const ids = resumeId && claim.ids.includes(resumeId) ? [resumeId, ...claim.ids.filter(x => x !== resumeId)] : claim.ids;
      // 6 · burn, paced
      for (let k = 0; k < ids.length; k++) {
        const id = ids[k];
        const c = T.config;
        if (c.command !== 'run') { pending.push(...ids.slice(k).map(x => ({ id: x, r: 'retry' }))); break; }
        const gap = 60000 / Math.max(1, c.perMinute);
        const wait = T.lastAt + gap - now();
        T.state = 'running'; T.msg = c.dryRun ? 'Simulation (dry-run) — rien n’est supprimé' : 'Suppression en cours';
        render();
        if (wait > 0) await sleep(wait);
        T.lastAt = now();
        let res;
        try { res = await deleteOne(id, c); } catch (e) { res = { r: 'transient', d: e.message }; }
        if (res.r === 'navigate') {
          pending.push(...ids.slice(k).map(x => ({ id: x, r: 'retry' })));
          await flush(true);
          sessionStorage.setItem('pyre.pending', id);
          location.assign(`${location.origin}/i/status/${id}`);
          await sleep(60000); return;
        }
        if (res.r === 'ratelimit') {
          T.until = res.until || now() + 15 * 60e3;
          pending.push(...ids.slice(k).map(x => ({ id: x, r: 'retry' })));
          event('warn', `Rate limit X atteint — pause jusqu'à ${new Date(T.until).toLocaleTimeString()}`);
          break;
        }
        if (res.r === 'auth') {
          pending.push(...ids.slice(k).map(x => ({ id: x, r: 'retry' })));
          T.state = 'blocked'; T.msg = 'Session X refusée — recharge x.com et reconnecte-toi'; render();
          await flush(true); await event('warn', T.msg, { pause: true }); break;
        }
        const r = res.r === 'transient' ? 'failed' : res.r;
        if (T.session[r] != null) T.session[r]++;
        pending.push({ id, r, d: res.d });
        T.recent.unshift({ id, r, t: now() }); T.recent.length = Math.min(T.recent.length, 6);
        render();
        await flush(false);
        // stay a step behind the limit instead of running into it
        if (res.rl && res.rl.remaining != null && res.rl.remaining <= 1 && res.rl.resetAt) T.until = res.rl.resetAt + 2000;
        if (T.until > now()) { pending.push(...ids.slice(k + 1).map(x => ({ id: x, r: 'retry' }))); break; }
      }
      await flush(true); // always hand back unprocessed leases before the next cycle
    }
  }

  // ───────────────────────────── HUD ─────────────────────────────
  let root, collapsed = sessionStorage.getItem('pyre.hud') === 'min';
  function buildHud() {
    const host = document.createElement('div');
    host.id = 'pyre-torch';
    host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647';
    document.documentElement.appendChild(host);
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>
      :host{all:initial}
      .p{font:12px/1.45 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;color:#f4efe9;background:rgba(18,14,12,.94);
        border:1px solid rgba(255,122,48,.28);border-radius:14px;box-shadow:0 12px 40px rgba(0,0,0,.45);backdrop-filter:blur(10px);width:300px;overflow:hidden}
      .h{display:flex;align-items:center;gap:8px;padding:10px 12px;cursor:pointer;user-select:none}
      .logo{width:18px;height:18px}
      .t{font-weight:700;letter-spacing:.06em;font-size:12px}
      .st{margin-left:auto;font-size:11px;padding:2px 8px;border-radius:99px;background:#2a211c;color:#c9bdb3}
      .st.running{background:rgba(255,106,26,.18);color:#ff9a5a}.st.ratelimit,.st.blocked,.st.offline{background:rgba(240,68,56,.16);color:#ff8a80}
      .b{padding:0 12px 12px}
      .msg{color:#c9bdb3;margin-bottom:8px;min-height:17px}
      .g{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-bottom:10px}
      .k{background:#221a16;border-radius:9px;padding:6px 7px}.k b{display:block;font-size:15px;font-variant-numeric:tabular-nums;color:#fff}.k span{color:#9d8f84;font-size:10px}
      .row{display:flex;gap:6px}
      button{all:unset;cursor:pointer;flex:1;text-align:center;padding:7px 0;border-radius:9px;font-weight:600;font-size:12px;background:#2a211c;color:#f4efe9}
      button.go{background:linear-gradient(135deg,#ff5a1f,#ff9f1c);color:#1a0f08}
      button:hover{filter:brightness(1.12)}
      .meta{margin-top:8px;color:#7d7067;font-size:10.5px;display:flex;justify-content:space-between}
      .dry{color:#ffc857}
      .min .b{display:none}.min{width:auto}
    </style><div class="p"><div class="h"><svg class="logo" viewBox="0 0 24 24"><defs><linearGradient id="g" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#ff4d14"/><stop offset="1" stop-color="#ffc23d"/></linearGradient></defs><path fill="url(#g)" d="M12 2c1.2 3.1-.4 4.9-1.9 6.6C8.6 10.3 7 12 7 14.6 7 17.6 9.2 20 12 20s5-2.4 5-5.3c0-1.7-.7-3-1.6-4.1.1 1.4-.4 2.6-1.4 3.1.4-3.3-1-6.7-2-11.7Z"/><path fill="#1a0f08" opacity=".35" d="M12 20c-1.6 0-2.8-1.3-2.8-3 0-1.6 1.1-2.6 2.1-3.7.3 1 .9 1.6 1.6 1.8-.1-1 .3-1.9.9-2.5.6.9 1 1.8 1 3 0 2.4-1.2 4.4-2.8 4.4Z"/></svg>
      <span class="t">PYRE TORCH</span><span class="st" id="st">…</span></div>
      <div class="b"><div class="msg" id="msg"></div>
      <div class="g"><div class="k"><b id="kd">0</b><span>brûlées</span></div><div class="k"><b id="kg">0</b><span>déjà parties</span></div><div class="k"><b id="kn">0</b><span>pas à toi</span></div><div class="k"><b id="kf">0</b><span>échecs</span></div></div>
      <div class="row"><button class="go" id="run">Lancer</button><button id="pause">Pause</button><button id="studio">Studio ↗</button></div>
      <div class="meta"><span id="mode"></span><span id="rate"></span></div></div></div>`;
    const $ = s => root.getElementById(s);
    root.querySelector('.h').onclick = () => { collapsed = !collapsed; sessionStorage.setItem('pyre.hud', collapsed ? 'min' : ''); render(); };
    $('run').onclick = async e => { e.stopPropagation(); try { const v = await studio('/api/torch/config', { command: 'run' }); T.config = v.config; } catch {} render(); };
    $('pause').onclick = async e => { e.stopPropagation(); try { const v = await studio('/api/torch/config', { command: 'pause' }); T.config = v.config; } catch {} render(); };
    $('studio').onclick = e => { e.stopPropagation(); window.open(STUDIO + '/queue', '_blank'); };
  }
  const LABEL = { idle: 'prêt', paused: 'pause', running: 'actif', ratelimit: 'rate limit', blocked: 'bloqué', offline: 'hors ligne' };
  function render() {
    if (!root) return;
    const $ = s => root.getElementById(s);
    root.querySelector('.p').classList.toggle('min', collapsed);
    const st = $('st'); st.textContent = LABEL[T.state] || T.state; st.className = 'st ' + T.state;
    $('msg').textContent = T.msg;
    $('kd').textContent = T.session.deleted; $('kg').textContent = T.session.gone; $('kn').textContent = T.session.notmine; $('kf').textContent = T.session.failed;
    const c = T.config;
    $('mode').innerHTML = c ? `mode ${(c.mode === 'ui' ? 'ui' : T.mode).toUpperCase()}${c.dryRun ? ' · <span class="dry">DRY-RUN</span>' : ''}${c.testLimit ? ` · test ${c.runDeleted || 0}/${c.testLimit}` : ''}` : '';
    $('rate').textContent = c ? `${c.perMinute}/min` : '';
  }

  const boot = () => { buildHud(); render(); loop(); setInterval(() => { if (!document.getElementById('pyre-torch')) buildHud(); render(); }, 4000); };
  if (document.body) boot(); else window.addEventListener('DOMContentLoaded', boot, { once: true });
})();
