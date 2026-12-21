// The permissions overhaul (migration 0015): requests per printer (403 without), the place in the queue only with
// `queue.position`, and the defaults every existing friend got from the migration.
import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { PERMISSIONS, type Permission } from '../../src/shared/permissions';
import type { ErrorResponse, Job, JobList, User } from '../../src/shared/schemas';
import { call, json, loginAs } from './helpers';

const DEFAULTS = ['jobs.3d', 'jobs.paper', 'queue.position', 'camera.own'];

const newJob = (printer: '3d' | 'paper') => ({
  printer,
  title: 'Bracket',
  description: 'For the shelf.',
  links: [],
  quantity: 1,
});

async function grant(id: number, permissions: Permission[]): Promise<void> {
  const res = await call(`/api/admin/users/${id}`, {
    method: 'PATCH',
    cookie: await loginAs('admin'),
    body: { permissions },
  });
  expect(res.status).toBe(200);
}

const stored = async (): Promise<Record<number, string[]>> => {
  const { results } = await env.DB.prepare(
    'SELECT user_id, permission FROM user_permissions ORDER BY user_id, permission',
  ).all<{ user_id: number; permission: string }>();
  const byUser: Record<number, string[]> = {};
  for (const row of results) (byUser[row.user_id] ??= []).push(row.permission);
  return byUser;
};

describe('migration 0015_permissions_overhaul', () => {
  it('gives every non-admin the four defaults and keeps what was granted; admins get no rows', async () => {
    // The data as it stood before: migrations up to 0014, the seed's users and the permissions of that time.
    await reset();
    await applyD1Migrations(
      env.DB,
      env.TEST_MIGRATIONS.filter((m) => m.name < '0015'),
    );
    await env.DB.batch(
      env.TEST_SEED.flatMap((m) => m.queries)
        .filter((sql) => !sql.includes('INSERT INTO user_permissions'))
        .map((sql) => env.DB.prepare(sql)),
    );
    await env.DB.prepare(
      "INSERT INTO user_permissions (user_id, permission) VALUES (2, 'api_tokens'), (3, 'inventory.filament'), (3, 'inventory.tool')",
    ).run();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

    const sorted = (list: string[]) => [...list].sort();
    expect(await stored()).toEqual({
      2: sorted([...DEFAULTS, 'api_tokens']),
      3: sorted([...DEFAULTS, 'inventory.filament', 'inventory.tool']),
      // Deactivated, but a friend all the same.
      4: sorted(DEFAULTS),
    });
    // The table takes every code of the app now.
    const insert = env.DB.prepare('INSERT INTO user_permissions (user_id, permission) VALUES (4, ?)');
    await env.DB.batch(
      PERMISSIONS.filter((p) => !DEFAULTS.includes(p)).map((permission) => insert.bind(permission)),
    );
    await expect(
      env.DB.prepare(
        "INSERT INTO user_permissions (user_id, permission) VALUES (4, 'printer.control')",
      ).run(),
    ).rejects.toThrow(/CHECK/);
  });
});

