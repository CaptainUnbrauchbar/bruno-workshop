// What the bridge reported is part of the export and the weekly backup, and comes back through
// POST /api/admin/bridge-records/import: events, machine jobs and bookings – not the live progress, not tokens.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { BridgeRecordsImportResult } from '../../../src/shared/bridgeRecords';
import type { Backup, ErrorResponse, Export } from '../../../src/shared/schemas';
import { buildExport } from '../../../src/worker/services/maintenance';
import {
  asBridge,
  booking,
  bridgeToken,
  call,
  count,
  history,
  json,
  jobEvent,
  loginAs,
  minutesLater,
  request,
  sendBookings,
  sendEvents,
  spool,
  uuid,
} from './helpers';

// Seed: request #2 (Lea) waits, #1 (Max) is printing; spool #7 is PETG Black with 930 g.
const REQUEST = 2;
const PETG = 7;
const IMPORT = '/api/admin/bridge-records/import';

const TABLES = ['bridge_events', 'bridge_jobs', 'bridge_bookings'] as const;
const rows = async (table: (typeof TABLES)[number]) =>
  (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all<Record<string, unknown>>()).results;
const everything = async () =>
  Object.fromEntries(await Promise.all(TABLES.map(async (t) => [t, await rows(t)])));
/** The records are lost: the three tables are empty, as after a database set up anew from its migrations. */
const loseRecords = () => env.DB.batch(TABLES.map((table) => env.DB.prepare(`DELETE FROM ${table}`)));

const exported = async () =>
  json<Export>(await call('/api/admin/export', { cookie: await loginAs('admin') }));
async function restore(file: unknown): Promise<BridgeRecordsImportResult> {
  const res = await call(IMPORT, { method: 'POST', cookie: await loginAs('admin'), body: file });
  expect(res.status, IMPORT).toBe(200);
  return json<BridgeRecordsImportResult>(res);
}

/** A print of request #2 through the bridge: started, progress, completed, booked, and a notice. */
async function onePrint(token: string) {
  const started = jobEvent('job_started', REQUEST);
  const completed = jobEvent('job_completed', REQUEST, { open_jobs: 0, print_seconds: 5321 }, 41, {
    at: minutesLater(89),
  });
  const notice = {
    id: uuid(),
    type: 'print_finished',
    occurred_at: minutesLater(89),
    expires_at: '2999-01-01T00:00:00Z',
  };
  await sendEvents(token, [started]);
  await asBridge(token, `/api/bridge/requests/${REQUEST}/progress`, {
    method: 'PUT',
    body: {
      job_id: 41,
      state: 'printing',
      percent: 42,
      layer: 120,
      total_layers: 300,
      remaining_minutes: 95,
      expected_end_at: minutesLater(95),
      captured_at: minutesLater(1),
    },
  });
  await sendEvents(token, [completed, notice]);
  const booked = booking({ request_id: REQUEST, spool_id: PETG, grams: 23.4, share: 1 });
  const loose = booking({ request_id: null, spool_id: null, grams: 5, job_id: 60 });
  await sendBookings(token, [booked, loose]);
  return { started, completed, notice, booked, loose };
}

