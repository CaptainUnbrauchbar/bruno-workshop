// Nutzerverwaltung durch den Admin.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { ErrorResponse, User, UserList } from '../../src/shared/schemas';
import { SAMPLE, call, json, loginAs, loginRequest, sessionCookie, upload } from './helpers';

const patchUser = (cookie: string, id: number, body: unknown) =>
  call(`/api/admin/users/${id}`, { method: 'PATCH', cookie, body });

describe('GET /api/admin/users', () => {
  it('alle Nutzer mit Auftragszahlen, aktive zuerst', async () => {
    const res = await call('/api/admin/users', { cookie: await loginAs('admin') });
    const { users } = await json<UserList>(res);
    expect(users.map((u) => u.name)).toEqual(['Admin', 'Lea', 'Max', 'Tom']);
    const max = users.find((u) => u.name === 'Max');
    expect(max).toMatchObject({ role: 'user', active: true, job_count: 4, open_job_count: 3 });
    expect(JSON.stringify(users)).not.toContain('pbkdf2');
  });
});

describe('POST /api/admin/users', () => {
  it('legt einen Nutzer an, der sich danach anmelden kann', async () => {
    const res = await call('/api/admin/users', {
      method: 'POST',
      cookie: await loginAs('admin'),
      body: { name: '  Jana ', pin: '135790' },
    });
    expect(res.status).toBe(201);
    expect(await json<User>(res)).toMatchObject({ name: 'Jana', role: 'user', active: true, job_count: 0 });
    expect((await loginRequest('jana', '135790')).status).toBe(200);
    const row = await env.DB.prepare("SELECT pin_hash FROM users WHERE name = 'Jana'").first<{
      pin_hash: string;
    }>();
    expect(row?.pin_hash).toMatch(/^pbkdf2-sha256\$10000\$/);
  });

  it('Name eindeutig (ohne Groß-/Kleinschreibung), PIN mindestens 4 Zeichen', async () => {
    const cookie = await loginAs('admin');
    const duplicate = await call('/api/admin/users', {
      method: 'POST',
      cookie,
      body: { name: 'mAX', pin: '1234' },
    });
    expect(duplicate.status).toBe(409);
    expect((await json<ErrorResponse>(duplicate)).error.code).toBe('conflict');
    const short = await call('/api/admin/users', {
      method: 'POST',
      cookie,
      body: { name: 'Neu', pin: '12' },
    });
    expect(short.status).toBe(400);
    const spaces = await call('/api/admin/users', {
      method: 'POST',
      cookie,
      body: { name: 'Neu', pin: '12 34' },
    });
    expect(spaces.status).toBe(400);
  });
});

describe('PATCH /api/admin/users/:id', () => {
  it('umbenennen; vergebener Name → 409', async () => {
    const cookie = await loginAs('admin');
    expect(await json<User>(await patchUser(cookie, 2, { name: 'Maximilian' }))).toMatchObject({
      name: 'Maximilian',
    });
    expect((await patchUser(cookie, 2, { name: 'lea' })).status).toBe(409);
    // Nur andere Schreibweise des eigenen Namens ist erlaubt.
    expect((await patchUser(cookie, 3, { name: 'LEA' })).status).toBe(200);
  });

  it('neue PIN meldet alle Geräte der Person ab', async () => {
    const admin = await loginAs('admin');
    const max = await loginAs('max');
    expect((await patchUser(admin, 2, { pin: '777777' })).status).toBe(200);
    expect((await call('/api/jobs', { cookie: max })).status).toBe(401);
    expect((await loginRequest('Max', '1111')).status).toBe(401);
    expect((await loginRequest('Max', '777777')).status).toBe(200);
  });

  it('eigene PIN über die Nutzerverwaltung: dieses Gerät bleibt angemeldet', async () => {
    const admin = await loginAs('admin');
    const otherDevice = await loginAs('admin');
    expect((await patchUser(admin, 1, { pin: '999999' })).status).toBe(200);
    expect((await call('/api/jobs', { cookie: admin })).status).toBe(200);
    expect((await call('/api/jobs', { cookie: otherDevice })).status).toBe(401);
  });

  it('deaktivieren sperrt den Zugang, aktivieren gibt ihn frei', async () => {
    const admin = await loginAs('admin');
    const lea = await loginAs('lea');
    expect(await json<User>(await patchUser(admin, 3, { active: false }))).toMatchObject({ active: false });
    expect((await call('/api/jobs', { cookie: lea })).status).toBe(401);
    expect((await loginRequest('Lea', '2222')).status).toBe(403);

    await patchUser(admin, 4, { active: true });
    expect((await loginRequest('Tom', '3333')).status).toBe(200);
  });

  it('Rollenwechsel: neuer Admin sieht den Admin-Bereich nach erneutem Login', async () => {
    const admin = await loginAs('admin');
    const before = await loginAs('lea');
    expect(await json<User>(await patchUser(admin, 3, { role: 'admin' }))).toMatchObject({ role: 'admin' });
    expect((await call('/api/jobs', { cookie: before })).status).toBe(401);
    const after = sessionCookie(await loginRequest('Lea', '2222'));
    expect((await call('/api/admin/users', { cookie: after })).status).toBe(200);
  });

  it('niemand entzieht sich selbst die Rechte oder deaktiviert sich', async () => {
    const admin = await loginAs('admin');
    expect((await patchUser(admin, 1, { role: 'user' })).status).toBe(403);
    expect((await patchUser(admin, 1, { active: false })).status).toBe(403);
    expect((await call('/api/admin/users/1', { method: 'DELETE', cookie: admin })).status).toBe(403);
  });

  it('unbekannter Nutzer → 404', async () => {
    expect((await patchUser(await loginAs('admin'), 99, { name: 'X' })).status).toBe(404);
  });
});

describe('DELETE /api/admin/users/:id', () => {
  it('löscht die Person mit Aufträgen, Sessions und Dateien', async () => {
    const lea = await loginAs('lea');
    const uploaded = await upload(2, lea, 'model', 'clip.stl', SAMPLE.stl);
    expect(uploaded.status).toBe(201);
    const key = await env.DB.prepare('SELECT r2_key FROM job_files').first<{ r2_key: string }>();
    expect(await env.FILES.head(key?.r2_key ?? '')).not.toBeNull();

    const res = await call('/api/admin/users/3', { method: 'DELETE', cookie: await loginAs('admin') });
    expect(res.status).toBe(204);
    expect(await env.FILES.head(key?.r2_key ?? '')).toBeNull();
    const counts = await env.DB.prepare(
      `SELECT (SELECT count(*) FROM jobs WHERE user_id = 3) AS jobs,
              (SELECT count(*) FROM job_files) AS files,
              (SELECT count(*) FROM sessions WHERE user_id = 3) AS sessions,
              (SELECT count(*) FROM users WHERE id = 3) AS users`,
    ).first();
    expect(counts).toEqual({ jobs: 0, files: 0, sessions: 0, users: 0 });
    expect((await call('/api/jobs', { cookie: lea })).status).toBe(401);
  });
});
