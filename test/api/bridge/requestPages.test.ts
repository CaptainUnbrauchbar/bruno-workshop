// What the pages of a request read: GET /api/jobs/{id}/progress (the owner and admins, asked again and again
// while the request prints) and GET /api/admin/jobs/{id}/bridge-events (the admin's "why is it where it is").
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { BridgeReport, RequestProgress } from '../../../src/shared/requestProgress';
import type { ErrorResponse, JobEvent } from '../../../src/shared/schemas';
import { LIVE_SQL } from '../../../src/worker/services/bridge/live';
import {
  asBridge,
  booking,
  bridgeToken,
  call,
  createToken,
  jobEvent,
  json,
  loginAs,
  minutesLater,
  sendBookings,
  sendEvents,
  setByHand,
} from './helpers';

// Seed: request #2 belongs to Lea and waits, #3 to Max; #5 is a paper request of Lea; #7 is picked up.
const REQUEST = 2;
const PAPER = 5;

const snapshot = (overrides: Record<string, unknown> = {}) => ({
  job_id: 41,
  state: 'printing',
  percent: 42,
  layer: 120,
  total_layers: 300,
  remaining_minutes: 95,
  expected_end_at: minutesLater(96),
  captured_at: minutesLater(1),
  ...overrides,
});
const store = async (token: string, body: unknown, id = REQUEST) => {
  const res = await asBridge(token, `/api/bridge/requests/${id}/progress`, { method: 'PUT', body });
  expect(res.status).toBe(200);
};
const receivedAgo = (seconds: number, id = REQUEST) =>
  env.DB.prepare('UPDATE bridge_progress SET received_at = ? WHERE request_id = ?')
    .bind(new Date(Date.now() - seconds * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'), id)
    .run();

async function live(who: 'lea' | 'max' | 'admin', id = REQUEST): Promise<RequestProgress> {
  const res = await call(`/api/jobs/${id}/progress`, { cookie: await loginAs(who) });
  expect(res.status, `progress of #${id} for ${who}`).toBe(200);
  return json<RequestProgress>(res);
}

describe('GET /api/jobs/{id}/progress', () => {
  it('a request the printer has reported nothing for: its status and nothing else', async () => {
    expect(await live('lea')).toEqual({
      status: 'queued',
      progress: null,
      age_seconds: null,
      plate: null,
      plates_done: 0,
      revision: expect.stringMatching(/^queued\|/),
    });
    // A paper request never has a progress, whatever a bridge sends.
    expect(await live('lea', PAPER)).toMatchObject({ progress: null, plate: null, plates_done: 0 });
  });

  it('the latest snapshot with its age, and the plate once the machine job is known', async () => {
    const token = await bridgeToken();
    // The snapshot may come before the start of its job is reported: no plate yet.
    await store(token, snapshot({ state: 'preparing', percent: 0, layer: 0, remaining_minutes: null }));
    const early = await live('lea');
    expect(early).toMatchObject({ status: 'queued', plate: null, progress: { state: 'preparing' } });

    await sendEvents(token, [jobEvent('job_started', REQUEST, undefined, 41, { plate: 2 })]);
    await store(token, snapshot());
    const now = await live('lea');
    expect(now).toEqual({
      status: 'printing',
      progress: {
        job_id: 41,
        state: 'printing',
        percent: 42,
        layer: 120,
        total_layers: 300,
        remaining_minutes: 95,
        expected_end_at: minutesLater(96),
        captured_at: minutesLater(1),
        received_at: expect.stringMatching(/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ$/),
        stale: false,
      },
      age_seconds: expect.any(Number),
      plate: 2,
      plates_done: 0,
      revision: expect.stringMatching(/^printing\|/),
    });
    expect(now.age_seconds).toBeLessThan(10);
    // Nothing of the machine travels with it: no file name, no temperature, no address.
    expect(JSON.stringify(now)).not.toMatch(/gcode|filename|nozzle|bridge\./);
  });

  it('a snapshot is fresh for 120 seconds and stale after that; the end of a job never is', async () => {
    const token = await bridgeToken();
    await sendEvents(token, [jobEvent('job_started', REQUEST)]);
    await store(token, snapshot());

    await receivedAgo(100);
    const fresh = await live('lea');
    expect(fresh.progress?.stale).toBe(false);
    expect(fresh.age_seconds).toBeGreaterThanOrEqual(100);
    expect(fresh.age_seconds).toBeLessThan(110);

    await receivedAgo(125);
    const old = await live('lea');
    expect(old.progress).toMatchObject({ stale: true, state: 'printing', percent: 42 });
    expect(old.age_seconds).toBeGreaterThanOrEqual(125);

    // Paused counts like running: an old "paused" is no fact either.
    await store(token, snapshot({ state: 'paused', captured_at: minutesLater(2) }));
    expect((await live('lea')).progress).toMatchObject({ state: 'paused', stale: false });
    await receivedAgo(600);
    expect((await live('lea')).progress?.stale).toBe(true);

    await store(token, snapshot({ state: 'finished', percent: 100, captured_at: minutesLater(90) }));
    await receivedAgo(86_400);
    expect((await live('lea')).progress).toMatchObject({ state: 'finished', stale: false });
  });

  it('counts the plates that are finished: each plate once, and not one that was called failed', async () => {
    const token = await bridgeToken();
    const plate = (type: string, job: number, n: number, minutes: number, data?: Record<string, unknown>) =>
      jobEvent(type, REQUEST, data, job, { plate: n, at: minutesLater(minutes) });
    await sendEvents(token, [
      plate('job_started', 41, 1, 0),
      plate('job_completed', 41, 1, 30, { open_jobs: 2 }),
      plate('job_started', 42, 2, 35),
      plate('job_completed', 42, 2, 60, { open_jobs: 1 }),
    ]);
    expect((await live('lea')).plates_done).toBe(2);
    await sendEvents(token, [
      plate('job_outcome', 42, 2, 61, { outcome: 'bad' }),
      // Plate 1 a second time: still one plate.
      plate('job_started', 43, 1, 70),
      plate('job_completed', 43, 1, 95, { open_jobs: 1 }),
    ]);
    expect((await live('lea')).plates_done).toBe(1);
  });

  it('`revision` changes with the status, a machine job and a booking – and with nothing else', async () => {
    const token = await bridgeToken();
    const seen = new Set<string>();
    const next = async (what: string) => {
      const { revision } = await live('lea');
      expect(seen.has(revision), what).toBe(false);
      seen.add(revision);
      return revision;
    };
    const same = async (what: string, revision: string) =>
      expect((await live('lea')).revision, what).toBe(revision);

    const first = await next('at the start');
    await same('a second read', first);
    // Snapshots come every 30 seconds: they are no reason to load the request again.
    await store(token, snapshot());
    await same('a snapshot', first);

    await sendEvents(token, [jobEvent('job_started', REQUEST)]);
    const started = await next('the start of a print');
    await store(token, snapshot({ percent: 60, captured_at: minutesLater(20) }));
    await same('another snapshot', started);

    // An event that changes no status still changes its machine job.
    await env.DB.prepare("UPDATE bridge_jobs SET updated_at = '2026-12-18T00:00:00Z'").run();
    const before = await next('a machine job set back in time');
    await sendEvents(token, [
      jobEvent('job_completed', REQUEST, { open_jobs: 1 }, 41, { at: minutesLater(40) }),
    ]);
    expect((await live('lea')).revision).not.toBe(before);
    await next('the end of a plate');

    await sendBookings(token, [booking({ request_id: REQUEST, spool_id: 7, grams: 12 })]);
    await next('a booking');
    await setByHand(REQUEST, 'done', minutesLater(50));
    await next('a status set by hand');
  });

  it('is for the owner and for admins; for anybody else the request does not exist', async () => {
    const token = await bridgeToken();
    await sendEvents(token, [jobEvent('job_started', REQUEST)]);
    await store(token, snapshot());

    expect((await live('admin')).progress?.percent).toBe(42);
    for (const id of [REQUEST, 999]) {
      const res = await call(`/api/jobs/${id}/progress`, { cookie: await loginAs('max') });
      expect(res.status, `#${id} for Max`).toBe(404);
      const { error } = await json<ErrorResponse>(res);
      // The same answer for a request of somebody else and for one nobody has.
      expect(error).toEqual({ code: 'not_found', message: expect.stringContaining(String(id)) });
    }
    expect((await call(`/api/jobs/${REQUEST}/progress`)).status).toBe(401);
    expect((await call('/api/jobs/abc/progress', { cookie: await loginAs('lea') })).status).toBe(400);
    // The owner's own API token reads it too (an agent that tells its person how far the print is).
    const own = await call(`/api/jobs/3/progress`, { token: await createToken('max'), origin: null });
    expect(own.status).toBe(200);
    // The token of the bridge reports; it does not read requests.
    expect((await asBridge(token, `/api/jobs/${REQUEST}/progress`)).status).toBe(403);
  });

  it('costs one statement that reads a handful of rows', async () => {
    const token = await bridgeToken();
    const plate = (type: string, job: number, n: number, minutes: number, data?: Record<string, unknown>) =>
      jobEvent(type, REQUEST, data, job, { plate: n, at: minutesLater(minutes) });
    // A request with three plates and four bookings, in a database with other requests' records around it.
    await sendEvents(token, [
      plate('job_started', 41, 1, 0),
      plate('job_completed', 41, 1, 30, { open_jobs: 2 }),
      plate('job_started', 42, 2, 35),
      plate('job_completed', 42, 2, 60, { open_jobs: 1 }),
      plate('job_started', 43, 3, 65),
    ]);
    await sendEvents(token, [
      jobEvent('job_started', 3, undefined, 50),
      jobEvent('job_started', 4, undefined, 51),
    ]);
    await sendBookings(token, [
      booking({ request_id: REQUEST, spool_id: 7, grams: 12, job_id: 41 }),
      booking({ request_id: REQUEST, spool_id: 8, grams: 3, job_id: 41 }),
      booking({ request_id: REQUEST, spool_id: 7, grams: 20, job_id: 42 }),
      booking({ request_id: 3, spool_id: 7, grams: 5, job_id: 50 }),
    ]);
    await store(token, snapshot({ job_id: 43 }));
    await store(token, snapshot({ job_id: 50 }), 3);

    const result = await env.DB.prepare(LIVE_SQL).bind(REQUEST, 3, 0).run<{ plates_done: number }>();
    expect(result.results).toHaveLength(1);
    expect(result.results[0]?.plates_done).toBe(2);
    // Rows read per call of the open page (measured: 15 here, with three plates and three bookings). The number
    // grows with the plates and bookings of the one request, never with the size of the app.
    expect(result.meta.rows_read).toBeLessThanOrEqual(16);
    // A request with one machine job and no booking, the usual case: 4 rows.
    const plain = await env.DB.prepare(LIVE_SQL).bind(4, 1, 1).run();
    expect(plain.meta.rows_read).toBeLessThanOrEqual(6);
  });
});

describe('the history says which lines the printer wrote', () => {
  it('a status the printer reported carries the id of its report; a person’s line has none', async () => {
    const token = await bridgeToken();
    const started = jobEvent('job_started', REQUEST);
    await sendEvents(token, [started]);
    await setByHand(REQUEST, 'queued', minutesLater(5));
    const res = await call(`/api/jobs/${REQUEST}/events`, { cookie: await loginAs('lea') });
    const { events } = await json<{ events: JobEvent[] }>(res);
    expect(
      events.filter((e) => e.kind === 'status').map((e) => [e.status, e.user_name, e.bridge_event_id]),
    ).toEqual([
      ['printing', null, started.id],
      ['queued', 'Admin', null],
    ]);
  });
});

describe('GET /api/admin/jobs/{id}/bridge-events', () => {
  const reports = async (id = REQUEST) => {
    const res = await call(`/api/admin/jobs/${id}/bridge-events`, { cookie: await loginAs('admin') });
    expect(res.status).toBe(200);
    return (await json<{ events: BridgeReport[] }>(res)).events;
  };

  it('tells why a request is back in the queue, report by report', async () => {
    const token = await bridgeToken();
    const plate = (type: string, job: number, n: number, minutes: number, data?: Record<string, unknown>) =>
      jobEvent(type, REQUEST, data, job, { plate: n, at: minutesLater(minutes) });
    const sent = [
      plate('job_started', 41, 1, 0),
      plate('job_failed', 41, 1, 10, { open_jobs: 1, reason: 'print_failed' }),
      plate('job_started', 42, 2, 15),
      plate('job_completed', 42, 2, 60, { open_jobs: 0 }),
      plate('job_outcome', 42, 2, 61, { outcome: 'good' }),
    ];
    await sendEvents(token, sent);
    // A report about another request, and a notice without one, are not part of it.
    await sendEvents(token, [jobEvent('job_started', 3, undefined, 50)]);

    const list = await reports();
    expect(list.map((r) => [r.type, r.plate, r.result, r.status_before, r.status_after])).toEqual([
      ['job_started', 1, 'applied', 'queued', 'printing'],
      ['job_failed', 1, 'applied', 'printing', 'queued'],
      ['job_started', 2, 'applied', 'queued', 'printing'],
      // The last plate is finished, and plate 1 is still missing: back to the queue.
      ['job_completed', 2, 'applied', 'printing', 'queued'],
      ['job_outcome', 2, 'applied', 'queued', 'queued'],
    ]);
    expect(list[1]).toEqual({
      id: sent[1]?.id,
      type: 'job_failed',
      job_id: 41,
      filename: 'bracket.gcode.3mf',
      plate: 1,
      occurred_at: minutesLater(10),
      received_at: expect.stringMatching(/^20\d\d-/),
      result: 'applied',
      reason: null,
      status_before: 'printing',
      status_after: 'queued',
      failure_reason: 'print_failed',
      outcome: null,
      open_jobs: 1,
    });
    expect(list[4]).toMatchObject({ outcome: 'good', failure_reason: null, open_jobs: null });
  });

  it('shows what was ignored and why: a person had set the status, or the request was closed', async () => {
    const token = await bridgeToken();
    await setByHand(REQUEST, 'done', minutesLater(30));
    await sendEvents(token, [
      jobEvent('job_started', REQUEST, undefined, 41, { at: minutesLater(0) }),
      jobEvent('job_started', 7),
    ]);
    expect((await reports()).map((r) => [r.type, r.result, r.reason, r.status_after])).toEqual([
      ['job_started', 'ignored', 'superseded', null],
    ]);
    expect((await reports(7)).map((r) => [r.result, r.reason])).toEqual([['ignored', 'request_closed']]);
  });

  it('a request without reports has an empty list; one that does not exist is a 404', async () => {
    expect(await reports(3)).toEqual([]);
    expect(await reports(PAPER)).toEqual([]);
    const res = await call('/api/admin/jobs/999/bridge-events', { cookie: await loginAs('admin') });
    expect(res.status).toBe(404);
  });

  it('is for admins only: not for the owner of the request, and not for the bridge', async () => {
    const token = await bridgeToken();
    await sendEvents(token, [jobEvent('job_started', REQUEST)]);
    const path = `/api/admin/jobs/${REQUEST}/bridge-events`;
    expect((await call(path, { cookie: await loginAs('lea') })).status).toBe(403);
    expect((await call(path, { cookie: await loginAs('max') })).status).toBe(403);
    expect((await call(path)).status).toBe(401);
    expect((await asBridge(token, path)).status).toBe(403);
    expect((await asBridge(await createToken('admin'), path)).status).toBe(200);
  });
});
