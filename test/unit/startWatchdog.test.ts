/// <reference types="node" />
// The start watchdog (src/client/startWatchdog.ts): the decision as a pure function, the runtime against a fake
// window, and the inline script as the build puts it into index.html (scripts/start-watchdog.ts), run in a VM.
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  START_WATCHDOG_MARKER,
  buildStartWatchdog,
  startWatchdogTexts,
} from '../../scripts/start-watchdog.ts';
import {
  GUARD_KEY,
  GUARD_MS,
  LANGUAGE_KEY,
  MESSAGE_ID,
  PUSH_OWNER_KEY,
  PUSH_RESTORE_KEY,
  REPAIR_HOOK,
  SETTLE_MS,
  STARTED_EVENT,
  START_FAILED_EVENT,
  START_TIMEOUT_MS,
  classifyError,
  decideStart,
  isGuardRecent,
  pickTexts,
  startWatchdog,
  type StartState,
  type WatchdogElement,
  type WatchdogEvent,
  type WatchdogStorage,
  type WatchdogTexts,
  type WatchdogWindow,
} from '../../src/client/startWatchdog';

const ORIGIN = 'https://app.test';

const HEALTHY: StartState = {
  started: false,
  failed: false,
  errored: false,
  sinceLoadMs: null,
  visibleForMs: 0,
  controlled: true,
  online: true,
  repairedRecently: false,
};

describe('start watchdog: the decision', () => {
  const decide = (change: Partial<StartState>) => decideStart({ ...HEALTHY, ...change });

  it('waits while nothing went wrong, and stands down once the app started', () => {
    expect(decide({})).toBe('wait');
    expect(decide({ sinceLoadMs: 60_000, visibleForMs: START_TIMEOUT_MS - 1 })).toBe('wait');
    expect(decide({ started: true, failed: true, visibleForMs: 10 * START_TIMEOUT_MS })).toBe('stand-down');
  });

  it('repairs at once when a module did not load or the app reported a failed start', () => {
    expect(decide({ failed: true })).toBe('repair');
    expect(decide({ failed: true, controlled: false, visibleForMs: null })).toBe('repair');
  });

  it('counts an uncaught error only when the app has not started SETTLE_MS after load', () => {
    expect(decide({ errored: true })).toBe('wait');
    expect(decide({ errored: true, sinceLoadMs: SETTLE_MS - 1 })).toBe('wait');
    expect(decide({ errored: true, sinceLoadMs: SETTLE_MS })).toBe('repair');
  });

  it('a time limit only with a service worker and only for visible time: a slow healthy start is never broken', () => {
    expect(decide({ visibleForMs: START_TIMEOUT_MS })).toBe('repair');
    // Loading from the network (no service worker) may take as long as it takes.
    expect(decide({ controlled: false, visibleForMs: 10 * START_TIMEOUT_MS })).toBe('wait');
    // Hidden right now (frozen in the background): no time limit.
    expect(decide({ visibleForMs: null, sinceLoadMs: 10 * START_TIMEOUT_MS })).toBe('wait');
  });

  it('gives up instead of repairing when offline or after a repair just before', () => {
    expect(decide({ failed: true, online: false })).toBe('give-up');
    expect(decide({ visibleForMs: START_TIMEOUT_MS, online: false })).toBe('give-up');
    expect(decide({ failed: true, repairedRecently: true })).toBe('give-up');
  });
});

