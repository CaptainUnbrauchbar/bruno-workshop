// Start watchdog (to-do `app-start-watchdog`): repairs a page that cannot start, without waiting for a new release.
//
// It runs as a classic inline script in index.html, before the app's entry module: scripts/start-watchdog.ts strips
// the types, removes `export`, minifies it and calls `startWatchdog(window, texts)`; vite.config.ts puts it at the
// marker in index.html (build only). So this file imports nothing at runtime and touches the browser only through
// `win`; the interfaces below name the few objects it uses (the unit tests run it in Node with fakes).
//
// A failed start (decideStart):
// - hard: the entry module or a module it imports did not load (an `error` event at a <script> or
//   <link rel="modulepreload"> of this origin, e.g. HTML kept under a script's name in a cache, see
//   public/sw-repair.js), or the app reports that its start failed (main.tsx: i18n.init() rejected, i.e. a catalog
//   chunk did not load);
// - soft: an uncaught error from a script of this origin before the app mounted, and the app still has not mounted
//   SETTLE_MS after the page's `load` event (by then the entry module has run). Unhandled rejections do not count:
//   they name no script, an extension's would look the same, and the one that matters (i18n.init()) is reported
//   by the app itself;
// - time: a service worker controls the page (the code comes from its cache, a healthy start takes a second or
//   two) and the app has not mounted after START_TIMEOUT_MS of uninterrupted visibility. A page without a service
//   worker loads from the network, where a slow start is normal: no time limit there. Hidden time does not count
//   (a page frozen in the background), nor does a sleep of the device: a timer that fires more than LATE_MS late
//   starts the visible time anew instead of checking.
// The app's own signal wins: main.tsx dispatches STARTED_EVENT after the first render and the watchdog stands down
// for good (also removing its message, should a slow start have shown it).
// A page that started can still fail to load a lazy chunk (a page of a route, served as HTML by a broken cache): the
// route's error page calls REPAIR_HOOK (`window.__repairApp()`, src/client/lib/startRepair.ts), the same repair under
// the same guard.
//
// What it does: once per GUARD_MS in this tab (a timestamp in sessionStorage; a start does not remove it, else a
// page that starts but fails at a lazy chunk would repair, start, fail and repair again without end) it
// unregisters the service worker, deletes every cache of this origin and reloads. A push subscription goes with the
// worker; PUSH_RESTORE_KEY tells the app to subscribe the device again once it runs, for the person it belonged to
// (PUSH_OWNER_KEY, kept by src/client/lib/push.ts). If it did that just before, if
// sessionStorage cannot be used, or if the device is offline (deleting the caches would delete the only copy of the
// app), it shows a short message with a Reload button instead. Its texts come from INSTALL_TEXTS
// (src/shared/i18n/appNames.ts), in the language last chosen on the device: the catalogs may be what failed.

/** Dispatched on `window` by main.tsx once the app has rendered. */
export const STARTED_EVENT = 'app:started';
/** Dispatched on `window` by main.tsx when the start failed before the first render (i18n.init() rejected). */
export const START_FAILED_EVENT = 'app:start-failed';
/** Visible time without a start after which a page controlled by a service worker counts as stuck. */
export const START_TIMEOUT_MS = 20_000;
/** After the `load` event, how long an uncaught error waits for the app to mount before it counts. */
export const SETTLE_MS = 4_000;
/** sessionStorage: when the watchdog last repaired in this tab (milliseconds since the epoch). */
export const GUARD_KEY = 'start-watchdog-repaired-at';
/** No second repair within this time: a reload loop is impossible. */
export const GUARD_MS = 10 * 60_000;
/** A timer that fires more than this late: the page was frozen or the device slept; that was no visible time. */
export const LATE_MS = 2_000;
/** On `window` after the watchdog is installed: the repair for a page whose lazy chunk did not load. */
export const REPAIR_HOOK = '__repairApp';
/** localStorage: the language last chosen on the device (STORAGE_KEY of src/client/i18n/store.ts). */
export const LANGUAGE_KEY = 'language';
/**
 * localStorage: set when the repair unregistered a service worker that had a push subscription (unregistering
 * drops it); the app subscribes the device again on its next start (src/client/lib/push.ts, syncPush).
 */
export const PUSH_RESTORE_KEY = 'push-restore';
/** localStorage: the id of the person whose push subscription this device holds (src/client/lib/push.ts). */
export const PUSH_OWNER_KEY = 'push-owner';
/** id of the message element. */
export const MESSAGE_ID = 'start-watchdog';

