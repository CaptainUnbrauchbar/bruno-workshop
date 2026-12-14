// Personal API tokens: create, use (Bearer, without CSRF), revoke.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { ApiToken, ApiTokenCreated, AuthStatus, JobList } from '../../src/shared/schemas';
import { call, json, loginAs } from './helpers';

async function createToken(cookie: string, name = 'Skript'): Promise<ApiTokenCreated> {
  const res = await call('/api/tokens', { method: 'POST', cookie, body: { name } });
  expect(res.status).toBe(201);
  return json<ApiTokenCreated>(res);
}

describe('API tokens', () => {
  it('create: the token is visible once only, stored only as a hash', async () => {
    const cookie = await loginAs('max');
    const created = await createToken(cookie, 'Claude');
    expect(created.token).toMatch(/^pq_[A-Za-z0-9_-]{43}$/);
    expect(created.prefix).toBe(created.token.slice(0, 8));
    expect(created).toMatchObject({ name: 'Claude', last_used_at: null });

    const { tokens } = await json<{ tokens: ApiToken[] }>(await call('/api/tokens', { cookie }));
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).not.toHaveProperty('token');

    const row = await env.DB.prepare('SELECT token_hash FROM api_tokens').first<{ token_hash: string }>();
    expect(row?.token_hash).not.toContain(created.token.slice(3));
  });

  it('Bearer: acts as the person, without a cookie and without an Origin', async () => {
    const token = (await createToken(await loginAs('max'))).token;
    const list = await call('/api/jobs', { token, origin: null });
    expect(list.status).toBe(200);
    expect((await json<JobList>(list)).jobs.every((j) => j.user_id === 2)).toBe(true);

    const created = await call('/api/jobs', {
      method: 'POST',
      token,
      origin: null,
      body: { printer: 'paper', title: 'Per Skript', description: 'Test' },
    });
    expect(created.status).toBe(201);

    const me = await json<AuthStatus>(await call('/api/auth/me', { token }));
    expect(me).toMatchObject({ authenticated: true, user: { id: 2, name: 'Max', role: 'user' } });

    const { tokens } = await json<{ tokens: ApiToken[] }>(
      await call('/api/tokens', { cookie: await loginAs('max') }),
    );
    expect(tokens[0]?.last_used_at).toBeTruthy();
  });

  it('rights of the person: no admin area for a user token, but for an admin token', async () => {
    const userToken = (await createToken(await loginAs('max'))).token;
    expect((await call('/api/admin/jobs', { token: userToken })).status).toBe(403);
    const adminToken = (await createToken(await loginAs('admin'))).token;
    expect((await call('/api/admin/jobs', { token: adminToken })).status).toBe(200);
  });

  it('managing tokens and changing the PIN with a session only', async () => {
    const token = (await createToken(await loginAs('max'))).token;
    expect((await call('/api/tokens', { token })).status).toBe(403);
    expect((await call('/api/tokens', { method: 'POST', token, body: { name: 'Mehr' } })).status).toBe(403);
    expect(
      (await call('/api/auth/pin', { method: 'POST', token, body: { current_pin: '1111', new_pin: '9999' } }))
        .status,
    ).toBe(403);
  });

  it('invalid, revoked or person deactivated → 401', async () => {
    const cookie = await loginAs('max');
    const created = await createToken(cookie);
    expect((await call('/api/jobs', { token: 'pq_' + 'x'.repeat(43) })).status).toBe(401);
    expect((await call('/api/jobs', { headers: { Authorization: 'Basic abc' } })).status).toBe(401);
    // A wrong token counts, even when a valid cookie comes with it
    expect((await call('/api/jobs', { cookie, token: 'kaputt' })).status).toBe(401);

    expect((await call(`/api/tokens/${created.id}`, { method: 'DELETE', cookie })).status).toBe(204);
    expect((await call('/api/jobs', { token: created.token })).status).toBe(401);
    expect((await call(`/api/tokens/${created.id}`, { method: 'DELETE', cookie })).status).toBe(404);

    const second = await createToken(cookie);
    const admin = await loginAs('admin');
    await call('/api/admin/users/2', { method: 'PATCH', cookie: admin, body: { active: false } });
    expect((await call('/api/jobs', { token: second.token })).status).toBe(401);
  });

  it('tokens of others cannot be deleted, at most 10 per person', async () => {
    const created = await createToken(await loginAs('max'));
    const lea = await loginAs('lea');
    expect((await call(`/api/tokens/${created.id}`, { method: 'DELETE', cookie: lea })).status).toBe(404);
    for (let i = 0; i < 10; i++) await createToken(lea, `T${i}`);
    expect(
      (await call('/api/tokens', { method: 'POST', cookie: lea, body: { name: 'zu viel' } })).status,
    ).toBe(400);
    expect((await call('/api/tokens', { method: 'POST', cookie: lea, body: { name: ' ' } })).status).toBe(
      400,
    );
  });
});
