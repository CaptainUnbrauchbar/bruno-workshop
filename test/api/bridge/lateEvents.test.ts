// Job events that arrive late (to-do app-late-event-push-bound): the bridge's outbox delivers what it kept during
// an outage, in order and however old. Each event is applied – the status and the history must be right – but one
// that arrives more than an hour after it happened sends no push, and its history line says so. Notices are judged
// by their own `expires_at`. Seed: #2 waits (Lea), #3 waits (Max), #4 waits (Admin).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { decryptPush, pushService, subscribe } from '../pushHelpers';
import {
  appClockAt,
  asBridge,
  bridgeToken,
  history,
  jobEvent,
  loginAs,
  minutesLater,
  request,
  sendEvents,
  uuid,
} from './helpers';
import type { BridgeEventResult } from '../../../src/shared/bridgeChannel';

const LEA = 2;
const MAX = 3;
const ADMIN = 4;

async function friendsSubscribed() {
  const calls = pushService();
  await subscribe(await loginAs('lea'), 'https://push.test/lea');
  await subscribe(await loginAs('max'), 'https://push.test/max');
  return calls;
}

const statusLines = async (id: number) =>
  (await history(id)).filter((line) => line.kind === 'status').map((line) => [line.status, line.body]);

describe('a job event that arrives late', () => {
  it('59 minutes after it happened it still pushes; 61 minutes after, it is applied without a push', async () => {
    const calls = await friendsSubscribed();
    const token = await bridgeToken();

    appClockAt(59);
    await sendEvents(token, [jobEvent('job_started', LEA)]);
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/lea']);
    expect(await statusLines(LEA)).toContainEqual(['printing', null]);

    appClockAt(61);
    await sendEvents(token, [jobEvent('job_started', MAX, undefined, 51)]);
    expect(calls).toHaveLength(1);
    expect((await request(MAX)).status).toBe('printing');
    expect(await statusLines(MAX)).toContainEqual([
      'printing',
      'The printer reported this only 1 hour later, so no notification went out.',
    ]);
  });

  it('after an outage: a batch of old events pushes nothing and leaves the right status; a fresh one pushes', async () => {
    const calls = await friendsSubscribed();
    const token = await bridgeToken();
    await env.DB.prepare("UPDATE users SET language = 'de' WHERE id = 3").run();

    // The app was away for a day; the outbox delivers what it kept, in order.
    appClockAt(26 * 60);
    const backlog = [
      jobEvent('job_started', LEA, undefined, 41),
      jobEvent('job_failed', LEA, { open_jobs: 0, reason: 'print_failed' }, 41, { at: minutesLater(20) }),
      jobEvent('job_started', LEA, undefined, 42, { at: minutesLater(30) }),
      jobEvent('job_completed', LEA, { open_jobs: 0 }, 42, { at: minutesLater(90) }),
      jobEvent('job_started', MAX, undefined, 51, { at: minutesLater(100) }),
    ];
    const results = await sendEvents(token, backlog);
    expect(results.map((r) => r.result)).toEqual(['applied', 'applied', 'applied', 'applied', 'applied']);
    expect(calls).toHaveLength(0);
    expect((await request(LEA)).status).toBe('done');
    expect((await request(LEA)).finished_at).toBe(minutesLater(90));
    expect((await request(MAX)).status).toBe('printing');
    // Every line of the backlog says it came late, in the owner's language (Lea: German, Max: the default).
    expect((await statusLines(LEA)).slice(-4)).toEqual([
      ['printing', 'Der Drucker hat das erst 26 Stunden später gemeldet, darum kam keine Benachrichtigung.'],
      [
        'queued',
        'Der Druck ist fehlgeschlagen. Der Drucker hat das erst 26 Stunden später gemeldet, darum kam keine ' +
          'Benachrichtigung.',
      ],
      // 25.5 and 24.5 hours, rounded.
      ['printing', 'Der Drucker hat das erst 26 Stunden später gemeldet, darum kam keine Benachrichtigung.'],
      ['done', 'Der Drucker hat das erst 25 Stunden später gemeldet, darum kam keine Benachrichtigung.'],
    ]);

    // The next print happens now: its events push again.
    const fresh = jobEvent('job_completed', MAX, { open_jobs: 0 }, 51, { at: minutesLater(26 * 60 - 2) });
    await sendEvents(token, [fresh]);
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/max']);
    expect(await decryptPush(calls[0]?.body ?? new Uint8Array())).toMatchObject({ url: '/job/3' });
    expect((await statusLines(MAX)).at(-1)).toEqual(['done', null]);
  });

  it('a late event and a fresh one in the same call: the push follows the status the fresh one set', async () => {
    const calls = await friendsSubscribed();
    const token = await bridgeToken();
    appClockAt(3 * 60);
    await sendEvents(token, [
      jobEvent('job_started', LEA, undefined, 41),
      jobEvent('job_completed', LEA, { open_jobs: 0 }, 41, { at: minutesLater(3 * 60 - 5) }),
    ]);
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/lea']);
    expect((await request(LEA)).status).toBe('done');
  });

  it('a backlog of days is counted in days', async () => {
    const token = await bridgeToken();
    appClockAt(3 * 24 * 60);
    await sendEvents(token, [jobEvent('job_started', MAX, undefined, 51)]);
    expect((await statusLines(MAX)).at(-1)).toEqual([
      'printing',
      'The printer reported this only 3 days later, so no notification went out.',
    ]);
  });

  it('a late event that changes no status writes no line about it', async () => {
    const token = await bridgeToken();
    appClockAt(10);
    await sendEvents(token, [jobEvent('job_started', LEA)]);
    const before = await statusLines(LEA);
    appClockAt(5 * 60);
    await sendEvents(token, [jobEvent('job_started', LEA, undefined, 41, { at: minutesLater(1) })]);
    expect(await statusLines(LEA)).toEqual(before);
  });
});

