// x.com client — runs inside the user's x.com tab (content script), with their own session.
// Deletes through the web API the X app itself uses, with REST and UI fallbacks.
// Pure factory: every side effect is injected, so it is tested in Node against a fake x.com.

const FALLBACK_QID = 'VaenaVgh5q5ih7kvyVjgtg'; // long-standing DeleteTweet queryId, refreshed from X's bundle when possible
const DEL_RE = /^\s*(delete|supprimer|eliminar|excluir|löschen|удалить|删除|削除|حذف|elimina|verwijderen)\b/i;

export function makeClient({ fetch, cookie, fetchText, scripts, origin = 'https://x.com', lang = 'en', dom = null }) {
  const creds = { bearer: null, qid: null, source: null };
  const now = () => Date.now();
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function refreshCreds() {
    const isMain = u => (/\/main\.[\w]+\.js/.test(u) ? 1 : 0);
    const list = [...new Set(scripts())].filter(u => /abs\.twimg\.com\/responsive-web\/client-web[^/]*\/[\w.~-]+\.js/.test(u)).sort((a, b) => isMain(b) - isMain(a)).slice(0, 10);
    for (const u of list) {
      try {
        const js = await fetchText(u);
        const q = /queryId:"([\w-]+)",operationName:"DeleteTweet"/.exec(js);
        const b = /"(AAAAAAAAAAAAAAAAAAAAA[\w%]{40,})"/.exec(js);
        if (q) creds.qid = q[1];
        if (b && !creds.bearer) creds.bearer = b[1];
        if (creds.qid && creds.bearer) { creds.source = 'bundle'; break; }
      } catch {}
    }
    creds.qid ||= FALLBACK_QID;
    return !!creds.bearer;
  }

  const headers = json => ({
    authorization: 'Bearer ' + creds.bearer, 'x-csrf-token': cookie('ct0') || '',
    'x-twitter-auth-type': 'OAuth2Session', 'x-twitter-active-user': 'yes', 'x-twitter-client-language': lang,
    'content-type': json ? 'application/json' : 'application/x-www-form-urlencoded',
  });
  const rateInfo = res => {
    const lim = res.headers.get('x-rate-limit-limit'), rem = res.headers.get('x-rate-limit-remaining'), reset = res.headers.get('x-rate-limit-reset');
    return { limit: lim == null ? null : +lim, remaining: rem == null ? null : +rem, resetAt: reset ? +reset * 1000 : null };
  };
  function classify(errors) {
    const e = errors[0] || {}, msg = String(e.message || '');
    if (e.code === 144 || /no status found|not found|does not exist/i.test(msg)) return 'gone';
    if (e.code === 88 || /rate limit/i.test(msg)) return 'ratelimit';
    if (e.code === 183 || e.code === 179 || /another user|not authori[sz]ed|forbidden|may not delete/i.test(msg)) return 'notmine';
    if (e.code === 353 || /csrf/i.test(msg)) return 'auth';
    if (e.code === 32 || e.code === 89 || e.code === 215 || /could not authenticate|bad authentication|invalid or expired token/i.test(msg)) return 'auth';
    if (e.code === 326 || /temporarily locked|account is locked/i.test(msg)) return 'locked';
    if (e.code === 226 || /might be automated|looks automated/i.test(msg)) return 'automated';
    return 'failed';
  }

  async function apiDelete(id) {
    if (!cookie('ct0')) return { r: 'auth', d: 'No x.com session: log in' };
    const res = await fetch(`${origin}/i/api/graphql/${creds.qid}/DeleteTweet`, { method: 'POST', credentials: 'include', headers: headers(true), body: JSON.stringify({ variables: { tweet_id: id, dark_request: false }, queryId: creds.qid }) });
    const rl = rateInfo(res);
    let j = null; try { j = await res.json(); } catch {}
    if (res.status === 429) return { r: 'ratelimit', until: rl.resetAt || now() + 15 * 60e3 };
    if (res.status === 404 && !(j && j.errors)) return { r: 'endpoint', d: 'GraphQL 404' };
    // 401 is always the session (logged out, expired or revoked), whatever X puts in the body
    if (res.status === 401) return { r: 'auth', d: `HTTP 401${j?.errors?.[0]?.message ? ' · ' + j.errors[0].message : ''}` };
    if (res.status === 403) return { r: j && j.errors ? classify(j.errors) : 'auth', d: `HTTP 403${j?.errors?.[0]?.message ? ' · ' + j.errors[0].message : ''}` };
    if (j && j.data && j.data.delete_tweet) return { r: 'deleted', rl };
    if (j && j.errors && j.errors.length) { const r = classify(j.errors); return { r, d: j.errors[0].message, until: r === 'ratelimit' ? rl.resetAt || now() + 15 * 60e3 : undefined, rl }; }
    if (res.status >= 500) return { r: 'transient', d: `HTTP ${res.status}` };
    return { r: 'failed', d: `Unexpected response (HTTP ${res.status})` };
  }

  async function restDelete(id) {
    const res = await fetch(`${origin}/i/api/1.1/statuses/destroy.json`, { method: 'POST', credentials: 'include', headers: headers(false), body: 'id=' + encodeURIComponent(id) });
    const rl = rateInfo(res);
    let j = null; try { j = await res.json(); } catch {}
    if (res.status === 429) return { r: 'ratelimit', until: rl.resetAt || now() + 15 * 60e3 };
    if (res.status === 401) return { r: 'auth', d: 'REST HTTP 401' };
    if (res.ok && j && j.id_str) return { r: 'deleted', rl };
    if (j && j.errors) return { r: classify(j.errors), d: j.errors[0].message, rl };
    if (res.status === 404) return { r: 'endpoint', d: 'REST 404' };
    if (res.status >= 500) return { r: 'transient', d: `HTTP ${res.status}` };
    return { r: 'failed', d: `REST HTTP ${res.status}` };
  }

  // UI fallback: SPA-navigate to the post, open its menu, Delete, Confirm.
  async function uiDelete(id, dry) {
    if (!dom) return { r: 'endpoint', d: 'UI mode unavailable' };
    const { document: doc, history, dispatch } = dom;
    const waitFor = async (fn, timeout = 12000) => { const end = now() + timeout; while (now() < end) { try { const v = fn(); if (v) return v; } catch {} await sleep(250); } return null; };
    const arts = () => [...doc.querySelectorAll('article[data-testid="tweet"]')];
    const target = () => arts().find(x => x.querySelector(`a[href*="/status/${id}"]`)) || (new RegExp(`/status/${id}(\\D|$)`).test(dom.location.pathname) ? doc.querySelector('article[data-testid="tweet"][tabindex="-1"]') : null);
    const text = () => (doc.body.innerText || '').toLowerCase();
    if (!new RegExp(`/status/${id}(\\D|$)`).test(dom.location.pathname)) { history.pushState({}, '', `/i/status/${id}`); dispatch(); }
    const got = await waitFor(() => target() ? 'art' : /rate limit|too many requests/.test(text()) ? 'rl' : (/(post was deleted|isn.?t available|doesn.?t exist|n.?existe plus|indisponible)/.test(text()) && !arts().length) ? 'gone' : null);
    if (!got) return { r: 'navigate' };
    if (got === 'rl') return { r: 'ratelimit', until: now() + 20 * 60e3 };
    if (got === 'gone') return { r: 'gone' };
    const caret = target()?.querySelector('[data-testid="caret"]');
    if (!caret) return { r: 'transient', d: 'menu not found' };
    caret.click();
    const menu = await waitFor(() => doc.querySelector('[role="menu"]'), 5000);
    if (!menu) return { r: 'transient', d: 'menu did not open' };
    const del = [...menu.querySelectorAll('[role="menuitem"]')].find(mi => DEL_RE.test(mi.textContent.trim()));
    const esc = () => doc.body.click();
    if (!del) { esc(); return { r: 'notmine' }; }
    if (dry) { esc(); return { r: 'dry' }; }
    del.click();
    const confirm = await waitFor(() => doc.querySelector('[data-testid="confirmationSheetConfirm"]'), 5000);
    if (!confirm) return { r: 'transient', d: 'no confirmation dialog' };
    confirm.click();
    return (await waitFor(() => !doc.querySelector('[data-testid="confirmationSheetConfirm"]') && !target(), 8000)) ? { r: 'deleted' } : { r: 'failed', d: 'deletion not confirmed' };
  }

  let mode = 'api';
  async function preflight() {
    await refreshCreds();
    if (!creds.bearer) { mode = 'ui'; return { ok: !!dom, mode, d: 'Web token not found → UI mode' }; }
    // probe with a non-existent id: proves endpoint + session answer, deletes nothing.
    // X answers either "not found" or an idempotent success (empty delete_tweet) — both mean the API works.
    const ANSWERED = new Set(['gone', 'notmine', 'deleted']);
    const r = await apiDelete('1');
    if (ANSWERED.has(r.r)) { mode = 'api'; return { ok: true, mode, d: 'Web API OK' }; }
    if (r.r === 'ratelimit') { mode = 'api'; return { ok: true, mode, d: 'API OK (rate limit active)', until: r.until }; }
    // a refused session or a locked account won't be fixed by clicking instead: stop and say so
    if (r.r === 'auth') return { ok: false, mode, d: `X rejected the session (${r.d || 'auth'}): reload x.com and log in again` };
    if (r.r === 'locked') return { ok: false, mode, d: 'X temporarily locked the account: open x.com and complete its check' };
    if (r.r === 'automated') return { ok: false, mode, d: 'X flagged the requests as automated: wait a few hours' };
    if (r.r === 'endpoint') {
      const r2 = await restDelete('1');
      if (ANSWERED.has(r2.r)) { mode = 'rest'; return { ok: true, mode, d: 'GraphQL unavailable → REST OK' }; }
    }
    mode = 'ui';
    return { ok: !!dom, mode, d: `API unavailable (${r.r}) → UI mode` };
  }

  /** One deletion, with automatic fallbacks. opts: { dryRun, mode: 'api'|'ui' } */
  async function del(id, opts = {}) {
    const m = opts.mode === 'ui' ? 'ui' : opts.mode === 'rest' ? 'rest' : mode;
    if (m === 'ui') return uiDelete(id, opts.dryRun);
    if (opts.dryRun) return { r: 'dry' };
    let r = m === 'rest' ? await restDelete(id) : await apiDelete(id);
    if (r.r === 'auth' || r.r === 'endpoint') {
      await refreshCreds();
      r = m === 'rest' ? await restDelete(id) : await apiDelete(id);
      if (r.r === 'endpoint' && m === 'api') { const r2 = await restDelete(id); if (r2.r !== 'endpoint' && r2.r !== 'auth') { mode = 'rest'; return { ...r2, switched: 'rest' }; } r = r2; }
      if (r.r === 'endpoint') { mode = 'ui'; return { ...(await uiDelete(id, opts.dryRun)), switched: 'ui' }; }
    }
    return r;
  }

  const loggedInId = () => { const m = /u=(\d+)/.exec(decodeURIComponent(cookie('twid') || '')); return m ? m[1] : null; };
  return { preflight, del, loggedInId, get mode() { return mode; }, creds };
}
