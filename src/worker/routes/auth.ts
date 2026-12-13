// Anmeldung: Login (Name + PIN → Session-Cookie), Logout, Status, Sprache und eigene PIN ändern.

import { createRoute } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { ApiMessages } from '../../shared/i18n/api';
import { DEFAULT_LANGUAGE } from '../../shared/i18n/instance';
import { ADMIN_PIN_MIN } from '../../shared/jobs';
import {
  AccountPatchSchema,
  AuthStatusSchema,
  ErrorResponseSchema,
  LoginSchema,
  PinChangeSchema,
} from '../../shared/schemas';
import type { AppEnv } from '../env';
import { authenticate, clearSessionCookie, sessionToken, setSessionCookie } from '../lib/auth';
import { forbidden, validationError } from '../lib/errors';
import { requestMessages } from '../lib/language';
import { createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import { burnPinCheck, verifyPin } from '../lib/pin';
import { findApiTokenUser } from '../services/apiTokens';
import {
  DAY_WINDOW_SECONDS,
  MAX_FAILURES_GLOBAL,
  MAX_FAILURES_PER_IP,
  MAX_FAILURES_PER_NAME,
  MAX_FAILURES_PER_NAME_DAY,
  attemptKeys,
  releaseLoginAttempt,
  reserveLoginAttempt,
} from '../services/loginAttempts';
import { createSession, deleteSession } from '../services/sessions';
import {
  changeOwnPin,
  countUsers,
  findLoginCandidate,
  getPinHash,
  getUserLanguage,
  setUserLanguage,
  touchLastLogin,
} from '../services/users';

const tags = ['Anmeldung'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };

const LOCKOUT_DESCRIPTION =
  `Sperre (429 mit \`Retry-After\`) nach ${MAX_FAILURES_PER_NAME} Fehlversuchen je Name in 15 Minuten, ` +
  `${MAX_FAILURES_PER_NAME_DAY} je Name in ${DAY_WINDOW_SECONDS / 3600} Stunden, ${MAX_FAILURES_PER_IP} je ` +
  `Adresse (IPv6: je /64-Netz) oder ${MAX_FAILURES_GLOBAL} über alle zusammen in 15 Minuten.`;

const rateKeys = (c: Context<AppEnv>, name: string) =>
  attemptKeys(c.req.header('CF-Connecting-IP') ?? 'local', name);

/** 429 mit `Retry-After`. `wrong`: Der letzte erlaubte Versuch war gerade falsch. */
function tooManyAttempts(c: Context<AppEnv>, retryAfter: number, wrong: ((m: ApiMessages) => string) | null) {
  const m = requestMessages(c);
  c.header('Retry-After', String(retryAfter));
  const tooMany = m.errors.tooManyAttempts(m.errors.wait(retryAfter));
  const message = wrong ? `${wrong(m)} ${tooMany}` : tooMany;
  return c.json({ error: { code: 'rate_limited' as const, message } }, 429);
}

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/auth/login',
    tags,
    summary: 'Anmelden',
    description:
      'Prüft Name und PIN und setzt das Session-Cookie `pq_session` (180 Tage, HttpOnly, Secure, SameSite=Lax), ' +
      'das sich bei Nutzung gleitend verlängert. ' +
      LOCKOUT_DESCRIPTION,
    request: { body: jsonBody(LoginSchema) },
    responses: {
      200: jsonContent(AuthStatusSchema, 'Angemeldet, Cookie gesetzt'),
      400: errorResponses[400],
      401: { description: 'Name oder PIN falsch (`unauthorized`)', content: errorContent },
      429: {
        description: 'Zu viele Fehlversuche (`rate_limited`), mit `Retry-After`',
        content: errorContent,
      },
    },
  }),
  async (c) => {
    const { name, pin } = c.req.valid('json');
    const db = c.env.DB;
    const keys = rateKeys(c, name);
    const attempt = await reserveLoginAttempt(db, keys);
    if (!attempt.allowed) return tooManyAttempts(c, attempt.retryAfter, null);

    const candidate = await findLoginCandidate(db, name);
    let valid = false;
    if (candidate) valid = await verifyPin(pin, candidate.pin_hash);
    else await burnPinCheck(pin);

    if (!candidate || !valid) {
      if (attempt.remaining <= 0) {
        return tooManyAttempts(c, attempt.retryAfter, (m) => m.errors.wrongNameOrPin);
      }
      const m = requestMessages(c);
      const message = `${m.errors.wrongNameOrPin} ${m.errors.attemptsLeft(attempt.remaining)}`;
      return c.json({ error: { code: 'unauthorized' as const, message } }, 401);
    }
    if (!candidate.active) {
      // Erst nach richtiger PIN verraten, dass das Konto deaktiviert ist.
      throw forbidden((m) => m.errors.accountDisabled);
    }

    await releaseLoginAttempt(db, keys);
    const token = await createSession(db, candidate.id);
    await touchLastLogin(db, candidate.id);
    setSessionCookie(c, token);
    return c.json(
      {
        authenticated: true,
        user: { id: candidate.id, name: candidate.name, role: candidate.role },
        setup_required: false,
        language: await getUserLanguage(db, candidate.id),
        default_language: DEFAULT_LANGUAGE,
      },
      200,
    );
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/auth/logout',
    tags,
    summary: 'Abmelden',
    description: 'Beendet die Session dieses Geräts und löscht das Cookie.',
    responses: { 204: { description: 'Abgemeldet' } },
  }),
  async (c) => {
    const token = sessionToken(c);
    if (token) await deleteSession(c.env.DB, token);
    clearSessionCookie(c);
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
      'Ohne Anmeldung erreichbar. Mit `Authorization: Bearer …` die Person des API-Tokens. Dazu die im Konto ' +
      'gewählte Sprache (`null` = Standard) und die Standardsprache der Instanz.',
    responses: { 200: jsonContent(AuthStatusSchema, 'Status') },
  }),
  async (c) => {
    const db = c.env.DB;
    const bearer = /^Bearer\s+(\S+)$/i.exec(c.req.header('Authorization')?.trim() ?? '')?.[1];
    const user = bearer ? await findApiTokenUser(db, bearer) : ((await authenticate(c))?.user ?? null);
    return c.json(
      {
        authenticated: user !== null,
        user,
        setup_required: user === null && (await countUsers(db)) === 0,
        language: user ? await getUserLanguage(db, user.id) : null,
        default_language: DEFAULT_LANGUAGE,
      },
      200,
    );
  },
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/auth/me',
    tags,
    summary: 'Eigene Einstellungen ändern',
    description:
      'Sprache des Kontos (`null` = Standard der Instanz). Gilt auf allen Geräten, auch für Push-Nachrichten. ' +
      'Braucht die angemeldete Session (kein API-Token).',
    request: { body: jsonBody(AccountPatchSchema) },
    responses: {
      200: jsonContent(AuthStatusSchema, 'Neuer Status'),
      400: errorResponses[400],
      403: { description: 'Mit API-Token aufgerufen (`forbidden`)', content: errorContent },
    },
  }),
  async (c) => {
    const user = c.get('user');
    const { language } = c.req.valid('json');
    await setUserLanguage(c.env.DB, user.id, language);
    return c.json(
      { authenticated: true, user, setup_required: false, language, default_language: DEFAULT_LANGUAGE },
      200,
    );
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/auth/pin',
    tags,
    summary: 'Eigene PIN ändern',
    description:
      `Braucht die angemeldete Session (kein API-Token) und die aktuelle PIN. Admins brauchen mindestens ${ADMIN_PIN_MIN} ` +
      'Zeichen. Alle Sessions der Person werden ' +
      'beendet, dieses Gerät bekommt in der Antwort ein neues Cookie. Die aktuelle PIN zählt wie ein Login: ' +
      LOCKOUT_DESCRIPTION,
    request: { body: jsonBody(PinChangeSchema) },
    responses: {
      204: { description: 'PIN geändert, neues Cookie gesetzt' },
      400: {
        description:
          'Ungültige Eingabe oder aktuelle PIN falsch (`validation_error`, `details` nennt das Feld)',
        content: errorContent,
      },
      403: { description: 'Mit API-Token aufgerufen (`forbidden`)', content: errorContent },
      429: {
        description: 'Zu viele Fehlversuche (`rate_limited`), mit `Retry-After`',
        content: errorContent,
      },
    },
  }),
  async (c) => {
    const user = c.get('user');
    const db = c.env.DB;
    const { current_pin, new_pin } = c.req.valid('json');

    const keys = rateKeys(c, user.name);
    const attempt = await reserveLoginAttempt(db, keys);
    if (!attempt.allowed) return tooManyAttempts(c, attempt.retryAfter, null);
    if (!(await verifyPin(current_pin, await getPinHash(db, user.id)))) {
      if (attempt.remaining <= 0) {
        return tooManyAttempts(c, attempt.retryAfter, (m) => m.errors.currentPinWrong);
      }
      const { remaining } = attempt;
      const message = (m: ApiMessages) => `${m.errors.currentPinWrong} ${m.errors.attemptsLeft(remaining)}`;
      throw validationError(message, [{ path: 'current_pin', message }]);
    }
    await releaseLoginAttempt(db, keys);

    if (new_pin === current_pin) {
      const message = (m: ApiMessages) => m.errors.samePin;
      throw validationError(message, [{ path: 'new_pin', message }]);
    }
    // Neue Session statt der alten: Ein vorher mitgelesenes Cookie gilt danach nicht mehr.
    setSessionCookie(c, await changeOwnPin(db, user, new_pin));
    return c.body(null, 204);
  },
);

export default app;