describe('requests per printer', () => {
  it('without jobs.3d no 3D request (403 with a message in the language of the request); paper still works', async () => {
    await grant(2, ['jobs.paper']);
    const max = await loginAs('max');
    let res = await call('/api/jobs', { method: 'POST', cookie: max, body: newJob('3d') });
    expect(res.status).toBe(403);
    const { error } = await json<ErrorResponse>(res);
    expect(error.code).toBe('forbidden');
    expect(error.message).toContain('3D print');
    res = await call('/api/jobs', {
      method: 'POST',
      cookie: max,
      body: newJob('3d'),
      headers: { 'Accept-Language': 'de' },
    });
    expect((await json<ErrorResponse>(res)).error.message).toContain('Dein Konto darf');
    res = await call('/api/jobs', { method: 'POST', cookie: max, body: newJob('paper') });
    expect(res.status).toBe(201);
  });

  it('without jobs.paper no paper request, also not with an API token', async () => {
    await grant(2, ['jobs.3d', 'api_tokens']);
    const max = await loginAs('max');
    const created = await call('/api/tokens', { method: 'POST', cookie: max, body: { name: 'Script' } });
    const { token } = await json<{ token: string }>(created);
    const res = await call('/api/jobs', { method: 'POST', token, origin: null, body: newJob('paper') });
    expect(res.status).toBe(403);
    expect(
      (await call('/api/jobs', { method: 'POST', token, origin: null, body: newJob('3d') })).status,
    ).toBe(201);
  });

  it('moving a waiting request to a printer one may not request is refused; other changes still work', async () => {
    // Job #3 of Max waits for the 3D printer.
    await grant(2, ['jobs.3d']);
    const max = await loginAs('max');
    let res = await call('/api/jobs/3', { method: 'PATCH', cookie: max, body: { printer: 'paper' } });
    expect(res.status).toBe(403);
    expect((await json<ErrorResponse>(res)).error.code).toBe('forbidden');
    res = await call('/api/jobs/3', { method: 'PATCH', cookie: max, body: { title: 'Cable clips' } });
    expect(res.status).toBe(200);
    // Without jobs.3d any more, the request keeps its printer and stays editable.
    await grant(2, []);
    res = await call('/api/jobs/3', { method: 'PATCH', cookie: max, body: { printer: '3d', quantity: 4 } });
    expect(res.status).toBe(200);
  });

  it('admins request on every printer without a stored permission', async () => {
    const admin = await loginAs('admin');
    for (const printer of ['3d', 'paper'] as const)
      expect((await call('/api/jobs', { method: 'POST', cookie: admin, body: newJob(printer) })).status).toBe(
        201,
      );
    // … and may move anybody's waiting request.
    expect(
      (await call('/api/jobs/2', { method: 'PATCH', cookie: admin, body: { printer: 'paper' } })).status,
    ).toBe(200);
  });
});

describe('place in the queue', () => {
  // The 3D queue of the seed: #2 (Lea, place 1), #3 (Max, place 2), #4 (Admin, place 3).
  const place = (list: JobList, id: number) => list.jobs.find((j) => j.id === id)?.queue_position;

  it('with queue.position: the place in the admin queue order (requests ahead = place − 1)', async () => {
    const max = await loginAs('max');
    expect(place(await json<JobList>(await call('/api/jobs', { cookie: max })), 3)).toBe(2);
    expect((await json<Job>(await call('/api/jobs/3', { cookie: max }))).queue_position).toBe(2);
    // The admin moves #3 to the front: the place follows the admin queue.
    await call('/api/admin/jobs/3/move', {
      method: 'POST',
      cookie: await loginAs('admin'),
      body: { direction: 'up' },
    });
    expect((await json<Job>(await call('/api/jobs/3', { cookie: max }))).queue_position).toBe(1);
  });

  it('without queue.position: no place on the list, the detail, a change or a new request', async () => {
    await grant(2, ['jobs.3d', 'jobs.paper']);
    const max = await loginAs('max');
    expect(place(await json<JobList>(await call('/api/jobs', { cookie: max })), 3)).toBeNull();
    expect((await json<Job>(await call('/api/jobs/3', { cookie: max }))).queue_position).toBeNull();
    const changed = await call('/api/jobs/3', { method: 'PATCH', cookie: max, body: { quantity: 3 } });
    expect((await json<Job>(changed)).queue_position).toBeNull();
    const created = await json<Job>(
      await call('/api/jobs', { method: 'POST', cookie: max, body: newJob('3d') }),
    );
    expect(created.status).toBe('queued');
    expect(created.queue_position).toBeNull();
    // The admins see it all the same.
    const all = await json<JobList>(await call('/api/admin/jobs', { cookie: await loginAs('admin') }));
    expect(place(all, 3)).toBe(2);
  });
});

describe('user defaults', () => {
  it('a new person from the app gets the defaults unless the admin names others', async () => {
    const res = await call('/api/admin/users', {
      method: 'POST',
      cookie: await loginAs('admin'),
      body: { name: 'Jana', pin: '135790' },
    });
    expect((await json<User>(res)).permissions).toEqual(DEFAULTS);
  });
});
