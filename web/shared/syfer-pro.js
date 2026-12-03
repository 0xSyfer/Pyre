/* Syfer Pro — the free plan and Pro for the Syfer apps (Aurora, Flock, Snip, Sniff, Pyre).

   This file is the same in every app. Its source is syfer-pay/client/syfer-pro.js:
   `npm run configure` in syfer-pay copies it into each app together with the config block below.

   Developer builds have everything unlocked. A developer build is an extension loaded from its folder
   (chrome://extensions → Load unpacked) or a page outside an extension: Chrome only adds `update_url`
   to the manifest of extensions installed from the Chrome Web Store. Store builds get the free plan,
   and Pro with a license key.

   A key is signed by Syfer Pay (ECDSA P-256) and checked here with the public key, offline. Monthly
   keys carry an expiry and are renewed by the background while the subscription runs.

   In a developer build you can preview the store plans from the extension's console:
   SyferPro.simulate('free') · SyferPro.simulate('pro') · SyferPro.simulate(null) */
(() => {
  const G = globalThis;
  if (G.SyferPro) return;

  /* <config> written by syfer-pay/scripts/configure-apps.mjs from syfer-pay/catalog.json: edit that file */
  const CONFIG = {"site":"https://syfer.fun","api":"https://syfer-pay.0xsyfer.workers.dev","publicKey":{"kty":"EC","crv":"P-256","x":"OCsvBDplqDr18yH7I-JCHzfblOgvfhHvZdPSPQJ9Kyk","y":"lMfkn4U-8QpWBIj7o58JPsP32A0j7oWBWkbYw0fW62s"},"suite":{"name":"Fusion","tagline":"Every Syfer app, Pro, one price.","monthly":24,"lifetime":199},"apps":{"aurora":{"name":"Aurora","tagline":"Your X agent that replies like you.","color":"#7AA8FF","accent":"#3DF5B5","monthly":12,"lifetime":99,"limits":{"reply":10,"action":40,"test":10},"labels":{"reply":"AI replies","action":"autopilot actions","test":"test replies","models":"Sonnet and Opus","bookmarks":"AI bookmarks"},"free":["10 AI replies a day, in your voice","40 autopilot actions a day","Manual mode in every reply box","Haiku brain (bring your own key)"],"pro":["Unlimited AI replies","Unlimited autopilot: likes, replies, follows, reposts","Sonnet and Opus brains","AI bookmarks that train your feed"],"repo":"https://github.com/0xSyfer/Aurora","store":null,"extensionId":"kdafjnanmmneifepbaakpojagjooomeo"},"flock":{"name":"Flock","tagline":"Spot crypto cults before they trend.","color":"#FFC233","accent":"#F29A12","monthly":12,"lifetime":99,"limits":{"alert":2,"radar":10},"labels":{"alert":"alerts","radar":"radar rows","ranges":"The 1H, 6H and 7D charts","most":"Most shilled","scan":"Scan X","fast":"Fast pace"},"free":["Live radar: top 10 tickers on X","$TICKER pills next to every name","Glass card with the 1D chart","2 alerts a day"],"pro":["Every alert: cults forming, surges, X trends","Full radar, every ticker","1H, 6H and 7D charts","Most shilled token per account","Scan X on demand and Fast pace"],"repo":"https://github.com/0xSyfer/Flock","store":null,"extensionId":"eiellcpnenelcooihndembhafmpncmhm"},"snip":{"name":"Snip","tagline":"Unfollow the dead weight. Remove the fakes.","color":"#FF3347","accent":"#D4183A","monthly":6,"lifetime":39,"limits":{"unfollow":25,"remove":10},"labels":{"unfollow":"unfollows","remove":"follower removals","reach":"Everything that hurts reach","unfollowers":"Who unfollowed you","history":"Follow again","csv":"CSV export"},"free":["Full scan of who you follow","Every quick pick: non-followers, ghosts, eggs","Fake follower check with proof","25 unfollows and 10 removals a day"],"pro":["Unlimited unfollows and removals","Everything that hurts reach, in one click","Who unfollowed you","History with Follow again","CSV export of every list"],"repo":"https://github.com/0xSyfer/Snip","store":null,"extensionId":"fmoamnbgdkhhodcenodclojpalijcjpb"},"sniff":{"name":"Sniff","tagline":"A truth score on every X account.","color":"#7C5CFF","accent":"#5B3FE0","monthly":6,"lifetime":39,"limits":{"deep":3},"labels":{"deep":"deep sniffs","price":"The fair price and verdict","proof":"The proof"},"free":["A truth score on every profile picture","The quick audit: 6 checks","3 deep sniffs a day"],"pro":["Unlimited deep sniffs","Fair price per post and Book / Don't book","The proof: farms, batches, reply rings","Suspension recheck after 21 days"],"repo":"https://github.com/0xSyfer/Sniff","store":null,"extensionId":null},"pyre":{"name":"Pyre","tagline":"Burn the replies killing your reach.","color":"#FF6A26","accent":"#E8380F","monthly":9,"lifetime":49,"limits":{"burn":150},"labels":{"burn":"deletions","guard":"Guard","fast":"Fast pace"},"free":["Drop your X archive, get the full diagnosis","Pyre Brain learns your noise","Triage and explorer","150 deletions a day"],"pro":["Unlimited deletions with Torch autopilot","Guard: a live score in X's reply box","Fast pace, up to 30,000 a day"],"repo":"https://github.com/0xSyfer/Pyre","store":null,"extensionId":null}}};
  /* </config> */

  const hasChrome = !!(G.chrome && chrome.runtime && chrome.runtime.id);
  const manifest = hasChrome ? chrome.runtime.getManifest() : {};
  const APP = String(manifest.short_name || G.SYFER_APP || '').toLowerCase();
  const INFO = CONFIG.apps[APP] || { name: manifest.short_name || 'Syfer', color: '#7C5CFF', monthly: 0, lifetime: 0, limits: {}, labels: {}, free: [], pro: [] };
  const DEV = !hasChrome || !('update_url' in manifest);
  const WORKER = typeof document === 'undefined';
  const EXT_PAGE = hasChrome && !WORKER && location.protocol === 'chrome-extension:';
  const K = { lic: 'syferpro:license', use: 'syferpro:usage', sim: 'syferpro:simulate', try: 'syferpro:refreshAt' };
  const sync = () => (hasChrome && chrome.storage && (chrome.storage.sync || chrome.storage.local)) || null;
  const local = () => (hasChrome && chrome.storage && chrome.storage.local) || null;

  let state = { tier: DEV ? 'dev' : 'free', dev: DEV, license: null, simulated: null };
  const listeners = new Set();

  // ---------- keys

  const b64 = (s) => {
    const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(t + '==='.slice((t.length + 3) % 4)), (c) => c.charCodeAt(0));
  };
  let pubKey = null;
  async function verify(key) {
    const m = /^SYF1\.([A-Za-z0-9_-]{10,2000})\.([A-Za-z0-9_-]{40,200})$/.exec(String(key || '').trim());
    if (!m || !CONFIG.publicKey || !(G.crypto && crypto.subtle)) return null;
    try {
      pubKey ||= await crypto.subtle.importKey('jwk', CONFIG.publicKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
      const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pubKey, b64(m[2]), new TextEncoder().encode(`SYF1.${m[1]}`));
      if (!ok) return null;
      const p = JSON.parse(new TextDecoder().decode(b64(m[1])));
      return p && p.v === 1 && Array.isArray(p.apps) ? { ...p, key: m[0] } : null;
    } catch {
      return null;
    }
  }
  const covers = (lic) => !!lic && (lic.apps.includes('*') || lic.apps.includes(APP));
  const expired = (lic) => !!lic && lic.exp > 0 && lic.exp * 1000 < Date.now();

  // ---------- state

  async function load() {
    if (!hasChrome) return state;
    const [a, b] = await Promise.all([
      sync().get(K.lic).catch(() => ({})),
      local().get(K.sim).catch(() => ({})),
    ]);
    const lic = a[K.lic] ? await verify(a[K.lic]) : null;
    const sim = DEV ? b[K.sim] || null : null;
    let tier;
    if (DEV) tier = sim === 'free' ? 'free' : sim === 'pro' ? 'pro' : 'dev';
    else tier = lic && covers(lic) && !expired(lic) ? 'pro' : 'free';
    state = { tier, dev: DEV, simulated: sim, license: lic ? { app: lic.app, apps: lic.apps, plan: lic.plan, exp: lic.exp, expired: expired(lic) } : null };
    if (!DEV && lic && lic.plan === 'monthly' && lic.exp && lic.exp * 1000 - Date.now() < 3 * 86400e3) renewSoon(lic.key);
    return state;
  }
  let loading = load();
  const ready = () => loading;

  if (hasChrome && chrome.storage && chrome.storage.onChanged) {
    chrome.storage.onChanged.addListener((changes) => {
      if (!(K.lic in changes) && !(K.sim in changes)) return;
      loading = load().then((s) => {
        for (const fn of listeners) try { fn(s); } catch (e) { console.warn('[SyferPro]', e); }
        return s;
      });
    });
  }

  // ---------- free plan quotas (per day)

  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
  };
  async function usage() {
    const u = (await local().get(K.use).catch(() => ({})))[K.use];
    return u && u.d === today() ? u : { d: today(), c: {} };
  }
  let chain = Promise.resolve();
  const serial = (fn) => (chain = chain.then(fn, fn));
  const limitOf = (feature) => (INFO.limits && feature in INFO.limits ? INFO.limits[feature] : null);

  /** Use `n` of a daily free quota. { ok, left, limit }: ok false once the day's quota is spent. */
  async function take(feature, n = 1) {
    const s = await ready();
    const limit = limitOf(feature);
    if (s.tier !== 'free' || limit == null) return { ok: true, left: Infinity, limit: Infinity };
    return serial(async () => {
      const u = await usage();
      const used = u.c[feature] || 0;
      if (used + n > limit) return { ok: false, left: Math.max(0, limit - used), limit, feature };
      u.c[feature] = used + n;
      await local().set({ [K.use]: u });
      return { ok: true, left: limit - used - n, limit };
    });
  }
  /** What is left of a daily free quota today (Infinity on Pro and developer builds). */
  async function left(feature) {
    const s = await ready();
    const limit = limitOf(feature);
    if (s.tier !== 'free' || limit == null) return Infinity;
    const u = await usage();
    return Math.max(0, limit - (u.c[feature] || 0));
  }
  /** The free plan's cap for a feature (Infinity on Pro and developer builds). */
  const cap = (feature) => (state.tier === 'free' && limitOf(feature) != null ? limitOf(feature) : Infinity);
  /** A Pro-only feature: true on Pro and developer builds. Synchronous, from the last known state. */
  const can = () => state.tier !== 'free';

  // ---------- keys in and out

  async function activate(key) {
    const lic = await verify(key);
    if (!lic) return { ok: false, error: CONFIG.publicKey ? 'That key isn’t valid. Copy it again from your welcome page.' : 'Pro isn’t on sale yet.' };
    if (!covers(lic)) return { ok: false, error: `That key is for ${lic.apps.map(nameOf).join(', ')}, not ${INFO.name}.` };
    if (expired(lic)) return { ok: false, error: 'That key has expired. Renew your plan, or restore it below.' };
    await sync().set({ [K.lic]: lic.key });
    await (loading = load());
    return { ok: true, plan: lic.plan };
  }
  async function deactivate() {
    await sync().remove(K.lic);
    await (loading = load());
  }

  // Network calls go through the background: content scripts can't reach Syfer Pay themselves.
  async function net(op, payload) {
    if (!CONFIG.api) throw new Error('Pro isn’t on sale yet.');
    if (WORKER || EXT_PAGE) return call(op, payload);
    const r = await chrome.runtime.sendMessage({ __syferPro: 'net', op, payload });
    if (!r) throw new Error('Reload the extension, then try again.');
    if (r.error) throw Object.assign(new Error(r.error), r);
    return r;
  }
  async function call(op, payload) {
    const r = await fetch(`${CONFIG.api}/${op}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || `Syfer Pay answered ${r.status}`), data);
    return data;
  }

  async function restore(email, receipt) {
    const { keys = [] } = await net('restore', { email, receipt });
    let last = { ok: false, error: `That purchase has no ${INFO.name} Pro plan.` };
    for (const key of keys) {
      const r = await activate(key);
      if (r.ok) return r;
      last = r;
    }
    return last;
  }

  let renewing = null;
  function renewSoon(key) {
    if (renewing) return;
    renewing = (async () => {
      const at = (await local().get(K.try).catch(() => ({})))[K.try] || 0;
      if (Date.now() - at < 6 * 3600e3) return;
      await local().set({ [K.try]: Date.now() });
      try {
        const r = await net('refresh', { key });
        if (r.key && r.key !== key) await activate(r.key);
      } catch (e) {
        if (e.ended) await sync().remove(K.lic); // the subscription ended: back to the free plan
      }
    })().finally(() => setTimeout(() => (renewing = null), 60e3));
  }

  /** Where the Upgrade buttons go: Stripe checkout through Syfer Pay, or the app's pricing page. */
  function checkoutUrl(plan = 'monthly', app = APP) {
    if (!CONFIG.api) return `${CONFIG.site}/${app === 'suite' ? 'apps' : app}/#pricing`;
    return `${CONFIG.api}/checkout?app=${encodeURIComponent(app)}&plan=${encodeURIComponent(plan)}`;
  }
  const pageUrl = (app = APP) => `${CONFIG.site}/${app}/`;
  const nameOf = (id) => (id === '*' ? 'every Syfer app' : (CONFIG.apps[id] && CONFIG.apps[id].name) || id);
  const money = (n) => `$${Number(n) % 1 ? Number(n).toFixed(2) : n}`;

  // ---------- the background side (call SyferPro.listen() once in the service worker)

  function listen() {
    if (!hasChrome || !WORKER) return;
    chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
      if (!msg || msg.__syferPro !== 'net' || !['refresh', 'restore'].includes(msg.op)) return false;
      call(msg.op, msg.payload).then(reply, (e) => reply({ error: e.message, ended: !!e.ended }));
      return true;
    });
    // The welcome page on the Syfer site hands the key over right after checkout.
    if (chrome.runtime.onMessageExternal) {
      chrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
        if (!sender || sender.origin !== CONFIG.site || !msg) return false;
        if (msg.type === 'syfer:hello') {
          ready().then((s) => reply({ app: APP, version: manifest.version, tier: s.tier }));
          return true;
        }
        if (msg.type === 'syfer:activate' && typeof msg.key === 'string') {
          activate(msg.key).then(reply, (e) => reply({ ok: false, error: e.message }));
          return true;
        }
        return false;
      });
    }
  }

  // ---------- the upgrade sheet (pages and content scripts)

  const MASCOT = {
    aurora: '<svg viewBox="8 1 104 104" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="b" x1=".15" y1=".05" x2=".85" y2="1"><stop offset="0" stop-color="#7FFBD9"/><stop offset=".45" stop-color="#7AA8FF"/><stop offset="1" stop-color="#D98BFF"/></linearGradient><radialGradient id="s" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#fff" stop-opacity=".8"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient><linearGradient id="c1" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#3DF5B5"/><stop offset="1" stop-color="#3DF5B5" stop-opacity=".35"/></linearGradient><linearGradient id="c2" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#3CC8FF"/><stop offset="1" stop-color="#3CC8FF" stop-opacity=".35"/></linearGradient><linearGradient id="c3" x1="0" y1="1" x2="1" y2="0"><stop offset="0" stop-color="#B48CFF"/><stop offset="1" stop-color="#F27CF0" stop-opacity=".4"/></linearGradient></defs><path d="M40 42c-9-6-13-15-11-24 4 8 10 12 17 17z" fill="url(#c1)"/><path d="M46 36C38 25 41 13 49 6c-1 10 5 17 4 28z" fill="url(#c1)"/><path d="M56 31c-3-13 4-24 15-29-5 10-1 19-6 29z" fill="url(#c2)"/><path d="M67 35c5-10 13-15 23-15-6 6-9 12-14 19z" fill="url(#c3)"/><path d="M60 28c23 0 38 17 38 39s-16 37-38 37-38-15-38-37 15-39 38-39z" fill="url(#b)"/><ellipse cx="46" cy="47" rx="16" ry="9" fill="url(#s)" transform="rotate(-24 46 47)"/><ellipse cx="47" cy="68" rx="7" ry="9" fill="#141632"/><ellipse cx="73" cy="68" rx="7" ry="9" fill="#141632"/><circle cx="49.6" cy="64.4" r="2.7" fill="#fff"/><circle cx="75.6" cy="64.4" r="2.7" fill="#fff"/><ellipse cx="37" cy="80" rx="6" ry="3.6" fill="#FF6FB5" opacity=".55"/><ellipse cx="83" cy="80" rx="6" ry="3.6" fill="#FF6FB5" opacity=".55"/><path d="M55 81q5 5 10 0" fill="none" stroke="#141632" stroke-width="2.8" stroke-linecap="round"/></svg>',
    flock: '<svg viewBox="8 4 104 104" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="b" x1=".25" y1="0" x2=".7" y2="1"><stop offset="0" stop-color="#FFE27A"/><stop offset=".55" stop-color="#FFC233"/><stop offset="1" stop-color="#F29A12"/></linearGradient><linearGradient id="w" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFB21A"/><stop offset="1" stop-color="#E07F0A"/></linearGradient></defs><path d="M58 22c-2-8 2-13 8-14-3 4-2 8 0 11 2-5 7-7 11-6-5 3-7 7-7 11z" fill="#F29A12"/><path d="M60 22c22 0 38 17 38 40 0 22-17 36-38 36S22 84 22 62c0-23 16-40 38-40z" fill="url(#b)"/><path d="M27 62c-9 2-14 10-12 19 8-1 15-6 18-13z" fill="url(#w)"/><path d="M93 62c9 2 14 10 12 19-8-1-15-6-18-13z" fill="url(#w)"/><ellipse cx="48" cy="40" rx="12" ry="6" fill="#fff" opacity=".35" transform="rotate(-18 48 40)"/><path d="M60 70c11 0 19 6 19 14S71 97 60 97s-19-5-19-13 8-14 19-14z" fill="#FFF3C4" opacity=".75"/><circle cx="47" cy="56" r="5.2" fill="#2A1A05"/><circle cx="73" cy="56" r="5.2" fill="#2A1A05"/><circle cx="48.8" cy="54.2" r="1.9" fill="#fff"/><circle cx="74.8" cy="54.2" r="1.9" fill="#fff"/><ellipse cx="40" cy="67" rx="4.6" ry="2.8" fill="#FF8A5B" opacity=".55"/><ellipse cx="80" cy="67" rx="4.6" ry="2.8" fill="#FF8A5B" opacity=".55"/><path d="M54 63h12l-6 7z" fill="#F07A0A" stroke="#C45E05" stroke-width="1.2" stroke-linejoin="round"/></svg>',
    snip: '<svg viewBox="4 9 112 112" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="b" x1=".2" y1="0" x2=".8" y2="1"><stop offset="0" stop-color="#FF7A7F"/><stop offset=".5" stop-color="#FF3347"/><stop offset="1" stop-color="#D4183A"/></linearGradient><linearGradient id="a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FF5A64"/><stop offset="1" stop-color="#E0213F"/></linearGradient></defs><g fill="none" stroke="#D4183A" stroke-width="4.2" stroke-linecap="round"><path d="M35 88l-11 8"/><path d="M40 94l-8 11"/><path d="M85 88l11 8"/><path d="M80 94l8 11"/></g><path d="M33 73Q19 70 18 57" fill="none" stroke="url(#a)" stroke-width="7" stroke-linecap="round"/><path d="M18 46L24.5 34.7A13 13 0 0 1 18 59Z" fill="url(#b)"/><path d="M18 46L18 59A13 13 0 0 1 11.5 34.7Z" fill="url(#b)"/><g transform="translate(120 0) scale(-1 1)"><path d="M33 73Q19 70 18 57" fill="none" stroke="url(#a)" stroke-width="7" stroke-linecap="round"/><path d="M18 46L24.5 34.7A13 13 0 0 1 18 59Z" fill="url(#b)"/><path d="M18 46L18 59A13 13 0 0 1 11.5 34.7Z" fill="url(#b)"/></g><path d="M49 58L46 42M71 58L74 42" stroke="#E0213F" stroke-width="5" stroke-linecap="round"/><ellipse cx="60" cy="76" rx="35" ry="25" fill="url(#b)"/><ellipse cx="49" cy="65" rx="14" ry="5.5" fill="#fff" opacity=".3" transform="rotate(-12 49 65)"/><circle cx="46" cy="36" r="10.5" fill="#fff" stroke="#E0213F" stroke-width="2.2"/><circle cx="74" cy="36" r="10.5" fill="#fff" stroke="#E0213F" stroke-width="2.2"/><circle cx="47" cy="37" r="5.2" fill="#17111C"/><circle cx="75" cy="37" r="5.2" fill="#17111C"/><circle cx="48.8" cy="35" r="1.8" fill="#fff"/><circle cx="76.8" cy="35" r="1.8" fill="#fff"/><ellipse cx="44" cy="82" rx="5" ry="3" fill="#FFC2CC" opacity=".75"/><ellipse cx="76" cy="82" rx="5" ry="3" fill="#FFC2CC" opacity=".75"/><path d="M55 80q5 5 10 0" fill="none" stroke="#6E0B1F" stroke-width="2.6" stroke-linecap="round"/></svg>',
    sniff: '<svg viewBox="5 6 110 110" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="e" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#B07448"/><stop offset="1" stop-color="#7E4B2C"/></linearGradient><linearGradient id="f" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FBEBD6"/><stop offset="1" stop-color="#F1D6B4"/></linearGradient><radialGradient id="n" cx="40%" cy="35%" r="70%"><stop offset="0" stop-color="#3A3350"/><stop offset="1" stop-color="#14111F"/></radialGradient></defs><path d="M33 34C15 36 7 58 11 80c2 11 13 14 18 5 6-11 9-29 13-42z" fill="url(#e)"/><path d="M87 34c18 2 26 24 22 46-2 11-13 14-18 5-6-11-9-29-13-42z" fill="url(#e)"/><path d="M60 22c21 0 34 15 34 37 0 24-15 41-34 41S26 83 26 59c0-22 13-37 34-37z" fill="url(#f)"/><path d="M36 36c6-9 14-14 24-14s18 5 24 14c-6 7-14 10-24 10s-18-3-24-10z" fill="#C98B5B"/><path d="M60 24c-3 8-4 20-3 34h6c1-14 0-26-3-34z" fill="#FFF8EE"/><ellipse cx="73.5" cy="58" rx="10" ry="9" fill="#C98B5B"/><circle cx="46.5" cy="58.5" r="5" fill="#14111F"/><circle cx="73.5" cy="58.5" r="5" fill="#14111F"/><circle cx="48.4" cy="56.8" r="1.8" fill="#fff"/><circle cx="75.4" cy="56.8" r="1.8" fill="#fff"/><ellipse cx="38" cy="71" rx="5" ry="3" fill="#FF9BB0" opacity=".5"/><ellipse cx="82" cy="71" rx="5" ry="3" fill="#FF9BB0" opacity=".5"/><ellipse cx="60" cy="79" rx="19" ry="14" fill="#FFF8EE"/><path d="M60 76v4M53 81q7 6 14 0" fill="none" stroke="#14111F" stroke-width="2.4" stroke-linecap="round"/><path d="M60 64c6 0 10 2 10 6s-5 7-10 7-10-3-10-7 4-6 10-6z" fill="url(#n)"/><ellipse cx="57" cy="66.5" rx="3" ry="1.5" fill="#fff" opacity=".7"/></svg>',
    pyre: '<svg viewBox="6 2 108 108" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="b" x1=".3" y1="1" x2=".6" y2="0"><stop offset="0" stop-color="#E8380F"/><stop offset=".55" stop-color="#FF6A26"/><stop offset="1" stop-color="#FFA63A"/></linearGradient><linearGradient id="c" x1="0" y1="1" x2="0" y2="0"><stop offset="0" stop-color="#FFC94A"/><stop offset="1" stop-color="#FFF2BF"/></linearGradient></defs><path fill="url(#b)" d="M60 108C40.5 108 26 93.5 26 75c0-10 4-18 9-25-1-7-3-13-6-19 8 3 14 8 17 15 1-14 7-25 18-38 1 11 3 19 7 26 1 3 1 7 0 11 4-5 10-8 17-9-3 7-3 13-1 20 4 6 7 12 7 20C94 93.5 79.5 108 60 108Z"/><ellipse cx="53" cy="36" rx="3.6" ry="9" fill="#fff" opacity=".32" transform="rotate(24 53 36)"/><path fill="url(#c)" d="M60 101c-12 0-20.5-8.8-20.5-20.5 0-9.4 5.6-15.5 11.2-21.6 1 5.6 3.8 8.4 7.5 9.4-1-6.6 1.9-12.2 6.6-16 7.5 7.5 16 15 16 28.2 0 11.7-8.8 20.5-20.8 20.5Z"/><circle cx="51" cy="81" r="5.2" fill="#2A1208"/><circle cx="69" cy="81" r="5.2" fill="#2A1208"/><circle cx="52.8" cy="79" r="1.9" fill="#fff"/><circle cx="70.8" cy="79" r="1.9" fill="#fff"/><ellipse cx="46.5" cy="89" rx="4.2" ry="2.6" fill="#FF7A4D" opacity=".55"/><ellipse cx="73.5" cy="89" rx="4.2" ry="2.6" fill="#FF7A4D" opacity=".55"/><path d="M55.5 90q4.5 4.5 9 0" fill="none" stroke="#7A2508" stroke-width="2.6" stroke-linecap="round"/></svg>',
  };
  let uid = 0;
  /** A mascot as inline SVG, with its gradient ids made unique so several can share a page. */
  function mascot(app = APP) {
    const svg = MASCOT[app] || '';
    const u = `sp${(uid += 1)}`;
    return svg.replace(/id="([^"]+)"/g, `id="$1${u}"`).replace(/url\(#([^)]+)\)/g, `url(#$1${u})`);
  }
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  function reason(feature) {
    if (!feature) return `Unlock everything ${esc(INFO.name)} can do.`;
    const label = (INFO.labels && INFO.labels[feature]) || feature;
    const limit = limitOf(feature);
    if (limit != null) return `You’ve used today’s ${limit} free ${esc(label)}. Pro has no daily limit.`;
    return `${esc(label[0].toUpperCase() + label.slice(1))} comes with ${esc(INFO.name)} Pro.`;
  }

  const SHEET_CSS = `
:host{all:initial}
*{box-sizing:border-box;margin:0;padding:0;font:inherit;color:inherit}
.veil{position:fixed;inset:0;z-index:2147483646;display:grid;place-items:center;padding:12px;background:rgba(8,8,14,.46);
  -webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);animation:in .22s ease both;
  font:14px/1.45 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;color:#f4f4f7}
.card{position:relative;width:min(400px,100%);max-height:calc(100vh - 24px);overflow:auto;scrollbar-width:none;border-radius:22px;padding:22px 20px 16px;
  background:linear-gradient(160deg,rgba(40,40,52,.92),rgba(14,14,20,.94));border:1px solid rgba(255,255,255,.14);
  box-shadow:0 30px 80px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.12);animation:up .28s cubic-bezier(.2,.9,.3,1.2) both}
.card::before{content:"";position:absolute;inset:-40% -20% auto;height:220px;background:radial-gradient(closest-side,var(--c),transparent);opacity:.28;pointer-events:none}
.x{position:absolute;top:10px;right:10px;width:30px;height:30px;border-radius:50%;border:0;background:rgba(255,255,255,.08);cursor:pointer;display:grid;place-items:center;font-size:17px;color:#cfcfd8}
.x:hover{background:rgba(255,255,255,.16)}
.hd{position:relative;display:flex;align-items:center;gap:12px}
.hd svg{width:52px;height:52px;flex:none;filter:drop-shadow(0 6px 14px rgba(0,0,0,.35))}
.hd b{display:block;font-size:20px;font-weight:800;letter-spacing:-.01em}
.hd b i{font-style:normal;margin-left:6px;padding:2px 7px;border-radius:7px;font-size:11px;letter-spacing:.08em;vertical-align:3px;background:var(--c);color:#0b0b10}
.hd span{display:block;color:#b9b9c6;font-size:13px}
.why{position:relative;margin:14px 0 10px;padding:10px 12px;border-radius:12px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.08);font-weight:600}
ul{list-style:none;display:grid;gap:7px;margin:4px 0 16px}
li{display:flex;gap:9px;align-items:flex-start;color:#e9e9ef}
li::before{content:"";flex:none;width:17px;height:17px;margin-top:1px;border-radius:50%;background:var(--c) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 8.3l2.6 2.5L12 5.4' fill='none' stroke='%230b0b10' stroke-width='2.2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center/12px no-repeat}
.plans{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.plan{position:relative;display:block;text-align:left;cursor:pointer;border-radius:14px;padding:11px 12px;border:1px solid rgba(255,255,255,.14);background:rgba(255,255,255,.05);transition:transform .15s,border-color .15s,background .15s}
.plan:hover{transform:translateY(-1px);border-color:var(--c);background:rgba(255,255,255,.09)}
.plan small{display:block;color:#a9a9b6;font-size:12px}
.plan strong{display:block;font-size:19px;font-weight:800;margin-top:2px}
.plan strong em{font-style:normal;font-size:12px;font-weight:600;color:#a9a9b6}
.plan.main{background:var(--c);border-color:transparent;color:#0b0b10}
.plan.main small,.plan.main strong em{color:rgba(11,11,16,.7)}
.plan .tag{position:absolute;top:-8px;right:10px;padding:1px 7px;border-radius:6px;background:#fff;color:#0b0b10;font-size:10px;font-weight:800;letter-spacing:.04em}
.suite{display:flex;align-items:center;gap:8px;width:100%;margin-top:8px;padding:9px 12px;border-radius:12px;border:1px dashed rgba(255,255,255,.2);background:none;cursor:pointer;color:#d9d9e2;text-align:left;font-size:13px}
.suite:hover{border-color:var(--c)}
.suite .row{display:flex;margin-right:2px}
.suite .row svg{width:20px;height:20px;margin-right:-5px}
.suite b{color:#fff}
.fine{margin:10px 0 2px;color:#8d8d9a;font-size:11.5px;text-align:center}
details{margin-top:12px;border-top:1px solid rgba(255,255,255,.08);padding-top:10px}
summary{cursor:pointer;color:#c9c9d4;font-size:13px;font-weight:600;list-style:none}
summary::-webkit-details-marker{display:none}
summary::after{content:" ›"}
form{display:grid;gap:7px;margin-top:9px}
input{width:100%;padding:9px 11px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:rgba(0,0,0,.3);color:#fff;font-size:13px;outline:none}
input:focus{border-color:var(--c)}
.go{padding:9px 12px;border-radius:10px;border:0;background:#fff;color:#0b0b10;font-weight:700;cursor:pointer}
.go[disabled]{opacity:.6;cursor:default}
.msg{min-height:16px;font-size:12.5px;color:#ffb4b4}
.msg.ok{color:#7ef0b8}
.more{display:flex;align-items:center;justify-content:center;gap:10px;margin-top:12px;padding-top:10px;border-top:1px solid rgba(255,255,255,.08);color:#8d8d9a;font-size:11.5px}
.more a{display:block;width:26px;height:26px;border-radius:8px;transition:transform .15s}
.more a:hover{transform:translateY(-2px) scale(1.08)}
.more svg{width:26px;height:26px}
@keyframes in{from{opacity:0}}
@keyframes up{from{opacity:0;transform:translateY(14px) scale(.97)}}
@media(prefers-reduced-motion:reduce){.veil,.card{animation:none}}`;

  let open = null;
  /** Show the upgrade sheet. feature: the key in the app's catalog (or nothing for a general pitch). */
  function sheet(feature, { onClose } = {}) {
    if (WORKER || typeof document === 'undefined') return;
    if (open) open.close();
    const host = document.createElement('syfer-pro');
    const root = host.attachShadow({ mode: 'closed' });
    const others = Object.keys(CONFIG.apps).filter((a) => a !== APP);
    const suite = CONFIG.suite || {};
    root.innerHTML = `<style>${SHEET_CSS}</style>
<div class="veil" part="veil"><div class="card" role="dialog" aria-modal="true" aria-label="${esc(INFO.name)} Pro" style="--c:${esc(INFO.color || '#7C5CFF')}">
  <button class="x" aria-label="Close" data-a="close">×</button>
  <div class="hd">${mascot(APP)}<div><b>${esc(INFO.name)}<i>PRO</i></b><span>${esc(INFO.tagline || '')}</span></div></div>
  <p class="why">${reason(feature)}</p>
  <ul>${(INFO.pro || []).map((p) => `<li>${esc(p)}</li>`).join('')}</ul>
  <div class="plans">
    <button class="plan main" data-plan="monthly"><small>Pro monthly</small><strong>${money(INFO.monthly)}<em> /month</em></strong></button>
    <button class="plan" data-plan="lifetime"><span class="tag">BEST VALUE</span><small>Pro lifetime</small><strong>${money(INFO.lifetime)}<em> once</em></strong></button>
  </div>
  ${suite.monthly ? `<button class="suite" data-plan="monthly" data-app="suite"><span class="row">${Object.keys(CONFIG.apps).map((a) => mascot(a)).join('')}</span><span>All ${Object.keys(CONFIG.apps).length} apps Pro with <b>${esc(suite.name)}</b>: ${money(suite.monthly)}/month or ${money(suite.lifetime)} once</span></button>` : ''}
  <p class="fine">Secure checkout by Stripe · Cancel anytime · Your data stays in your browser</p>
  <details><summary>Already paid? Activate your key</summary>
    <form data-f="key"><input name="key" placeholder="SYF1.…" autocomplete="off" spellcheck="false" aria-label="License key"><button class="go">Activate</button><p class="msg"></p></form>
  </details>
  <details><summary>Lost your key? Restore it</summary>
    <form data-f="restore"><input name="email" type="email" placeholder="Email you paid with" autocomplete="email" aria-label="Email"><input name="receipt" placeholder="Receipt number (1234-5678)" autocomplete="off" aria-label="Receipt number"><button class="go">Restore</button><p class="msg"></p></form>
  </details>
  <div class="more"><span>More from Syfer</span>${others.map((a) => `<a href="${esc(pageUrl(a))}" target="_blank" rel="noopener noreferrer" title="${esc(nameOf(a))}: ${esc(CONFIG.apps[a].tagline || '')}">${mascot(a)}</a>`).join('')}</div>
</div></div>`;
    const stop = (e) => e.stopPropagation(); // keep X's keyboard shortcuts out of the inputs
    for (const t of ['keydown', 'keyup', 'keypress', 'input']) host.addEventListener(t, stop);
    const close = () => {
      host.remove();
      document.removeEventListener('keydown', onKey, true);
      if (open && open.host === host) open = null;
      if (onClose) onClose();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('keydown', onKey, true);
    root.addEventListener('click', (e) => {
      const t = e.target.closest('[data-a],[data-plan]') || (e.target.classList && e.target.classList.contains('veil') ? e.target : null);
      if (!t) return;
      if (t.classList.contains('veil') || t.dataset.a === 'close') return close();
      if (t.dataset.plan) window.open(checkoutUrl(t.dataset.plan, t.dataset.app || APP), '_blank', 'noopener,noreferrer');
    });
    root.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      const msg = f.querySelector('.msg');
      const btn = f.querySelector('.go');
      btn.disabled = true;
      msg.className = 'msg';
      msg.textContent = '';
      try {
        const r = f.dataset.f === 'key' ? await activate(f.key.value) : await restore(f.email.value, f.receipt.value);
        if (!r.ok) throw new Error(r.error);
        msg.className = 'msg ok';
        msg.textContent = `${INFO.name} Pro is on. Enjoy!`;
        setTimeout(close, 1400);
      } catch (err) {
        msg.textContent = err.message || 'That didn’t work. Try again.';
      } finally {
        btn.disabled = false;
      }
    });
    (document.body || document.documentElement).appendChild(host);
    open = { host, close };
    const first = root.querySelector('.plan.main');
    if (first) first.focus({ preventScroll: true });
    return open;
  }

  /** A short line for popups and settings, or '' on developer builds. */
  function label(s = state) {
    if (s.tier === 'dev') return '';
    if (s.tier === 'pro') return s.simulated ? 'Pro (preview)' : s.license && s.license.plan === 'lifetime' ? 'Pro · lifetime' : 'Pro';
    return s.simulated ? 'Free plan (preview)' : 'Free plan';
  }

  async function simulate(tier) {
    if (!DEV) return 'Only developer builds can preview plans.';
    if (tier) await local().set({ [K.sim]: tier });
    else await local().remove(K.sim);
    await (loading = load());
    return state.tier;
  }

  G.SyferPro = Object.freeze({
    app: APP,
    info: INFO,
    config: CONFIG,
    ready,
    get state() { return state; },
    get tier() { return state.tier; },
    get dev() { return DEV; },
    isPro: () => state.tier !== 'free',
    can,
    cap,
    take,
    left,
    activate,
    deactivate,
    restore,
    checkoutUrl,
    pageUrl,
    sheet,
    label,
    mascot,
    simulate,
    listen,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    _verify: verify,
  });
})();
