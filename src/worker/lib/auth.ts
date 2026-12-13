// Zugriffsschutz für /api/*: AUTH_DISABLED (nur lokal) → fail closed ohne APP_PASSWORD/SESSION_SECRET →
// Bearer-Token → Session-Cookie (mit CSRF-Prüfung) → sonst 401.
//
// Eigene Geräte melden sich einmal an und bleiben angemeldet: Eine Session älter als einen Tag wird bei der
// nächsten Anfrage durch eine neue mit vollen 180 Tagen ersetzt (gleitende Verlängerung).

import type { Context } from 'hono';
import { getCookie, setCookie } from 'hono/cookie';
import { csrf } from 'hono/csrf';
import { createMiddleware } from 'hono/factory';
import type { AppEnv, Bindings } from '../env';
import { passwordVersion, type AuthSecrets } from '../services/auth';
import { notConfigured, unauthorized } from './errors';
import {
  SESSION_COOKIE,
  SESSION_MAX_AGE_SECONDS,
  SESSION_RENEW_AFTER_SECONDS,
  SESSION_SECRET_MIN_LENGTH,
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
  /** Nur bei `session`: Version des Passworts, zu dem die Session gehört. */
  version?: string;
}

export const isAuthDisabled = (env: Bindings) => env.AUTH_DISABLED === 'true';

/** Warum die Anmeldung nicht eingerichtet ist (deutsche Meldung), `null` wenn alles gesetzt ist. */
export function configProblem(env: Bindings): string | null {
  const hint = 'Die API ist gesperrt, bis das eingerichtet ist (siehe docs/DEPLOY.md).';
  const missing = (['APP_PASSWORD', 'SESSION_SECRET'] as const).filter((name) => (env[name] ?? '') === '');
  if (missing.length > 0) {
    return `${missing.join(' und ')} ${missing.length === 1 ? 'ist' : 'sind'} nicht gesetzt. ${hint}`;
  }
  if (env.SESSION_SECRET.length < SESSION_SECRET_MIN_LENGTH) {
    return `SESSION_SECRET ist zu kurz (mindestens ${SESSION_SECRET_MIN_LENGTH} Zeichen). ${hint}`;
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

/** Wie ist die Anfrage angemeldet? `null` = gar nicht. */
export async function authenticate(c: Context<AppEnv>): Promise<AuthResult | null> {
  if (isAuthDisabled(c.env)) return { method: 'disabled' };
  const secrets = authSecrets(c.env);
  if (!secrets) return null;

  const header = c.req.header('Authorization');
  const apiToken = c.env.API_TOKEN;
  if (header?.startsWith('Bearer ') && apiToken && (await secretsMatch(header.slice(7).trim(), apiToken))) {
    return { method: 'bearer' };
  }
  // Erst die Signatur (ohne DB), dann die Passwort-Version: Ein Cookie ohne gültige Signatur kostet keine Abfrage.
  const token = getCookie(c, SESSION_COOKIE);
  const session = token ? await verifySessionToken(secrets.sessionSecret, token) : null;
  if (!session || session.v !== (await passwordVersion(c.env.DB, secrets))) return null;
  return { method: 'session', issuedAt: session.iat, version: session.v };
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (PUBLIC_PATHS.has(c.req.path) || isAuthDisabled(c.env)) return next();
  const problem = configProblem(c.env);
  if (problem) throw notConfigured(problem);

  const auth = await authenticate(c);
  if (auth?.method === 'session') {
    const age = Math.floor(Date.now() / 1000) - (auth.issuedAt ?? 0);
    const secrets = authSecrets(c.env);
    if (age > SESSION_RENEW_AFTER_SECONDS && secrets && auth.version !== undefined)
      await setSessionCookie(c, secrets, auth.version);
    return csrfCheck(c, next);
  }
  if (auth) return next();
  throw unauthorized(c.req.header('Authorization') ? 'API-Token ist ungültig.' : 'Bitte anmelden.');
});
