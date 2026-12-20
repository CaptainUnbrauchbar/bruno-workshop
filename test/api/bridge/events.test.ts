// POST /api/bridge/events: a request follows its machine jobs, every event exactly once.
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BridgeEventResult } from '../../../src/shared/bridgeChannel';
import type { ErrorResponse, JobList } from '../../../src/shared/schemas';
import { receiveEvents } from '../../../src/worker/services/bridge/events';
import { stubOutbound } from '../helpers';
import {
  appClockAt,
  asBridge,
  bridgeToken,
  call,
  count,
  history,
  jobEvent,
  json,
  loginAs,
  minutesLater,
  request,
  sendEvents,
  setByHand,
  uuid,
} from './helpers';

// The events arrive soon after they happened, as from a bridge that is online (late ones: lateEvents.test.ts).
beforeEach(() => appClockAt(10));

// Seed: #2 (Lea), #3 (Max) and #4 (Admin) wait, #1 (Max) is printing (set by the admin, days before the events).
const QUEUED = 2;
const PRINTING = 1;

/** Job `jobId` printing `plate` of the request's file, `minutes` after the first event of the test. */
const plateEvent = (
  type: string,
  requestId: number,
  jobId: number,
  plate: number,
  minutes: number,
  data?: Record<string, unknown>,
) => jobEvent(type, requestId, data, jobId, { plate, at: minutesLater(minutes) });

// Public key and auth secret of a browser (test vector from RFC 8291), as in push.test.ts.
const KEYS = {
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
};
const subscribe = (cookie: string, endpoint: string) =>
  call('/api/push/subscriptions', { method: 'POST', cookie, body: { endpoint, keys: KEYS } });
const pushService = () => stubOutbound(() => new Response(null, { status: 201 }));