describe('start watchdog: helpers', () => {
  it('a script or module preload of this origin that did not load is a failed start; other resources are not', () => {
    const element = (tagName: string, props: Record<string, string>): WatchdogEvent => ({
      target: { tagName, ...props },
    });
    expect(classifyError(element('SCRIPT', { src: `${ORIGIN}/assets/index-abc.js` }), ORIGIN)).toBe(
      'load-failed',
    );
    expect(classifyError(element('script', { src: `${ORIGIN}/assets/x.js` }), ORIGIN)).toBe('load-failed');
    expect(
      classifyError(element('LINK', { rel: 'modulepreload', href: `${ORIGIN}/assets/de-1.js` }), ORIGIN),
    ).toBe('load-failed');
    expect(
      classifyError(element('LINK', { rel: 'stylesheet', href: `${ORIGIN}/assets/a.css` }), ORIGIN),
    ).toBe(null);
    expect(classifyError(element('IMG', { src: `${ORIGIN}/icon.svg` }), ORIGIN)).toBe(null);
    expect(classifyError(element('SCRIPT', { src: 'https://cdn.example/x.js' }), ORIGIN)).toBe(null);
    // A host that merely starts with the origin is another origin.
    expect(classifyError(element('SCRIPT', { src: 'https://app.test.example/x.js' }), ORIGIN)).toBe(null);
  });

  it('an uncaught error counts only from a script of this origin', () => {
    const win = {};
    expect(classifyError({ target: win, filename: `${ORIGIN}/assets/index-abc.js` }, ORIGIN)).toBe(
      'own-error',
    );
    expect(classifyError({ target: win, filename: 'chrome-extension://abc/content.js' }, ORIGIN)).toBe(null);
    expect(classifyError({ target: win, filename: '' }, ORIGIN)).toBe(null);
    expect(classifyError({}, ORIGIN)).toBe(null);
  });

  it('the guard holds for GUARD_MS', () => {
    const now = 1_000_000_000;
    expect(isGuardRecent(null, now)).toBe(false);
    expect(isGuardRecent(String(now - 1000), now)).toBe(true);
    expect(isGuardRecent(String(now - GUARD_MS), now)).toBe(false);
    expect(isGuardRecent('not a number', now)).toBe(false);
    // The clock was set back: still recent, no second reload.
    expect(isGuardRecent(String(now + 60_000), now)).toBe(true);
  });

  it('picks the language last chosen on the device, then the page language, then the first', () => {
    const texts = startWatchdogTexts();
    expect(pickTexts(texts, 'de', 'en')?.[0]).toBe('de');
    expect(pickTexts(texts, null, 'de')?.[0]).toBe('de');
    expect(pickTexts(texts, 'fr', 'en')?.[0]).toBe('en');
    expect(pickTexts(texts, 'fr', 'fr')?.[0]).toBe('en');
    expect(pickTexts({}, 'de', 'de')).toBeNull();
  });

  it('reads the language under the key of the i18n store, and index.html has the marker once', () => {
    const store = readFileSync('src/client/i18n/store.ts', 'utf8');
    expect(/const STORAGE_KEY = '([^']+)'/.exec(store)?.[1]).toBe(LANGUAGE_KEY);
    expect(readFileSync('index.html', 'utf8').split(START_WATCHDOG_MARKER)).toHaveLength(2);
  });

  it('has texts in every language', () => {
    for (const [lang, t] of Object.entries(startWatchdogTexts())) {
      expect(t.title, lang).not.toBe('');
      expect(t.text, lang).not.toBe('');
      expect(t.reload, lang).not.toBe('');
    }
    expect(Object.keys(startWatchdogTexts())).toEqual(['en', 'de']);
  });
});

// --- A fake browser -------------------------------------------------------------------------------------------

type Listener = (event: WatchdogEvent) => void;

class FakeTarget {
  readonly listeners: { type: string; listener: Listener; capture: boolean }[] = [];
  addEventListener(type: string, listener: Listener, capture = false) {
    this.listeners.push({ type, listener, capture });
  }
  removeEventListener(type: string, listener: Listener, capture = false) {
    const index = this.listeners.findIndex(
      (entry) => entry.type === type && entry.listener === listener && entry.capture === capture,
    );
    if (index >= 0) this.listeners.splice(index, 1);
  }
  dispatch(type: string, event: WatchdogEvent = {}) {
    for (const entry of [...this.listeners]) if (entry.type === type) entry.listener(event);
  }
}

