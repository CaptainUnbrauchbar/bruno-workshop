// Eigene Aufträge: Liste mit Warteschlangenplatz, anlegen, ändern, zurückziehen, Rechte.
import { describe, expect, it } from 'vitest';
import { MAX_QUEUED_PER_USER } from '../../src/shared/jobs';
import type { ErrorResponse, Job, JobList } from '../../src/shared/schemas';
import { call, json, loginAs } from './helpers';

const newJob = {
  printer: '3d',
  title: 'Zahnrad Ersatzteil',
  description: 'Modul 1, 20 Zähne, 5 mm Bohrung.',
  links: [{ url: 'https://www.printables.com/model/1', label: 'Vorlage' }],
  quantity: 2,
  material: 'PETG',
  color: 'Schwarz',
  paper_size: 'A3',
  duplex: true,
};

describe('GET /api/jobs', () => {
  it('liefert nur eigene Aufträge mit Platz in der Warteschlange und die Länge beider Schlangen', async () => {
    const res = await call('/api/jobs', { cookie: await loginAs('max') });
    expect(res.status).toBe(200);
    const { jobs, queues } = await json<JobList>(res);
    expect(jobs.map((j) => j.id)).toEqual([8, 6, 3, 1]);
    expect(jobs.every((j) => j.user_name === 'Max')).toBe(true);
    expect(queues).toEqual({ '3d': { waiting: 3, printing: 1 }, paper: { waiting: 1, printing: 0 } });

    const byId = new Map(jobs.map((j) => [j.id, j]));
    expect(byId.get(3)?.queue_position).toBe(2);
    expect(byId.get(1)?.queue_position).toBeNull();
    expect(byId.get(1)?.links).toEqual([
      { url: 'https://www.printables.com/model/100000-handyhalterung', label: 'Vorlage' },
    ]);
    expect(byId.get(6)?.duplex).toBe(false);
    expect(byId.get(1)?.files).toEqual([]);
  });

  it('fremde Aufträge sind 404, Admins sehen sie', async () => {
    expect((await call('/api/jobs/2', { cookie: await loginAs('max') })).status).toBe(404);
    const res = await call('/api/jobs/2', { cookie: await loginAs('admin') });
    expect(res.status).toBe(200);
    expect((await json<Job>(res)).user_name).toBe('Lea');
  });
});

describe('POST /api/jobs', () => {
  it('legt den Auftrag ans Ende der Warteschlange und entfernt Felder des anderen Druckers', async () => {
    const res = await call('/api/jobs', { method: 'POST', cookie: await loginAs('max'), body: newJob });
    expect(res.status).toBe(201);
    const job = await json<Job>(res);
    expect(job).toMatchObject({
      user_id: 2,
      user_name: 'Max',
      printer: '3d',
      status: 'queued',
      quantity: 2,
      material: 'PETG',
      paper_size: null,
      duplex: null,
      queue_position: 4,
      comment_count: 0,
      unread_count: 0,
      spool_id: null,
      filament_used_g: null,
      filament_deducted: false,
    });
    expect(job.links).toEqual([{ url: 'https://www.printables.com/model/1', label: 'Vorlage' }]);
  });

  it('Papierauftrag: Standardwerte, leere Texte werden null', async () => {
    const res = await call('/api/jobs', {
      method: 'POST',
      cookie: await loginAs('lea'),
      body: {
        printer: 'paper',
        title: 'Rezept',
        description: 'Eine Seite',
        material: 'PLA',
        color_mode: 'bw',
        paper_size: '',
        links: [{ url: 'https://example.com/rezept.pdf', label: '' }],
      },
    });
    expect(res.status).toBe(201);
    const job = await json<Job>(res);
    expect(job).toMatchObject({
      quantity: 1,
      material: null,
      paper_size: null,
      color_mode: 'bw',
      queue_position: 2,
    });
    expect(job.links[0]?.label).toBeNull();
  });

  it('prüft Pflichtfelder, Links und Anzahl', async () => {
    const cookie = await loginAs('max');
    const res = await call('/api/jobs', {
      method: 'POST',
      cookie,
      body: {
        printer: '3d',
        title: ' ',
        description: '',
        quantity: 0,
        links: [{ url: 'javascript:alert(1)', label: null }],
      },
    });
    expect(res.status).toBe(400);
    const body = await json<ErrorResponse>(res);
    expect(body.error.code).toBe('validation_error');
    expect(body.error.details?.map((d) => d.path).sort()).toEqual([
      'description',
      'links.0.url',
      'quantity',
      'title',
    ]);

    const badPrinter = await call('/api/jobs', {
      method: 'POST',
      cookie,
      body: { ...newJob, printer: 'laser' },
    });
    expect(badPrinter.status).toBe(400);
  });

  it(`höchstens ${MAX_QUEUED_PER_USER} wartende Aufträge je Person`, async () => {
    const cookie = await loginAs('max'); // hat schon 1 wartenden Auftrag
    for (let i = 1; i < MAX_QUEUED_PER_USER; i++) {
      expect((await call('/api/jobs', { method: 'POST', cookie, body: newJob })).status).toBe(201);
    }
    const res = await call('/api/jobs', { method: 'POST', cookie, body: newJob });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.message).toContain(`${MAX_QUEUED_PER_USER} wartende`);
  });
});