describe('a request follows its job', () => {
  it('started: the waiting request is printing, with a line in its history by nobody', async () => {
    const token = await bridgeToken();
    const event = jobEvent('job_started', QUEUED, { estimated_seconds: 5400 });
    const [result] = await sendEvents(token, [event]);
    expect(result).toEqual({
      id: event.id,
      result: 'applied',
      duplicate: false,
      request: { id: QUEUED, status: 'printing', changed: true },
    });

    const job = await request(QUEUED);
    expect(job).toMatchObject({ status: 'printing', started_at: '2026-12-18T14:03:00Z', finished_at: null });
    expect(job.queue_position).toBeNull();
    expect(job.machine.jobs).toEqual([
      expect.objectContaining({
        job_id: 41,
        filename: 'bracket.gcode.3mf',
        plate: 1,
        state: 'printing',
        started_at: '2026-12-18T14:03:00Z',
        ended_at: null,
      }),
    ]);
    expect((await history(QUEUED)).at(-1)).toMatchObject({
      kind: 'status',
      status: 'printing',
      user_id: null,
      user_name: null,
      body: null,
    });
  });

  it('completed with nothing else queued: done, without a deduction of its own', async () => {
    const token = await bridgeToken();
    const [result] = await sendEvents(token, [
      jobEvent('job_completed', PRINTING, {
        open_jobs: 0,
        print_seconds: 5321,
        energy: { wh: 412.5, cost_eur: 0.14, eur_per_kwh: 0.34 },
      }),
    ]);
    expect(result?.request).toEqual({ id: PRINTING, status: 'done', changed: true });

    const job = await request(PRINTING);
    expect(job).toMatchObject({
      status: 'done',
      finished_at: '2026-12-18T14:03:00Z',
      started_at: '2026-12-12T08:00:00Z',
      filament_deducted: false,
      filament_used_g: null,
    });
    expect(job.machine.jobs).toEqual([
      expect.objectContaining({
        state: 'completed',
        ended_at: '2026-12-18T14:03:00Z',
        print_seconds: 5321,
        energy_wh: 412.5,
        energy_cost_eur: 0.14,
      }),
    ]);
    expect(job.machine.totals).toMatchObject({ energy_wh: 412.5, energy_cost_eur: 0.14 });
    // The spool of the request was not touched: only a booking deducts.
    expect(
      (await env.DB.prepare('SELECT quantity FROM items WHERE id = 7').first<{ quantity: number }>())
        ?.quantity,
    ).toBe(930);
  });

  it('several jobs: the request is done when the last one completes, and a later job opens it again', async () => {
    const token = await bridgeToken();
    const plate = (type: string, jobId: number, data?: Record<string, unknown>) =>
      jobEvent(type, QUEUED, data, jobId);

    // Plate 1 prints and completes while plate 2 still waits in the bridge: in production, not done.
    await sendEvents(token, [plate('job_started', 41)]);
    const [first] = await sendEvents(token, [plate('job_completed', 41, { open_jobs: 1 })]);
    expect(first?.request).toEqual({ id: QUEUED, status: 'printing', changed: false });
    expect((await request(QUEUED)).status).toBe('printing');

    // Plate 2: no second "printing" line, then done.
    const [second] = await sendEvents(token, [plate('job_started', 42)]);
    expect(second?.request).toEqual({ id: QUEUED, status: 'printing', changed: false });
    const [last] = await sendEvents(token, [plate('job_completed', 42, { open_jobs: 0 })]);
    expect(last?.request).toEqual({ id: QUEUED, status: 'done', changed: true });
    expect((await history(QUEUED)).filter((e) => e.kind === 'status').map((e) => e.status)).toEqual([
      'printing',
      'done',
    ]);

    // A reprint queued afterwards: printing again, and done again.
    await sendEvents(token, [plate('job_started', 43)]);
    expect((await request(QUEUED)).status).toBe('printing');
    await sendEvents(token, [plate('job_completed', 43, { open_jobs: 0 })]);
    const job = await request(QUEUED);
    expect(job.status).toBe('done');
    expect(job.machine.jobs.map((j) => [j.job_id, j.state])).toEqual([
      [41, 'completed'],
      [42, 'completed'],
      [43, 'completed'],
    ]);
  });

  it('a completed job of a request that still waited: straight to done, or printing when more follow', async () => {
    const token = await bridgeToken();
    const [more] = await sendEvents(token, [jobEvent('job_completed', QUEUED, { open_jobs: 2 })]);
    expect(more?.request).toEqual({ id: QUEUED, status: 'printing', changed: true });
    const [done] = await sendEvents(token, [jobEvent('job_completed', 3, { open_jobs: 0 })]);
    expect(done?.request).toEqual({ id: 3, status: 'done', changed: true });
  });

  it('failed: back to the front of the queue, with a line in the language of the owner', async () => {
    const token = await bridgeToken();
    // Max reads German.
    await env.DB.prepare("UPDATE users SET language = 'de' WHERE id = 2").run();
    const [, result] = await sendEvents(token, [
      jobEvent('job_started', PRINTING),
      jobEvent('job_failed', PRINTING, { open_jobs: 0, reason: 'print_failed', printed_share: 0.42 }),
    ]);
    expect(result?.request).toEqual({ id: PRINTING, status: 'queued', changed: true });

    const job = await request(PRINTING);
    expect(job).toMatchObject({ status: 'queued', queue_position: 1, started_at: null, finished_at: null });
    expect(job.machine.jobs[0]).toMatchObject({ state: 'failed', failure_reason: 'print_failed' });
    expect((await history(PRINTING)).at(-1)).toMatchObject({
      kind: 'status',
      status: 'queued',
      user_id: null,
      body: 'Der Druck ist fehlgeschlagen.',
    });
    // The line counts as unread for the owner.
    const mine = await json<JobList>(await call('/api/jobs', { cookie: await loginAs('max') }));
    expect(mine.jobs.find((j) => j.id === PRINTING)?.unread_count).toBe(1);
  });

  it('cancelled: back to the queue as well, with its own line', async () => {
    const token = await bridgeToken();
    await sendEvents(token, [
      jobEvent('job_started', PRINTING),
      jobEvent('job_cancelled', PRINTING, { open_jobs: 1, printed_share: 0.1 }),
    ]);
    expect((await request(PRINTING)).status).toBe('queued');
    expect((await history(PRINTING)).at(-1)?.body).toBe('The print was cancelled.');
  });

  it('a job that failed before it printed leaves the waiting request alone: no line, no change', async () => {
    const token = await bridgeToken();
    const lines = await count('job_events');
    const [result] = await sendEvents(token, [
      jobEvent('job_failed', QUEUED, { open_jobs: 0, reason: 'start_timeout' }),
    ]);
    expect(result).toMatchObject({
      result: 'applied',
      request: { id: QUEUED, status: 'queued', changed: false },
    });
    const job = await request(QUEUED);
    expect(job).toMatchObject({ status: 'queued', queue_position: 1 });
    expect(job.machine.jobs[0]).toMatchObject({ state: 'failed', failure_reason: 'start_timeout' });
    expect(await count('job_events')).toBe(lines);
  });

  it('a plate that never printed does not take back a request, whatever its status', async () => {
    appClockAt(50);
    const pushes = pushService();
    await subscribe(await loginAs('lea'), 'https://push.test/lea');
    const token = await bridgeToken();
    // Plate 1 prints while the job of plate 2 is cancelled in the bridge's queue: the request keeps printing.
    await sendEvents(token, [plateEvent('job_started', QUEUED, 41, 1, 0)]);
    const lines = await count('job_events');
    const [cancelled] = await sendEvents(token, [
      plateEvent('job_cancelled', QUEUED, 42, 2, 5, { open_jobs: 1 }),
    ]);
    expect(cancelled).toMatchObject({
      result: 'applied',
      request: { id: QUEUED, status: 'printing', changed: false },
    });
    // Plate 1 is finished and the request is done; a job of plate 2 then fails before it prints (the upload,
    // the start): nothing came off the machine, so the finished request is not sent back to the queue.
    await sendEvents(token, [plateEvent('job_completed', QUEUED, 41, 1, 40, { open_jobs: 0 })]);
    expect((await request(QUEUED)).status).toBe('done');
    const sent = pushes.length;
    const [failed] = await sendEvents(token, [
      plateEvent('job_failed', QUEUED, 43, 2, 45, { open_jobs: 0, reason: 'upload_failed' }),
    ]);
    expect(failed).toMatchObject({
      result: 'applied',
      request: { id: QUEUED, status: 'done', changed: false },
    });
    const job = await request(QUEUED);
    expect(job).toMatchObject({ status: 'done', finished_at: minutesLater(40) });
    // What the bridge said about the jobs is kept; the history has the two lines of plate 1 only.
    expect(job.machine.jobs.map((j) => [j.job_id, j.state, j.started_at])).toEqual([
      [41, 'completed', minutesLater(0)],
      [42, 'cancelled', null],
      [43, 'failed', null],
    ]);
    expect(await count('job_events')).toBe(lines + 1);
    expect(pushes).toHaveLength(sent);
  });

  it('“failed” at the plate takes a done request back; “came out well” only records it', async () => {
    const token = await bridgeToken();
    await sendEvents(token, [jobEvent('job_completed', PRINTING, { open_jobs: 0 })]);
    const [good] = await sendEvents(token, [jobEvent('job_outcome', PRINTING, { outcome: 'good' })]);
    expect(good?.request).toEqual({ id: PRINTING, status: 'done', changed: false });
    expect((await request(PRINTING)).machine.jobs[0]).toMatchObject({ state: 'completed', outcome: 'good' });

    const [bad] = await sendEvents(token, [jobEvent('job_outcome', PRINTING, { outcome: 'bad' })]);
    expect(bad?.request).toEqual({ id: PRINTING, status: 'queued', changed: true });
    const job = await request(PRINTING);
    expect(job).toMatchObject({ status: 'queued', queue_position: 1, finished_at: null });
    expect(job.machine.jobs[0]).toMatchObject({ state: 'completed', outcome: 'bad' });
    expect((await history(PRINTING)).at(-1)?.body).toBe('The print did not come out well.');
  });

  it('removed: the last open job is gone – done when something was printed, otherwise waiting again', async () => {
    const token = await bridgeToken();
    // Request 2: plate 1 completed, plate 2 (job 42) is deleted from the bridge's queue.
    await sendEvents(token, [
      jobEvent('job_started', QUEUED, undefined, 41),
      jobEvent('job_completed', QUEUED, { open_jobs: 1 }, 41),
    ]);
    const [kept] = await sendEvents(token, [jobEvent('job_removed', QUEUED, { open_jobs: 1 }, 43)]);
    expect(kept?.request).toEqual({ id: QUEUED, status: 'printing', changed: false });
    const [done] = await sendEvents(token, [jobEvent('job_removed', QUEUED, { open_jobs: 0 }, 42)]);
    expect(done?.request).toEqual({ id: QUEUED, status: 'done', changed: true });

    // Request 1 is printing by hand and nothing of it was printed by the bridge: it waits again.
    const [back] = await sendEvents(token, [jobEvent('job_removed', PRINTING, { open_jobs: 0 }, 50)]);
    expect(back?.request).toEqual({ id: PRINTING, status: 'queued', changed: true });
    expect((await history(PRINTING)).at(-1)?.body).toBe('The print was taken out of the printer queue.');
    // A removed job never printed: the app keeps no row for it.
    expect((await request(PRINTING)).machine.jobs).toEqual([]);
  });

  it('the time of the machine counts, but never a time ahead of the app', async () => {
    const token = await bridgeToken();
    const event = { ...jobEvent('job_started', QUEUED), occurred_at: '2999-01-01T00:00:00.123Z' };
    await sendEvents(token, [event]);
    const job = await request(QUEUED);
    expect(job.started_at).toMatch(/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    expect(job.started_at).toBe(job.status_changed_at);
  });
});

describe('a request with several plates is done when every plate is', () => {
  it('done is held back while a plate that failed has not been printed again', async () => {
    const token = await bridgeToken();
    // Plate 1 fails; the bridge goes on with plate 2, the last job it holds for the request.
    appClockAt(65);
    const results = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_failed', QUEUED, 41, 1, 10, { open_jobs: 1, reason: 'print_failed' }),
      plateEvent('job_started', QUEUED, 42, 2, 15),
      plateEvent('job_completed', QUEUED, 42, 2, 60, { open_jobs: 0 }),
    ]);
    expect(results.map((r) => r.request?.status)).toEqual(['printing', 'queued', 'printing', 'queued']);
    expect(results.at(-1)?.request).toEqual({ id: QUEUED, status: 'queued', changed: true });
    expect((await request(QUEUED)).finished_at).toBeNull();
    expect((await history(QUEUED)).at(-1)).toMatchObject({
      kind: 'status',
      status: 'queued',
      user_id: null,
      body: 'Not complete yet: a part that failed still has to be printed again.',
    });

    // The reprint of plate 1 (a new job of the same file and plate) completes: now it is done.
    appClockAt(115);
    const reprint = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 43, 1, 70),
      plateEvent('job_completed', QUEUED, 43, 1, 110, { open_jobs: 0 }),
    ]);
    expect(reprint.map((r) => r.request?.status)).toEqual(['printing', 'done']);
    expect((await request(QUEUED)).finished_at).toBe(minutesLater(110));
  });

  it('the same for a cancelled plate and for one a person called failed at the plate', async () => {
    const token = await bridgeToken();
    const results = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_completed', QUEUED, 41, 1, 30, { open_jobs: 2 }),
      plateEvent('job_outcome', QUEUED, 41, 1, 31, { outcome: 'bad' }),
      plateEvent('job_started', QUEUED, 42, 2, 35),
      plateEvent('job_cancelled', QUEUED, 42, 2, 40, { open_jobs: 1 }),
    ]);
    expect(results.map((r) => r.request?.status)).toEqual([
      'printing',
      'printing',
      'queued',
      'printing',
      'queued',
    ]);
    // Plate 3 completes as the last job: plates 1 and 2 are still missing.
    const [, third] = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 43, 3, 45),
      plateEvent('job_completed', QUEUED, 43, 3, 80, { open_jobs: 0 }),
    ]);
    expect(third?.request).toEqual({ id: QUEUED, status: 'queued', changed: true });
    // Plate 2 again: one is still missing. Then plate 1: done.
    const [, second] = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 44, 2, 90),
      plateEvent('job_completed', QUEUED, 44, 2, 120, { open_jobs: 0 }),
    ]);
    expect(second?.request?.status).toBe('queued');
    const [, first] = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 45, 1, 130),
      plateEvent('job_completed', QUEUED, 45, 1, 160, { open_jobs: 0 }),
    ]);
    expect(first?.request).toEqual({ id: QUEUED, status: 'done', changed: true });
  });

  it('a start that arrives after the end of its job opens nothing again: a line, nothing else', async () => {
    appClockAt(70);
    const token = await bridgeToken();
    // The start was parked at the bridge; the end arrived first.
    const start = plateEvent('job_started', QUEUED, 41, 1, 0);
    const [ended] = await sendEvents(token, [
      plateEvent('job_completed', QUEUED, 41, 1, 60, { open_jobs: 0 }),
    ]);
    expect(ended?.request?.status).toBe('done');
    const lines = (await history(QUEUED)).length;

    // An admin sends the parked start again.
    const [late] = await sendEvents(token, [start]);
    expect(late).toMatchObject({
      result: 'applied',
      request: { id: QUEUED, status: 'done', changed: false },
    });
    const job = await request(QUEUED);
    expect(job.status).toBe('done');
    expect(job.machine.jobs).toMatchObject([
      { job_id: 41, state: 'completed', started_at: null, ended_at: minutesLater(60) },
    ]);
    const after = await history(QUEUED);
    expect(after).toHaveLength(lines + 1);
    expect(after.at(-1)).toMatchObject({
      kind: 'status',
      status: 'done',
      user_id: null,
      body: "The printer's start of a print arrived after its end: nothing changed.",
    });
  });

  it('a late start after a failed copy and a completed second one keeps the request done', async () => {
    appClockAt(70);
    const token = await bridgeToken();
    const results = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_failed', QUEUED, 41, 1, 10, { open_jobs: 0, reason: 'print_failed' }),
      // The copy that replaces it: its start was parked, its end came.
      plateEvent('job_completed', QUEUED, 42, 1, 60, { open_jobs: 0 }),
    ]);
    expect(results.map((r) => r.request?.status)).toEqual(['printing', 'queued', 'done']);

    // Both starts are sent again: the one of the completed copy and the one of the failed job.
    const late = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 42, 1, 20),
      plateEvent('job_started', QUEUED, 41, 1, 0),
    ]);
    expect(late.map((r) => [r.result, r.request?.status, r.request?.changed])).toEqual([
      ['applied', 'done', false],
      ['applied', 'done', false],
    ]);
    const job = await request(QUEUED);
    expect(job.status).toBe('done');
    expect(job.machine.jobs.map((m) => [m.job_id, m.state])).toEqual([
      [41, 'failed'],
      [42, 'completed'],
    ]);
  });

  it('a job removed before a loss counts as removed before it, also from a bridge whose clock is ahead', async () => {
    const token = await bridgeToken();
    // Three copies of plate 1 queued together; the bridge's clock is an hour ahead of the app's.
    const ahead = (minutes: number) =>
      new Date(Date.now() + (60 + minutes) * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const event = (type: string, jobId: number, minutes: number, data?: Record<string, unknown>) =>
      jobEvent(type, QUEUED, data, jobId, { plate: 1, at: ahead(minutes) });
    await sendEvents(token, [event('job_started', 41, -30)]);
    const removed = event('job_removed', 42, -25, { open_jobs: 2 });
    await sendEvents(token, [removed]);
    // It arrived a minute before the loss.
    await env.DB.prepare('UPDATE bridge_events SET received_at = ? WHERE id = ?')
      .bind(new Date(Date.now() - 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z'), removed.id)
      .run();
    // Copy 1 fails while copy 3 is still held; copy 3 was queued with it, so it is no replacement.
    const results = await sendEvents(token, [
      event('job_failed', 41, -20, { open_jobs: 1, reason: 'print_failed' }),
      event('job_started', 43, -15),
      event('job_completed', 43, -5, { open_jobs: 0 }),
    ]);
    expect(results.map((r) => r.request?.status)).toEqual(['queued', 'printing', 'queued']);
    expect((await history(QUEUED)).at(-1)?.body).toBe(
      'Not complete yet: a part that failed still has to be printed again.',
    );
  });

  it('a plate that never printed, or printed under another request, holds nothing back', async () => {
    const token = await bridgeToken();
    // The job of plate 2 failed before it printed; request 3 has a failed plate of its own.
    await sendEvents(token, [
      plateEvent('job_failed', QUEUED, 42, 2, 0, { open_jobs: 1, reason: 'upload_failed' }),
      plateEvent('job_started', 3, 50, 1, 1),
      plateEvent('job_failed', 3, 50, 1, 5, { open_jobs: 0, reason: 'print_failed' }),
    ]);
    const [, done] = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 10),
      plateEvent('job_completed', QUEUED, 41, 1, 50, { open_jobs: 0 }),
    ]);
    expect(done?.request).toEqual({ id: QUEUED, status: 'done', changed: true });
  });

  it('a person who sets the status after the failure has decided: nothing is held back any more', async () => {
    const token = await bridgeToken();
    await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_failed', QUEUED, 41, 1, 10, { open_jobs: 1, reason: 'print_failed' }),
    ]);
    // The part of plate 1 is usable after all, or it is printed again from another file: a person says so.
    await setByHand(QUEUED, 'printing', minutesLater(12));
    const [, done] = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 42, 2, 15),
      plateEvent('job_completed', QUEUED, 42, 2, 60, { open_jobs: 0 }),
    ]);
    expect(done?.request).toEqual({ id: QUEUED, status: 'done', changed: true });
  });

  it('the other choice, keep: the request stays in production instead of going back to the queue', async () => {
    const events = [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_failed', QUEUED, 41, 1, 10, { open_jobs: 1, reason: 'print_failed' }),
      plateEvent('job_started', QUEUED, 42, 2, 15),
      plateEvent('job_completed', QUEUED, 42, 2, 60, { open_jobs: 0 }),
    ].map((event) => ({ ...event, id: uuid() }));
    const outcome = await receiveEvents(env.DB, events, new Date(), 'keep');
    expect(outcome.failure).toBeNull();
    expect(outcome.results.map((r) => r.request?.status)).toEqual([
      'printing',
      'printing',
      'printing',
      'printing',
    ]);
    const lines = (await history(QUEUED)).filter((e) => e.kind === 'status');
    expect(lines.map((e) => [e.status, e.body])).toEqual([
      ['printing', null],
      ['printing', 'The print failed.'],
    ]);
  });
});

