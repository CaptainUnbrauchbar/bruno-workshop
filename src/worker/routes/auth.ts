// Anmeldung: Login (Session-Cookie), Logout und Status.

import { createRoute } from '@hono/zod-openapi';
import { deleteCookie } from 'hono/cookie';
import { AuthStatusSchema, ErrorResponseSchema, LoginSchema } from '../../shared/schemas';
import {
  NOT_CONFIGURED_MESSAGE,
  authenticate,
  isAuthDisabled,
  passwordConfigured,
  setSessionCookie,
} from '../lib/auth';
import { notConfigured } from '../lib/errors';
import { createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import { SESSION_COOKIE, secretsMatch } from '../lib/session';
import { LOGIN_MAX_FAILURES, clearLoginFailures, loginLockout, recordLoginFailure } from '../services/auth';

const tags = ['Anmeldung'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };

function minutes(seconds: number): string {
  const m = Math.ceil(seconds / 60);
  return m === 1 ? '1 Minute' : `${m} Minuten`;
}

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/auth/login',
    tags,
    summary: 'Anmelden',
    description:
      'Prüft `APP_PASSWORD` und setzt das Session-Cookie `inv_session` (180 Tage, HttpOnly, Secure, SameSite=Lax). ' +
      'Bei Nutzung verlängert es sich gleitend (höchstens einmal am Tag), ein Gerät bleibt also angemeldet. ' +
      `Nach ${LOGIN_MAX_FAILURES} Fehlversuchen in 15 Minuten je IP: 429.`,
    request: { body: jsonBody(LoginSchema) },
    responses: {
      204: { description: 'Angemeldet, Cookie gesetzt' },
      400: errorResponses[400],
      401: { description: 'Falsches Passwort (`unauthorized`)', content: errorContent },
      429: {
        description: 'Zu viele Fehlversuche (`rate_limited`), mit `Retry-After`',
        content: errorContent,
      },
      503: { description: '`APP_PASSWORD` fehlt (`not_configured`)', content: errorContent },
    },
  }),
  async (c) => {
    if (isAuthDisabled(c.env)) return c.body(null, 204);
    const password = c.env.APP_PASSWORD;
    if (!password) throw notConfigured(NOT_CONFIGURED_MESSAGE);

    const ip = c.req.header('CF-Connecting-IP') ?? 'local';
    const lockedFor = await loginLockout(c.env.DB, ip);
    if (lockedFor !== null) {
      c.header('Retry-After', String(lockedFor));
      return c.json(
        {
          error: {
            code: 'rate_limited' as const,
            message: `Zu viele Fehlversuche. Versuche es in ${minutes(lockedFor)} wieder.`,
          },
        },
        429,
      );
    }

    if (!(await secretsMatch(c.req.valid('json').password, password))) {
      const failures = await recordLoginFailure(c.env.DB, ip);
      const left = LOGIN_MAX_FAILURES - failures;
      if (left <= 0) {
        const retry = (await loginLockout(c.env.DB, ip)) ?? 15 * 60;
        c.header('Retry-After', String(retry));
        return c.json(
          {
            error: {
              code: 'rate_limited' as const,
              message: `Falsches Passwort. Zu viele Fehlversuche – versuche es in ${minutes(retry)} wieder.`,
            },
          },
          429,
        );
      }
      return c.json(
        {
          error: {
            code: 'unauthorized' as const,
            message: `Falsches Passwort. Noch ${left} ${left === 1 ? 'Versuch' : 'Versuche'}.`,
          },
        },
        401,
      );
    }

    await clearLoginFailures(c.env.DB, ip);
    await setSessionCookie(c, password);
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
    description: 'Ohne Anmeldung erreichbar. Liefert außerdem die Basis-URL für QR-Etiketten.',
    responses: { 200: jsonContent(AuthStatusSchema, 'Status') },
  }),
  async (c) => {
    const baseUrl = (c.env.PUBLIC_BASE_URL ?? '').trim().replace(/\/+$/, '');
    return c.json(
      {
        authenticated: (await authenticate(c)) !== null,
        auth_required: !isAuthDisabled(c.env),
        password_configured: passwordConfigured(c.env),
        public_base_url: baseUrl === '' ? null : baseUrl,
      },
      200,
    );
  },
);

export default app;
