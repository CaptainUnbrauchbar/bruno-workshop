// PUT /api/bridge/requests/{id}/progress: the latest progress of a request's print (AP-47), read by its owner and
// by admins in GET /api/jobs/{id} and by nobody else.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { BridgeProgressResult, JobDetail } from '../../../src/shared/bridgeChannel';
import type { ErrorResponse, JobList } from '../../../src/shared/schemas';
import {
  asBridge,
  bridgeToken,
  call,
  count,
  jobEvent,
  json,
  loginAs,
  minutesLater,
  request,
  sendEvents,
  setByHand,
} from './helpers';

// Seed: request #2 belongs to Lea and waits; #3 belongs to Max.
const REQUEST = 2;

const snapshot = (overrides: Record<string, unknown> = {}) => ({
  job_id: 41,
  state: 'printing',
  percent: 42,
  layer: 120,
  total_layers: 300,
  remaining_minutes: 95,
  expected_end_at: '2026-12-18T15:38:00Z',
  captured_at: '2026-12-18T14:03:00Z',
  ...overrides,
});

const put = (token: string, id: number, body: unknown) =>
  asBridge(token, `/api/bridge/requests/${id}/progress`, { method: 'PUT', body });

async function store(token: string, body: unknown, id = REQUEST): Promise<BridgeProgressResult> {
  const res = await put(token, id, body);
  expect(res.status).toBe(200);
  return json<BridgeProgressResult>(res);
}