describe('a request does not stay printing with nothing printing', () => {
  it('the last open job never starts: the request goes back to the queue and says why', async () => {
    const pushes = pushService();
    await subscribe(await loginAs('lea'), 'https://push.test/lea');
    const token = await bridgeToken();
    // Plate 1 is finished, plate 2 is still to come: in production.
    await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_completed', QUEUED, 41, 1, 40, { open_jobs: 1 }),
    ]);
    expect((await request(QUEUED)).status).toBe('printing');
    const sent = pushes.length;

    // The job of plate 2 fails before it prints, and the bridge holds nothing else for the request.
    const [failed] = await sendEvents(token, [
      plateEvent('job_failed', QUEUED, 42, 2, 45, { open_jobs: 0, reason: 'start_timeout' }),
    ]);
    expect(failed?.request).toEqual({ id: QUEUED, status: 'queued', changed: true });
    const job = await request(QUEUED);
    expect(job).toMatchObject({ status: 'queued', queue_position: 1, started_at: null, finished_at: null });
    expect((await history(QUEUED)).at(-1)).toMatchObject({
      kind: 'status',
      status: 'queued',
      user_id: null,
      body: 'A print did not start, and nothing else is queued at the printer.',
    });
    expect(pushes).toHaveLength(sent + 1);

    // Plate 2 is queued again and prints: nothing was lost, so the request is done.
    const again = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 43, 2, 60),
      plateEvent('job_completed', QUEUED, 43, 2, 90, { open_jobs: 0 }),
    ]);
    expect(again.map((r) => r.request?.status)).toEqual(['printing', 'done']);
  });

  it('the same for a job cancelled during its upload, in the language of the owner', async () => {
    const token = await bridgeToken();
    await env.DB.prepare("UPDATE users SET language = 'de' WHERE id = 3").run();
    await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_completed', QUEUED, 41, 1, 40, { open_jobs: 1 }),
    ]);
    const [cancelled] = await sendEvents(token, [
      plateEvent('job_cancelled', QUEUED, 42, 2, 41, { open_jobs: 0 }),
    ]);
    expect(cancelled?.request).toEqual({ id: QUEUED, status: 'queued', changed: true });
    expect((await history(QUEUED)).at(-1)?.body).toBe(
      'Ein Druck ist nicht gestartet, und am Drucker ist nichts weiter eingeplant.',
    );
  });

  it('with other jobs still open, or a request that is not printing, nothing changes', async () => {
    const token = await bridgeToken();
    const lines = await count('job_events');
    // Waiting: its only job fails before the start.
    const [waiting] = await sendEvents(token, [
      plateEvent('job_failed', QUEUED, 41, 1, 0, { open_jobs: 0, reason: 'upload_failed' }),
    ]);
    expect(waiting?.request).toEqual({ id: QUEUED, status: 'queued', changed: false });
    expect(await count('job_events')).toBe(lines);

    // Printing, and another job is still queued.
    await sendEvents(token, [plateEvent('job_started', QUEUED, 42, 1, 5)]);
    const [open] = await sendEvents(token, [
      plateEvent('job_cancelled', QUEUED, 43, 2, 10, { open_jobs: 1 }),
    ]);
    expect(open?.request).toEqual({ id: QUEUED, status: 'printing', changed: false });

    // Done: a late job that never starts does not take it back.
    await sendEvents(token, [plateEvent('job_completed', QUEUED, 42, 1, 50, { open_jobs: 0 })]);
    const [done] = await sendEvents(token, [
      plateEvent('job_failed', QUEUED, 44, 2, 55, { open_jobs: 0, reason: 'start_timeout' }),
    ]);
    expect(done?.request).toEqual({ id: QUEUED, status: 'done', changed: false });
  });

  it('the other choice, keep: the status stays and the line says that nothing is queued', async () => {
    const events = [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_completed', QUEUED, 41, 1, 40, { open_jobs: 1 }),
      plateEvent('job_failed', QUEUED, 42, 2, 45, { open_jobs: 0, reason: 'start_timeout' }),
    ].map((event) => ({ ...event, id: uuid() }));
    const outcome = await receiveEvents(env.DB, events, new Date(), 'keep');
    expect(outcome.results.at(-1)?.request).toEqual({ id: QUEUED, status: 'printing', changed: false });
    expect((await history(QUEUED)).at(-1)?.body).toBe(
      'A print did not start, and nothing else is queued at the printer.',
    );
  });
});

