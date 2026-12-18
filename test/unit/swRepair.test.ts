/// <reference types="node" />
// public/sw-repair.js (plain JavaScript in the service worker) evaluated in a Node VM context with a fake `self`:
// its pure decisions through `self.__swRepair`, its install/activate handlers with fake clients and caches.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { ALIVE_PING, ALIVE_PONG } from '../../src/client/lib/swAlive';

// Relative to the repo root, where Vitest runs.
const SOURCE = readFileSync('public/sw-repair.js', 'utf8');
const VITE_CONFIG = readFileSync('vite.config.ts', 'utf8');
const SCOPE = 'https://app.test/';

interface SwRepair {
  PING: string;
  PONG: string;
  ASK_TIMEOUT_MS: number;
  MARKER_CACHE: string;
  OLD_PRECACHE_PREFIX: string;
  OLD_RUNTIME_CACHES: string[];
  cachesToDelete(names: string[]): string[];
  shouldTakeOver(input: { hasActiveWorker: boolean; windows: number; answered: number }): boolean;
}

interface FakeWindow {
  url: string;
  postMessage: (message: unknown, ports: MessagePort[]) => void;
  navigate: (url: string) => Promise<unknown>;
}

type Listener = (event: { waitUntil(promise: Promise<unknown>): void }) => void;

/** Cache Storage in memory: cache name → (URL → response). */
function fakeCaches(names: string[]) {
  const store = new Map<string, Map<string, Response>>(names.map((name) => [name, new Map()]));
  const api = {
    keys: () => Promise.resolve([...store.keys()]),
    has: (name: string) => Promise.resolve(store.has(name)),
    delete: (name: string) => Promise.resolve(store.delete(name)),
    open: (name: string) => {
      const cache = store.get(name) ?? new Map<string, Response>();
      store.set(name, cache);
      return Promise.resolve({
        put: (url: string, response: Response) => Promise.resolve(void cache.set(url, response)),
        match: (url: string) => Promise.resolve(cache.get(url)),
      });
    },
  };
  return { store, api };
}

function windowClient(answers: boolean, url = SCOPE): FakeWindow & { asked: unknown[] } {
  const asked: unknown[] = [];
  return {
    url,
    asked,
    postMessage: (message, ports) => {
      asked.push(message);
      if (answers) ports[0]?.postMessage({ type: ALIVE_PONG });
    },
    navigate: vi.fn(() => Promise.resolve(null)),
  };
}

/** Runs the script once, like one start of the service worker, against the given world. */
function startWorker(world: {
  caches: ReturnType<typeof fakeCaches>['api'];
  windows: FakeWindow[];
  hasActiveWorker?: boolean;
}) {
  const listeners = new Map<string, Listener[]>();
  const delays: number[] = [];
  const self = {
    caches: world.caches,
    registration: { active: world.hasActiveWorker === false ? null : {} },
    clients: {
      matchAll: vi.fn(() => Promise.resolve(world.windows)),
      claim: vi.fn(() => Promise.resolve()),
    },
    skipWaiting: vi.fn(() => Promise.resolve()),
    addEventListener: (type: string, listener: Listener) =>
      listeners.set(type, [...(listeners.get(type) ?? []), listener]),
    __swRepair: undefined as SwRepair | undefined,
  };
  runInNewContext(SOURCE, {
    self,
    Response,
    MessageChannel,
    // The asked delay is recorded; the test waits 50 ms instead of 5 s.
    setTimeout: (fn: () => void, ms: number) => {
      delays.push(ms);
      return setTimeout(fn, 50);
    },
    clearTimeout,
  });
  const fire = async (type: 'install' | 'activate') => {
    const promises: Promise<unknown>[] = [];
    for (const listener of listeners.get(type) ?? []) listener({ waitUntil: (p) => void promises.push(p) });
    await Promise.all(promises);
  };
  if (!self.__swRepair) throw new Error('sw-repair.js did not set self.__swRepair');
  return { self, repair: self.__swRepair, fire, delays };
}

const repair = startWorker({ caches: fakeCaches([]).api, windows: [] }).repair;

