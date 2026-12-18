// Access protection for /api/*: bearer token (API token) → session cookie (with CSRF check) → otherwise 401.
// /api/admin/* additionally for admins only. An invalid bearer token gives 401, even if a cookie is present.
// A bridge token reaches only the calls of the bridge (lib/bridgeScope.ts); /api/bridge/* is for the bridge only.
//
// Devices stay signed in: a session older than one day is extended to the full 180 days on the next request
// (sliding expiry).

import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { createMiddleware } from 'hono/factory';
import { canReadInventory, canUseApiTokens } from '../../shared/permissions';
import type { AppEnv } from '../env';
import { findApiToken } from '../services/apiTokens';
import { findSession, renewSession, type SessionInfo } from '../services/sessions';
import { bridgeTokenAllows } from './bridgeScope';
import { forbidden, unauthorized } from './errors';
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, SESSION_RENEW_AFTER_SECONDS } from './session';

/** Reachable without signing in: the login page needs the status (read only), login and logout. */
function isPublic(method: string, path: string): boolean {
  if (path === '/api/auth/me') return method === 'GET';
  return path === '/api/auth/login' || path === '/api/auth/logout';
}

// For writing requests with a form/text body (or no Content-Type at all), checks Origin or
// Sec-Fetch-Site. JSON and file uploads from foreign sites fail at the CORS preflight anyway; SameSite=Lax
// keeps the cookie away in addition.
const csrfCheck = csrf();

const COOKIE_OPTIONS = { httpOnly: true, secure: true, sameSite: 'Lax', path: '/' } as const;

export function setSessionCookie(c: Context<AppEnv>, token: string): void {
  setCookie(c, SESSION_COOKIE, token, { ...COOKIE_OPTIONS, maxAge: SESSION_MAX_AGE_SECONDS });
}

export function clearSessionCookie(c: Context<AppEnv>): void {
  deleteCookie(c, SESSION_COOKIE, COOKIE_OPTIONS);
}

export function sessionToken(c: Context<AppEnv>): string | undefined {
  return getCookie(c, SESSION_COOKIE);
}

/** Who is signed in? `null` = nobody (or session expired / user deactivated). */
export async function authenticate(c: Context<AppEnv>): Promise<(SessionInfo & { token: string }) | null> {
  const token = sessionToken(c);
  if (!token) return null;
  const session = await findSession(c.env.DB, token);
  return session ? { ...session, token } : null;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (isPublic(c.req.method, c.req.path)) return next();

  const header = c.req.header('Authorization');
  if (header !== undefined) {
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    const found = match?.[1] ? await findApiToken(c.env.DB, match[1]) : null;
    if (!found) throw unauthorized((m) => m.errors.invalidToken);
    // The token of the bridge is refused everywhere but on the calls of the bridge.
    if (found.kind === 'bridge' && !bridgeTokenAllows(c.req.method, c.req.path)) {
      throw forbidden((m) => m.errors.bridgeTokenScope);
    }
    // No cookie involved → no CSRF risk.
    c.set('user', found.user);
    c.set('sessionTokenHash', '');
    c.set('authMethod', 'token');
    c.set('tokenKind', found.kind);
    return next();
  }

  const session = await authenticate(c);
  if (!session) throw unauthorized();

  c.set('user', session.user);
  c.set('sessionTokenHash', session.tokenHash);
  c.set('authMethod', 'session');
  c.set('tokenKind', null);
  const age = (Date.now() - Date.parse(session.renewedAt)) / 1000;
  if (age > SESSION_RENEW_AFTER_SECONDS) {
    await renewSession(c.env.DB, session.tokenHash);
    setSessionCookie(c, session.token);
  }
  return csrfCheck(c, next);
});

/** Only with a session (in the browser), not via API token: change PIN and language, manage tokens. */
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('authMethod') !== 'session') throw forbidden((m) => m.errors.sessionOnly);
  return next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('user').role !== 'admin') throw forbidden((m) => m.errors.adminOnly);
  return next();
});

/**
 * The bridge's endpoints (/api/bridge/*): a bridge token, or the personal API token of an admin – the token the
 * bridge had before bridge tokens existed keeps working until the owner swaps it. Never a session: no browser
 * calls these.
 */
export const requireBridge = createMiddleware<AppEnv>(async (c, next) => {
  const allowed =
    c.get('authMethod') === 'token' && (c.get('tokenKind') === 'bridge' || c.get('user').role === 'admin');
  if (!allowed) throw forbidden((m) => m.errors.bridgeOnly);
  return next();
});

/** Personal API tokens: admins and people with the permission `api_tokens`. */
export const requireTokenPermission = createMiddleware<AppEnv>(async (c, next) => {
  if (!canUseApiTokens(c.get('user'))) throw forbidden((m) => m.errors.tokensNotAllowed);
  return next();
});

/** Reading the inventory (/api/inventory/*): admins and people allowed to read at least one kind of item. */
export const requireInventoryRead = createMiddleware<AppEnv>(async (c, next) => {
  if (!canReadInventory(c.get('user'))) throw forbidden((m) => m.errors.inventoryNotAllowed);
  return next();
});
