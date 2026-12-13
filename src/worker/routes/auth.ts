// Anmeldung: Login (Session-Cookie), Logout, Status, Passwort und Sprache des Kontos ändern.

import { createRoute } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { deleteCookie } from 'hono/cookie';
import type { ApiMessages } from '../../shared/i18n/api';
import {
  AccountPatchSchema,
  AuthStatusSchema,
  ErrorResponseSchema,
  LoginSchema,
  PasswordChangeSchema,
  type AuthStatus,
} from '../../shared/schemas';
import type { AppEnv } from '../env';
import { authSecrets, authenticate, configProblem, isAuthDisabled, setSessionCookie } from '../lib/auth';
import { conflict, notConfigured, validationError } from '../lib/errors';
import { DEFAULT_LANGUAGE, requestMessages } from '../lib/i18n';
import { createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import { SESSION_COOKIE } from '../lib/session';
import { getAccountLanguage, setAccountLanguage } from '../services/accountSettings';
import {
  LOGIN_GLOBAL_MAX_FAILURES,
  LOGIN_MAX_FAILURES,
  loginRateKey,
  releaseLoginAttempt,
  reserveLoginAttempt,
  storePassword,
  verifyPassword,
  type AuthSecrets,
} from '../services/auth';

const tags = ['Anmeldung'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };

const LOCKOUT_DESCRIPTION =
  `Nach ${LOGIN_MAX_FAILURES} Fehlversuchen in 15 Minuten je Adresse (IPv6: je /64-Netz) oder ` +
  `${LOGIN_GLOBAL_MAX_FAILURES} über alle Adressen: 429.`;

function requireSecrets(c: Context<AppEnv>): AuthSecrets {
  const secrets = authSecrets(c.env);
  if (!secrets) throw notConfigured(configProblem(c.env) ?? ((m) => m.authNotConfigured));
  return secrets;
}

const rateKey = (c: Context<AppEnv>) => loginRateKey(c.req.header('CF-Connecting-IP') ?? 'local');
const messages = (c: Context<AppEnv>) => requestMessages(c.req.header('Accept-Language'));

/** 429 mit `Retry-After`. `wrong`: Der letzte erlaubte Versuch war gerade falsch. */
function tooManyAttempts(c: Context<AppEnv>, retryAfter: number, wrong: ((m: ApiMessages) => string) | null) {
  c.header('Retry-After', String(retryAfter));
  const m = messages(c);
  const message = [wrong?.(m), m.tooManyAttempts(retryAfter)].filter(Boolean).join(' ');
  return c.json({ error: { code: 'rate_limited' as const, message } }, 429);
}

async function authStatus(c: Context<AppEnv>): Promise<AuthStatus> {
  const baseUrl = (c.env.PUBLIC_BASE_URL ?? '').trim().replace(/\/+$/, '');
  const authenticated = (await authenticate(c)) !== null;
  return {
    authenticated,
    auth_required: !isAuthDisabled(c.env),
    password_configured: configProblem(c.env) === null,
    public_base_url: baseUrl === '' ? null : baseUrl,
    language: authenticated ? await getAccountLanguage(c.env.DB) : null,
    default_language: DEFAULT_LANGUAGE,
  };
}

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/auth/login',
    tags,
    summary: 'Anmelden',
    description:
      'Prüft das Passwort und setzt das Session-Cookie `inv_session` (180 Tage, HttpOnly, Secure, SameSite=Lax). ' +
      'Bei Nutzung verlängert es sich gleitend (höchstens einmal am Tag), ein Gerät bleibt also angemeldet. ' +
      LOCKOUT_DESCRIPTION,
    request: { body: jsonBody(LoginSchema) },
    responses: {
      204: { description: 'Angemeldet, Cookie gesetzt' },
      400: errorResponses[400],
      401: { description: 'Falsches Passwort (`unauthorized`)', content: errorContent },
      429: {
        description: 'Zu viele Fehlversuche (`rate_limited`), mit `Retry-After`',
        content: errorContent,
      },
      503: {
        description: '`APP_PASSWORD` oder `SESSION_SECRET` fehlt (`not_configured`)',
        content: errorContent,
      },
    },
  }),
  async (c) => {
    if (isAuthDisabled(c.env)) return c.body(null, 204);
    const secrets = requireSecrets(c);

    const key = rateKey(c);
    const attempt = await reserveLoginAttempt(c.env.DB, key);
    if (!attempt.allowed) return tooManyAttempts(c, attempt.retryAfter, null);

    const version = await verifyPassword(c.env.DB, secrets, c.req.valid('json').password);
    if (version === null) {
      if (attempt.remaining <= 0) return tooManyAttempts(c, attempt.retryAfter, (m) => m.wrongPassword);
      const m = messages(c);
      return c.json(
        {
          error: {
            code: 'unauthorized' as const,
            message: `${m.wrongPassword} ${m.attemptsLeft(attempt.remaining)}`,
          },
        },
        401,
      );
    }

    await releaseLoginAttempt(c.env.DB, key);
    await setSessionCookie(c, secrets, version);
    return c.body(null, 204);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/auth/logout',
    tags,
    summary: 'Abmelden',
    description: 'Löscht das Session-Cookie.',
    responses: { 204: { description: 'Abgemeldet' } },
  }),
  (c) => {
    deleteCookie(c, SESSION_COOKIE, { path: '/', secure: true, httpOnly: true, sameSite: 'Lax' });
    return c.body(null, 204);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/auth/me',
    tags,
    summary: 'Anmeldestatus',
    description:
      'Ohne Anmeldung erreichbar. Liefert außerdem die Basis-URL für QR-Etiketten, die Standardsprache der ' +
      'Instanz und (angemeldet) die im Konto gewählte Sprache.',
    responses: { 200: jsonContent(AuthStatusSchema, 'Status') },
  }),
  async (c) => c.json(await authStatus(c), 200),
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/auth/me',
    tags,
    summary: 'Konto ändern (Sprache)',
    description:
      'Setzt die Sprache des Kontos für alle Geräte; `null` = Standard der Instanz. Braucht eine Session ' +
      '(per API-Token 403 `forbidden`). Antwortet mit dem neuen Status.',
    request: { body: jsonBody(AccountPatchSchema) },
    responses: {
      200: jsonContent(AuthStatusSchema, 'Neuer Status'),
      400: errorResponses[400],
      403: { description: 'Per API-Token aufgerufen (`forbidden`)', content: errorContent },
    },
  }),
  async (c) => {
    await setAccountLanguage(c.env.DB, c.req.valid('json').language);
    return c.json(await authStatus(c), 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/auth/password',
    tags,
    summary: 'Passwort ändern',
    description:
      'Braucht eine Session (per API-Token 403 `forbidden`) und das aktuelle Passwort. Das neue gilt sofort und ' +
      'ersetzt `APP_PASSWORD`; ' +
      'alle anderen Sessions werden ungültig, die Antwort setzt für dieses Gerät ein neues Cookie. ' +
      'Das aktuelle Passwort zählt wie ein Login: ' +
      LOCKOUT_DESCRIPTION +
      ' Zurücksetzen: `APP_PASSWORD` auf einen neuen Wert setzen (docs/DEPLOY.md).',
    request: { body: jsonBody(PasswordChangeSchema) },
    responses: {
      204: { description: 'Geändert, neues Cookie gesetzt' },
      400: {
        description:
          'Ungültige Eingabe oder aktuelles Passwort falsch (`validation_error`, `details` nennt das Feld)',
        content: errorContent,
      },
      403: { description: 'Per API-Token aufgerufen (`forbidden`)', content: errorContent },
      409: { description: 'Anmeldung ist abgeschaltet (`conflict`)', content: errorContent },
      429: {
        description: 'Zu viele Fehlversuche (`rate_limited`), mit `Retry-After`',
        content: errorContent,
      },
    },
  }),
  async (c) => {
    if (isAuthDisabled(c.env)) throw conflict((m) => m.authDisabledNoPassword);
    const secrets = requireSecrets(c);
    const { current_password, new_password } = c.req.valid('json');

    const key = rateKey(c);
    const attempt = await reserveLoginAttempt(c.env.DB, key);
    if (!attempt.allowed) return tooManyAttempts(c, attempt.retryAfter, null);

    if ((await verifyPassword(c.env.DB, secrets, current_password)) === null) {
      if (attempt.remaining <= 0) {
        return tooManyAttempts(c, attempt.retryAfter, (m) => m.wrongCurrentPassword);
      }
      const message = (m: ApiMessages) => `${m.wrongCurrentPassword} ${m.attemptsLeft(attempt.remaining)}`;
      throw validationError(message, [{ path: 'current_password', message }]);
    }
    await releaseLoginAttempt(c.env.DB, key);

    if (new_password === current_password) {
      const message = (m: ApiMessages) => m.samePassword;
      throw validationError(message, [{ path: 'new_password', message }]);
    }
    const version = await storePassword(c.env.DB, secrets, new_password);
    await setSessionCookie(c, secrets, version);
    return c.body(null, 204);
  },
);

export default app;