describe('the progress of a request', () => {
  it('is stored and shown with the request, and carries nothing else', async () => {
    const token = await bridgeToken();
    // What does not belong to the snapshot is dropped, whatever the bridge sends.
    const sent = snapshot({ nozzle_temp: 220, camera: 'rtsps://printer', ams: [{ slot: 1 }] });
    expect(await store(token, sent)).toEqual({ stored: true });

    const { machine } = await request(REQUEST);
    expect(machine.progress).toEqual({
      job_id: 41,
      state: 'printing',
      percent: 42,
      layer: 120,
      total_layers: 300,
      remaining_minutes: 95,
      expected_end_at: '2026-12-18T15:38:00Z',
      captured_at: '2026-12-18T14:03:00Z',
      received_at: expect.stringMatching(/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ$/),
      stale: false,
    });
    const row = await env.DB.prepare('SELECT * FROM bridge_progress').first<Record<string, unknown>>();
    expect(Object.keys(row ?? {}).sort()).toEqual([
      'captured_at',
      'expected_end_at',
      'job_id',
      'layer',
      'percent',
      'received_at',
      'remaining_minutes',
      'request_id',
      'state',
      'total_layers',
    ]);
    // It may arrive before the "started" of its job: the request still waits.
    expect((await request(REQUEST)).status).toBe('queued');
  });

  it('values the bridge does not know are null, never 0', async () => {
    const token = await bridgeToken();
    await store(
      token,
      snapshot({
        state: 'preparing',
        percent: null,
        layer: null,
        total_layers: null,
        remaining_minutes: null,
        expected_end_at: null,
        captured_at: '2026-12-18T14:03:00.250Z',
      }),
    );
    expect((await request(REQUEST)).machine.progress).toMatchObject({
      state: 'preparing',
      percent: null,
      layer: null,
      total_layers: null,
      remaining_minutes: null,
      expected_end_at: null,
      captured_at: '2026-12-18T14:03:00Z',
    });
  });

  it('only the latest counts: a newer one replaces it, an older one is not stored', async () => {
    const token = await bridgeToken();
    await store(token, snapshot());
    expect(await store(token, snapshot({ percent: 43, captured_at: '2026-12-18T14:03:30Z' }))).toEqual({
      stored: true,
    });
    expect(await store(token, snapshot({ percent: 41, captured_at: '2026-12-18T14:02:30Z' }))).toEqual({
      stored: false,
      reason: 'older',
    });
    expect((await request(REQUEST)).machine.progress).toMatchObject({
      percent: 43,
      captured_at: '2026-12-18T14:03:30Z',
    });
    expect(
      (await env.DB.prepare('SELECT count(*) AS n FROM bridge_progress').first<{ n: number }>())?.n,
    ).toBe(1);
  });

  it('a bridge clock ahead of the app counts as the arrival, so the snapshots after it was set right are stored', async () => {
    const token = await bridgeToken();
    const now = Date.now();
    const at = (ms: number) => new Date(now + ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
    // Ten minutes ahead: stored as taken when it arrived (to the second).
    expect(await store(token, snapshot({ percent: 50, captured_at: at(10 * 60_000) }))).toEqual({
      stored: true,
    });
    const ahead = (await request(REQUEST)).machine.progress;
    expect(Date.parse(ahead?.captured_at ?? '')).toBeLessThanOrEqual(Date.now());
    expect(Date.parse(ahead?.captured_at ?? '')).toBeGreaterThanOrEqual(now - 2_000);
    // The clock was set right: the next snapshot is newer than the arrival and is stored.
    expect(await store(token, snapshot({ percent: 51, captured_at: at(5_000) }))).toEqual({ stored: true });
    expect((await request(REQUEST)).machine.progress).toMatchObject({ percent: 51, captured_at: at(5_000) });
    // A clock a few seconds ahead is the bridge's time as it is.
    expect(await store(token, snapshot({ percent: 52, captured_at: at(20_000) }))).toEqual({ stored: true });
    expect((await request(REQUEST)).machine.progress).toMatchObject({ percent: 52, captured_at: at(20_000) });
  });

  it('the end of a job stays the end: a late snapshot does not start it again, the next job does', async () => {
    const token = await bridgeToken();
    await store(token, snapshot({ state: 'finished', percent: 100, captured_at: '2026-12-18T15:40:00Z' }));
    expect(
      await store(token, snapshot({ state: 'printing', percent: 99, captured_at: '2026-12-18T15:40:05Z' })),
    ).toEqual({ stored: false, reason: 'ended' });
    expect((await request(REQUEST)).machine.progress).toMatchObject({ state: 'finished', percent: 100 });

    // Another job of the same request begins.
    expect(
      await store(
        token,
        snapshot({ job_id: 42, state: 'preparing', percent: 0, captured_at: '2026-12-18T16:00:00Z' }),
      ),
    ).toEqual({ stored: true });
    expect((await request(REQUEST)).machine.progress).toMatchObject({ job_id: 42, state: 'preparing' });
  });

  it('an event that ends the job ends its progress, also when the last snapshot was lost', async () => {
    const token = await bridgeToken();
    await store(token, snapshot({ percent: 97 }));
    // The end of another job of the request does not touch it.
    await sendEvents(token, [jobEvent('job_failed', REQUEST, { open_jobs: 1, reason: 'print_failed' }, 40)]);
    expect((await request(REQUEST)).machine.progress).toMatchObject({ job_id: 41, state: 'printing' });

    await sendEvents(token, [jobEvent('job_completed', REQUEST, { open_jobs: 0 }, 41)]);
    const done = await request(REQUEST);
    expect(done.status).toBe('done');
    expect(done.machine.progress).toMatchObject({ job_id: 41, state: 'finished', percent: 97, stale: false });

    await store(token, snapshot({ job_id: 43, percent: 5, captured_at: '2026-12-18T17:00:00Z' }), 3);
    await sendEvents(token, [jobEvent('job_cancelled', 3, { open_jobs: 0 }, 43)]);
    expect((await request(3)).machine.progress).toMatchObject({ job_id: 43, state: 'cancelled' });
  });

  it('a start clears what was captured before it: a bridge with a new database is not stuck at “finished”', async () => {
    const token = await bridgeToken();
    const at = (minutes: number) => ({ at: minutesLater(minutes) });
    // Job 41 of the request printed and finished.
    await sendEvents(token, [
      jobEvent('job_started', REQUEST, undefined, 41, at(0)),
      jobEvent('job_completed', REQUEST, { open_jobs: 0 }, 41, at(90)),
    ]);
    await store(token, snapshot({ state: 'finished', percent: 100, captured_at: minutesLater(90) }));

    // The bridge starts over with an empty database and counts its jobs from 1 again: the request is printed
    // once more as a job with the same number. Its snapshots look late to the stored end …
    const fresh = snapshot({ state: 'printing', percent: 3, captured_at: minutesLater(125) });
    expect(await store(token, fresh)).toEqual({ stored: false, reason: 'ended' });
    // … until the start of the job arrives: it clears the progress of the request.
    const [started] = await sendEvents(token, [jobEvent('job_started', REQUEST, undefined, 41, at(120))]);
    expect(started?.request).toEqual({ id: REQUEST, status: 'printing', changed: true });
    expect((await request(REQUEST)).machine.progress).toBeNull();
    expect(await store(token, fresh)).toEqual({ stored: true });
    expect((await request(REQUEST)).machine.progress).toMatchObject({
      job_id: 41,
      state: 'printing',
      percent: 3,
    });
  });

  it('a start clears the progress of the job before, and keeps what belongs to the job that starts', async () => {
    const token = await bridgeToken();
    const at = (minutes: number) => ({ at: minutesLater(minutes) });
    // The end of job 41 is what the request shows.
    await store(token, snapshot({ state: 'failed', percent: 40, captured_at: minutesLater(30) }));
    await sendEvents(token, [jobEvent('job_started', REQUEST, undefined, 42, at(60))]);
    expect((await request(REQUEST)).machine.progress).toBeNull();

    // A snapshot of the starting job that came before its event stays (the bridge prepares before it prints).
    await store(
      token,
      snapshot({ job_id: 43, state: 'preparing', percent: 0, captured_at: minutesLater(99) }),
    );
    await sendEvents(token, [jobEvent('job_started', REQUEST, undefined, 43, at(100))]);
    expect((await request(REQUEST)).machine.progress).toMatchObject({ job_id: 43, state: 'preparing' });

    // A start that arrives late, after the print it reports: what was captured since stays, also the end.
    await store(
      token,
      snapshot({ job_id: 44, state: 'finished', percent: 100, captured_at: minutesLater(200) }),
    );
    await sendEvents(token, [
      jobEvent('job_started', REQUEST, undefined, 44, at(150)),
      jobEvent('job_completed', REQUEST, { open_jobs: 0 }, 44, at(200)),
    ]);
    expect((await request(REQUEST)).machine.progress).toMatchObject({
      job_id: 44,
      state: 'finished',
      percent: 100,
    });
    // Another request is never touched.
    await store(token, snapshot({ job_id: 50, state: 'finished', captured_at: minutesLater(10) }), 3);
    await sendEvents(token, [jobEvent('job_started', REQUEST, undefined, 45, at(300))]);
    expect((await request(3)).machine.progress).toMatchObject({ job_id: 50, state: 'finished' });
  });

  it('an event a person has superseded still keeps the progress right', async () => {
    const token = await bridgeToken();
    await store(token, snapshot({ percent: 97, captured_at: minutesLater(40) }));
    await setByHand(REQUEST, 'done', minutesLater(60));
    const [late] = await sendEvents(token, [
      jobEvent('job_completed', REQUEST, { open_jobs: 0 }, 41, { at: minutesLater(45) }),
    ]);
    expect(late).toMatchObject({ result: 'ignored', reason: 'superseded' });
    expect((await request(REQUEST)).machine.progress).toMatchObject({ state: 'finished', percent: 97 });
  });

  it('goes stale by the clock of the app; the end of a job never does', async () => {
    const token = await bridgeToken();
    const longAgo = new Date(Date.now() - 121_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const justNow = new Date(Date.now() - 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const receivedAt = (value: string) =>
      env.DB.prepare('UPDATE bridge_progress SET received_at = ?').bind(value).run();

    await store(token, snapshot());
    await receivedAt(justNow);
    expect((await request(REQUEST)).machine.progress?.stale).toBe(false);
    await receivedAt(longAgo);
    expect((await request(REQUEST)).machine.progress).toMatchObject({ stale: true, percent: 42 });

    await store(token, snapshot({ state: 'paused', captured_at: '2026-12-18T14:04:00Z' }));
    await receivedAt(longAgo);
    expect((await request(REQUEST)).machine.progress).toMatchObject({ state: 'paused', stale: true });

    await store(token, snapshot({ state: 'failed', captured_at: '2026-12-18T14:05:00Z' }));
    await receivedAt('2026-12-01T00:00:00Z');
    expect((await request(REQUEST)).machine.progress).toMatchObject({ state: 'failed', stale: false });
  });

  it('a request that does not exist, or one for the paper printer: 404, nothing stored', async () => {
    const token = await bridgeToken();
    for (const id of [999, 5]) {
      const res = await put(token, id, snapshot());
      expect(res.status).toBe(404);
      expect((await json<ErrorResponse>(res)).error.code).toBe('not_found');
    }
    expect(
      (await env.DB.prepare('SELECT count(*) AS n FROM bridge_progress').first<{ n: number }>())?.n,
    ).toBe(0);
  });

  it('a snapshot that does not fit is refused', async () => {
    const token = await bridgeToken();
    for (const body of [
      snapshot({ percent: 101 }),
      snapshot({ percent: 41.5 }),
      snapshot({ state: 'heating' }),
      snapshot({ captured_at: undefined }),
      snapshot({ captured_at: 'now' }),
      snapshot({ job_id: 0 }),
      snapshot({ layer: -1 }),
      snapshot({ percent: undefined }),
    ]) {
      const res = await put(token, REQUEST, body);
      expect(res.status).toBe(400);
      expect((await json<ErrorResponse>(res)).error.code).toBe('validation_error');
    }
    expect((await put(token, 0, snapshot())).status).toBe(400);
    expect((await request(REQUEST)).machine.progress).toBeNull();
  });
});

describe('who reads it', () => {
  it('the owner and admins see the machine part; for anybody else the request does not exist', async () => {
    const token = await bridgeToken();
    await store(token, snapshot());
    await sendEvents(token, [jobEvent('job_started', REQUEST)]);

    const detail = (cookie: string) => call(`/api/jobs/${REQUEST}`, { cookie });
    for (const who of ['lea', 'admin'] as const) {
      const res = await detail(await loginAs(who));
      expect(res.status).toBe(200);
      const job = await json<JobDetail>(res);
      expect(job.machine.progress).toMatchObject({ percent: 42, state: 'printing' });
      expect(job.machine.jobs).toHaveLength(1);
    }
    // Max is neither the owner nor an admin.
    const max = await loginAs('max');
    const other = await detail(max);
    expect(other.status).toBe(404);
    expect(await other.text()).not.toContain('percent');

    // What friends get says nothing about the bridge: no address, no token, only the print.
    const text = await (await detail(await loginAs('lea'))).text();
    expect(text).not.toMatch(/pq_|token|https?:\/\/(?!www\.)/i);
  });

  it('the lists of requests do not carry it', async () => {
    const token = await bridgeToken();
    await store(token, snapshot());
    const mine = await json<JobList>(await call('/api/jobs', { cookie: await loginAs('lea') }));
    const all = await json<JobList>(await call('/api/admin/jobs', { cookie: await loginAs('admin') }));
    for (const job of [...mine.jobs, ...all.jobs]) {
      expect(job).not.toHaveProperty('machine');
    }
    expect(JSON.stringify([mine, all])).not.toContain('remaining_minutes');
  });

  it('a paper request has an empty machine part', async () => {
    const res = await call('/api/jobs/5', { cookie: await loginAs('lea') });
    expect((await json<JobDetail>(res)).machine).toEqual({
      progress: null,
      jobs: [],
      usage: [],
      totals: { grams: 0, filament_cost_eur: null, energy_wh: null, energy_cost_eur: null },
    });
  });

  it('what was shown goes with the request when it is deleted; the inbox keeps the ids', async () => {
    const token = await bridgeToken();
    const started = jobEvent('job_started', REQUEST);
    await store(token, snapshot());
    await sendEvents(token, [started]);
    const deleted = await call(`/api/jobs/${REQUEST}`, { method: 'DELETE', cookie: await loginAs('admin') });
    expect(deleted.status).toBe(204);

    expect(await count('bridge_jobs')).toBe(0);
    expect(
      (await env.DB.prepare('SELECT count(*) AS n FROM bridge_progress').first<{ n: number }>())?.n,
    ).toBe(0);
    // A repeat of the event is still a repeat, and a new event for the request finds none.
    const [again, next] = await sendEvents(token, [
      started,
      jobEvent('job_completed', REQUEST, { open_jobs: 0 }),
    ]);
    expect(again).toMatchObject({ result: 'applied', duplicate: true });
    expect(next).toMatchObject({ result: 'ignored', reason: 'request_not_found', duplicate: false });
    expect((await put(token, REQUEST, snapshot())).status).toBe(404);
  });
});
