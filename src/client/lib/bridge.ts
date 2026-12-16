// Settings of the connection to the bridge (admins only): its address and the admin's bridge token, kept on THIS
// device only. The token is a secret of the admin's device: it never goes to the Worker or to D1, and nothing logs
// it. The browser's localStorage holds it (docs/ARCHITECTURE.md, "Bridge"), under the id of the admin who saved it,
// so another account on the same device does not use it; signing out forgets it.
//
// DOM-free: the store is the browser's localStorage unless a test passes one.

const KEY = 'bridge';

/** The bridge refuses shorter tokens (bonzai-backend, src/config.ts). */
export const BRIDGE_TOKEN_MIN = 32;

export interface BridgeSettings {
  /** Base address without a trailing slash, e.g. `https://bridge.example.net` or with a path prefix. */
  url: string;
  token: string;
}

export interface SettingsStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function browserStore(): SettingsStore | null {
  try {
    return (globalThis as { localStorage?: SettingsStore }).localStorage ?? null;
  } catch {
    return null;
  }
}

export type BridgeUrlError = 'empty' | 'invalid' | 'scheme' | 'credentials' | 'query' | 'same_origin';
export type BridgeTokenError = 'empty' | 'spaces' | 'short';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Checks and normalises the address of the bridge. HTTPS, or HTTP for this machine (development against a local
 * bridge); no user name or password, no query or fragment. The app's own origin is refused: the token must never
 * reach the Worker.
 */
export function parseBridgeUrl(
  input: string,
  appOrigin: string,
): { ok: true; url: string } | { ok: false; error: BridgeUrlError } {
  const text = input.trim();
  if (!text) return { ok: false, error: 'empty' };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { ok: false, error: 'invalid' };
  }
  const secure = url.protocol === 'https:';
  const local = url.protocol === 'http:' && LOOPBACK.has(url.hostname);
  if (!secure && !local) return { ok: false, error: 'scheme' };
  if (url.username || url.password) return { ok: false, error: 'credentials' };
  if (url.search || url.hash || text.endsWith('?') || text.endsWith('#'))
    return { ok: false, error: 'query' };
  if (url.origin === appOrigin) return { ok: false, error: 'same_origin' };
  const path = url.pathname.replace(/\/+$/, '');
  return { ok: true, url: url.origin + path };
}

export function checkBridgeToken(
  input: string,
): { ok: true; token: string } | { ok: false; error: BridgeTokenError } {
  const token = input.trim();
  if (!token) return { ok: false, error: 'empty' };
  if (/\s/.test(token)) return { ok: false, error: 'spaces' };
  if (token.length < BRIDGE_TOKEN_MIN) return { ok: false, error: 'short' };
  return { ok: true, token };
}

interface Stored {
  user_id: number;
  url: string;
  token: string;
}

function isStored(value: unknown): value is Stored {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Partial<Stored>;
  return typeof v.user_id === 'number' && typeof v.url === 'string' && typeof v.token === 'string';
}

// Components follow the settings through `subscribeBridgeSettings` (useSyncExternalStore). A change in another tab
// arrives through the `storage` event, which the hook listens to as well.
const listeners = new Set<() => void>();
let revision = 0;

export function subscribeBridgeSettings(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Changes with every save or removal on this page: a cheap snapshot for useSyncExternalStore. */
export function bridgeSettingsRevision(): number {
  return revision;
}

function changed() {
  revision += 1;
  for (const listener of listeners) listener();
}

/** Called when another tab changed the store. */
export function bridgeSettingsChangedElsewhere(key: string | null): void {
  if (key === null || key === KEY) changed();
}

/** The settings of this admin on this device, or `null` when there are none (or they belong to someone else). */
export function loadBridgeSettings(
  userId: number,
  store: SettingsStore | null = browserStore(),
): BridgeSettings | null {
  let value: unknown;
  try {
    value = JSON.parse(store?.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
  if (!isStored(value) || value.user_id !== userId) return null;
  return { url: value.url, token: value.token };
}

/** Returns false when the device cannot store it (private mode, full store). */
export function saveBridgeSettings(
  userId: number,
  settings: BridgeSettings,
  store: SettingsStore | null = browserStore(),
): boolean {
  try {
    if (!store) return false;
    const stored: Stored = { user_id: userId, url: settings.url, token: settings.token };
    store.setItem(KEY, JSON.stringify(stored));
    return true;
  } catch {
    return false;
  } finally {
    changed();
  }
}

/** Removes address and token from this device (the button, and every sign-out). */
export function forgetBridgeSettings(store: SettingsStore | null = browserStore()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    // Nothing stored then.
  }
  changed();
}