class FakeElement implements WatchdogElement {
  style = { cssText: '' };
  textContent: string | null = null;
  readonly attributes = new Map<string, string>();
  readonly children: FakeElement[] = [];
  parent: FakeElement | null = null;
  private readonly clicks: (() => void)[] = [];
  constructor(readonly tagName: string) {}
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
  append(...children: WatchdogElement[]) {
    for (const child of children) {
      if (!(child instanceof FakeElement)) throw new Error('foreign element');
      child.parent = this;
      this.children.push(child);
    }
  }
  remove() {
    if (!this.parent) return;
    this.parent.children.splice(this.parent.children.indexOf(this), 1);
    this.parent = null;
  }
  addEventListener(_type: 'click', listener: () => void) {
    this.clicks.push(listener);
  }
  click() {
    for (const listener of this.clicks) listener();
  }
  focused = false;
  focus() {
    this.focused = true;
  }
  find(id: string): FakeElement | undefined {
    for (const child of this.children) {
      if (child.attributes.get('id') === id) return child;
      const found = child.find(id);
      if (found) return found;
    }
    return undefined;
  }
}

class MemoryStorage implements WatchdogStorage {
  readonly data = new Map<string, string>();
  getItem(key: string) {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.data.set(key, value);
  }
  removeItem(key: string) {
    this.data.delete(key);
  }
}

interface FakeOptions {
  controlled?: boolean;
  online?: boolean;
  hidden?: boolean;
  language?: string;
  blockedStorage?: boolean;
  /** The service worker has a push subscription. */
  pushSubscribed?: boolean;
}

class FakeDocument extends FakeTarget {
  visibilityState: string;
  readonly body = new FakeElement('BODY');
  readonly documentElement = Object.assign(new FakeElement('HTML'), {
    lang: 'en',
    classList: { contains: () => false },
  });
  constructor(hidden: boolean) {
    super();
    this.visibilityState = hidden ? 'hidden' : 'visible';
  }
  createElement(tagName: string) {
    return new FakeElement(tagName.toUpperCase());
  }
}

class FakeWindow extends FakeTarget implements WatchdogWindow {
  readonly session = new MemoryStorage();
  readonly local = new MemoryStorage();
  readonly unregister = vi.fn(() => Promise.resolve(true));
  readonly cacheNames = new Set(['app-precache-v2-https://app.test/', 'api-data', 'fonts']);
  readonly reload = vi.fn();
  readonly location = { origin: ORIGIN, reload: this.reload };
  readonly navigator: WatchdogWindow['navigator'];
  readonly caches = {
    keys: () => Promise.resolve([...this.cacheNames]),
    delete: (name: string) => Promise.resolve(this.cacheNames.delete(name)),
  };
  readonly document: FakeDocument;
  __repairApp?: () => boolean;
  constructor(private readonly options: FakeOptions) {
    super();
    if (options.language) this.local.setItem(LANGUAGE_KEY, options.language);
    this.document = new FakeDocument(options.hidden ?? false);
    this.navigator = {
      onLine: options.online ?? true,
      serviceWorker: {
        controller: options.controlled === false ? null : {},
        getRegistrations: () =>
          Promise.resolve([
            {
              unregister: this.unregister,
              pushManager: { getSubscription: () => Promise.resolve(options.pushSubscribed ? {} : null) },
            },
          ]),
      },
    };
  }
  get sessionStorage(): WatchdogStorage {
    // As a browser with blocked storage does: reading the property throws.
    if (this.options.blockedStorage) throw new Error('SecurityError');
    return this.session;
  }
  get localStorage(): WatchdogStorage {
    return this.local;
  }
  message() {
    return this.document.body.find(MESSAGE_ID);
  }
  /** An entry module that did not load, as the browser reports it: an `error` event at the script element. */
  scriptFailed() {
    this.dispatch('error', { target: { tagName: 'SCRIPT', src: `${ORIGIN}/assets/index-a.js` } });
  }
}