describe('copies of a plate as several jobs', () => {
  it('two copies, the first fails: the second does not make the request done, a third job does', async () => {
    const token = await bridgeToken();
    const results = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      // Copy 2 is queued already when copy 1 fails.
      plateEvent('job_failed', QUEUED, 41, 1, 10, { open_jobs: 1, reason: 'print_failed' }),
      plateEvent('job_started', QUEUED, 42, 1, 15),
      plateEvent('job_completed', QUEUED, 42, 1, 50, { open_jobs: 0 }),
    ]);
    expect(results.map((r) => r.request?.status)).toEqual(['printing', 'queued', 'printing', 'queued']);
    expect((await history(QUEUED)).at(-1)?.body).toBe(
      'Not complete yet: a part that failed still has to be printed again.',
    );
    // The replacement of the failed copy, queued after the failure.
    const third = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 43, 1, 60),
      plateEvent('job_completed', QUEUED, 43, 1, 95, { open_jobs: 0 }),
    ]);
    expect(third.map((r) => r.request?.status)).toEqual(['printing', 'done']);
  });

  it('three copies, the second fails: done only after a fourth job', async () => {
    const token = await bridgeToken();
    const results = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_completed', QUEUED, 41, 1, 30, { open_jobs: 2 }),
      plateEvent('job_started', QUEUED, 42, 1, 35),
      plateEvent('job_failed', QUEUED, 42, 1, 45, { open_jobs: 1, reason: 'print_failed' }),
    ]);
    expect(results.map((r) => r.request?.status)).toEqual(['printing', 'printing', 'printing', 'queued']);
    const last = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 43, 1, 50),
      plateEvent('job_completed', QUEUED, 43, 1, 80, { open_jobs: 0 }),
    ]);
    expect(last.map((r) => r.request?.status)).toEqual(['printing', 'queued']);
    const fourth = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 44, 1, 90),
      plateEvent('job_completed', QUEUED, 44, 1, 120, { open_jobs: 0 }),
    ]);
    expect(fourth.map((r) => r.request?.status)).toEqual(['printing', 'done']);
  });

  it('three copies, two fail: one reprint is not enough, each lost copy needs its own', async () => {
    const token = await bridgeToken();
    await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_failed', QUEUED, 41, 1, 10, { open_jobs: 2, reason: 'print_failed' }),
      plateEvent('job_started', QUEUED, 42, 1, 15),
      plateEvent('job_cancelled', QUEUED, 42, 1, 20, { open_jobs: 1 }),
    ]);
    const third = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 43, 1, 25),
      plateEvent('job_completed', QUEUED, 43, 1, 55, { open_jobs: 0 }),
    ]);
    expect(third.at(-1)?.request?.status).toBe('queued');
    // One reprint, with nothing else queued.
    const fourth = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 44, 1, 60),
      plateEvent('job_completed', QUEUED, 44, 1, 90, { open_jobs: 0 }),
    ]);
    expect(fourth.at(-1)?.request?.status).toBe('queued');
    const fifth = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 45, 1, 100),
      plateEvent('job_completed', QUEUED, 45, 1, 130, { open_jobs: 0 }),
    ]);
    expect(fifth.at(-1)?.request).toEqual({ id: QUEUED, status: 'done', changed: true });
  });

  it('a second copy that was called bad at the plate: the same count', async () => {
    const token = await bridgeToken();
    const results = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_completed', QUEUED, 41, 1, 30, { open_jobs: 1 }),
      // Copy 1 did not come out well; copy 2 was queued anyway.
      plateEvent('job_outcome', QUEUED, 41, 1, 31, { outcome: 'bad' }),
      plateEvent('job_started', QUEUED, 42, 1, 35),
      plateEvent('job_completed', QUEUED, 42, 1, 65, { open_jobs: 0 }),
    ]);
    expect(results.map((r) => r.request?.status)).toEqual([
      'printing',
      'printing',
      'queued',
      'printing',
      'queued',
    ]);
    const [, replaced] = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 43, 1, 70),
      plateEvent('job_completed', QUEUED, 43, 1, 100, { open_jobs: 0 }),
    ]);
    expect(replaced?.request?.status).toBe('done');
  });

  it('a job that was queued at the failure and then removed is not mistaken for the reprint', async () => {
    const token = await bridgeToken();
    await sendEvents(token, [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      // Plate 2 (job 42) is queued when plate 1 fails …
      plateEvent('job_failed', QUEUED, 41, 1, 10, { open_jobs: 1, reason: 'print_failed' }),
      // … and is then taken out of the queue; plate 1 is queued again as job 43.
      plateEvent('job_removed', QUEUED, 42, 2, 12, { open_jobs: 1 }),
    ]);
    const reprint = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 43, 1, 20),
      plateEvent('job_completed', QUEUED, 43, 1, 50, { open_jobs: 0 }),
    ]);
    expect(reprint.map((r) => r.request?.status)).toEqual(['printing', 'done']);
  });
});