describe('the export and the backup', () => {
  it('hold the events, the machine jobs and the bookings as the tables have them', async () => {
    const sent = await onePrint(await bridgeToken());
    const { bridge, events } = await exported();

    expect(bridge.events.map((e) => [e.id, e.type, e.result, e.status_before, e.status_after])).toEqual([
      [sent.started.id, 'job_started', 'applied', 'queued', 'printing'],
      [sent.completed.id, 'job_completed', 'applied', 'printing', 'done'],
      [sent.notice.id, 'print_finished', 'recorded', null, null],
    ]);
    // The event as understood is an object in the file, not text in text.
    expect(bridge.events[1]?.payload).toMatchObject({
      type: 'job_completed',
      job: { id: 41, request_id: REQUEST, filename: 'bracket.gcode.3mf', plate: 1 },
      data: { open_jobs: 0, print_seconds: 5321 },
    });
    expect(bridge.jobs).toEqual([
      expect.objectContaining({
        request_id: REQUEST,
        job_id: 41,
        filename: 'bracket.gcode.3mf',
        plate: 1,
        state: 'completed',
        started_at: minutesLater(0),
        ended_at: minutesLater(89),
        print_seconds: 5321,
        outcome: null,
        outcome_at: null,
      }),
    ]);
    expect(bridge.bookings.map((b) => [b.id, b.request_id, b.spool_id, b.grams, b.status])).toEqual([
      [sent.booked.id, REQUEST, PETG, 23.4, 'booked'],
      [sent.loose.id, null, null, 5, 'unassigned'],
    ]);
    expect(bridge.bookings[0]).toMatchObject({
      spool_name: 'PETG Black',
      spool_remaining_before: 930,
      spool_remaining_after: 906.6,
      cost_eur: 0.54,
    });
    // Every column of the three tables is in the file: a restore can write the row back as it was.
    const stored = await everything();
    for (const [table, part] of [
      ['bridge_events', bridge.events],
      ['bridge_jobs', bridge.jobs],
      ['bridge_bookings', bridge.bookings],
    ] as const) {
      expect(Object.keys(part[0] ?? {}).sort(), table).toEqual(Object.keys(stored[table]?.[0] ?? {}).sort());
    }

    // The history says which lines the printer wrote: the two status changes carry the id of their event.
    const lines = events.filter((e) => e.job_id === REQUEST && e.kind === 'status');
    expect(lines.map((e) => [e.status, e.user_id, e.bridge_event_id])).toEqual([
      ['printing', null, sent.started.id],
      ['done', null, sent.completed.id],
    ]);
    // A line a person wrote has none.
    expect(events.filter((e) => e.user_id !== null).every((e) => e.bridge_event_id === null)).toBe(true);
  });

  it('leave out the live progress and the tokens', async () => {
    await onePrint(await bridgeToken());
    expect(
      (await env.DB.prepare('SELECT count(*) AS n FROM bridge_progress').first<{ n: number }>())?.n,
    ).toBe(1);
    const file = await exported();
    expect(Object.keys(file).sort()).toEqual([
      'bridge',
      'events',
      'exported_at',
      'inventory',
      'jobs',
      'users',
    ]);
    expect(Object.keys(file.bridge).sort()).toEqual(['bookings', 'events', 'jobs']);
    const text = JSON.stringify(file);
    // The snapshot's own fields appear nowhere, and neither does a token, its hash or its kind.
    for (const word of [
      'remaining_minutes',
      'total_layers',
      'captured_at',
      'token_hash',
      'pq_',
      '"kind":"bridge"',
    ]) {
      expect(text, word).not.toContain(word);
    }
  });

  it('an empty app exports empty lists, and the weekly backup holds the same as the export', async () => {
    expect((await exported()).bridge).toEqual({ events: [], jobs: [], bookings: [] });

    await onePrint(await bridgeToken());
    const admin = await loginAs('admin');
    const created = await json<Backup>(await call('/api/admin/backups', { method: 'POST', cookie: admin }));
    const backup = await json<Export>(await call(`/api/admin/backups/${created.name}`, { cookie: admin }));
    expect(backup.bridge).toEqual((await buildExport(env.DB)).bridge);
    expect(backup.bridge.events).toHaveLength(3);
  });
});

