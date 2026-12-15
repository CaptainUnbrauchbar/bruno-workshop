// An admin starts offline with the sign-in status this device saw last. The shell asks the server who is signed
// in before it shows anything; without a connection there is no answer, and the app would end at the sign-in
// page. The inventory should stay readable offline, so the last status of an ADMIN is kept on the
// device and used when the server gives no answer at all.
// Nothing changes for everybody else.
//
// This is not a protection: what it opens is the data the service worker already holds on this device, and the
// API checks every call as before. DOM-free; the store is the browser's localStorage unless a test passes one.

import { isLanguage } from '../../shared/i18n/core';
import { isPermission } from '../../shared/permissions';
import type { AuthStatus } from '../../shared/schemas';

const KEY = 'offline-admin';

export interface StatusStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function browserStore(): StatusStore | null {
  try {
    return (globalThis as { localStorage?: StatusStore }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** After every answer of the server: keep the status of a signed-in admin, forget everything else. */
export function rememberAuthStatus(status: AuthStatus, store: StatusStore | null = browserStore()): void {
  try {
    if (status.authenticated && status.user?.role === 'admin') store?.setItem(KEY, JSON.stringify(status));
    else store?.removeItem(KEY);
  } catch {
    // Private mode or a full store: then there is no offline start, nothing else.
  }
}

/** Signed out, or the server said the session is gone. */
export function forgetAuthStatus(store: StatusStore | null = browserStore()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    // see above
  }
}

/** The status to start with when the server cannot be reached; `null` unless an admin was signed in here. */
export function rememberedAuthStatus(store: StatusStore | null = browserStore()): AuthStatus | null {
  let value: unknown;
  try {
    value = JSON.parse(store?.getItem(KEY) ?? 'null');
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { authenticated, user, language, default_language: defaultLanguage } = value as Partial<AuthStatus>;
  if (
    authenticated !== true ||
    !user ||
    user.role !== 'admin' ||
    typeof user.id !== 'number' ||
    typeof user.name !== 'string' ||
    !isLanguage(defaultLanguage) ||
    !(language === null || isLanguage(language))
  ) {
    return null;
  }
  return {
    authenticated: true,
    user: {
      id: user.id,
      name: user.name,
      role: 'admin',
      permissions: Array.isArray(user.permissions) ? user.permissions.filter(isPermission) : [],
    },
    setup_required: false,
    language,
    default_language: defaultLanguage,
  };
}