describe('the clocks of the bridge and the app', () => {
  const sendAt = async (token: string, event: unknown, bridgeTime: string | undefined) => {
    const res = await asBridge(token, '/api/bridge/events', {
      method: 'POST',
      body: { events: [event] },
      headers: bridgeTime === undefined ? {} : { 'X-Bridge-Time': bridgeTime },
    });
    expect(res.status).toBe(200);
    return (await json<{ results: BridgeEventResult[] }>(res)).results[0];
  };
  /** The clock of a bridge that is `minutes` behind the app (negative: ahead), right now. */
  const bridgeClock = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  it('a bridge three minutes behind: its fresh event is not thrown away as late', async () => {
    const token = await bridgeToken();
    // A person sets the request to printing at minute 10 (by the app's clock).
    await setByHand(QUEUED, 'printing', minutesLater(10));
    // One minute later the print ends. The bridge, three minutes behind, writes minute 8.
    const fresh = () => plateEvent('job_completed', QUEUED, 41, 1, 8, { open_jobs: 0 });

    // Without the header the times are compared as they are: it looks older than the person's change.
    expect(await sendAt(token, fresh(), undefined)).toMatchObject({
      result: 'ignored',
      reason: 'superseded',
    });
    expect((await request(QUEUED)).status).toBe('printing');
    // With the bridge's clock the app knows it happened at minute 11.
    expect(await sendAt(token, fresh(), bridgeClock(3))).toMatchObject({
      result: 'applied',
      request: { id: QUEUED, status: 'done', changed: true },
    });
    // What is stored stays the bridge's own time.
    const job = await request(QUEUED);
    expect(job.machine.jobs[0]).toMatchObject({ job_id: 41, ended_at: minutesLater(8) });
  });

  it('a bridge three minutes ahead: its late event does not slip past a person’s decision', async () => {
    const token = await bridgeToken();
    await sendEvents(token, [plateEvent('job_started', QUEUED, 41, 1, 0)]);
    // A person puts the request back at minute 10. The print had ended a minute before, at minute 9 – the
    // bridge, three minutes ahead, wrote minute 12.
    await setByHand(QUEUED, 'queued', minutesLater(10));
    const late = () => plateEvent('job_completed', QUEUED, 41, 1, 12, { open_jobs: 0 });

    expect(await sendAt(token, late(), bridgeClock(-3))).toMatchObject({
      result: 'ignored',
      reason: 'superseded',
    });
    expect((await request(QUEUED)).status).toBe('queued');
    // Without the header it would have gone through: that is why the bridge sends it.
    expect(await sendAt(token, late(), undefined)).toMatchObject({
      result: 'applied',
      request: { status: 'done' },
    });
  });

  it('the offset is that of the clock, not of the event: an event that waited for hours is judged the same', async () => {
    const token = await bridgeToken();
    await setByHand(QUEUED, 'printing', minutesLater(10));
    // Delivered now, hours after it happened, by a bridge that is three minutes behind – then as now.
    const waited = plateEvent('job_completed', QUEUED, 41, 1, 5, { open_jobs: 0 });
    expect(await sendAt(token, waited, bridgeClock(3))).toMatchObject({
      result: 'ignored',
      reason: 'superseded',
    });
    const after = plateEvent('job_completed', QUEUED, 41, 1, 7, { open_jobs: 0 });
    expect(await sendAt(token, after, bridgeClock(3))).toMatchObject({ result: 'applied' });
  });

  it('a loss is compared with a person’s change by the app’s clock too', async () => {
    const token = await bridgeToken();
    // A person sets the request to printing at minute 10. The bridge is ten minutes behind and says so with every
    // call: plate 1 starts at minute 10, the bridge writes minute 0.
    await setByHand(QUEUED, 'printing', minutesLater(10));
    await sendAt(token, plateEvent('job_started', QUEUED, 41, 1, 0), bridgeClock(10));
    // Plate 1 fails at minute 11; the bridge writes minute 1.
    const failed = plateEvent('job_failed', QUEUED, 41, 1, 1, { open_jobs: 1, reason: 'print_failed' });
    expect(await sendAt(token, failed, bridgeClock(10))).toMatchObject({
      result: 'applied',
      request: { status: 'queued' },
    });
    // Plate 2 completes as the last job: the part of plate 1 was lost after the person's change, it is missing.
    await sendAt(token, plateEvent('job_started', QUEUED, 42, 2, 2), bridgeClock(10));
    const completed = plateEvent('job_completed', QUEUED, 42, 2, 30, { open_jobs: 0 });
    expect(await sendAt(token, completed, bridgeClock(10))).toMatchObject({
      result: 'applied',
      request: { status: 'queued' },
    });
  });

  it('a header the app cannot read, or one more than a day off, is as good as none – never an error', async () => {
    const token = await bridgeToken();
    await setByHand(QUEUED, 'printing', minutesLater(10));
    const event = () => plateEvent('job_completed', QUEUED, 41, 1, 8, { open_jobs: 1 });
    for (const header of [
      'yesterday',
      '',
      '2026-12-18 14:03',
      '1766066580',
      bridgeClock(25 * 60),
      bridgeClock(-25 * 60),
    ]) {
      expect(await sendAt(token, event(), header), header).toMatchObject({
        result: 'ignored',
        reason: 'superseded',
      });
    }
    // Just inside the bound it counts: 23 hours behind moves the event far past the person's change.
    expect(await sendAt(token, event(), bridgeClock(23 * 60))).toMatchObject({ result: 'applied' });
  });
});

describe('a person decides last', () => {
  it('the outage: events of a print that a person has dealt with by hand since change nothing', async () => {
    const pushes = pushService();
    await subscribe(await loginAs('lea'), 'https://push.test/lea');
    const token = await bridgeToken();
    // The app was unreachable. The print started and ended at the machine; the admin, who saw the part, set the
    // request to printing and then to done by hand. Then the bridge's outbox delivers what it kept.
    appClockAt(58);
    await setByHand(QUEUED, 'printing', minutesLater(5));
    await setByHand(QUEUED, 'done', minutesLater(55));
    const before = await request(QUEUED);
    const lines = await count('job_events');
    const sent = pushes.length;

    const late = [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_completed', QUEUED, 41, 1, 50, { open_jobs: 0 }),
    ];
    const results = await sendEvents(token, late);
    expect(results).toEqual(
      late.map((event) => ({ id: event.id, result: 'ignored', duplicate: false, reason: 'superseded' })),
    );
    const after = await request(QUEUED);
    expect(after).toMatchObject({
      status: 'done',
      started_at: before.started_at,
      finished_at: before.finished_at,
      status_changed_at: before.status_changed_at,
    });
    // No line, no push; what the events say about the machine is kept and shown.
    expect(await count('job_events')).toBe(lines);
    expect(pushes).toHaveLength(sent);
    expect(after.machine.jobs).toMatchObject([
      { job_id: 41, state: 'completed', started_at: minutesLater(0), ended_at: minutesLater(50) },
    ]);
    // A repeat is told the same.
    expect(await sendEvents(token, late)).toEqual(results.map((r) => ({ ...r, duplicate: true })));
    expect(await count('bridge_events')).toBe(2);
  });

  it('a request put back by hand is not started or finished again by the print before', async () => {
    const token = await bridgeToken();
    // The part was no good; the admin put the request back in the queue while the app could not be reached.
    await sendEvents(token, [plateEvent('job_started', QUEUED, 41, 1, 0)]);
    await setByHand(QUEUED, 'queued', minutesLater(60));
    const late = await sendEvents(token, [
      plateEvent('job_completed', QUEUED, 41, 1, 50, { open_jobs: 0 }),
      plateEvent('job_outcome', QUEUED, 41, 1, 52, { outcome: 'bad' }),
    ]);
    expect(late.map((r) => [r.result, r.reason])).toEqual([
      ['ignored', 'superseded'],
      ['ignored', 'superseded'],
    ]);
    expect((await request(QUEUED)).status).toBe('queued');

    // What happens after the person's change counts again: the next print of it starts and ends.
    const next = await sendEvents(token, [
      plateEvent('job_started', QUEUED, 42, 1, 61),
      plateEvent('job_completed', QUEUED, 42, 1, 100, { open_jobs: 0 }),
    ]);
    expect(next.map((r) => [r.result, r.request?.status])).toEqual([
      ['applied', 'printing'],
      ['applied', 'done'],
    ]);
  });

  it('only older events: one from the very second of the change, or after it, runs its rule', async () => {
    const token = await bridgeToken();
    await setByHand(QUEUED, 'printing', minutesLater(10));
    const [older] = await sendEvents(token, [
      jobEvent('job_completed', QUEUED, { open_jobs: 0 }, 41, { at: '2026-12-18T14:12:59.999Z' }),
    ]);
    expect(older).toMatchObject({ result: 'ignored', reason: 'superseded' });
    const [same] = await sendEvents(token, [
      jobEvent('job_completed', QUEUED, { open_jobs: 0 }, 41, { at: minutesLater(10) }),
    ]);
    expect(same?.request).toEqual({ id: QUEUED, status: 'done', changed: true });
  });

  it('a status an event set is no decision of a person: the events of a backlog follow each other', async () => {
    const token = await bridgeToken();
    // Delivered hours late and one by one: each line the app writes is younger than the next event.
    const backlog = [
      plateEvent('job_started', QUEUED, 41, 1, 0),
      plateEvent('job_failed', QUEUED, 41, 1, 10, { open_jobs: 0, reason: 'print_failed' }),
      plateEvent('job_started', QUEUED, 42, 1, 20),
      plateEvent('job_completed', QUEUED, 42, 1, 60, { open_jobs: 0 }),
    ];
    const statuses: (string | undefined)[] = [];
    for (const event of backlog) statuses.push((await sendEvents(token, [event]))[0]?.request?.status);
    expect(statuses).toEqual(['printing', 'queued', 'printing', 'done']);
    const lines = await env.DB.prepare(
      "SELECT status, user_id, bridge_event_id FROM job_events WHERE job_id = ? AND kind = 'status' ORDER BY id",
    )
      .bind(QUEUED)
      .all<{ status: string; user_id: number | null; bridge_event_id: string | null }>();
    expect(lines.results).toEqual(
      backlog.map((event, i) => ({ status: statuses[i], user_id: null, bridge_event_id: event.id })),
    );
  });

  it('a change by a person whose account is gone is still a person’s', async () => {
    const token = await bridgeToken();
    await setByHand(QUEUED, 'printing', minutesLater(10));
    // The history keeps the line of a deleted account without its author.
    await env.DB.prepare('UPDATE job_events SET user_id = NULL WHERE job_id = ?').bind(QUEUED).run();
    const [late] = await sendEvents(token, [plateEvent('job_completed', QUEUED, 41, 1, 5, { open_jobs: 0 })]);
    expect(late).toMatchObject({ result: 'ignored', reason: 'superseded' });
    expect((await request(QUEUED)).status).toBe('printing');
  });

  it('a message is no status change: it supersedes nothing', async () => {
    const token = await bridgeToken();
    const res = await call(`/api/admin/jobs/${QUEUED}`, {
      method: 'PATCH',
      cookie: await loginAs('admin'),
      body: { comment: 'Starts tonight.' },
    });
    expect(res.status).toBe(200);
    const [started] = await sendEvents(token, [jobEvent('job_started', QUEUED)]);
    expect(started?.request).toEqual({ id: QUEUED, status: 'printing', changed: true });
  });
});