describe('restoring the records', () => {
  it('a round trip keeps every event, machine job and booking, and deducts nothing', async () => {
    const token = await bridgeToken();
    const sent = await onePrint(token);
    const file = await exported();
    const before = await everything();
    const stock = await spool(PETG);
    const lines = (await history(REQUEST)).length;
    expect(stock).toEqual({ quantity: 906.6, bruttogewicht_g: 1156.6 });

    await loseRecords();
    expect((await request(REQUEST)).machine.jobs).toEqual([]);

    expect(await restore(file)).toEqual({
      found: true,
      imported: { events: 3, jobs: 1, bookings: 2 },
      already_there: { events: 0, jobs: 0, bookings: 0 },
      without_request: { events: 0, jobs: 0, bookings: 0 },
    });
    // Row for row what was there.
    expect(await everything()).toEqual(before);
    // The spool keeps what it has: the booking came back as a record, not as a second deduction. Neither the
    // request nor its history is touched.
    expect(await spool(PETG)).toEqual(stock);
    expect((await history(REQUEST)).length).toBe(lines);
    const restored = await request(REQUEST);
    expect(restored.status).toBe('done');
    expect(restored.machine.jobs).toMatchObject([{ job_id: 41, state: 'completed', print_seconds: 5321 }]);
    expect(restored.machine.usage).toMatchObject([{ id: sent.booked.id, grams: 23.4, status: 'booked' }]);

    // The ids are known again: what the bridge sends a second time has no second effect.
    const [again] = await sendEvents(token, [sent.completed]);
    expect(again).toMatchObject({ result: 'applied', duplicate: true, request: { status: 'done' } });
    const [booked] = await sendBookings(token, [sent.booked]);
    expect(booked).toMatchObject({ result: 'booked', duplicate: true });
    expect(await spool(PETG)).toEqual(stock);
  });

  it('a booking assigned to a spool afterwards comes back with it; an old row and an unknown admin too', async () => {
    const sent = await onePrint(await bridgeToken());
    const admin = await env.DB.prepare("SELECT id FROM users WHERE name = 'Admin'").first<{ id: number }>();
    if (!admin) throw new Error('no admin in the seed');
    await env.DB.prepare(
      `UPDATE bridge_bookings SET assigned_by = ?, assigned_at = '2026-12-18T16:00:00Z', original_spool_id = 99,
              deducted = 0 WHERE id = ?`,
    )
      .bind(admin.id, sent.loose.id)
      .run();
    const file = await exported();
    const assignment = {
      assigned_by: admin.id,
      assigned_at: '2026-12-18T16:00:00Z',
      original_spool_id: 99,
      deducted: 0,
    };
    expect(file.bridge.bookings.find((b) => b.id === sent.loose.id)).toMatchObject(assignment);
    const before = await everything();

    // All four come back as they were.
    await loseRecords();
    expect((await restore(file)).imported.bookings).toBe(2);
    expect(await everything()).toEqual(before);

    const assignmentOf = async () =>
      env.DB.prepare(
        'SELECT assigned_by, assigned_at, original_spool_id, deducted FROM bridge_bookings WHERE id = ?',
      )
        .bind(sent.loose.id)
        .first();
    const withBookings = (map: (b: Export['bridge']['bookings'][number]) => unknown) => ({
      ...file,
      bridge: { ...file.bridge, bookings: file.bridge.bookings.map(map) },
    });

    // A backup from before the assignment existed: the row has none of the four, and restores without them.
    await loseRecords();
    const old = withBookings(
      ({ assigned_by: _a, assigned_at: _b, original_spool_id: _c, deducted: _d, ...rest }) => rest,
    );
    expect((await restore(old)).imported.bookings).toBe(2);
    expect(await assignmentOf()).toEqual({
      assigned_by: null,
      assigned_at: null,
      original_spool_id: null,
      deducted: null,
    });

    // An admin this database does not have (users are not restored): the booking comes back without its name.
    await loseRecords();
    const stranger = withBookings((b) => (b.id === sent.loose.id ? { ...b, assigned_by: 9999 } : b));
    expect((await restore(stranger)).imported.bookings).toBe(2);
    expect(await assignmentOf()).toEqual({ ...assignment, assigned_by: null });
  });

  it('takes a backup from before a booking kept its run-out', async () => {
    await onePrint(await bridgeToken());
    const file = await exported();
    const added = /^(runout_|from_|to_|answered_|corrected_g$)/;
    const bookings = file.bridge.bookings.map((row) =>
      Object.fromEntries(Object.entries(row).filter(([key]) => !added.test(key))),
    );
    await loseRecords();
    const { imported } = await restore({ ...file, bridge: { ...file.bridge, bookings } });
    expect(imported.bookings).toBe(2);
    expect((await exported()).bridge.bookings[0]).toMatchObject({
      runout_at: null,
      runout_weight_changed: null,
    });
  });

  it('adds what is missing and never replaces: the same file twice, and rows that changed since', async () => {
    const token = await bridgeToken();
    const sent = await onePrint(token);
    const file = await exported();

    // Nothing is missing: nothing is written.
    const before = await everything();
    expect(await restore(file)).toEqual({
      found: true,
      imported: { events: 0, jobs: 0, bookings: 0 },
      already_there: { events: 3, jobs: 1, bookings: 2 },
      without_request: { events: 0, jobs: 0, bookings: 0 },
    });
    expect(await everything()).toEqual(before);

    // After the backup a person called the print bad and another print was booked; one booking is lost.
    await sendEvents(token, [
      jobEvent('job_outcome', REQUEST, { outcome: 'bad' }, 41, { at: minutesLater(95) }),
    ]);
    const later = booking({ request_id: REQUEST, spool_id: PETG, grams: 10, job_id: 42 });
    await sendBookings(token, [later]);
    await env.DB.prepare('DELETE FROM bridge_bookings WHERE id = ?').bind(sent.loose.id).run();

    expect((await restore(file)).imported).toEqual({ events: 0, jobs: 0, bookings: 1 });
    // The newer state stays: the outcome of the machine job, the later booking and event.
    expect((await request(REQUEST)).machine.jobs).toMatchObject([{ job_id: 41, outcome: 'bad' }]);
    expect(await count('bridge_bookings')).toBe(3);
    expect(await count('bridge_events')).toBe(4);
    // An id counts in any case of its letters.
    const upper = {
      ...file,
      bridge: {
        ...file.bridge,
        bookings: file.bridge.bookings.map((b) => ({ ...b, id: b.id.toUpperCase() })),
      },
    };
    expect((await restore(upper)).imported.bookings).toBe(0);
    expect(await count('bridge_bookings')).toBe(3);
  });

  it('links a record only to the very request of the file', async () => {
    await onePrint(await bridgeToken());
    const file = await exported();
    await loseRecords();
    // The database was set up anew: request #2 is another request now (requests come back through no import),
    // and the file knows one this database never had.
    await env.DB.prepare("UPDATE jobs SET created_at = '2027-01-05T10:00:00Z' WHERE id = ?")
      .bind(REQUEST)
      .run();
    const foreign = {
      ...file,
      jobs: [...file.jobs, { ...file.jobs[0], id: 900, created_at: '2026-11-01T00:00:00Z' }],
      bridge: {
        ...file.bridge,
        jobs: [...file.bridge.jobs, { ...file.bridge.jobs[0], request_id: 900 }],
        bookings: [...file.bridge.bookings, { ...file.bridge.bookings[0], id: uuid(), request_id: 900 }],
      },
    };

    expect(await restore(foreign)).toEqual({
      found: true,
      imported: { events: 3, jobs: 0, bookings: 3 },
      already_there: { events: 0, jobs: 0, bookings: 0 },
      // Two job events of #2; its booking and the one of #900; both machine jobs.
      without_request: { events: 2, jobs: 2, bookings: 2 },
    });
    // The same file again writes nothing: rows that are already there count as neither imported nor unlinked.
    expect(await restore(foreign)).toEqual({
      found: true,
      imported: { events: 0, jobs: 0, bookings: 0 },
      already_there: { events: 3, jobs: 0, bookings: 3 },
      without_request: { events: 0, jobs: 2, bookings: 0 },
    });
    // The records are kept, but the new request #2 shows nothing of the old one.
    expect(await count('bridge_jobs')).toBe(0);
    const links = await env.DB.prepare(
      'SELECT (SELECT count(*) FROM bridge_events WHERE request_id IS NOT NULL) AS events, ' +
        '(SELECT count(*) FROM bridge_bookings WHERE request_id IS NOT NULL) AS bookings',
    ).first();
    expect(links).toEqual({ events: 0, bookings: 0 });
    const shown = await request(REQUEST);
    expect(shown.machine).toMatchObject({ jobs: [], usage: [] });
    // The usage per spool survives: the booking still names its spool and its grams.
    const kept = await env.DB.prepare(
      "SELECT spool_id, grams FROM bridge_bookings WHERE status = 'booked' ORDER BY rowid",
    ).all();
    expect(kept.results).toEqual([
      { spool_id: PETG, grams: 23.4 },
      { spool_id: PETG, grams: 23.4 },
    ]);

    // A file without its list of jobs links nothing either.
    await loseRecords();
    const { jobs: _jobs, ...bare } = file;
    expect((await restore(bare)).without_request).toEqual({ events: 2, jobs: 1, bookings: 1 });
  });

  it('a backup from before these records existed still restores: nothing here, the inventory as ever', async () => {
    const sent = await onePrint(await bridgeToken());
    const { bridge: _bridge, ...old } = await exported();
    // As the app wrote it before: no part `bridge`, no `bridge_event_id` in the history.
    const before = { ...old, events: old.events.map(({ bridge_event_id: _id, ...event }) => event) };
    const records = await everything();

    expect(await restore(before)).toEqual({
      found: false,
      imported: { events: 0, jobs: 0, bookings: 0 },
      already_there: { events: 0, jobs: 0, bookings: 0 },
      without_request: { events: 0, jobs: 0, bookings: 0 },
    });
    expect(await everything()).toEqual(records);

    // The inventory import takes the old file and the new one, and leaves the bridge's records alone.
    const admin = await loginAs('admin');
    for (const file of [before, await exported()]) {
      const res = await call('/api/admin/inventory/import?replace=true', {
        method: 'POST',
        cookie: admin,
        body: file,
      });
      expect(res.status).toBe(200);
    }
    expect(await everything()).toEqual(records);
    expect((await request(REQUEST)).machine.usage).toMatchObject([{ id: sent.booked.id, spool_id: PETG }]);
  });

  it('is for admins, and refuses a file whose records do not fit, as a whole', async () => {
    await onePrint(await bridgeToken());
    const file = await exported();
    await loseRecords();

    for (const cookie of [await loginAs('max'), await loginAs('lea')]) {
      expect((await call(IMPORT, { method: 'POST', cookie, body: file })).status).toBe(403);
    }
    expect((await call(IMPORT, { method: 'POST', body: file })).status).toBe(401);
    // Not with the token of the bridge either: it reports, it does not restore.
    const asToken = await asBridge(await bridgeToken(), IMPORT, { method: 'POST', body: file });
    expect(asToken.status).toBe(403);

    const admin = await loginAs('admin');
    const broken: [unknown, string][] = [
      [{ ...file.bridge, bookings: [{ ...file.bridge.bookings[0], grams: -1 }] }, 'bridge.bookings.0.grams'],
      [{ ...file.bridge, bookings: [{ ...file.bridge.bookings[0], id: 'seven' }] }, 'bridge.bookings.0.id'],
      [{ ...file.bridge, jobs: [{ ...file.bridge.jobs[0], state: 'melted' }] }, 'bridge.jobs.0.state'],
      [{ ...file.bridge, events: [{ ...file.bridge.events[0], result: 'maybe' }] }, 'bridge.events.0.result'],
      [{ events: file.bridge.events }, 'bridge.jobs'],
    ];
    for (const [bridge, path] of broken) {
      const res = await call(IMPORT, { method: 'POST', cookie: admin, body: { ...file, bridge } });
      expect(res.status, path).toBe(400);
      const { error } = await json<ErrorResponse>(res);
      expect(error.details?.map((d) => d.path)).toContain(path);
    }
    for (const table of TABLES) expect(await count(table)).toBe(0);

    // A bad field in every row of a large file: the first 20 problems and how many more, not one entry per row.
    const bad = Array.from({ length: 300 }, () => ({ ...file.bridge.bookings[0], id: 'seven' }));
    const res = await call(IMPORT, {
      method: 'POST',
      cookie: admin,
      body: { ...file, bridge: { ...file.bridge, bookings: bad } },
    });
    expect(res.status).toBe(400);
    const { error } = await json<ErrorResponse>(res);
    expect(error.details).toHaveLength(21);
    expect(error.details?.[0]?.path).toBe('bridge.bookings.0.id');
    expect(error.details?.[20]).toEqual({ path: '(body)', message: 'and 280 more problems' });
    expect(error.message).toContain('and 280 more problems');
    for (const table of TABLES) expect(await count(table)).toBe(0);
  });

  it('takes a large file in several statements of one transaction', async () => {
    const template = (await (async () => {
      await onePrint(await bridgeToken());
      return exported();
    })())!;
    await loseRecords();
    const model = template.bridge.bookings[0];
    if (!model) throw new Error('no booking in the export');
    // About 1,500 bookings: more than one statement holds (250,000 characters each).
    const many = Array.from({ length: 1500 }, () => ({ ...model, id: uuid() }));
    const result = await restore({ ...template, bridge: { ...template.bridge, bookings: many } });
    expect(result.imported).toEqual({ events: 3, jobs: 1, bookings: 1500 });
    expect(await count('bridge_bookings')).toBe(1500);
  });
});
