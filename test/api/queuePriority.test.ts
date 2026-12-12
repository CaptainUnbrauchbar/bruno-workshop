// Nachrangige Warteschlange: Aufträge per API-Token stehen hinten, neue App-Aufträge reihen sich davor ein.
// Seed: 3D wartet 2 (Lea), 3 (Max), 4 (Admin); Papier wartet 5 (Lea).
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

/** Wartende Aufträge eines Druckers in Reihenfolge (Titel bzw. Seed-ID). */
async function queue(admin: string, printer: '3d' | 'paper'): Promise<string[]> {
  const { jobs } = await json<JobList>(
    await call(`/api/admin/jobs?status=queued&printer=${printer}`, { cookie: admin }),
  );
  return jobs
    .sort((a, b) => (a.queue_position ?? 0) - (b.queue_position ?? 0))
    .map((j) => (j.id <= 8 ? `#${j.id}` : j.title));
}

describe('Nachrangige API-Aufträge', () => {
  it('API ans Ende, App-Aufträge hinter den letzten App-Auftrag, vor die API-Aufträge', async () => {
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

    // Vom Admin verschoben: bleibt, wo er ist; der nächste App-Auftrag kommt hinter H1.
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

  it('ohne wartenden App-Auftrag direkt auf Platz 1', async () => {
    const admin = await loginAs('admin');
    const agent = await tokenFor(await loginAs('max'));
    await submit({ token: agent }, 'PA1', 'paper');
    await call('/api/admin/jobs/5', { method: 'PATCH', cookie: admin, body: { status: 'printing' } });
    expect(await queue(admin, 'paper')).toEqual(['PA1']);

    const ph1 = await submit({ cookie: await loginAs('lea') }, 'PH1', 'paper');
    expect(ph1.queue_position).toBe(1);
    expect(await queue(admin, 'paper')).toEqual(['PH1', 'PA1']);

    // Aus dem Druck zurück: weiterhin an die Spitze
    await call('/api/admin/jobs/5', { method: 'PATCH', cookie: admin, body: { status: 'queued' } });
    expect(await queue(admin, 'paper')).toEqual(['#5', 'PH1', 'PA1']);
  });

  it('Druckerwechsel und Wiedereinreihen behalten den Rang', async () => {
    const admin = await loginAs('admin');
    const max = await loginAs('max');
    const agent = await tokenFor(max);
    const api3d = await submit({ token: agent }, 'A3D');
    await submit({ token: agent }, 'APAPER', 'paper');

    // App-Auftrag wechselt auf Papier: vor den API-Auftrag; API-Auftrag wechselt: ans Ende
    await call('/api/jobs/3', { method: 'PATCH', cookie: max, body: { printer: 'paper', paper_size: 'A4' } });
    expect(await queue(admin, 'paper')).toEqual(['#5', '#3', 'APAPER']);
    await call(`/api/jobs/${api3d.id}`, { method: 'PATCH', token: agent, body: { printer: 'paper' } });
    expect(await queue(admin, 'paper')).toEqual(['#5', '#3', 'APAPER', 'A3D']);

    // Fertiger App-Auftrag kommt zurück in die Schlange: hinter die App-Aufträge
    await call('/api/admin/jobs/6', { method: 'PATCH', cookie: admin, body: { status: 'queued' } });
    expect(await queue(admin, 'paper')).toEqual(['#5', '#3', '#6', 'APAPER', 'A3D']);
  });
});
