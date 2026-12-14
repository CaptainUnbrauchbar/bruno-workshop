// Low-priority queue: jobs submitted with an API token stay at the end, new jobs from the app line up in front of
// them. Seed: 3D waiting 2 (Lea), 3 (Max), 4 (Admin); paper waiting 5 (Lea).
import { describe, expect, it } from 'vitest';
import type { ApiTokenCreated, Job, JobList } from '../../src/shared/schemas';
import { call, json, loginAs } from './helpers';

type Auth = { cookie: string } | { token: string };

async function tokenFor(cookie: string): Promise<string> {
  const res = await call('/api/tokens', { method: 'POST', cookie, body: { name: 'Agent' } });
  return (await json<ApiTokenCreated>(res)).token;
}

async function submit(auth: Auth, title: string, printer: '3d' | 'paper' = '3d'): Promise<Job> {
  const res = await call('/api/jobs', {
    method: 'POST',
    ...auth,
    body: { printer, title, description: 'x' },
  });
  expect(res.status).toBe(201);
  return json<Job>(res);
}

/** Waiting jobs of a printer in order (title, or the seed ID). */
async function queue(admin: string, printer: '3d' | 'paper'): Promise<string[]> {
  const { jobs } = await json<JobList>(
    await call(`/api/admin/jobs?status=queued&printer=${printer}`, { cookie: admin }),
  );
  return jobs
    .sort((a, b) => (a.queue_position ?? 0) - (b.queue_position ?? 0))
    .map((j) => (j.id <= 8 ? `#${j.id}` : j.title));
}

describe('low-priority API jobs', () => {
  it('API to the end, app jobs behind the last app job, in front of the API jobs', async () => {
    const admin = await loginAs('admin');
    const max = await loginAs('max');
    const lea = await loginAs('lea');
    const agent = await tokenFor(max);

    const a1 = await submit({ token: agent }, 'A1');
    expect(a1).toMatchObject({ via_api: true, queue_position: 4 });
    expect((await submit({ token: agent }, 'A2')).queue_position).toBe(5);

    const h1 = await submit({ cookie: lea }, 'H1');
    expect(h1).toMatchObject({ via_api: false, queue_position: 4 });
    expect(await queue(admin, '3d')).toEqual(['#2', '#3', '#4', 'H1', 'A1', 'A2']);

    // Moved by the admin: stays where it is; the next app job goes behind H1.
    const a2 = (await json<JobList>(await call('/api/jobs', { token: agent }))).jobs.find(
      (j) => j.title === 'A2',
    );
    await call(`/api/admin/jobs/${a2?.id}/move`, {
      method: 'POST',
      cookie: admin,
      body: { direction: 'top' },
    });
    await submit({ cookie: max }, 'H2');
    expect(await queue(admin, '3d')).toEqual(['A2', '#2', '#3', '#4', 'H1', 'H2', 'A1']);
  });

  it('without a waiting app job straight to place 1', async () => {
    const admin = await loginAs('admin');
    const agent = await tokenFor(await loginAs('max'));
    await submit({ token: agent }, 'PA1', 'paper');
    await call('/api/admin/jobs/5', { method: 'PATCH', cookie: admin, body: { status: 'printing' } });
    expect(await queue(admin, 'paper')).toEqual(['PA1']);

    const ph1 = await submit({ cookie: await loginAs('lea') }, 'PH1', 'paper');
    expect(ph1.queue_position).toBe(1);
    expect(await queue(admin, 'paper')).toEqual(['PH1', 'PA1']);

    // Back from printing: still to the front
    await call('/api/admin/jobs/5', { method: 'PATCH', cookie: admin, body: { status: 'queued' } });
    expect(await queue(admin, 'paper')).toEqual(['#5', 'PH1', 'PA1']);
  });

  it('changing the printer and queueing again keep the rank', async () => {
    const admin = await loginAs('admin');
    const max = await loginAs('max');
    const agent = await tokenFor(max);
    const api3d = await submit({ token: agent }, 'A3D');
    await submit({ token: agent }, 'APAPER', 'paper');

    // An app job changes to paper: in front of the API job; an API job changes: to the end
    await call('/api/jobs/3', { method: 'PATCH', cookie: max, body: { printer: 'paper', paper_size: 'A4' } });
    expect(await queue(admin, 'paper')).toEqual(['#5', '#3', 'APAPER']);
    await call(`/api/jobs/${api3d.id}`, { method: 'PATCH', token: agent, body: { printer: 'paper' } });
    expect(await queue(admin, 'paper')).toEqual(['#5', '#3', 'APAPER', 'A3D']);

    // A finished app job comes back into the queue: behind the app jobs
    await call('/api/admin/jobs/6', { method: 'PATCH', cookie: admin, body: { status: 'queued' } });
    expect(await queue(admin, 'paper')).toEqual(['#5', '#3', '#6', 'APAPER', 'A3D']);
  });
});