describe('the notices are judged by their own time to live', () => {
  it('an old notice that has not expired still reaches the admins, also the owner of a late job event', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('admin'), 'https://push.test/admin');
    appClockAt(10);
    await sendEvents(token, [jobEvent('job_started', ADMIN)]);
    calls.length = 0;

    // The end of the admin's own print comes three hours late: no status push. Its notice, still valid, does
    // push – and to the admin too, whose status push never went out.
    appClockAt(3 * 60 + 30);
    await sendEvents(token, [
      jobEvent('job_completed', ADMIN, { open_jobs: 0 }, 41, { at: minutesLater(30) }),
    ]);
    expect(calls).toHaveLength(0);
    await sendEvents(token, [
      {
        id: uuid(),
        type: 'print_finished',
        occurred_at: minutesLater(30),
        expires_at: '2999-01-01T00:00:00Z',
        job: { id: 41, request_id: ADMIN, filename: 'bracket.gcode.3mf', plate: 1 },
        data: null,
      },
    ]);
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/admin']);
    expect(await decryptPush(calls[0]?.body ?? new Uint8Array())).toMatchObject({
      title: 'Print finished – clear the plate',
    });
  });
});

describe('late by the app’s clock: the bridge says how far its own is off', () => {
  /** A call with the bridge's clock in `X-Bridge-Time` (`undefined`: no header). */
  async function sendWithClock(token: string, events: unknown[], bridgeTime: string | undefined) {
    const res = await asBridge(token, '/api/bridge/events', {
      method: 'POST',
      body: { events },
      headers: bridgeTime === undefined ? {} : { 'X-Bridge-Time': bridgeTime },
    });
    expect(res.status).toBe(200);
    return ((await res.json()) as { results: BridgeEventResult[] }).results;
  }
  /** The clock of a bridge `minutes` behind the app, right now (by the app's faked clock). */
  const bridgeClock = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

  it('a bridge two hours behind: an event 30 minutes old by the app’s clock still pushes', async () => {
    const calls = await friendsSubscribed();
    const token = await bridgeToken();
    // App minute 150; the print started at app minute 120, the bridge (two hours behind) wrote minute 0.
    appClockAt(150);
    await sendWithClock(token, [jobEvent('job_started', LEA)], bridgeClock(120));
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/lea']);
    expect(await statusLines(LEA)).toContainEqual(['printing', null]);
  });

  it('without the header, or with one more than 25 hours off, the same event is 150 minutes late', async () => {
    const calls = await friendsSubscribed();
    const token = await bridgeToken();
    appClockAt(150);
    await sendWithClock(token, [jobEvent('job_started', LEA)], undefined);
    await sendWithClock(token, [jobEvent('job_started', MAX, undefined, 51)], bridgeClock(25 * 60 + 30));
    expect(calls).toHaveLength(0);
    for (const id of [LEA, MAX]) {
      expect(await statusLines(id)).toContainEqual([
        'printing',
        'The printer reported this only 3 hours later, so no notification went out.',
      ]);
    }
  });

  it('a notice of a bridge two hours behind is judged by the app’s clock, not answered expired', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('admin'), 'https://push.test/admin');
    appClockAt(150);
    // Paused at app minute 140; the bridge wrote minute 20 and gave it an hour – minute 80 by its clock.
    const paused = (expires: string) => ({
      id: uuid(),
      type: 'print_paused',
      occurred_at: minutesLater(20),
      expires_at: expires,
      job: null,
      data: { cause: 'filament_runout' },
    });
    const [kept] = await sendWithClock(token, [paused(minutesLater(80))], bridgeClock(120));
    expect(kept?.result).toBe('recorded');
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/admin']);
    // Past its time by the app's clock as well (minute 25 by the bridge's is minute 145 by the app's): expired.
    const [gone] = await sendWithClock(token, [paused(minutesLater(25))], bridgeClock(120));
    expect(gone?.result).toBe('expired');
    // Without the header the first one would have been expired: its time is the bridge's own.
    const [raw] = await sendWithClock(token, [paused(minutesLater(80))], undefined);
    expect(raw?.result).toBe('expired');
    expect(calls).toHaveLength(1);
  });
});