describe('the other choice for a failed job: keep', () => {
  it('the request stays as it is and only gets the line; no push, since no status changed', async () => {
    const pushes = pushService();
    await subscribe(await loginAs('max'), 'https://push.test/max');
    const started = { ...jobEvent('job_started', PRINTING), id: uuid() };
    const event = {
      ...jobEvent('job_failed', PRINTING, { open_jobs: 0, reason: 'print_failed' }),
      id: uuid(),
    };
    // The service as the route calls it, with the other policy.
    const outcome = await receiveEvents(env.DB, [started, event], new Date(), 'keep');
    expect(outcome.results.at(-1)).toEqual({
      id: event.id,
      result: 'applied',
      duplicate: false,
      request: { id: PRINTING, status: 'printing', changed: false },
    });
    expect(outcome.pushes).toEqual([]);
    expect(outcome.failure).toBeNull();
    expect(pushes).toHaveLength(0);

    const job = await request(PRINTING);
    expect(job).toMatchObject({ status: 'printing', started_at: '2026-12-12T08:00:00Z' });
    expect(job.machine.jobs[0]).toMatchObject({ state: 'failed', failure_reason: 'print_failed' });
    expect((await history(PRINTING)).at(-1)).toMatchObject({
      kind: 'status',
      status: 'printing',
      user_id: null,
      body: 'The print failed.',
    });
  });
});

describe('requests the bridge cannot change', () => {
  it('closed, unknown and paper requests: ignored with the reason, nothing changes', async () => {
    const token = await bridgeToken();
    const events = [
      jobEvent('job_started', 7), // picked up
      jobEvent('job_completed', 8, { open_jobs: 0 }), // rejected
      jobEvent('job_started', 999), // no such request
      jobEvent('job_started', 5), // a paper request
      jobEvent('job_failed', 7, { open_jobs: 0, reason: 'print_failed' }),
    ];
    const results = await sendEvents(token, events);
    expect(results.map((r) => [r.result, r.reason])).toEqual([
      ['ignored', 'request_closed'],
      ['ignored', 'request_closed'],
      ['ignored', 'request_not_found'],
      ['ignored', 'request_not_3d'],
      ['ignored', 'request_closed'],
    ]);
    expect(results.every((r) => r.request === undefined && !r.duplicate)).toBe(true);
    expect((await request(7)).status).toBe('picked_up');
    expect((await request(8)).status).toBe('rejected');
    expect((await request(5)).status).toBe('queued');
    expect(await count('bridge_jobs')).toBe(0);
    // They are stored all the same: a repeat is a repeat.
    const again = await sendEvents(token, events);
    expect(again.map((r) => [r.result, r.reason, r.duplicate])).toEqual([
      ['ignored', 'request_closed', true],
      ['ignored', 'request_closed', true],
      ['ignored', 'request_not_found', true],
      ['ignored', 'request_not_3d', true],
      ['ignored', 'request_closed', true],
    ]);
    expect(await count('bridge_events')).toBe(5);
  });
});

describe('exactly once', () => {
  it('a repeat has no second effect and gets the first answer', async () => {
    const token = await bridgeToken();
    const started = jobEvent('job_started', QUEUED);
    const [first] = await sendEvents(token, [started]);
    const lines = await count('job_events');

    // The admin sets it back; the repeated "started" must not start it again.
    await call(`/api/admin/jobs/${QUEUED}`, {
      method: 'PATCH',
      cookie: await loginAs('admin'),
      body: { status: 'queued' },
    });
    const [again] = await sendEvents(token, [started]);
    // Word for word the first answer, also that it changed the status then.
    expect(first?.request).toEqual({ id: QUEUED, status: 'printing', changed: true });
    expect(again).toEqual({ ...first, duplicate: true });
    expect((await request(QUEUED)).status).toBe('queued');
    expect(await count('job_events')).toBe(lines + 1); // only the admin's line
    expect(await count('bridge_events')).toBe(1);
  });

  it('an id the app has acted on is always answered 200 with the first result, whatever comes with it', async () => {
    const token = await bridgeToken();
    const send = (events: unknown[], key?: string) =>
      asBridge(token, '/api/bridge/events', {
        method: 'POST',
        body: { events },
        headers: key === undefined ? {} : { 'Idempotency-Key': key },
      });
    const done = jobEvent('job_completed', QUEUED, { open_jobs: 0 });
    const first = (await sendEvents(token, [done]))[0];
    expect(first?.request).toEqual({ id: QUEUED, status: 'done', changed: true });
    const lines = await count('job_events');
    const repeat = { ...first, duplicate: true };

    // The bridge parks an entry on any 4xx for good, so a repeat must never get one: not when its fields no
    // longer fit their type, not when the body fails the first check, and not with the id in the header only.
    const { id, ...withoutId } = done;
    for (const res of [
      await send([{ ...done, data: {} }]),
      await send([{ ...done, data: { open_jobs: 'none' }, job: null }]),
      await send([{ ...done, occurred_at: 'yesterday' }]),
      await send([{ ...done, type: '' }]),
      await send([{ ...withoutId, occurred_at: 'yesterday' }], id),
    ]) {
      expect(res.status).toBe(200);
      expect((await json<{ results: BridgeEventResult[] }>(res)).results).toEqual([repeat]);
    }
    expect(await count('job_events')).toBe(lines);
    expect(await count('bridge_events')).toBe(1);

    // An id the app does not have gets no such favour, alone or next to a repeat.
    const fresh = { ...jobEvent('job_started', 3), occurred_at: 'yesterday' };
    for (const events of [[fresh], [done, fresh], [{ ...done, occurred_at: 'yesterday' }, fresh]]) {
      expect((await send(events)).status).toBe(400);
    }
    expect((await request(3)).status).toBe('queued');
  });

  it('the id counts in any case of its letters, and twice in one call', async () => {
    const token = await bridgeToken();
    const event = jobEvent('job_started', QUEUED);
    const results = await sendEvents(token, [event, { ...event, id: event.id.toUpperCase() }]);
    expect(results.map((r) => [r.id, r.duplicate])).toEqual([
      [event.id, false],
      [event.id, true],
    ]);
    expect(await count('bridge_events')).toBe(1);
  });

  it('the same event in two calls at the same moment: one effect', async () => {
    const token = await bridgeToken();
    await sendEvents(token, [jobEvent('job_started', PRINTING)]);
    const event = jobEvent('job_failed', PRINTING, { open_jobs: 0, reason: 'print_failed' });
    const lines = await count('job_events');
    const both = await Promise.all([sendEvents(token, [event]), sendEvents(token, [event])]);
    expect(both.map(([r]) => r?.result)).toEqual(['applied', 'applied']);
    // Both are told the same, whichever came first: one of them as a repeat.
    expect(both.map(([r]) => r?.request)).toEqual([
      { id: PRINTING, status: 'queued', changed: true },
      { id: PRINTING, status: 'queued', changed: true },
    ]);
    expect(both.map(([r]) => r?.duplicate).sort()).toEqual([false, true]);
    expect(await count('bridge_events')).toBe(2);
    expect(await count('job_events')).toBe(lines + 1);
    expect((await request(PRINTING)).status).toBe('queued');
  });

  it('the events of a call are applied in their order', async () => {
    const token = await bridgeToken();
    const results = await sendEvents(token, [
      jobEvent('job_started', QUEUED),
      jobEvent('job_completed', QUEUED, { open_jobs: 0 }),
      jobEvent('job_outcome', QUEUED, { outcome: 'bad' }),
      jobEvent('job_started', QUEUED, undefined, 42),
    ]);
    expect(results.map((r) => r.request?.status)).toEqual(['printing', 'done', 'queued', 'printing']);
    expect((await history(QUEUED)).filter((e) => e.kind === 'status').map((e) => e.status)).toEqual([
      'printing',
      'done',
      'queued',
      'printing',
    ]);
  });

  it('an event the app fails on: the call fails, nothing of it is kept, and the repeat goes through', async () => {
    const token = await bridgeToken();
    // A statement in the middle of a job event's transaction fails: the transaction fails as a whole.
    await env.DB.prepare(
      "CREATE TRIGGER break_bridge_jobs BEFORE INSERT ON bridge_jobs BEGIN SELECT RAISE(ABORT, 'broken'); END",
    ).run();
    const events = [
      jobEvent('job_started', 999),
      jobEvent('job_started', QUEUED),
      jobEvent('job_started', 3),
    ];
    const send = () => asBridge(token, '/api/bridge/events', { method: 'POST', body: { events } });

    // 5xx: the bridge keeps the call and sends it again.
    const failed = await send();
    expect(failed.status).toBe(500);
    expect((await json<ErrorResponse>(failed)).error.code).toBe('internal');
    // Neither the status nor the inbox kept anything of the failed event, and nothing overtook it.
    const rows = () => env.DB.prepare('SELECT id, status FROM jobs WHERE id IN (2, 3) ORDER BY id').all();
    expect((await rows()).results).toEqual([
      { id: 2, status: 'queued' },
      { id: 3, status: 'queued' },
    ]);
    expect(await count('bridge_events')).toBe(1); // the one before it

    await env.DB.prepare('DROP TRIGGER break_bridge_jobs').run();
    const again = await send();
    expect(again.status).toBe(200);
    const { results } = await json<{ results: BridgeEventResult[] }>(again);
    expect(results.map((r) => [r.result, r.duplicate])).toEqual([
      ['ignored', true],
      ['applied', false],
      ['applied', false],
    ]);
    expect((await rows()).results).toEqual([
      { id: 2, status: 'printing' },
      { id: 3, status: 'printing' },
    ]);
  });

  it('the id may come as the header Idempotency-Key, as the outbox of the bridge sends it', async () => {
    const token = await bridgeToken();
    const { id, ...event } = jobEvent('job_started', QUEUED);
    const send = (events: unknown[], key?: string) =>
      asBridge(token, '/api/bridge/events', {
        method: 'POST',
        body: { events },
        headers: key === undefined ? {} : { 'Idempotency-Key': key },
      });

    const first = await send([event], id.toUpperCase());
    expect(first.status).toBe(200);
    expect((await json<{ results: BridgeEventResult[] }>(first)).results).toEqual([
      { id, result: 'applied', duplicate: false, request: { id: QUEUED, status: 'printing', changed: true } },
    ]);
    // The same key again, and the same id in the body: both are the repeat.
    for (const res of [await send([event], id), await send([{ ...event, id }])]) {
      expect((await json<{ results: BridgeEventResult[] }>(res)).results[0]).toMatchObject({
        id,
        result: 'applied',
        duplicate: true,
      });
    }
    expect(await count('bridge_events')).toBe(1);

    // The id of the body counts when both are there.
    const other = uuid();
    const both = await send([{ ...jobEvent('job_started', 3), id: other }], uuid());
    expect((await json<{ results: BridgeEventResult[] }>(both)).results[0]?.id).toBe(other);

    // Without any id, with a key that is none, or with one key for several events: refused.
    for (const res of [
      await send([event]),
      await send([event], 'entry-17'),
      await send([event, { ...event, type: 'job_removed', data: { open_jobs: 0 } }], uuid()),
    ]) {
      expect(res.status).toBe(400);
      const { error } = await json<ErrorResponse>(res);
      expect(error.code).toBe('validation_error');
      expect(error.details?.[0]?.path).toBe('events.0.id');
    }
    expect(await count('bridge_events')).toBe(2);
  });
});

