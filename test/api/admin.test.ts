// Admin: all jobs, status with timestamps, message in the history, order.
import { describe, expect, it } from 'vitest';
import type { ErrorResponse, Job, JobEvent, JobList } from '../../src/shared/schemas';
import { call, json, loginAs } from './helpers';

async function adminJobs(cookie: string, query = ''): Promise<JobList> {
  return json<JobList>(await call(`/api/admin/jobs${query}`, { cookie }));
}

const patch = (cookie: string, id: number, body: unknown) =>
  call(`/api/admin/jobs/${id}`, { method: 'PATCH', cookie, body });

const move = (cookie: string, id: number, direction: string) =>
  call(`/api/admin/jobs/${id}/move`, { method: 'POST', cookie, body: { direction } });

async function positions(cookie: string, printer = '3d'): Promise<number[]> {
  const { jobs } = await adminJobs(cookie, `?printer=${printer}&status=queued`);
  return jobs.sort((a, b) => (a.queue_position ?? 0) - (b.queue_position ?? 0)).map((j) => j.id);
}

describe('GET /api/admin/jobs', () => {
  it('all jobs, filterable', async () => {
    const cookie = await loginAs('admin');
    expect((await adminJobs(cookie)).jobs).toHaveLength(8);
    expect((await adminJobs(cookie, '?status=queued')).jobs.map((j) => j.id)).toEqual([5, 4, 3, 2]);
    expect((await adminJobs(cookie, '?printer=paper')).jobs.map((j) => j.id)).toEqual([6, 5]);
    expect((await adminJobs(cookie, '?user_id=3')).jobs.map((j) => j.id)).toEqual([7, 5, 2]);
    expect((await call('/api/admin/jobs?status=kaputt', { cookie })).status).toBe(400);
  });
});

describe('PATCH /api/admin/jobs/:id', () => {
  it('status flow with timestamps and queue', async () => {
    const cookie = await loginAs('admin');
    const printing = await json<Job>(await patch(cookie, 2, { status: 'printing' }));
    expect(printing.status).toBe('printing');
    expect(printing.started_at).toBeTruthy();
    expect(printing.queue_position).toBeNull();
    expect(await positions(cookie)).toEqual([3, 4]);
    expect((await adminJobs(cookie)).queues['3d']).toEqual({ waiting: 2, printing: 2 });

    const done = await json<Job>(await patch(cookie, 2, { status: 'done', comment: 'Liegt im Regal.' }));
    expect(done.finished_at).toBeTruthy();
    expect(done.status_changed_at >= printing.status_changed_at).toBe(true);

    const pickedUp = await json<Job>(await patch(cookie, 2, { status: 'picked_up' }));
    expect(pickedUp.finished_at).toBe(done.finished_at);

    // Same status with a message → an ordinary message, no status change
    const commented = await json<Job>(await patch(cookie, 2, { status: 'picked_up', comment: 'Danke!' }));
    expect(commented.status_changed_at).toBe(pickedUp.status_changed_at);

    const { events } = await json<{ events: JobEvent[] }>(await call('/api/jobs/2/events', { cookie }));
    expect(events.map((e) => [e.kind, e.status, e.body])).toEqual([
      ['comment', null, 'Any other white is fine, as long as it is sturdy.'],
      ['status', 'printing', null],
      ['status', 'done', 'Liegt im Regal.'],
      ['status', 'picked_up', null],
      ['comment', null, 'Danke!'],
    ]);
    expect(events.slice(1).every((e) => e.user_name === 'Admin')).toBe(true);
  });

  it('back to “waiting”: from printing to the front, otherwise to the end', async () => {
    const cookie = await loginAs('admin');
    const fromPrinting = await json<Job>(await patch(cookie, 1, { status: 'queued' }));
    expect(fromPrinting.queue_position).toBe(1);
    expect(fromPrinting.started_at).toBeNull();
    expect(await positions(cookie)).toEqual([1, 2, 3, 4]);

    const reopened = await json<Job>(await patch(cookie, 8, { status: 'queued' }));
    expect(reopened.queue_position).toBe(5);
    expect(reopened.finished_at).toBeNull();
  });

  it('rejected with a reason, the owner sees it', async () => {
    const admin = await loginAs('admin');
    await patch(admin, 3, { status: 'rejected', comment: 'Bitte als STL hochladen.' });
    const max = await loginAs('max');
    const job = await json<Job>(await call('/api/jobs/3', { cookie: max }));
    expect(job).toMatchObject({
      status: 'rejected',
      queue_position: null,
      comment_count: 1,
      unread_count: 1,
    });
    expect(job.finished_at).toBeTruthy();
    const { events } = await json<{ events: JobEvent[] }>(await call('/api/jobs/3/events', { cookie: max }));
    expect(events).toMatchObject([{ kind: 'status', status: 'rejected', body: 'Bitte als STL hochladen.' }]);
    // For the admin, the admin's own message is not unread
    expect((await json<Job>(await call('/api/jobs/3', { cookie: admin }))).unread_count).toBe(0);
  });

  it('admins only', async () => {
    expect((await patch(await loginAs('max'), 3, { status: 'printing' })).status).toBe(403);
  });
});

describe('POST /api/admin/jobs/:id/move', () => {
  it('up, down, to the top and to the bottom', async () => {
    const cookie = await loginAs('admin');
    expect(await positions(cookie)).toEqual([2, 3, 4]);

    expect((await json<Job>(await move(cookie, 4, 'top'))).queue_position).toBe(1);
    expect(await positions(cookie)).toEqual([4, 2, 3]);

    await move(cookie, 2, 'down');
    expect(await positions(cookie)).toEqual([4, 3, 2]);

    await move(cookie, 2, 'up');
    expect(await positions(cookie)).toEqual([4, 2, 3]);

    await move(cookie, 4, 'bottom');
    expect(await positions(cookie)).toEqual([2, 3, 4]);

    // At the edge everything stays as it is.
    await move(cookie, 2, 'up');
    expect(await positions(cookie)).toEqual([2, 3, 4]);
    // The other queue stays untouched.
    expect(await positions(cookie, 'paper')).toEqual([5]);
  });

  it('waiting jobs only, admins only, a valid direction', async () => {
    const cookie = await loginAs('admin');
    const res = await move(cookie, 1, 'up');
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.message).toContain('waiting');
    expect((await move(cookie, 2, 'seitwärts')).status).toBe(400);
    expect((await move(await loginAs('lea'), 2, 'top')).status).toBe(403);
  });
});
