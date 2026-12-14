// Sign-in: login (name + PIN → session cookie), logout, status, language and changing one's own PIN.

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

const tags = ['Sign-in'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };

const LOCKOUT_DESCRIPTION =
  `Locked (429 with \`Retry-After\`) after ${MAX_FAILURES_PER_NAME} failed attempts per name in 15 minutes, ` +
  `${MAX_FAILURES_PER_NAME_DAY} per name in ${DAY_WINDOW_SECONDS / 3600} hours, ${MAX_FAILURES_PER_IP} per ` +
  `address (IPv6: per /64 network) or ${MAX_FAILURES_GLOBAL} in total (all names together) in 15 minutes.`;

const rateKeys = (c: Context<AppEnv>, name: string) =>
  attemptKeys(c.req.header('CF-Connecting-IP') ?? 'local', name);

/** 429 with `Retry-After`. `wrong`: the last allowed attempt was just wrong. */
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
    summary: 'Sign in',
    description:
      'Checks name and PIN and sets the session cookie `pq_session` (180 days, HttpOnly, Secure, SameSite=Lax), ' +
      'which is extended as it is used (sliding expiry). ' +
      LOCKOUT_DESCRIPTION,
    request: { body: jsonBody(LoginSchema) },
    responses: {
      200: jsonContent(AuthStatusSchema, 'Signed in, cookie set'),
      400: errorResponses[400],
      401: { description: 'Wrong name or PIN (`unauthorized`)', content: errorContent },
      429: {
        description: 'Too many failed attempts (`rate_limited`), with `Retry-After`',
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
      // Only reveal that the account is deactivated after the right PIN.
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
    summary: 'Sign out',
    description: 'Ends the session of this device and deletes the cookie.',
    responses: { 204: { description: 'Signed out' } },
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
    summary: 'Sign-in status',
    description:
      'Reachable without sign-in. With `Authorization: Bearer …` the person the API token belongs to. Also the ' +
      'language chosen in the account (`null` = default) and the default language of the instance.',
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
    summary: 'Change own settings',
    description:
      'Language of the account (`null` = the default of the instance). Applies on all devices, push messages ' +
      'included. Needs the signed-in session (no API token).',
    request: { body: jsonBody(AccountPatchSchema) },
    responses: {
      200: jsonContent(AuthStatusSchema, 'New status'),
      400: errorResponses[400],
      403: { description: 'Called with an API token (`forbidden`)', content: errorContent },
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
    summary: 'Change own PIN',
    description:
      `Needs the signed-in session (no API token) and the current PIN. Admins need at least ${ADMIN_PIN_MIN} ` +
      'characters. All sessions of the person are ended; this device gets a new cookie in the response. The ' +
      'current PIN counts like a sign-in: ' +
      LOCKOUT_DESCRIPTION,
    request: { body: jsonBody(PinChangeSchema) },
    responses: {
      204: { description: 'PIN changed, new cookie set' },
      400: {
        description: 'Invalid input or wrong current PIN (`validation_error`, `details` names the field)',
        content: errorContent,
      },
      403: { description: 'Called with an API token (`forbidden`)', content: errorContent },
      429: {
        description: 'Too many failed attempts (`rate_limited`), with `Retry-After`',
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
    // New session instead of the old one: a cookie read beforehand is no longer valid afterwards.
    setSessionCookie(c, await changeOwnPin(db, user, new_pin));
    return c.body(null, 204);
  },
);

export default app;