export interface WatchdogTexts {
  title: string;
  text: string;
  reload: string;
}

export interface StartState {
  /** The app signalled its first render. */
  started: boolean;
  /** Hard failure: a module did not load, or the app reported a failed start. */
  failed: boolean;
  /** Soft failure: an uncaught error of a script of this origin before the start. */
  errored: boolean;
  /** Time since the `load` event; null before it. */
  sinceLoadMs: number | null;
  /** Time the page has been visible without a break; null while hidden. */
  visibleForMs: number | null;
  /** A service worker controls the page. */
  controlled: boolean;
  online: boolean;
  /** The watchdog repaired in this tab within GUARD_MS, or sessionStorage cannot be used. */
  repairedRecently: boolean;
}

export type StartAction = 'stand-down' | 'wait' | 'repair' | 'give-up';

/** The whole decision, pure. */
export function decideStart(state: StartState): StartAction {
  if (state.started) return 'stand-down';
  const broken =
    state.failed ||
    (state.errored && state.sinceLoadMs !== null && state.sinceLoadMs >= SETTLE_MS) ||
    (state.controlled && state.visibleForMs !== null && state.visibleForMs >= START_TIMEOUT_MS);
  if (!broken) return 'wait';
  return state.online && !state.repairedRecently ? 'repair' : 'give-up';
}

/** What an `error` event (caught on `window` in the capture phase) says about the start. */
export type StartProblem = 'load-failed' | 'own-error' | null;

export interface WatchdogEvent {
  /** The element whose resource failed, or the window for an uncaught error. */
  target?: unknown;
  /** Script of an uncaught error (ErrorEvent). */
  filename?: unknown;
}

function isOwn(url: unknown, origin: string): boolean {
  return typeof url === 'string' && url.startsWith(`${origin}/`);
}

function field(target: object, name: string): unknown {
  return (target as Record<string, unknown>)[name];
}

export function classifyError(event: WatchdogEvent, origin: string): StartProblem {
  const target = event.target;
  if (typeof target === 'object' && target !== null && typeof field(target, 'tagName') === 'string') {
    // A resource that did not load: only scripts (and module preloads) stop the start; images, styles do not.
    const tag = String(field(target, 'tagName')).toUpperCase();
    if (tag === 'SCRIPT' && isOwn(field(target, 'src'), origin)) return 'load-failed';
    if (tag === 'LINK' && field(target, 'rel') === 'modulepreload' && isOwn(field(target, 'href'), origin)) {
      return 'load-failed';
    }
    return null;
  }
  // An uncaught error: only one thrown by a script of this origin (not an extension's, not a cross-origin one).
  return isOwn(event.filename, origin) ? 'own-error' : null;
}

/** Whether the guard timestamp is recent. An unreadable value is not; a time in the future (clock set back) is. */
export function isGuardRecent(value: string | null, now: number): boolean {
  if (value === null) return false;
  const at = Number(value);
  return Number.isFinite(at) && now - at < GUARD_MS;
}

/** Texts of the language last chosen on the device, else of the page (the instance's default), else the first. */
export function pickTexts(
  texts: Readonly<Record<string, WatchdogTexts>>,
  stored: string | null,
  pageLanguage: string,
): [string, WatchdogTexts] | null {
  for (const lang of [stored, pageLanguage]) {
    const found = lang === null ? undefined : texts[lang];
    if (lang !== null && found) return [lang, found];
  }
  const first = Object.entries(texts)[0];
  return first ?? null;
}

type Listener = (event: WatchdogEvent) => void;

export interface WatchdogEventTarget {
  addEventListener(type: string, listener: Listener, capture?: boolean): void;
  removeEventListener(type: string, listener: Listener, capture?: boolean): void;
}

export interface WatchdogElement {
  style: { cssText: string };
  textContent: string | null;
  setAttribute(name: string, value: string): void;
  append(...children: WatchdogElement[]): void;
  remove(): void;
  addEventListener(type: 'click', listener: () => void): void;
  focus(): void;
}

export interface WatchdogStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface WatchdogDocument extends WatchdogEventTarget {
  visibilityState: string;
  documentElement: WatchdogElement & { lang: string; classList: { contains(token: string): boolean } };
  body: WatchdogElement | null;
  createElement(tagName: 'div' | 'h1' | 'p' | 'button'): WatchdogElement;
}