describe('sw-repair: decisions', () => {
  it('uses the message types of the page (src/client/lib/swAlive.ts)', () => {
    expect(repair.PING).toBe(ALIVE_PING);
    expect(repair.PONG).toBe(ALIVE_PONG);
    expect(repair.ASK_TIMEOUT_MS).toBe(5000);
  });

  it('deletes the old precache and the old runtime caches for code, nothing else', () => {
    const names = [
      `workbox-precache-v2-${SCOPE}`,
      'inventory-code',
      'viewer-code',
      `app-precache-v2-${SCOPE}`,
      'inventory-code-v2',
      'viewer-code-v2',
      'api-data',
      'api-inventory',
      'api-images',
      'fonts',
      'zxing-wasm',
      repair.MARKER_CACHE,
    ];
    expect(repair.cachesToDelete(names)).toEqual([
      `workbox-precache-v2-${SCOPE}`,
      'inventory-code',
      'viewer-code',
    ]);
  });

  it('never deletes a cache the current vite.config.ts uses', () => {
    const cacheId = /cacheId: '([^']+)'/.exec(VITE_CONFIG)?.[1];
    expect(cacheId).toBeDefined();
    const runtime = [...VITE_CONFIG.matchAll(/cacheName: '([^']+)'/g)].map((match) => match[1] ?? '');
    expect(runtime).toContain('inventory-code-v2');
    const current = [
      ...runtime,
      `${cacheId}-precache-v2-${SCOPE}`,
      `${cacheId}-runtime-${SCOPE}`,
      repair.MARKER_CACHE,
    ];
    expect(repair.cachesToDelete(current)).toEqual([]);
    // Signing out clears the caches that start with `api-` (useLogout): the marker is not one of them.
    expect(repair.MARKER_CACHE.startsWith('api-')).toBe(false);
  });

  it('takes over only when windows exist and none answered', () => {
    expect(repair.shouldTakeOver({ hasActiveWorker: true, windows: 2, answered: 0 })).toBe(true);
    expect(repair.shouldTakeOver({ hasActiveWorker: true, windows: 2, answered: 1 })).toBe(false);
    expect(repair.shouldTakeOver({ hasActiveWorker: true, windows: 0, answered: 0 })).toBe(false);
    expect(repair.shouldTakeOver({ hasActiveWorker: false, windows: 1, answered: 0 })).toBe(false);
  });
});

describe('sw-repair: install and activate', () => {
  it('takes over and reloads when no window answers', async () => {
    const caches = fakeCaches([`workbox-precache-v2-${SCOPE}`, 'inventory-code', 'api-data']);
    const broken = windowClient(false, `${SCOPE}job/7`);
    const worker = startWorker({ caches: caches.api, windows: [broken] });

    await worker.fire('install');
    expect(broken.asked).toEqual([{ type: ALIVE_PING }]);
    expect(worker.delays).toContain(5000);
    expect(worker.self.skipWaiting).toHaveBeenCalledOnce();

    await worker.fire('activate');
    expect(worker.self.clients.claim).toHaveBeenCalledOnce();
    expect(broken.navigate).toHaveBeenCalledWith(`${SCOPE}job/7`);
    expect([...caches.store.keys()]).toEqual(['api-data']);
  });

  it('waits for the prompt when a window answers', async () => {
    const caches = fakeCaches(['viewer-code']);
    const healthy = windowClient(true);
    const broken = windowClient(false);
    const worker = startWorker({ caches: caches.api, windows: [healthy, broken] });

    await worker.fire('install');
    expect(worker.self.skipWaiting).not.toHaveBeenCalled();

    // Later the person taps “update” (SKIP_WAITING); activate cleans up but reloads nothing itself.
    await worker.fire('activate');
    expect(worker.self.clients.claim).not.toHaveBeenCalled();
    expect(healthy.navigate).not.toHaveBeenCalled();
    expect(broken.navigate).not.toHaveBeenCalled();
    expect([...caches.store.keys()]).toEqual([]);
  });

  it('does nothing special for the very first worker or without windows', async () => {
    const page = windowClient(false);
    const first = startWorker({ caches: fakeCaches([]).api, windows: [page], hasActiveWorker: false });
    await first.fire('install');
    expect(page.asked).toEqual([]);
    expect(first.self.skipWaiting).not.toHaveBeenCalled();

    const none = startWorker({ caches: fakeCaches([]).api, windows: [] });
    await none.fire('install');
    await none.fire('activate');
    expect(none.self.skipWaiting).not.toHaveBeenCalled();
    expect(none.self.clients.claim).not.toHaveBeenCalled();
  });

  it('keeps the decision when the worker is restarted between install and activate', async () => {
    const caches = fakeCaches([]);
    const broken = windowClient(false);
    await startWorker({ caches: caches.api, windows: [broken] }).fire('install');

    const restarted = startWorker({ caches: caches.api, windows: [broken] });
    await restarted.fire('activate');
    expect(restarted.self.clients.claim).toHaveBeenCalledOnce();
    expect(broken.navigate).toHaveBeenCalledOnce();
    // The marker is gone: a later activate does not reload again.
    expect(caches.store.has(restarted.repair.MARKER_CACHE)).toBe(false);
  });

  it('skips windows that cannot be navigated', async () => {
    const rejecting = windowClient(false);
    rejecting.navigate = vi.fn(() => Promise.reject(new TypeError('not controlled')));
    const throwing = windowClient(false);
    throwing.navigate = vi.fn(() => {
      throw new TypeError('not controlled');
    });
    const other = windowClient(false);
    const worker = startWorker({ caches: fakeCaches([]).api, windows: [rejecting, throwing, other] });
    await worker.fire('install');
    await worker.fire('activate');
    expect(other.navigate).toHaveBeenCalledOnce();
  });
});
