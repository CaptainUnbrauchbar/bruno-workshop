// Zugriffsschutz für /api/*: AUTH_DISABLED (nur lokal) → fail closed ohne APP_PASSWORD → Bearer-Token →
// Session-Cookie (mit CSRF-Prüfung) → sonst 401.
//
// Eigene Geräte melden sich einmal an und bleiben angemeldet: Eine Session älter als einen Tag wird bei der
// nächsten Anfrage durch eine neue mit vollen 180 Tagen ersetzt (gleitende Verlängerung).

import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { createMiddleware } from 'hono/factory';
import type { AppEnv, Bindings } from '../env';
import { notConfigured, unauthorized } from './errors';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  SESSION_RENEW_AFTER_SECONDS,
  createSessionToken,
  secretsMatch,
  verifySessionToken,
} from './session';

/** Ohne Anmeldung erreichbar: Login-Seite braucht Status, Login und Logout. */
const PUBLIC_PATHS = new Set(['/api/auth/login', '/api/auth/logout', '/api/auth/me']);

// Prüft bei schreibenden Anfragen mit Formular-/Text-Body Origin bzw. Sec-Fetch-Site. JSON-Requests von
// fremden Seiten scheitern ohnehin am CORS-Preflight; SameSite=Lax hält das Cookie zusätzlich fern.
const csrfCheck = csrf();

export type AuthMethod = 'disabled' | 'bearer' | 'session';

export interface AuthResult {
  method: AuthMethod;
  /** Nur bei `session`: Ausstellungszeit in Sekunden. */
  issuedAt?: number;
}

export const isAuthDisabled = (env: Bindings) => env.AUTH_DISABLED === 'true';

export const passwordConfigured = (env: Bindings) => (env.APP_PASSWORD ?? '') !== '';

export const NOT_CONFIGURED_MESSAGE =
  'APP_PASSWORD ist nicht gesetzt. Die API ist gesperrt, bis das Secret eingerichtet ist (siehe docs/DEPLOY.md).';

/** Setzt das Session-Cookie (Login und gleitende Verlängerung). */
export async function setSessionCookie(c: Context<AppEnv>, password: string): Promise<void> {
  setCookie(c, SESSION_COOKIE, await createSessionToken(password), {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/** Wie ist die Anfrage angemeldet? `null` = gar nicht. */
export async function authenticate(c: Context<AppEnv>): Promise<AuthResult | null> {
  if (isAuthDisabled(c.env)) return { method: 'disabled' };
  const password = c.env.APP_PASSWORD;
  if (!password) return null;

  const header = c.req.header('Authorization');
  const apiToken = c.env.API_TOKEN;
  if (header?.startsWith('Bearer ') && apiToken && (await secretsMatch(header.slice(7).trim(), apiToken))) {
    return { method: 'bearer' };
  }
  const token = getCookie(c, SESSION_COOKIE);
  const session = token ? await verifySessionToken(password, token) : null;
  return session ? { method: 'session', issuedAt: session.iat } : null;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (PUBLIC_PATHS.has(c.req.path) || isAuthDisabled(c.env)) return next();
  if (!passwordConfigured(c.env)) throw notConfigured(NOT_CONFIGURED_MESSAGE);

  const auth = await authenticate(c);
  if (auth?.method === 'session') {
    const age = Math.floor(Date.now() / 1000) - (auth.issuedAt ?? 0);
    if (age > SESSION_RENEW_AFTER_SECONDS && c.env.APP_PASSWORD)
      await setSessionCookie(c, c.env.APP_PASSWORD);
    return csrfCheck(c, next);
  }
  if (auth) return next();
  throw unauthorized(c.req.header('Authorization') ? 'API-Token ist ungültig.' : 'Bitte anmelden.');
});
