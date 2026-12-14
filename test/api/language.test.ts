// Language: error texts by Accept-Language, a language of its own per account (PATCH /api/auth/me).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { ApiTokenCreated, AuthStatus, ErrorResponse } from '../../src/shared/schemas';
import { call, json, loginAs, loginRequest } from './helpers';

const setLanguage = (cookie: string, language: unknown, init: { token?: string } = {}) =>
  call('/api/auth/me', {
    method: 'PATCH',
    cookie: init.token ? undefined : cookie,
    ...init,
    body: { language },
  });

describe('error texts', () => {
  it('follow Accept-Language, otherwise the default language of the instance', async () => {
    const message = async (acceptLanguage?: string) => {
      const res = await call('/api/auth/login', {
        method: 'POST',
        body: { name: 'Max', pin: '9999' },
        headers: {
          'CF-Connecting-IP': '203.0.113.9',
          ...(acceptLanguage ? { 'Accept-Language': acceptLanguage } : {}),
        },
      });
      return (await json<ErrorResponse>(res)).error;
    };
    expect((await message('de-DE,de;q=0.9,en;q=0.8')).message).toBe('Name oder PIN falsch. Noch 4 Versuche.');
    expect((await message('fr-FR, en;q=0.5')).message).toBe('Wrong name or PIN. 3 attempts left.');
    const fallback = await message();
    expect(fallback.message).toBe('Wrong name or PIN. 2 attempts left.');
    expect(fallback.code).toBe('unauthorized');
  });

  it('validation errors of the schemas come translated, in details too', async () => {
    const cookie = await loginAs('max');
    const res = await call('/api/jobs', {
      method: 'POST',
      cookie,
      headers: { 'Accept-Language': 'de' },
      body: { printer: '3d', title: '  ', description: 'x' },
    });
    expect(res.status).toBe(400);
    const error = (await json<ErrorResponse>(res)).error;
    expect(error.code).toBe('validation_error');
    const title = error.details?.find((d) => d.path === 'title');
    expect(title?.message).toMatch(/Titel/);

    const en = await call('/api/jobs', {
      method: 'POST',
      cookie,
      body: { printer: '3d', title: '  ', description: 'x' },
    });
    const enTitle = (await json<ErrorResponse>(en)).error.details?.find((d) => d.path === 'title');
    expect(enTitle?.message).toMatch(/[Tt]itle/);
  });
});

describe('PATCH /api/auth/me', () => {
  it('stores the own language, null = default of the instance', async () => {
    const cookie = await loginAs('lea');
    const res = await setLanguage(cookie, 'de');
    expect(res.status).toBe(200);
    expect(await json<AuthStatus>(res)).toMatchObject({
      authenticated: true,
      user: { id: 3, name: 'Lea' },
      language: 'de',
      default_language: 'en',
    });
    expect((await json<AuthStatus>(await call('/api/auth/me', { cookie }))).language).toBe('de');
    // The sign-in returns the stored language too, so that a new device takes it over at once.
    expect((await json<AuthStatus>(await loginRequest('Lea', '2222'))).language).toBe('de');

    expect((await json<AuthStatus>(await setLanguage(cookie, null))).language).toBeNull();
    const row = await env.DB.prepare('SELECT language FROM users WHERE id = 3').first<{
      language: string | null;
    }>();
    expect(row?.language).toBeNull();
  });

  it('known languages only, with a session only, not with an API token', async () => {
    const cookie = await loginAs('max');
    expect((await setLanguage(cookie, 'fr')).status).toBe(400);
    expect((await call('/api/auth/me', { method: 'PATCH', body: { language: 'de' } })).status).toBe(401);

    const token = await json<ApiTokenCreated>(
      await call('/api/tokens', { method: 'POST', cookie, body: { name: 'Skript' } }),
    );
    const res = await call('/api/auth/me', { method: 'PATCH', token: token.token, body: { language: 'de' } });
    expect(res.status).toBe(403);
  });
});