function fakeBrowser(options: FakeOptions = {}) {
  const page = new FakeWindow(options);
  return Object.assign(page, { win: page, window: page });
}

const TEXTS: Record<string, WatchdogTexts> = startWatchdogTexts();

describe('start watchdog: in a page', () => {
  // The watchdog says in the console what it does.
  let warn: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers();
    warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    warn.mockRestore();
  });

  it('a healthy start: stands down, removes its listeners and never acts', async () => {
    const page = fakeBrowser();
    startWatchdog(page.window, TEXTS);
    expect(page.win.listeners.length).toBeGreaterThan(0);
    page.win.dispatch('load');
    page.win.dispatch(STARTED_EVENT);
    expect(page.win.listeners).toEqual([]);
    expect(page.document.listeners).toEqual([]);
    await vi.advanceTimersByTimeAsync(10 * START_TIMEOUT_MS);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.message()).toBeUndefined();
    expect(warn).not.toHaveBeenCalled();
  });

  it('a module that did not load: unregisters, deletes every cache, reloads once and sets the guard', async () => {
    const page = fakeBrowser();
    startWatchdog(page.window, TEXTS);
    page.scriptFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.unregister).toHaveBeenCalledOnce();
    expect([...page.cacheNames]).toEqual([]);
    expect(page.reload).toHaveBeenCalledOnce();
    expect(page.session.getItem(GUARD_KEY)).toBe(String(Date.now()));
    expect(warn).toHaveBeenCalledOnce();
    // Further signals of the same page change nothing.
    page.win.dispatch(START_FAILED_EVENT);
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS);
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('a repair notes a push subscription that goes with the worker, so the app subscribes again', async () => {
    const page = fakeBrowser({ pushSubscribed: true });
    page.local.setItem(PUSH_OWNER_KEY, '7');
    startWatchdog(page.window, TEXTS);
    page.scriptFailed();
    await vi.advanceTimersByTimeAsync(0);
    // The note names the person the subscription belonged to: only they get it back.
    expect(page.local.getItem(PUSH_RESTORE_KEY)).toBe('7');
    expect(page.unregister).toHaveBeenCalledOnce();

    // Whose it was is unknown: no note, the device's push stays off.
    const unknown = fakeBrowser({ pushSubscribed: true });
    startWatchdog(unknown.window, TEXTS);
    unknown.scriptFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(unknown.local.getItem(PUSH_RESTORE_KEY)).toBeNull();

    const without = fakeBrowser();
    startWatchdog(without.window, TEXTS);
    without.scriptFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(without.local.getItem(PUSH_RESTORE_KEY)).toBeNull();
  });

  it('fails again after the repair: shows the message in the device language, Reload reloads', async () => {
    const page = fakeBrowser({ language: 'de' });
    page.session.setItem(GUARD_KEY, String(Date.now() - 5000));
    startWatchdog(page.window, TEXTS);
    page.win.dispatch(START_FAILED_EVENT);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.unregister).not.toHaveBeenCalled();
    const message = page.message();
    expect(message?.attributes.get('role')).toBe('alert');
    expect(message?.attributes.get('lang')).toBe('de');
    expect(message?.children.map((child) => child.textContent)).toEqual([
      TEXTS.de?.title,
      TEXTS.de?.text,
      TEXTS.de?.reload,
    ]);
    // The keyboard and screen readers land on the one thing to do.
    expect(message?.children[2]?.focused).toBe(true);
    message?.children[2]?.click();
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('offline: never deletes the caches, shows the message', async () => {
    const page = fakeBrowser({ online: false });
    startWatchdog(page.window, TEXTS);
    page.scriptFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.cacheNames.size).toBe(3);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.message()?.attributes.get('lang')).toBe('en');
  });

  it('without sessionStorage there is no guard: shows the message instead of reloading', async () => {
    const page = fakeBrowser({ blockedStorage: true });
    startWatchdog(page.window, TEXTS);
    page.scriptFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.message()).toBeDefined();
  });

  it('with a service worker: repairs after START_TIMEOUT_MS of visible time without a start', async () => {
    const page = fakeBrowser();
    startWatchdog(page.window, TEXTS);
    page.win.dispatch('load');
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS - 1);
    expect(page.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('hidden time does not count: the limit starts when the page becomes visible', async () => {
    const page = fakeBrowser({ hidden: true });
    startWatchdog(page.window, TEXTS);
    await vi.advanceTimersByTimeAsync(5 * START_TIMEOUT_MS);
    expect(page.reload).not.toHaveBeenCalled();
    page.document.visibilityState = 'visible';
    page.document.dispatch('visibilitychange');
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS / 2);
    page.document.visibilityState = 'hidden';
    page.document.dispatch('visibilitychange');
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS);
    expect(page.reload).not.toHaveBeenCalled();
    page.document.visibilityState = 'visible';
    page.document.dispatch('visibilitychange');
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS);
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('without a service worker a slow start is never cut short', async () => {
    const page = fakeBrowser({ controlled: false });
    startWatchdog(page.window, TEXTS);
    await vi.advanceTimersByTimeAsync(10 * START_TIMEOUT_MS);
    page.win.dispatch('load');
    await vi.advanceTimersByTimeAsync(10 * START_TIMEOUT_MS);
    page.win.dispatch(STARTED_EVENT);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.message()).toBeUndefined();
  });

  it('an uncaught error before the start waits for SETTLE_MS after load; a start in time wins', async () => {
    const own = { target: {}, filename: `${ORIGIN}/assets/index-a.js` };
    const healthy = fakeBrowser({ controlled: false });
    startWatchdog(healthy.window, TEXTS);
    healthy.win.dispatch('error', own);
    healthy.win.dispatch('load');
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1);
    healthy.win.dispatch(STARTED_EVENT);
    await vi.advanceTimersByTimeAsync(SETTLE_MS);
    expect(healthy.reload).not.toHaveBeenCalled();

    const broken = fakeBrowser({ controlled: false });
    startWatchdog(broken.window, TEXTS);
    broken.win.dispatch('load');
    await vi.advanceTimersByTimeAsync(1000);
    broken.win.dispatch('error', own);
    await vi.advanceTimersByTimeAsync(SETTLE_MS - 1000 - 1);
    expect(broken.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(broken.reload).toHaveBeenCalledOnce();
  });

  it('an unhandled rejection never counts: it names no script, an extension’s looks the same', async () => {
    const page = fakeBrowser({ controlled: false });
    startWatchdog(page.window, TEXTS);
    page.win.dispatch('load');
    page.win.dispatch('unhandledrejection', { target: page.window });
    await vi.advanceTimersByTimeAsync(10 * START_TIMEOUT_MS);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.message()).toBeUndefined();
  });

  it('a timer that fires late (a device asleep, a frozen page) starts the visible time anew', async () => {
    const page = fakeBrowser();
    startWatchdog(page.window, TEXTS);
    await vi.advanceTimersByTimeAsync(5000);
    // The device sleeps for a minute: the clock moves on, the timers do not.
    vi.setSystemTime(Date.now() + 60_000);
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS - 5000);
    expect(page.reload).not.toHaveBeenCalled();
    // From the late timer on, the page counts again: START_TIMEOUT_MS of visible time later it repairs.
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS - 1);
    expect(page.reload).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('a lazy chunk that did not load after the start: the hook repairs once, under the same guard', async () => {
    const page = fakeBrowser();
    startWatchdog(page.window, TEXTS);
    page.win.dispatch(STARTED_EVENT);
    expect(page.window[REPAIR_HOOK]?.()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.unregister).toHaveBeenCalledOnce();
    expect([...page.cacheNames]).toEqual([]);
    expect(page.reload).toHaveBeenCalledOnce();
    expect(page.session.getItem(GUARD_KEY)).toBe(String(Date.now()));
    // A second call of the same page does nothing.
    expect(page.window[REPAIR_HOOK]?.()).toBe(false);

    // After the reload the page starts again (the guard stays) and the chunk fails again: no second repair, no loop.
    const again = fakeBrowser();
    again.session.setItem(GUARD_KEY, page.session.getItem(GUARD_KEY) ?? '');
    startWatchdog(again.window, TEXTS);
    again.win.dispatch(STARTED_EVENT);
    expect(again.session.getItem(GUARD_KEY)).not.toBeNull();
    expect(again.window[REPAIR_HOOK]?.()).toBe(false);
    expect(again.reload).not.toHaveBeenCalled();

    // Ten minutes later it may repair again; offline never.
    vi.setSystemTime(Date.now() + GUARD_MS);
    expect(again.window[REPAIR_HOOK]?.()).toBe(true);
    const offline = fakeBrowser({ online: false });
    startWatchdog(offline.window, TEXTS);
    expect(offline.window[REPAIR_HOOK]?.()).toBe(false);
  });

  it('a give-up before a slow start does not block the repair of a lazy chunk later', async () => {
    const page = fakeBrowser({ online: false });
    startWatchdog(page.window, TEXTS);
    page.scriptFailed();
    await vi.advanceTimersByTimeAsync(0);
    expect(page.message()).toBeDefined();
    page.win.dispatch(STARTED_EVENT);
    page.navigator.onLine = true;
    expect(page.window[REPAIR_HOOK]?.()).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(page.reload).toHaveBeenCalledOnce();
  });

  it('errors of other origins and failed images change nothing', async () => {
    const page = fakeBrowser({ controlled: false });
    startWatchdog(page.window, TEXTS);
    page.win.dispatch('error', { target: { tagName: 'IMG', src: `${ORIGIN}/x.png` } });
    page.win.dispatch('error', { target: {}, filename: 'chrome-extension://x/y.js' });
    page.win.dispatch('load');
    await vi.advanceTimersByTimeAsync(10 * START_TIMEOUT_MS);
    expect(page.reload).not.toHaveBeenCalled();
    expect(page.message()).toBeUndefined();
  });

  it('a start after the message (slow, not broken) removes it; the guard stays until it expires', async () => {
    const page = fakeBrowser({ online: false });
    page.session.setItem(GUARD_KEY, String(Date.now()));
    startWatchdog(page.window, TEXTS);
    await vi.advanceTimersByTimeAsync(START_TIMEOUT_MS);
    expect(page.message()).toBeDefined();
    page.win.dispatch(STARTED_EVENT);
    expect(page.message()).toBeUndefined();
    expect(page.session.getItem(GUARD_KEY)).not.toBeNull();
  });
});

describe('start watchdog: the inline script of index.html', () => {
  it('is a plain classic script that installs the watchdog with the texts of every language', async () => {
    const script = await buildStartWatchdog();
    expect(script).not.toMatch(/<\/script|<!--/i);
    expect(script).not.toMatch(/\b(import|export)\s/);
    for (const t of Object.values(TEXTS)) expect(script).toContain(t.title);

    const page = fakeBrowser({ language: 'de' });
    page.session.setItem(GUARD_KEY, String(Date.now()));
    // Timers are not needed here (the failure below acts at once); none outlives the test.
    const console = { warn: vi.fn() };
    runInNewContext(script, { window: page.window, setTimeout: () => 0, console });
    expect(page.win.listeners.map((entry) => entry.type)).toEqual(
      expect.arrayContaining(['error', 'load', STARTED_EVENT, START_FAILED_EVENT]),
    );
    page.scriptFailed();
    expect(page.message()?.children[0]?.textContent).toBe(TEXTS.de?.title);
    expect(console.warn).toHaveBeenCalledOnce();
  });
});
