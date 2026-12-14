// History: messages, read state, deleting.
import { describe, expect, it } from 'vitest';
import type { Job, JobEvent, JobList } from '../../src/shared/schemas';
import { call, json, loginAs } from './helpers';

const events = async (cookie: string, id: number) =>
  (await json<{ events: JobEvent[] }>(await call(`/api/jobs/${id}/events`, { cookie }))).events;

const comment = (cookie: string, id: number, body: string) =>
  call(`/api/jobs/${id}/comments`, { method: 'POST', cookie, body: { body } });

describe('history', () => {
  it('seed: unread messages per person', async () => {
    const { jobs } = await json<JobList>(await call('/api/jobs', { cookie: await loginAs('max') }));
    const byId = new Map(jobs.map((j) => [j.id, j]));
    expect(byId.get(6)).toMatchObject({ comment_count: 1, unread_count: 1 });
    expect(byId.get(8)).toMatchObject({ comment_count: 1, unread_count: 0 });
    expect(byId.get(1)).toMatchObject({ comment_count: 0, unread_count: 0 });
    expect(byId.get(6)?.last_activity_at).toBe('2026-12-09T19:00:00Z');
  });

  it('the owner writes, the admin sees it as unread and marks it as read', async () => {
    const max = await loginAs('max');
    const res = await comment(max, 3, '  Geht auch in Grau?  ');
    expect(res.status).toBe(201);
    const created = await json<JobEvent>(res);
    expect(created).toMatchObject({
      job_id: 3,
      user_id: 2,
      user_name: 'Max',
      kind: 'comment',
      body: 'Geht auch in Grau?',
    });

    expect((await json<Job>(await call('/api/jobs/3', { cookie: max }))).unread_count).toBe(0);

    const admin = await loginAs('admin');
    const before = await json<Job>(await call('/api/jobs/3', { cookie: admin }));
    expect(before).toMatchObject({ comment_count: 1, unread_count: 1 });
    expect(before.last_activity_at >= created.created_at).toBe(true);

    const read = await call('/api/jobs/3/read', {
      method: 'POST',
      cookie: admin,
      body: { last_event_id: created.id },
    });
    expect(read.status).toBe(204);
    expect((await json<Job>(await call('/api/jobs/3', { cookie: admin }))).unread_count).toBe(0);

    // The admin's reply is unread for Max
    await comment(admin, 3, 'Ja, klar.');
    expect((await json<Job>(await call('/api/jobs/3', { cookie: max }))).unread_count).toBe(1);
    expect((await events(max, 3)).map((e) => e.body)).toEqual(['Geht auch in Grau?', 'Ja, klar.']);
  });

  it('the read state never goes back, nor beyond the newest entry', async () => {
    const max = await loginAs('max');
    expect(
      (await call('/api/jobs/6/read', { method: 'POST', cookie: max, body: { last_event_id: 999 } })).status,
    ).toBe(204);
    expect((await json<Job>(await call('/api/jobs/6', { cookie: max }))).unread_count).toBe(0);
    await call('/api/jobs/6/read', { method: 'POST', cookie: max, body: { last_event_id: 0 } });
    expect((await json<Job>(await call('/api/jobs/6', { cookie: max }))).unread_count).toBe(0);
    // A later entry (ID > 4, but < 999) is still new
    await comment(await loginAs('admin'), 6, 'Noch da?');
    expect((await json<Job>(await call('/api/jobs/6', { cookie: max }))).unread_count).toBe(1);
  });

  it('jobs of others: no history, no message', async () => {
    const lea = await loginAs('lea');
    expect((await call('/api/jobs/3/events', { cookie: lea })).status).toBe(404);
    expect((await comment(lea, 3, 'Hallo')).status).toBe(404);
  });

  it('validates the message', async () => {
    const max = await loginAs('max');
    expect((await comment(max, 3, '   ')).status).toBe(400);
    expect((await comment(max, 3, 'x'.repeat(2001))).status).toBe(400);
  });

  it('deleting: own messages, admins all of them, status changes never', async () => {
    const max = await loginAs('max');
    const admin = await loginAs('admin');
    const own = await json<JobEvent>(await comment(max, 3, 'Tippfehler'));
    const fromAdmin = await json<JobEvent>(await comment(admin, 3, 'Admin-Nachricht'));

    expect(
      (await call(`/api/jobs/3/comments/${fromAdmin.id}`, { method: 'DELETE', cookie: max })).status,
    ).toBe(403);
    expect((await call(`/api/jobs/3/comments/${own.id}`, { method: 'DELETE', cookie: max })).status).toBe(
      204,
    );
    // Wrong job for the ID
    expect(
      (await call(`/api/jobs/1/comments/${fromAdmin.id}`, { method: 'DELETE', cookie: admin })).status,
    ).toBe(404);
    expect(
      (await call(`/api/jobs/3/comments/${fromAdmin.id}`, { method: 'DELETE', cookie: admin })).status,
    ).toBe(204);
    // Status change (seed entry 7 of job 8)
    expect((await call('/api/jobs/8/comments/7', { method: 'DELETE', cookie: admin })).status).toBe(404);
    expect(await events(max, 3)).toEqual([]);
  });

  it('deleted person: their entries on the jobs of others stay, without a name', async () => {
    const admin = await loginAs('admin');
    const created = await call('/api/admin/users', {
      method: 'POST',
      cookie: admin,
      body: { name: 'Vertretung', pin: '47114711', role: 'admin' },
    });
    expect(created.status).toBe(201);
    const { id } = await json<{ id: number }>(created);
    const login = await call('/api/auth/login', {
      method: 'POST',
      body: { name: 'Vertretung', pin: '47114711' },
    });
    const cookie = /pq_session=[^;]+/.exec(login.headers.get('Set-Cookie') ?? '')?.[0] ?? '';
    await comment(cookie, 1, 'Düse getauscht, geht gleich los.');

    expect((await call(`/api/admin/users/${id}`, { method: 'DELETE', cookie: admin })).status).toBe(204);
    expect((await events(admin, 1)).at(-1)).toMatchObject({
      user_id: null,
      user_name: null,
      body: 'Düse getauscht, geht gleich los.',
    });
  });
});
