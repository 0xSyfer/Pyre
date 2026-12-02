// Pyre content script (x.com): executes Torch's deletions with the user's own session and runs the Guard.
(() => {
  if (window.top !== window) return;
  // after an extension update the previous instance is orphaned: let the new one take over
  if (window.__pyreAlive && window.__pyreAlive()) return;
  window.__pyreAlive = () => { try { return !!chrome.runtime.id; } catch { return false; } };
  const url = p => chrome.runtime.getURL(p);
  let clientP = null;
  const client = () => clientP || (clientP = import(url('xclient.js')).then(({ makeClient }) => makeClient({
    fetch: (u, i) => fetch(u, i),
    cookie: n => (document.cookie.match(new RegExp('(?:^|;\\s*)' + n + '=([^;]+)')) || [])[1],
    fetchText: u => chrome.runtime.sendMessage({ type: 'fetchText', url: u }).then(r => { if (!r || !r.ok) throw new Error((r && r.error) || 'fetch'); return r.text; }),
    scripts: () => [...document.querySelectorAll('script[src]')].map(s => s.src),
    origin: location.origin,
    lang: document.documentElement.lang || 'en',
    dom: { document, history, location, dispatch: () => window.dispatchEvent(new PopStateEvent('popstate', { state: {} })) },
  })));
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (!msg || !['hello', 'preflight', 'delete'].includes(msg.type)) return;
    (async () => {
      const c = await client();
      if (msg.type === 'hello') return { user: c.loggedInId(), url: location.href };
      if (msg.type === 'preflight') return c.preflight();
      return c.del(msg.id, msg.opts || {});
    })().then(reply, e => reply({ r: 'transient', d: e.message }));
    return true;
  });
  import(url('guard.js')).then(g => g.start()).catch(() => {});
})();
