// Self-repair of the service worker. Loaded into the generated service worker through workbox.importScripts (see
// vite.config.ts), before precacheAndRoute. Plain JavaScript without a build step, like push-sw.js.
//
// Why: up to 1.7.2 a file under /assets/ that the server did not have was answered with the SPA fallback
// (index.html with 200), and the service worker keeps every 200 for good (precache, CacheFirst). A device that
// updated while two versions were live could store HTML under the name of a script: the app then shows only its
// background colour, and since sw.js stays the same it never recovers by itself. The server answers 404 for that
// now (src/worker/lib/assets.ts); this script heals devices that hold such an entry and keeps a broken page from
// waiting for an update prompt it can never show:
//
// 1. Fresh caches: the precache (`cacheId`) and the runtime caches for code have new names in vite.config.ts. On
//    `activate` the caches of the versions before are deleted (`cachesToDelete`), so everything is fetched anew.
//    Caches this version uses are never in that list (test/unit/swRepair.test.ts reads vite.config.ts to check).
//    cleanupOutdatedCaches stays on in vite.config.ts.
//
// 2. Taking over by itself: on `install` the new worker asks every open window of the app whether it is running
//    (message PING with a MessagePort; a page that has rendered answers PONG through the port, see
//    src/client/lib/swAlive.ts). If there is at least one window, an active worker to replace, and no window
//    answers within ASK_TIMEOUT_MS, the worker calls skipWaiting() and, on `activate`, claims the windows and reloads
//    them. A healthy page answers and keeps the update prompt (UpdatePrompt, SKIP_WAITING message, reload by
//    workbox-window). Pages of versions before this script never answer: with the release that brings it, every
//    open window is reloaded once. A page that is frozen in the background cannot answer either and is reloaded.
//
//    Worker lifetime: the browser may stop a service worker between `install` and `activate`, which would lose a
//    variable. So the decision of `install` is kept in a cache of its own (MARKER_CACHE): written when taking over,
//    deleted otherwise; `activate` reads it and deletes the cache. Every install writes its own decision, so a
//    marker never outlives the next install.
//
// Message types, shared with the page (src/client/lib/swAlive.ts; the page cannot import from public/, keep both in
// step): { type: 'APP_ALIVE_PING' } from the worker to every window, with a MessagePort; { type: 'APP_ALIVE_PONG' }
// from a page that has rendered back through that port.

(() => {
  const PING = 'APP_ALIVE_PING';
  const PONG = 'APP_ALIVE_PONG';
  /** How long the installing worker waits for the windows to answer. */
  const ASK_TIMEOUT_MS = 5000;

  /** The precache before `cacheId` was set (Workbox's default name: workbox-precache-v2-<scope>). */
  const OLD_PRECACHE_PREFIX = 'workbox-precache';
  /** The runtime caches for code before they were renamed in vite.config.ts. */
  const OLD_RUNTIME_CACHES = ['inventory-code', 'viewer-code'];

  /** Holds the decision of `install` until `activate` (see “Worker lifetime” above). */
  const MARKER_CACHE = 'sw-repair';
  const MARKER_URL = '/__sw-repair/took-over';

  /** The names out of `names` that belong to versions before and are to be deleted. */
  function cachesToDelete(names) {
    return names.filter((name) => name.startsWith(OLD_PRECACHE_PREFIX) || OLD_RUNTIME_CACHES.includes(name));
  }

  /**
   * Whether the installing worker takes over by itself: there is an active worker to replace, at least one window,
   * and none of them answered.
   */
  function shouldTakeOver({ hasActiveWorker, windows, answered }) {
    return hasActiveWorker && windows > 0 && answered === 0;
  }

  /** Asks one window whether it is running; true when it answers PONG within `timeoutMs`. */
  function ask(client, timeoutMs) {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      let settled = false;
      const finish = (answered) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        channel.port1.close();
        resolve(answered);
      };
      const timer = setTimeout(() => finish(false), timeoutMs);
      channel.port1.onmessage = (event) => {
        if (event.data && event.data.type === PONG) finish(true);
      };
      try {
        client.postMessage({ type: PING }, [channel.port2]);
      } catch {
        finish(false);
      }
    });
  }

  async function rememberTakeOver(takeOver) {
    if (!takeOver) {
      await self.caches.delete(MARKER_CACHE);
      return;
    }
    const cache = await self.caches.open(MARKER_CACHE);
    await cache.put(MARKER_URL, new Response('1'));
  }

  /** Reads the decision of `install` and removes it. */
  async function tookOver() {
    if (!(await self.caches.has(MARKER_CACHE))) return false;
    const cache = await self.caches.open(MARKER_CACHE);
    const marker = await cache.match(MARKER_URL);
    await self.caches.delete(MARKER_CACHE);
    return Boolean(marker);
  }

  async function onInstall() {
    // The very first worker has nothing to replace: it activates without skipWaiting().
    if (!self.registration.active) {
      await rememberTakeOver(false);
      return;
    }
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const answers = await Promise.all(windows.map((client) => ask(client, ASK_TIMEOUT_MS)));
    const takeOver = shouldTakeOver({
      hasActiveWorker: true,
      windows: windows.length,
      answered: answers.filter(Boolean).length,
    });
    await rememberTakeOver(takeOver);
    if (takeOver) await self.skipWaiting();
  }

  /** Reloads one window; a window that cannot be navigated is skipped. */
  function reload(client) {
    try {
      if (typeof client.navigate !== 'function') return;
      Promise.resolve(client.navigate(client.url)).catch(() => undefined);
    } catch {
      // Not controlled by this worker or otherwise not navigable: leave it.
    }
  }

  async function onActivate() {
    const names = await self.caches.keys();
    await Promise.all(cachesToDelete(names).map((name) => self.caches.delete(name)));
    if (!(await tookOver())) return;
    await self.clients.claim();
    const windows = await self.clients.matchAll({ type: 'window' });
    // Not awaited: the reloaded pages' requests wait until this worker is activated, which waits for this handler.
    for (const client of windows) reload(client);
  }

  self.addEventListener('install', (event) => event.waitUntil(onInstall()));
  self.addEventListener('activate', (event) => event.waitUntil(onActivate()));

  // For the unit test (test/unit/swRepair.test.ts); nothing in the app reads it.
  self.__swRepair = {
    PING,
    PONG,
    ASK_TIMEOUT_MS,
    MARKER_CACHE,
    OLD_PRECACHE_PREFIX,
    OLD_RUNTIME_CACHES,
    cachesToDelete,
    shouldTakeOver,
  };
})();