describe('PATCH /api/jobs/:id', () => {
  it('Besitzer ändert wartende Aufträge', async () => {
    const res = await call('/api/jobs/3', {
      method: 'PATCH',
      cookie: await loginAs('max'),
      body: { quantity: 7, needed_by: '2026-12-24', links: [] },
    });
    expect(res.status).toBe(200);
    expect(await json<Job>(res)).toMatchObject({
      quantity: 7,
      needed_by: '2026-12-24',
      links: [],
      queue_position: 2,
    });
  });

  it('nicht mehr wartend: Besitzer 403, Admin darf', async () => {
    const max = await loginAs('max');
    const res = await call('/api/jobs/1', { method: 'PATCH', cookie: max, body: { quantity: 2 } });
    expect(res.status).toBe(403);
    expect((await call('/api/jobs/2', { method: 'PATCH', cookie: max, body: { quantity: 2 } })).status).toBe(
      404,
    );

    const admin = await call('/api/jobs/1', {
      method: 'PATCH',
      cookie: await loginAs('admin'),
      body: { quantity: 2 },
    });
    expect(admin.status).toBe(200);
  });

  it('anderer Drucker: ans Ende der anderen Warteschlange', async () => {
    const cookie = await loginAs('max');
    const res = await call('/api/jobs/3', { method: 'PATCH', cookie, body: { printer: 'paper' } });
    expect(await json<Job>(res)).toMatchObject({
      printer: 'paper',
      queue_position: 2,
      material: null,
      color: null,
    });
    const admin = await loginAs('admin');
    const job4 = await json<Job>(await call('/api/jobs/4', { cookie: admin }));
    expect(job4.queue_position).toBe(2);
  });

  it('ungültiges Datum → 400', async () => {
    const res = await call('/api/jobs/3', {
      method: 'PATCH',
      cookie: await loginAs('max'),
      body: { needed_by: '24.12.2026' },
    });
    expect(res.status).toBe(400);
  });
});

describe('DELETE /api/jobs/:id', () => {
  it('Besitzer: nur wartende zurückziehen, alles andere bleibt im Archiv', async () => {
    const cookie = await loginAs('max');
    expect((await call('/api/jobs/3', { method: 'DELETE', cookie })).status).toBe(204);
    const printing = await call('/api/jobs/1', { method: 'DELETE', cookie });
    expect(printing.status).toBe(403);
    expect((await json<ErrorResponse>(printing)).error.message).toContain('gedruckt');
    const rejected = await call('/api/jobs/8', { method: 'DELETE', cookie });
    expect(rejected.status).toBe(403);
    expect((await json<ErrorResponse>(rejected)).error.message).toContain('Archiv');
    expect((await call('/api/jobs/6', { method: 'DELETE', cookie })).status).toBe(403);
    expect((await call('/api/jobs/2', { method: 'DELETE', cookie })).status).toBe(404);

    const { jobs } = await json<JobList>(await call('/api/jobs', { cookie }));
    expect(jobs.map((j) => j.id)).toEqual([8, 6, 1]);
  });

  it('Admin löscht alles', async () => {
    expect((await call('/api/jobs/1', { method: 'DELETE', cookie: await loginAs('admin') })).status).toBe(
      204,
    );
  });
});