describe('what the app does not act on', () => {
  it('an event of a type this app does not know is unsupported: answered, not stored, never an error', async () => {
    const token = await bridgeToken();
    const unknown = { ...jobEvent('bed_cooled', QUEUED), expires_at: '2999-01-01T00:00:00Z' };
    const odd = { id: uuid(), type: 'first_layer_done', occurred_at: '2026-12-18T14:03:00Z', data: 17 };
    const results = await sendEvents(token, [unknown, odd, jobEvent('job_started', QUEUED)]);
    expect(results.map((r) => [r.result, r.duplicate])).toEqual([
      ['unsupported', false],
      ['unsupported', false],
      ['applied', false],
    ]);
    expect(await count('bridge_events')).toBe(1);
    // Not stored: an app that learns the type later takes the event.
    expect((await sendEvents(token, [unknown]))[0]).toEqual({
      id: unknown.id,
      result: 'unsupported',
      duplicate: false,
    });
  });

  it('an event of a known type that does not fit is refused with its call, before anything is applied', async () => {
    const token = await bridgeToken();
    const send = (events: unknown[]) =>
      asBridge(token, '/api/bridge/events', { method: 'POST', body: { events } });
    const fine = jobEvent('job_started', QUEUED);
    const noCount = jobEvent('job_completed', QUEUED, { print_seconds: 12 });
    const cases: [unknown, string][] = [
      [noCount, 'events.1.data.open_jobs'],
      [
        {
          ...jobEvent('job_started', QUEUED),
          job: { id: 41, request_id: null, filename: 'a.gcode.3mf', plate: 1 },
        },
        'events.1.job.request_id',
      ],
      [{ id: uuid(), type: 'job_started', occurred_at: '2026-12-18T14:03:00Z' }, 'events.1.job'],
      [jobEvent('job_failed', QUEUED, { open_jobs: 0 }), 'events.1.data.reason'],
      [jobEvent('job_outcome', QUEUED, { outcome: 'fine' }), 'events.1.data.outcome'],
      // A notice always has a time to live.
      [{ id: uuid(), type: 'print_finished', occurred_at: '2026-12-18T14:03:00Z' }, 'events.1.expires_at'],
      [
        {
          id: uuid(),
          type: 'print_paused',
          occurred_at: '2026-12-18T14:03:00Z',
          expires_at: '2999-01-01T00:00:00Z',
          data: { cause: 'cat' },
        },
        'events.1.data.cause',
      ],
      [
        {
          id: uuid(),
          type: 'print_failed',
          occurred_at: '2026-12-18T14:03:00Z',
          expires_at: '2999-01-01T00:00:00Z',
          data: { reason: 'cat', print_error: null, message: null, name: null },
        },
        'events.1.data.reason',
      ],
    ];
    for (const [event, path] of cases) {
      const res = await send([fine, event]);
      expect(res.status, path).toBe(400);
      const { error } = await json<ErrorResponse>(res);
      expect(error.code).toBe('validation_error');
      expect(error.details?.map((d) => d.path)).toEqual([path]);
    }
    // The event that did fit was not applied either: the call is refused as a whole.
    expect(await count('bridge_events')).toBe(0);
    expect((await request(QUEUED)).status).toBe('queued');

    // Nothing was stored, so the corrected event with the same id is taken.
    const [fixed] = await sendEvents(token, [{ ...noCount, data: { open_jobs: 0 } }]);
    expect(fixed).toMatchObject({ result: 'applied', duplicate: false, request: { status: 'done' } });
  });

  it('harmless extras are no reason to refuse: an empty `data`, a time to live on a job event', async () => {
    // A refusal parks the event in the bridge's outbox for good, so only what cannot be understood is refused.
    const token = await bridgeToken();
    const results = await sendEvents(token, [
      { ...jobEvent('job_started', QUEUED), data: null },
      // A job event never expires, whatever comes with it: long past, null, or no time at all.
      { ...jobEvent('job_completed', QUEUED, { open_jobs: 1 }), expires_at: '2026-12-01T00:00:00Z' },
      { ...jobEvent('job_started', QUEUED, undefined, 42), expires_at: null },
      { ...jobEvent('job_completed', QUEUED, { open_jobs: 0 }, 42), expires_at: 'never' },
      { ...jobEvent('job_outcome', QUEUED, { outcome: 'good', note: 'x' }, 42), ...{ extra: { a: 1 } } },
    ]);
    expect(results.map((r) => [r.result, r.request?.status])).toEqual([
      ['applied', 'printing'],
      ['applied', 'printing'],
      ['applied', 'printing'],
      ['applied', 'done'],
      ['applied', 'done'],
    ]);
    expect(await count('bridge_events')).toBe(5);
    // A notice may come with an empty `data` as well.
    const [notice] = await sendEvents(token, [
      {
        id: uuid(),
        type: 'print_finished',
        occurred_at: '2026-12-18T14:03:00Z',
        expires_at: '2999-01-01T00:00:00Z',
        data: null,
      },
    ]);
    expect(notice).toMatchObject({ result: 'recorded', duplicate: false });
  });

  it('notices are stored for the pushes to come and change no request', async () => {
    const token = await bridgeToken();
    const soon = '2999-01-01T00:00:00Z';
    const base = { occurred_at: '2026-12-18T14:03:00Z', expires_at: soon };
    const finished = { ...base, id: uuid(), type: 'print_finished', job: null, data: { name: 'Benchy' } };
    const paused = {
      ...base,
      id: uuid(),
      type: 'print_paused',
      job: { id: 41, request_id: PRINTING, filename: 'a.gcode.3mf', plate: 1 },
      data: {
        cause: 'filament_runout',
        print_error: 50348044,
        message: { en: 'The print was stopped.', de: 'Der Druck wurde angehalten.' },
      },
    };
    const hms = {
      ...base,
      id: uuid(),
      type: 'hms_error',
      data: {
        code: '0700-2000-0002-0001',
        message: { en: 'AMS slot 1 filament has run out.', de: 'Das Filament in Slot 1 ist leer.' },
      },
    };
    const lines = await count('job_events');
    const results = await sendEvents(token, [finished, paused, hms]);
    expect(results).toEqual([
      { id: finished.id, result: 'recorded', duplicate: false },
      { id: paused.id, result: 'recorded', duplicate: false },
      { id: hms.id, result: 'recorded', duplicate: false },
    ]);
    expect((await request(PRINTING)).status).toBe('printing');
    expect(await count('job_events')).toBe(lines);
    const stored = await env.DB.prepare(
      "SELECT type, request_id, job_id, result, payload FROM bridge_events WHERE type = 'print_paused'",
    ).first<{ type: string; request_id: number; job_id: number; result: string; payload: string }>();
    expect(stored).toMatchObject({ request_id: PRINTING, job_id: 41, result: 'recorded' });
    expect(JSON.parse(stored?.payload ?? '{}')).toMatchObject({
      data: { cause: 'filament_runout', message: { de: 'Der Druck wurde angehalten.' } },
    });

    expect((await sendEvents(token, [hms]))[0]).toEqual({ id: hms.id, result: 'recorded', duplicate: true });
  });

  it('a failed print: the notice is recorded, and the failed machine job carries the printer’s error', async () => {
    const token = await bridgeToken();
    const job = { id: 41, request_id: PRINTING, filename: 'a.gcode.3mf', plate: 1 };
    const failed = {
      id: uuid(),
      type: 'print_failed',
      occurred_at: '2026-12-18T14:04:00Z',
      expires_at: '2999-01-01T00:00:00Z',
      job,
      data: {
        reason: 'error',
        print_error: 50364436,
        message: { en: 'The nozzle is clogged.', de: 'Die Düse ist verstopft.' },
        name: null,
      },
    };
    const results = await sendEvents(token, [
      jobEvent('job_started', PRINTING),
      jobEvent('job_failed', PRINTING, { open_jobs: 0, reason: 'print_failed' }),
      failed,
    ]);
    expect(results[2]).toEqual({ id: failed.id, result: 'recorded', duplicate: false });
    // The notice changes no request: the job event moved it back into the queue.
    const detail = await request(PRINTING);
    expect(detail.status).toBe('queued');
    expect(detail.machine.jobs[0]).toMatchObject({
      state: 'failed',
      failure_reason: 'print_failed',
      print_error: {
        code: 50364436,
        message: { en: 'The nozzle is clogged.', de: 'Die Düse ist verstopft.' },
      },
    });

    // Another plate's job without a notice has none; a notice with neither code nor text gives none either.
    await sendEvents(token, [
      jobEvent('job_started', PRINTING, undefined, 42),
      jobEvent('job_failed', PRINTING, { open_jobs: 0, reason: 'start_timeout' }, 42),
      {
        ...failed,
        id: uuid(),
        job: { ...job, id: 43 },
        data: { reason: 'unknown', print_error: null, message: null, name: null },
      },
    ]);
    const jobs = (await request(PRINTING)).machine.jobs;
    expect(jobs.find((j) => j.job_id === 42)?.print_error).toBeNull();
    expect(jobs.find((j) => j.job_id === 41)?.print_error?.code).toBe(50364436);
  });

  it('a failed print without a job is recorded with what was printed', async () => {
    const token = await bridgeToken();
    const failed = {
      id: uuid(),
      type: 'print_failed',
      occurred_at: '2026-12-18T14:04:00Z',
      expires_at: '2999-01-01T00:00:00Z',
      job: null,
      data: { reason: 'filament_runout', print_error: null, message: null, name: 'Benchy' },
    };
    expect(await sendEvents(token, [failed])).toEqual([
      { id: failed.id, result: 'recorded', duplicate: false },
    ]);
  });

  it('a notice past its time is expired: answered as done with, not stored', async () => {
    const token = await bridgeToken();
    const late = {
      id: uuid(),
      type: 'print_paused',
      occurred_at: '2026-12-01T14:03:00Z',
      expires_at: '2026-12-01T15:03:00Z',
      data: { cause: 'user' },
    };
    expect(await sendEvents(token, [late])).toEqual([{ id: late.id, result: 'expired', duplicate: false }]);
    expect(await count('bridge_events')).toBe(0);
  });

  it('a call that does not fit is refused: too many, none, a bad id, a bad time, too large', async () => {
    const token = await bridgeToken();
    const send = (events: unknown) =>
      asBridge(token, '/api/bridge/events', { method: 'POST', body: { events } });
    const five = Array.from({ length: 5 }, () => jobEvent('job_started', 999));
    expect((await send(five)).status).toBe(200);
    for (const events of [
      [...five, jobEvent('job_started', 999)],
      [],
      [{ ...jobEvent('job_started', QUEUED), id: 'not-a-uuid' }],
      [{ ...jobEvent('job_started', QUEUED), occurred_at: '18.12.2026 14:03' }],
      [{ ...jobEvent('job_started', QUEUED), type: '' }],
    ]) {
      const res = await send(events);
      expect(res.status).toBe(400);
      expect((await json<ErrorResponse>(res)).error.code).toBe('validation_error');
    }
    expect((await request(QUEUED)).status).toBe('queued');

    // Not JSON at all, or not sent as JSON.
    const text = new TextEncoder().encode(JSON.stringify({ events: [jobEvent('job_started', QUEUED)] }));
    const plain = await call('/api/bridge/events', {
      method: 'POST',
      token,
      origin: null,
      raw: { data: text, type: 'text/plain' },
    });
    expect(plain.status).toBe(415);
    expect((await json<ErrorResponse>(plain)).error.code).toBe('validation_error');
    const broken = await call('/api/bridge/events', {
      method: 'POST',
      token,
      origin: null,
      raw: { data: new TextEncoder().encode('{"events": ['), type: 'application/json' },
    });
    expect(broken.status).toBe(400);
    expect((await json<ErrorResponse>(broken)).error.code).toBe('validation_error');
    expect((await request(QUEUED)).status).toBe('queued');

    // More than 64 KiB is refused before anything is read.
    const big = await send([{ ...jobEvent('job_started', QUEUED), data: { filler: 'x'.repeat(70_000) } }]);
    expect(big.status).toBe(413);
    expect((await json<ErrorResponse>(big)).error.code).toBe('validation_error');
  });
});

