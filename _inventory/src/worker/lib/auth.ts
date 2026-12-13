// Zugriffsschutz für /api/*: AUTH_DISABLED (nur lokal) → fail closed ohne APP_PASSWORD/SESSION_SECRET →
// Bearer-Token (in der App angelegt, übergangsweise auch das Secret API_TOKEN) → Session-Cookie (mit
// CSRF-Prüfung) → sonst 401. Tokens verwalten und Passwort ändern nur mit Session (`requireSession`).
//
// Eigene Geräte melden sich einmal an und bleiben angemeldet: Eine Session älter als einen Tag wird bei der
// nächsten Anfrage durch eine neue mit vollen 180 Tagen ersetzt (gleitende Verlängerung).

import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { createMiddleware } from 'hono/factory';
import type { AppEnv, Bindings } from '../env';
import { verifyApiToken } from '../services/apiTokens';
import { passwordVersion, type AuthSecrets } from '../services/auth';
import { forbidden, notConfigured, unauthorized, type Msg } from './errors';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  SESSION_RENEW_AFTER_SECONDS,
  SESSION_SECRET_MIN_LENGTH,
  createSessionToken,
  secretsMatch,
  verifySessionToken,
} from './session';

/** Ohne Anmeldung erreichbar: Login-Seite braucht Status, Login und Logout. `PATCH /api/auth/me` nicht. */
const PUBLIC_ROUTES = new Set(['POST /api/auth/login', 'POST /api/auth/logout', 'GET /api/auth/me']);
const isPublic = (method: string, path: string) =>
  PUBLIC_ROUTES.has(`${method === 'HEAD' ? 'GET' : method} ${path}`);

// Prüft bei schreibenden Anfragen mit Formular-/Text-Body Origin bzw. Sec-Fetch-Site. JSON-Requests von
// fremden Seiten scheitern ohnehin am CORS-Preflight; SameSite=Lax hält das Cookie zusätzlich fern.
const csrfCheck = csrf();

export type AuthMethod = 'disabled' | 'bearer' | 'session';

export interface AuthResult {
  method: AuthMethod;
  /** Nur bei `session`: Ausstellungszeit in Sekunden. */
  issuedAt?: number;
  /** Nur bei `session`: Version des Passworts, zu dem die Session gehört. */
  version?: string;
}

export const isAuthDisabled = (env: Bindings) => env.AUTH_DISABLED === 'true';

/** Warum die Anmeldung nicht eingerichtet ist (Meldung in der Anfragesprache), `null` wenn alles gesetzt ist. */
export function configProblem(env: Bindings): Msg | null {
  const missing = (['APP_PASSWORD', 'SESSION_SECRET'] as const).filter((name) => (env[name] ?? '') === '');
  if (missing.length > 0) return (m) => m.secretsMissing(missing);
  if (env.SESSION_SECRET.length < SESSION_SECRET_MIN_LENGTH) {
    return (m) => m.secretTooShort(SESSION_SECRET_MIN_LENGTH);
  }
  return null;
}

/** Die Secrets für Passwort und Session, `null` solange die Anmeldung nicht eingerichtet ist. */
export function authSecrets(env: Bindings): AuthSecrets | null {
  return configProblem(env) === null
    ? { appPassword: env.APP_PASSWORD, sessionSecret: env.SESSION_SECRET }
    : null;
}

/** Setzt das Session-Cookie (Login, Passwortwechsel und gleitende Verlängerung). */
export async function setSessionCookie(
  c: Context<AppEnv>,
  secrets: AuthSecrets,
  version: string,
): Promise<void> {
  setCookie(c, SESSION_COOKIE, await createSessionToken(secrets.sessionSecret, version), {
    httpOnly: true,
    secure: true,
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/** Bearer-Token gültig? In der App angelegt (`api_tokens`) oder übergangsweise das Secret `API_TOKEN`. */
async function bearerValid(env: Bindings, token: string): Promise<boolean> {
  if (token === '') return false;
  if (await verifyApiToken(env.DB, token)) return true;
  const legacy = env.API_TOKEN ?? '';
  return legacy !== '' && (await secretsMatch(token, legacy));
}

/** Wie ist die Anfrage angemeldet? `null` = gar nicht. */
export async function authenticate(c: Context<AppEnv>): Promise<AuthResult | null> {
  if (isAuthDisabled(c.env)) return { method: 'disabled' };
  const secrets = authSecrets(c.env);
  if (!secrets) return null;

  const header = c.req.header('Authorization');
  if (header?.startsWith('Bearer ') && (await bearerValid(c.env, header.slice(7).trim()))) {
    return { method: 'bearer' };
  }
  // Erst die Signatur (ohne DB), dann die Passwort-Version: Ein Cookie ohne gültige Signatur kostet keine Abfrage.
  const token = getCookie(c, SESSION_COOKIE);
  const session = token ? await verifySessionToken(secrets.sessionSecret, token) : null;
  if (!session || session.v !== (await passwordVersion(c.env.DB, secrets))) return null;
  return { method: 'session', issuedAt: session.iat, version: session.v };
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (isAuthDisabled(c.env)) {
    c.set('authMethod', 'disabled');
    return next();
  }
  if (isPublic(c.req.method, c.req.path)) return next();
  const problem = configProblem(c.env);
  if (problem) throw notConfigured(problem);

  const auth = await authenticate(c);
  if (auth) c.set('authMethod', auth.method);
  if (auth?.method === 'session') {
    const age = Math.floor(Date.now() / 1000) - (auth.issuedAt ?? 0);
    const secrets = authSecrets(c.env);
    if (age > SESSION_RENEW_AFTER_SECONDS && secrets && auth.version !== undefined)
      await setSessionCookie(c, secrets, auth.version);
    return csrfCheck(c, next);
  }
  if (auth) return next();
  throw unauthorized(c.req.header('Authorization') ? (m) => m.tokenInvalid : (m) => m.signInRequired);
});

/** Nur angemeldet in der App (oder lokal ohne Anmeldung), nicht per API-Token: Tokens verwalten, Passwort ändern. */
export const requireSession = createMiddleware<AppEnv>(async (c, next) => {
  const method = c.get('authMethod');
  if (method !== 'session' && method !== 'disabled') {
    throw forbidden((m) => m.sessionOnly);
  }
  return next();
});
