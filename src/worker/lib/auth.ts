// Zugriffsschutz für /api/*: Bearer-Token (persönliches API-Token) → Session-Cookie (mit CSRF-Prüfung) → sonst 401.
// /api/admin/* zusätzlich nur für Admins. Ein ungültiges Bearer-Token ergibt 401, auch wenn ein Cookie dabei ist.
//
// Geräte bleiben angemeldet: Eine Session älter als einen Tag wird bei der nächsten Anfrage auf volle 180 Tage
// verlängert (gleitende Verlängerung).

import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { createMiddleware } from 'hono/factory';
import type { AppEnv } from '../env';
import { findApiTokenUser } from '../services/apiTokens';
import { findSession, renewSession, type SessionInfo } from '../services/sessions';
import { forbidden, unauthorized } from './errors';
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, SESSION_RENEW_AFTER_SECONDS } from './session';

/** Ohne Anmeldung erreichbar: Login-Seite braucht Status, Login und Logout. */
const PUBLIC_PATHS = new Set(['/api/auth/login', '/api/auth/logout', '/api/auth/me']);

// Prüft bei schreibenden Anfragen mit Formular-/Text-Body (oder ganz ohne Content-Type) Origin bzw.
// Sec-Fetch-Site. JSON- und Datei-Uploads von fremden Seiten scheitern ohnehin am CORS-Preflight; SameSite=Lax
// hält das Cookie zusätzlich fern.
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

/** Wer ist angemeldet? `null` = niemand (oder Session abgelaufen / Nutzer deaktiviert). */
export async function authenticate(c: Context<AppEnv>): Promise<(SessionInfo & { token: string }) | null> {
  const token = sessionToken(c);
  if (!token) return null;
  const session = await findSession(c.env.DB, token);
  return session ? { ...session, token } : null;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (PUBLIC_PATHS.has(c.req.path)) return next();

  const header = c.req.header('Authorization');
  if (header !== undefined) {
    const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
    const user = match?.[1] ? await findApiTokenUser(c.env.DB, match[1]) : null;
    if (!user) throw unauthorized('Ungültiges oder widerrufenes API-Token.');
    // Kein Cookie im Spiel → keine CSRF-Gefahr.
    c.set('user', user);
    c.set('sessionTokenHash', '');
    c.set('authMethod', 'token');
    return next();
  }

  const session = await authenticate(c);
  if (!session) throw unauthorized('Bitte anmelden.');

  c.set('user', session.user);
  c.set('sessionTokenHash', session.tokenHash);
  c.set('authMethod', 'session');
  const age = (Date.now() - Date.parse(session.renewedAt)) / 1000;
  if (age > SESSION_RENEW_AFTER_SECONDS) {
    await renewSession(c.env.DB, session.tokenHash);
    setSessionCookie(c, session.token);
  }
  return csrfCheck(c, next);
});

/** Nur mit Session (im Browser), nicht per API-Token: PIN ändern, Tokens verwalten. */
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('authMethod') !== 'session') {
    throw forbidden('Das geht nur angemeldet in der App, nicht mit einem API-Token.');
  }
  return next();
});

export const requireAdmin = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('user').role !== 'admin') throw forbidden('Dieser Bereich ist nur für Admins.');
  return next();
});