describe('the status push', () => {
  it('goes to the owner once per call, for the status the request has in the end', async () => {
    const pushes = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('lea'), 'https://push.test/lea');

    // Started and finished while the internet was down: one push, not two.
    const events = [jobEvent('job_started', QUEUED), jobEvent('job_completed', QUEUED, { open_jobs: 0 })];
    await sendEvents(token, events);
    expect(pushes.map((p) => p.url)).toEqual(['https://push.test/lea']);
    expect(pushes[0]?.headers.get('Topic')).toBe('job-2');

    // A repeat sends none.
    await sendEvents(token, events);
    expect(pushes).toHaveLength(1);

    // An event that changes nothing sends none either.
    await sendEvents(token, [jobEvent('job_outcome', QUEUED, { outcome: 'good' })]);
    expect(pushes).toHaveLength(1);

    // A status that is back where it was before the call: none.
    await sendEvents(token, [
      jobEvent('job_started', QUEUED, undefined, 42),
      jobEvent('job_completed', QUEUED, { open_jobs: 0 }, 42),
    ]);
    expect(pushes).toHaveLength(1);
  });

  it('reaches the owner also when the request is the own one of the admin behind the token', async () => {
    const pushes = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('admin'), 'https://push.test/admin');
    // Request #4 belongs to the admin who made the bridge token.
    await sendEvents(token, [jobEvent('job_started', 4)]);
    expect(pushes.map((p) => p.url)).toEqual(['https://push.test/admin']);
  });

  it('one push per request when a call changes several', async () => {
    const pushes = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('lea'), 'https://push.test/lea');
    await subscribe(await loginAs('max'), 'https://push.test/max');
    await sendEvents(token, [
      jobEvent('job_started', QUEUED),
      jobEvent('job_started', PRINTING, undefined, 40),
      jobEvent('job_failed', PRINTING, { open_jobs: 0, reason: 'print_failed' }, 40),
    ]);
    expect(pushes.map((p) => p.url).sort()).toEqual(['https://push.test/lea', 'https://push.test/max']);
  });
});
