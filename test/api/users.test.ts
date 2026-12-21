// User management by the admin.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { ErrorResponse, User, UserList } from '../../src/shared/schemas';
import { SAMPLE, call, json, loginAs, loginRequest, sessionCookie, upload } from './helpers';

const patchUser = (cookie: string, id: number, body: unknown) =>
  call(`/api/admin/users/${id}`, { method: 'PATCH', cookie, body });

describe('GET /api/admin/users', () => {
  it('all users with job counts, active ones first', async () => {
    const res = await call('/api/admin/users', { cookie: await loginAs('admin') });
    const { users } = await json<UserList>(res);
    expect(users.map((u) => u.name)).toEqual(['Admin', 'Lea', 'Max', 'Tom']);
    const max = users.find((u) => u.name === 'Max');
    expect(max).toMatchObject({ role: 'user', active: true, job_count: 4, open_job_count: 3 });
    expect(JSON.stringify(users)).not.toContain('pbkdf2');
  });
});

describe('POST /api/admin/users', () => {
  it('creates a user who can sign in afterwards', async () => {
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

  it('name unique (regardless of case), PIN at least 4 characters', async () => {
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
  it('rename; a name already taken → 409', async () => {
    const cookie = await loginAs('admin');
    expect(await json<User>(await patchUser(cookie, 2, { name: 'Maximilian' }))).toMatchObject({
      name: 'Maximilian',
    });
    expect((await patchUser(cookie, 2, { name: 'lea' })).status).toBe(409);
    // Only a different spelling of the own name is allowed.
    expect((await patchUser(cookie, 3, { name: 'LEA' })).status).toBe(200);
  });

  it('a new PIN signs out all devices of the person', async () => {
    const admin = await loginAs('admin');
    const max = await loginAs('max');
    expect((await patchUser(admin, 2, { pin: '777777' })).status).toBe(200);
    expect((await call('/api/jobs', { cookie: max })).status).toBe(401);
    expect((await loginRequest('Max', '1111')).status).toBe(401);
    expect((await loginRequest('Max', '777777')).status).toBe(200);
  });

  it('own PIN through the user management: this device stays signed in', async () => {
    const admin = await loginAs('admin');
    const otherDevice = await loginAs('admin');
    expect((await patchUser(admin, 1, { pin: '99999999' })).status).toBe(200);
    expect((await call('/api/jobs', { cookie: admin })).status).toBe(200);
    expect((await call('/api/jobs', { cookie: otherDevice })).status).toBe(401);
  });

  it('deactivating blocks access, activating allows it again', async () => {
    const admin = await loginAs('admin');
    const lea = await loginAs('lea');
    expect(await json<User>(await patchUser(admin, 3, { active: false }))).toMatchObject({ active: false });
    expect((await call('/api/jobs', { cookie: lea })).status).toBe(401);
    expect((await loginRequest('Lea', '2222')).status).toBe(403);

    await patchUser(admin, 4, { active: true });
    expect((await loginRequest('Tom', '3333')).status).toBe(200);
  });

  it('change of role: a new admin sees the admin area after signing in again', async () => {
    const admin = await loginAs('admin');
    const before = await loginAs('lea');
    expect(await json<User>(await patchUser(admin, 3, { role: 'admin', pin: 'lea-admin-22' }))).toMatchObject(
      { role: 'admin' },
    );
    expect((await call('/api/jobs', { cookie: before })).status).toBe(401);
    const after = sessionCookie(await loginRequest('Lea', 'lea-admin-22'));
    expect((await call('/api/admin/users', { cookie: after })).status).toBe(200);
  });

  it('nobody takes away their own rights or deactivates themselves', async () => {
    const admin = await loginAs('admin');
    expect((await patchUser(admin, 1, { role: 'user' })).status).toBe(403);
    expect((await patchUser(admin, 1, { active: false })).status).toBe(403);
    expect((await call('/api/admin/users/1', { method: 'DELETE', cookie: admin })).status).toBe(403);
  });

  it('unknown user → 404', async () => {
    expect((await patchUser(await loginAs('admin'), 99, { name: 'X' })).status).toBe(404);
  });
});

describe('admin secret: at least 8 characters wherever an admin PIN is set', () => {
  const create = (cookie: string, body: unknown) =>
    call('/api/admin/users', { method: 'POST', cookie, body });
  const changeOwnPin = (cookie: string, current_pin: string, new_pin: string) =>
    call('/api/auth/pin', { method: 'POST', cookie, body: { current_pin, new_pin } });

  async function expectTooShort(res: Response, path: string) {
    expect(res.status).toBe(400);
    const { error } = await json<ErrorResponse>(res);
    expect(error.code).toBe('validation_error');
    expect(error.details).toEqual([{ path, message: error.message }]);
    expect(error.message).toContain('at least 8 characters');
  }

  it('creating an admin', async () => {
    const admin = await loginAs('admin');
    await expectTooShort(await create(admin, { name: 'Chef', pin: '1234567', role: 'admin' }), 'pin');
    expect((await create(admin, { name: 'Chef', pin: '12345678', role: 'admin' })).status).toBe(201);
    expect((await loginRequest('Chef', '12345678')).status).toBe(200);
    // Friends keep the short PIN.
    expect((await create(admin, { name: 'Freund', pin: '1234' })).status).toBe(201);
  });

  it('promoting a user needs a new PIN in the same call', async () => {
    const admin = await loginAs('admin');
    const lea = await loginAs('lea');
    // The length of the existing PIN is unknown, so a promotion without a new one is refused.
    const without = await patchUser(admin, 3, { role: 'admin' });
    expect(without.status).toBe(400);
    const { error } = await json<ErrorResponse>(without);
    expect(error.details?.[0]?.path).toBe('pin');
    expect(error.message).toContain('Set a new one together with the admin role');
    await expectTooShort(await patchUser(admin, 3, { role: 'admin', pin: '222222' }), 'pin');
    // Nothing happened so far: Lea is still a user and still signed in.
    expect((await call('/api/admin/users', { cookie: lea })).status).toBe(403);

    expect((await patchUser(admin, 3, { role: 'admin', pin: 'correct-horse' })).status).toBe(200);
    expect((await loginRequest('Lea', '2222')).status).toBe(401);
    const promoted = sessionCookie(await loginRequest('Lea', 'correct-horse'));
    expect((await call('/api/admin/inventory/items', { cookie: promoted })).status).toBe(200);
  });

  it('a new PIN for an admin, and back to a short one only together with the user role', async () => {
    const admin = await loginAs('admin');
    await create(admin, { name: 'Chef', pin: '12345678', role: 'admin' });
    const { users } = await json<UserList>(await call('/api/admin/users', { cookie: admin }));
    const chef = users.find((u) => u.name === 'Chef')?.id ?? 0;

    await expectTooShort(await patchUser(admin, chef, { pin: '1234567' }), 'pin');
    await expectTooShort(await patchUser(admin, 1, { pin: '999999' }), 'pin');
    expect((await patchUser(admin, chef, { pin: '87654321' })).status).toBe(200);
    // Other changes to an admin do not ask for a PIN.
    expect((await patchUser(admin, chef, { name: 'Chefin' })).status).toBe(200);
    expect((await patchUser(admin, chef, { role: 'user', pin: '4321' })).status).toBe(200);
    expect((await loginRequest('Chefin', '4321')).status).toBe(200);
    // Friends: the old minimum.
    expect((await patchUser(admin, 2, { pin: '5555' })).status).toBe(200);
  });

  it('an admin changing the own PIN; an admin with a shorter PIN from before still signs in', async () => {
    // The seed admin has four digits, set before the rule existed.
    const signIn = await loginRequest('Admin', '1234');
    expect(signIn.status).toBe(200);
    const admin = sessionCookie(signIn);
    expect((await call('/api/admin/inventory/items', { cookie: admin })).status).toBe(200);

    await expectTooShort(await changeOwnPin(admin, '1234', '654321'), 'new_pin');
    expect((await loginRequest('Admin', '1234')).status).toBe(200);
    const changed = await changeOwnPin(admin, '1234', 'much-longer-secret');
    expect(changed.status).toBe(204);
    expect((await loginRequest('Admin', '1234')).status).toBe(401);
    expect((await loginRequest('Admin', 'much-longer-secret')).status).toBe(200);

    // A friend changes to a short PIN as before.
    expect((await changeOwnPin(await loginAs('max'), '1111', '4242')).status).toBe(204);
  });

  it('answers in German too', async () => {
    const res = await call('/api/admin/users', {
      method: 'POST',
      cookie: await loginAs('admin'),
      body: { name: 'Chef', pin: '1234', role: 'admin' },
      headers: { 'Accept-Language': 'de' },
    });
    expect((await json<ErrorResponse>(res)).error.message).toContain('mindestens 8 Zeichen');
  });
});

describe('DELETE /api/admin/users/:id', () => {
  it('deletes the person with jobs, sessions and files', async () => {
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
              (SELECT count(*) FROM user_permissions WHERE user_id = 3) AS permissions,
              (SELECT count(*) FROM users WHERE id = 3) AS users`,
    ).first();
    expect(counts).toEqual({ jobs: 0, files: 0, sessions: 0, permissions: 0, users: 0 });
    expect((await call('/api/jobs', { cookie: lea })).status).toBe(401);
  });
});

describe('permissions', () => {
  it('the list carries them; the seed gives everybody the defaults, Max API tokens and Lea filament', async () => {
    const { users } = await json<UserList>(
      await call('/api/admin/users', { cookie: await loginAs('admin') }),
    );
    const byName = Object.fromEntries(users.map((u) => [u.name, u.permissions]));
    const defaults = ['jobs.3d', 'jobs.paper', 'queue.position', 'camera.own'];
    expect(byName).toEqual({
      Admin: [],
      Lea: [...defaults, 'inventory.filament'],
      Max: [...defaults, 'api_tokens'],
      Tom: defaults,
    });
  });

  it('set when creating, unique and in a fixed order', async () => {
    const res = await call('/api/admin/users', {
      method: 'POST',
      cookie: await loginAs('admin'),
      body: { name: 'Jana', pin: '135790', permissions: ['api_tokens', 'inventory.part', 'api_tokens'] },
    });
    expect(res.status).toBe(201);
    expect((await json<User>(res)).permissions).toEqual(['inventory.part', 'api_tokens']);
  });

  it('without the field a new person gets the defaults; an empty list grants nothing', async () => {
    const admin = await loginAs('admin');
    let res = await call('/api/admin/users', {
      method: 'POST',
      cookie: admin,
      body: { name: 'Jana', pin: '135790' },
    });
    expect((await json<User>(res)).permissions).toEqual([
      'jobs.3d',
      'jobs.paper',
      'queue.position',
      'camera.own',
    ]);
    res = await call('/api/admin/users', {
      method: 'POST',
      cookie: admin,
      body: { name: 'Ole', pin: '135790', permissions: [] },
    });
    expect((await json<User>(res)).permissions).toEqual([]);
  });

  it('a new admin stores none: admins have all of them anyway', async () => {
    const res = await call('/api/admin/users', {
      method: 'POST',
      cookie: await loginAs('admin'),
      body: { name: 'Boss', pin: '13579024', role: 'admin', permissions: ['api_tokens'] },
    });
    expect(res.status).toBe(201);
    expect((await json<User>(res)).permissions).toEqual([]);
  });

  it('PATCH replaces them as a whole; without the field they stay', async () => {
    const admin = await loginAs('admin');
    let res = await patchUser(admin, 3, { permissions: ['inventory.part', 'inventory.filament'] });
    expect((await json<User>(res)).permissions).toEqual(['inventory.part', 'inventory.filament']);
    res = await patchUser(admin, 3, { name: 'Lea B.' });
    expect((await json<User>(res)).permissions).toEqual(['inventory.part', 'inventory.filament']);
    res = await patchUser(admin, 3, { permissions: [] });
    expect((await json<User>(res)).permissions).toEqual([]);
  });

  it('a changed permission applies to the running session at once, without signing in again', async () => {
    const lea = await loginAs('lea');
    await patchUser(await loginAs('admin'), 3, { permissions: ['inventory.part'] });
    const me = await json<{ user: User }>(await call('/api/auth/me', { cookie: lea }));
    expect(me.user.permissions).toEqual(['inventory.part']);
  });

  it('unknown permissions are refused (400)', async () => {
    const admin = await loginAs('admin');
    const res = await patchUser(admin, 3, { permissions: ['inventory.everything'] });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.code).toBe('validation_error');
    const created = await call('/api/admin/users', {
      method: 'POST',
      cookie: admin,
      body: { name: 'Jana', pin: '135790', permissions: 'api_tokens' },
    });
    expect(created.status).toBe(400);
  });

  it('only admins grant them', async () => {
    const res = await patchUser(await loginAs('max'), 2, { permissions: ['inventory.part'] });
    expect(res.status).toBe(403);
  });
});