export interface WatchdogRegistration {
  unregister(): Promise<boolean>;
  pushManager?: { getSubscription(): Promise<unknown> };
}

/** The parts of `window` the watchdog uses. Reading a storage can throw (storage blocked): always in try. */
export interface WatchdogWindow extends WatchdogEventTarget {
  location: { origin: string; reload(): void };
  navigator: {
    onLine: boolean;
    serviceWorker?: {
      controller: unknown;
      getRegistrations(): Promise<readonly WatchdogRegistration[]>;
    };
  };
  caches?: { keys(): Promise<string[]>; delete(name: string): Promise<boolean> };
  readonly sessionStorage: WatchdogStorage;
  readonly localStorage: WatchdogStorage;
  document: WatchdogDocument;
  /** Set by the watchdog: REPAIR_HOOK. `true` when it repairs (and reloads), `false` when the guard forbids it. */
  __repairApp?: () => boolean;
}

// Colours of the design tokens (src/client/index.css), written out: the app's stylesheet may be what failed.
const LIGHT = { ground: '#f1f1f1', ink: '#262e30', muted: '#6b6b6b' };
const DARK = { ground: '#242428', ink: '#efeff0', muted: '#a3a3a8' };

/** Installs the watchdog; called once from the inline script in index.html. */
export function startWatchdog(win: WatchdogWindow, texts: Readonly<Record<string, WatchdogTexts>>): void {
  const doc = win.document;
  const origin = win.location.origin;
  let started = false;
  let failed = false;
  let errored = false;
  let acting = false;
  let loadedAt: number | null = null;
  let visibleSince: number | null = doc.visibilityState === 'visible' ? Date.now() : null;
  let message: WatchdogElement | null = null;
  const registered: [WatchdogEventTarget, string, Listener, boolean][] = [];

  const listen = (target: WatchdogEventTarget, type: string, listener: Listener, capture = false) => {
    target.addEventListener(type, listener, capture);
    registered.push([target, type, listener, capture]);
  };

  const repairedRecently = (): boolean => {
    try {
      return isGuardRecent(win.sessionStorage.getItem(GUARD_KEY), Date.now());
    } catch {
      // Without sessionStorage there is no guard against a reload loop: never reload by itself.
      return true;
    }
  };

  const storedLanguage = (): string | null => {
    try {
      return win.localStorage.getItem(LANGUAGE_KEY);
    } catch {
      return null;
    }
  };

  const showMessage = () => {
    if (message || started) return;
    const picked = pickTexts(texts, storedLanguage(), doc.documentElement.lang);
    if (!picked) return;
    const [lang, t] = picked;
    const c = doc.documentElement.classList.contains('dark') ? DARK : LIGHT;
    const box = doc.createElement('div');
    box.setAttribute('id', MESSAGE_ID);
    box.setAttribute('role', 'alert');
    box.setAttribute('lang', lang);
    box.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;' +
      `justify-content:center;gap:12px;padding:24px;text-align:center;background:${c.ground};color:${c.ink};` +
      "font:15px/1.45 'Inter Variable',Inter,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif";
    const title = doc.createElement('h1');
    title.textContent = t.title;
    title.style.cssText = 'margin:0;font-size:17px;font-weight:600';
    const text = doc.createElement('p');
    text.textContent = t.text;
    text.style.cssText = `margin:0;max-width:22rem;color:${c.muted}`;
    const button = doc.createElement('button');
    button.setAttribute('type', 'button');
    button.textContent = t.reload;
    button.style.cssText =
      'margin-top:8px;min-height:44px;padding:0 20px;border:0;border-radius:4px;cursor:pointer;' +
      'background:var(--accent-700,#00786f);color:#fff;font:inherit;font-weight:600';
    button.addEventListener('click', () => win.location.reload());
    box.append(title, text, button);
    (doc.body ?? doc.documentElement).append(box);
    message = box;
    // The one thing to do here: a keyboard or screen reader lands on it.
    button.focus();
  };

  /** `always`: reload even though the app started (the repair of a lazy chunk, REPAIR_HOOK). */
  const repair = async (always = false) => {
    try {
      win.sessionStorage.setItem(GUARD_KEY, String(Date.now()));
    } catch {
      showMessage();
      return;
    }
    try {
      const registrations = (await win.navigator.serviceWorker?.getRegistrations()) ?? [];
      // Unregistering drops the push subscription: note it, so the app subscribes the device again.
      const subscribed = await Promise.all(
        registrations.map((registration) =>
          (registration.pushManager?.getSubscription() ?? Promise.resolve(null)).catch(() => null),
        ),
      );
      if (subscribed.some((subscription) => subscription)) {
        try {
          // For the person the subscription belonged to; unknown: no note, the device's push stays off.
          const owner = win.localStorage.getItem(PUSH_OWNER_KEY);
          if (owner) win.localStorage.setItem(PUSH_RESTORE_KEY, owner);
        } catch {
          // Storage blocked: the device's push stays off until it is switched on again.
        }
      }
      await Promise.all(registrations.map((registration) => registration.unregister()));
    } catch {
      // Nothing to unregister, or not allowed: the reload below still fetches what the caches no longer hold.
    }
    try {
      const caches = win.caches;
      const names = (await caches?.keys()) ?? [];
      await Promise.all(names.map((name) => caches?.delete(name)));
    } catch {
      // Cache Storage unavailable: nothing kept that could be broken.
    }
    if (always || !started) win.location.reload();
  };

  const check = () => {
    if (started || acting) return;
    const now = Date.now();
    const action = decideStart({
      started,
      failed,
      errored,
      sinceLoadMs: loadedAt === null ? null : now - loadedAt,
      visibleForMs: visibleSince === null ? null : now - visibleSince,
      controlled: Boolean(win.navigator.serviceWorker?.controller),
      online: win.navigator.onLine !== false,
      repairedRecently: repairedRecently(),
    });
    // A line in the console for whoever looks at a phone through remote debugging.
    if (action === 'repair') {
      acting = true;
      console.warn(
        'Start watchdog: the app did not start – removing the service worker and caches, reloading',
      );
      void repair();
    } else if (action === 'give-up') {
      acting = true;
      console.warn('Start watchdog: the app did not start – showing the message');
      showMessage();
    }
  };

  const standDown = () => {
    started = true;
    // A give-up before a slow start does not block the repair of a lazy chunk later (REPAIR_HOOK, under the guard).
    acting = false;
    message?.remove();
    message = null;
    // The guard stays until it expires (see above).
    for (const [target, type, listener, capture] of registered.splice(0)) {
      target.removeEventListener(type, listener, capture);
    }
  };

  /**
   * A check after `ms`. A timer that fires more than LATE_MS late did not see visible time (a frozen page, a device
   * asleep): the visible time starts anew and the time limit is checked again after START_TIMEOUT_MS.
   */
  const checkAfter = (ms: number) => {
    const due = Date.now() + ms;
    setTimeout(() => {
      if (started || acting) return;
      if (Date.now() - due > LATE_MS) {
        if (visibleSince !== null) visibleSince = Date.now();
        checkAfter(START_TIMEOUT_MS);
        return;
      }
      check();
    }, ms);
  };

  /** A soft failure counts SETTLE_MS after `load`; before `load` the load listener schedules the check. */
  const softFailure = () => {
    errored = true;
    if (loadedAt !== null) checkAfter(Math.max(0, loadedAt + SETTLE_MS - Date.now()));
  };

  win.__repairApp = () => {
    if (acting || win.navigator.onLine === false || repairedRecently()) return false;
    acting = true;
    console.warn(
      'Start watchdog: a part of the app did not load – removing the service worker and caches, reloading',
    );
    void repair(true);
    return true;
  };

  listen(
    win,
    'error',
    (event) => {
      const problem = classifyError(event, origin);
      if (problem === 'load-failed') {
        failed = true;
        check();
      } else if (problem === 'own-error') {
        softFailure();
      }
    },
    // Errors of elements (a script that did not load) do not bubble; the capture phase sees them on `window`.
    true,
  );
  listen(win, 'load', () => {
    loadedAt = Date.now();
    checkAfter(SETTLE_MS);
  });
  listen(win, STARTED_EVENT, standDown);
  listen(win, START_FAILED_EVENT, () => {
    failed = true;
    check();
  });
  listen(doc, 'visibilitychange', () => {
    if (doc.visibilityState === 'visible') {
      visibleSince = Date.now();
      checkAfter(START_TIMEOUT_MS);
    } else {
      visibleSince = null;
    }
  });
  if (visibleSince !== null) checkAfter(START_TIMEOUT_MS);
}
