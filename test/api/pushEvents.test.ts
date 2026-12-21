// A push per event with a switch each (AP-40): the settings API, the status pushes under the switches, and the
// notices of the bridge (print finished, paused, HMS error) as pushes to the admins – one per person and happening.
// Seed: Admin (1), Max (2), Lea (3); request #1 prints (Max), #2 waits (Lea), #4 waits (Admin).
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ErrorResponse, PushPreference } from '../../src/shared/schemas';
import { appClockAt, bridgeToken, jobEvent, sendEvents, uuid, type EventInput } from './bridge/helpers';
import { call, json, loginAs } from './helpers';
import { decryptPush, pushService, subscribe } from './pushHelpers';

const LATER = '2999-01-01T00:00:00Z';

// The events arrive soon after they happened, as from a bridge that is online.
beforeEach(() => appClockAt(10));

const preferences = async (cookie: string) =>
  (await json<{ preferences: PushPreference[] }>(await call('/api/push/preferences', { cookie })))
    .preferences;

const setSwitches = (cookie: string, body: unknown) =>
  call('/api/push/preferences', { method: 'PATCH', cookie, body });

const switchesOf = (list: PushPreference[]) => Object.fromEntries(list.map((p) => [p.event, p.enabled]));

function notice(
  type: string,
  data: unknown,
  job: unknown = null,
  more: Partial<EventInput> = {},
): EventInput {
  return { id: uuid(), type, occurred_at: '2026-12-18T14:03:00Z', expires_at: LATER, job, data, ...more };
}

const jobOf = (requestId: number | null, plate = 1) => ({
  id: 41,
  request_id: requestId,
  filename: 'bracket.gcode.3mf',
  plate,
});

describe('the switches per kind of push', () => {
  it('a friend sees the four of their own, an admin all nine; all on by default', async () => {
    const max = await preferences(await loginAs('max'));
    expect(max).toEqual([
      { event: 'request_printing', enabled: true, default: true },
      { event: 'request_done', enabled: true, default: true },
      { event: 'request_other', enabled: true, default: true },
      { event: 'slicing_ended', enabled: true, default: true },
    ]);
    const admin = await preferences(await loginAs('admin'));
    expect(admin.map((p) => p.event)).toEqual([
      'request_printing',
      'request_done',
      'request_other',
      'print_finished',
      'print_failed',
      'print_paused',
      'hms_error',
      'slicing_ended',
      'request_sliced',
    ]);
    expect(admin.every((p) => p.enabled && p.default)).toBe(true);
  });

  it('sets only the switches named, for oneself only', async () => {
    const max = await loginAs('max');
    const res = await setSwitches(max, { request_printing: false });
    expect(res.status).toBe(200);
    expect(switchesOf((await json<{ preferences: PushPreference[] }>(res)).preferences)).toEqual({
      request_printing: false,
      request_done: true,
      request_other: true,
      slicing_ended: true,
    });
    await setSwitches(max, { request_done: false, request_printing: true });
    expect(switchesOf(await preferences(max))).toEqual({
      request_printing: true,
      request_done: false,
      request_other: true,
      slicing_ended: true,
    });
    // Lea's switches are her own.
    expect(switchesOf(await preferences(await loginAs('lea'))).request_done).toBe(true);
  });

  it('refuses an admin-only switch for a friend, an empty change and an unknown kind', async () => {
    const max = await loginAs('max');
    const foreign = await setSwitches(max, { print_paused: false });
    expect(foreign.status).toBe(400);
    expect((await json<ErrorResponse>(foreign)).error.details?.[0]?.path).toBe('print_paused');
    expect((await setSwitches(max, {})).status).toBe(400);
    expect((await setSwitches(max, { coffee_ready: true })).status).toBe(400);
    expect((await setSwitches(max, { request_done: 'yes' })).status).toBe(400);
    const stored = await env.DB.prepare('SELECT count(*) AS n FROM push_preferences').first<{ n: number }>();
    expect(stored?.n).toBe(0);
  });

  it('needs a sign-in', async () => {
    expect((await call('/api/push/preferences')).status).toBe(401);
  });
});

describe('the status push obeys the switches', () => {
  it('an admin’s change: off for started, on for done', async () => {
    const calls = pushService();
    const max = await loginAs('max');
    await subscribe(max, 'https://push.test/max');
    await setSwitches(max, { request_printing: false });
    const admin = await loginAs('admin');
    await call('/api/admin/jobs/3', { method: 'PATCH', cookie: admin, body: { status: 'printing' } });
    expect(calls).toEqual([]);
    await call('/api/admin/jobs/3', { method: 'PATCH', cookie: admin, body: { status: 'done' } });
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/max']);
  });

  it('the bridge’s change: the friend’s switch for “the rest” governs back in the queue', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    const lea = await loginAs('lea');
    await subscribe(lea, 'https://push.test/lea');
    await setSwitches(lea, { request_other: false });
    await sendEvents(token, [jobEvent('job_started', 2)]);
    expect(calls).toHaveLength(1);
    await sendEvents(token, [jobEvent('job_failed', 2, { open_jobs: 0, reason: 'print_failed' })]);
    expect(calls).toHaveLength(1);
  });

  it('a person without a subscription: nothing is sent, nothing fails', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    const results = await sendEvents(token, [
      jobEvent('job_started', 2),
      notice('print_finished', null, jobOf(2)),
    ]);
    expect(results.map((r) => r.result)).toEqual(['applied', 'recorded']);
    expect(calls).toEqual([]);
  });
});

describe('the notices of the printer', () => {
  it('print finished: to the admins, not to the owner, with request, file, link and tag', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('admin'), 'https://push.test/admin');
    await subscribe(await loginAs('max'), 'https://push.test/max');
    await sendEvents(token, [notice('print_finished', null, jobOf(1, 2))]);
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/admin']);
    expect(calls[0]?.headers.get('Topic')).toBe('job-1');
    expect(await decryptPush(calls[0]?.body ?? new Uint8Array())).toEqual({
      title: 'Print finished – clear the plate',
      body: '“Bike phone mount” · bracket.gcode.3mf, plate 2',
      url: '/admin/printer',
      tag: 'job-1',
      lang: 'en',
    });
  });

  it('in the recipient’s language: an HMS error with the bridge’s German text', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    const admin = await loginAs('admin');
    await subscribe(admin, 'https://push.test/admin');
    await call('/api/auth/me', { method: 'PATCH', cookie: admin, body: { language: 'de' } });
    await sendEvents(token, [
      notice('hms_error', {
        code: '0700-2000-0002-0001',
        message: { en: 'AMS slot 1 filament has run out.', de: 'Das Filament in Slot 1 ist leer.' },
      }),
    ]);
    expect(await decryptPush(calls[0]?.body ?? new Uint8Array())).toMatchObject({
      lang: 'de',
      title: 'Druckerfehler',
      body: 'Das Filament in Slot 1 ist leer.\n0700-2000-0002-0001',
      tag: 'printer',
    });
  });

  it('paused: by the printer yes, by a person no; the switch off silences it', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    const admin = await loginAs('admin');
    await subscribe(admin, 'https://push.test/admin');
    await sendEvents(token, [notice('print_paused', { cause: 'user' }, jobOf(1))]);
    expect(calls).toEqual([]);
    await sendEvents(token, [notice('print_paused', { cause: 'error', print_error: 50348044 }, jobOf(1))]);
    expect(await decryptPush(calls[0]?.body ?? new Uint8Array())).toMatchObject({
      title: 'Print paused by an error',
      body: '“Bike phone mount” · bracket.gcode.3mf\nError 0300-400C. The printer waits for you.',
    });
    await setSwitches(admin, { print_paused: false });
    await sendEvents(token, [notice('print_paused', { cause: 'filament_runout' }, jobOf(1))]);
    expect(calls).toHaveLength(1);
  });

  it('failed: to the admins in their language, with the printer’s text and code; the switch off silences it', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    const admin = await loginAs('admin');
    await subscribe(admin, 'https://push.test/admin');
    await subscribe(await loginAs('max'), 'https://push.test/max');
    await call('/api/auth/me', { method: 'PATCH', cookie: admin, body: { language: 'de' } });
    const failed = (data: unknown, job: unknown = jobOf(1)) => notice('print_failed', data, job);
    await sendEvents(token, [
      failed({
        reason: 'error',
        print_error: 50364436,
        message: { en: 'The nozzle is clogged.', de: 'Die Düse ist verstopft.' },
        name: null,
      }),
    ]);
    // Only the admin: the owner hears of the failure from the status push of `job_failed`.
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/admin']);
    expect(await decryptPush(calls[0]?.body ?? new Uint8Array())).toEqual({
      title: 'Druck fehlgeschlagen wegen eines Fehlers',
      body: '„Bike phone mount“ · bracket.gcode.3mf\nDie Düse ist verstopft.\n0300-8014 · Schau nach Drucker und Platte.',
      url: '/admin/printer',
      tag: 'job-1',
      lang: 'de',
    });

    // In English, a print without a job and without a code: what was printed, and what to do.
    await call('/api/auth/me', { method: 'PATCH', cookie: admin, body: { language: 'en' } });
    await sendEvents(token, [
      failed({ reason: 'filament_runout', print_error: null, message: null, name: 'Benchy' }, null),
    ]);
    expect(await decryptPush(calls[1]?.body ?? new Uint8Array())).toMatchObject({
      title: 'Print failed: the filament ran out',
      body: 'Benchy\nCheck the printer and the plate.',
      tag: 'printer',
    });
    // A code without a text.
    await sendEvents(token, [
      failed({ reason: 'unknown', print_error: 50364436, message: null, name: null }),
    ]);
    expect(await decryptPush(calls[2]?.body ?? new Uint8Array())).toMatchObject({
      title: 'Print failed',
      body: '“Bike phone mount” · bracket.gcode.3mf\nError 0300-8014. Check the printer and the plate.',
    });

    await setSwitches(admin, { print_failed: false });
    await sendEvents(token, [failed({ reason: 'unknown', print_error: null, message: null, name: null })]);
    expect(calls).toHaveLength(3);
  });

  it('a repeat sends nothing, an expired notice sends nothing', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('admin'), 'https://push.test/admin');
    const finished = notice('print_finished', { name: 'Benchy' });
    await sendEvents(token, [finished]);
    expect(calls).toHaveLength(1);
    expect((await sendEvents(token, [finished]))[0]).toMatchObject({ duplicate: true });
    expect(calls).toHaveLength(1);
    const late = notice('print_paused', { cause: 'filament_runout' }, null, {
      occurred_at: '2026-12-01T14:03:00Z',
      expires_at: '2026-12-01T15:03:00Z',
    });
    expect((await sendEvents(token, [late]))[0]?.result).toBe('expired');
    expect(calls).toHaveLength(1);
  });

  it('the push service keeps a notice no longer than its time to live', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('admin'), 'https://push.test/admin');
    const inAnHour = new Date(Date.now() + 3_600_000).toISOString().replace(/\.\d+Z$/, 'Z');
    await sendEvents(token, [
      notice('print_paused', { cause: 'filament_change' }, null, { expires_at: inAnHour }),
    ]);
    const ttl = Number(calls[0]?.headers.get('TTL'));
    expect(ttl).toBeGreaterThan(3_500);
    expect(ttl).toBeLessThanOrEqual(3_600);
  });
});

describe('one push per person and happening', () => {
  it('the end of a friend’s print: the friend gets the status push, the admin the notice – one each', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('admin'), 'https://push.test/admin');
    await subscribe(await loginAs('lea'), 'https://push.test/lea');
    await sendEvents(token, [jobEvent('job_started', 2)]);
    calls.length = 0;
    await sendEvents(token, [jobEvent('job_completed', 2, { open_jobs: 0 })]);
    await sendEvents(token, [notice('print_finished', null, jobOf(2))]);
    expect(calls.map((c) => c.url).sort()).toEqual(['https://push.test/admin', 'https://push.test/lea']);
  });

  it('the end of the admin’s own print rings once: the notice stands in for the status push', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    const admin = await loginAs('admin');
    await subscribe(admin, 'https://push.test/admin');
    await sendEvents(token, [jobEvent('job_started', 4)]);
    expect(calls).toHaveLength(1);
    calls.length = 0;
    // The order of the two in the outbox does not matter.
    await sendEvents(token, [notice('print_finished', null, jobOf(4))]);
    await sendEvents(token, [jobEvent('job_completed', 4, { open_jobs: 0 })]);
    expect(calls).toHaveLength(1);
    expect(await decryptPush(calls[0]?.body ?? new Uint8Array())).toMatchObject({
      title: 'Print finished – clear the plate',
    });
  });

  // The admin's own request #4 has started; what the end of the print sends to the admin's device.
  async function ownPrintEnds(send: (token: string) => Promise<unknown>) {
    const calls = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('admin'), 'https://push.test/admin');
    await sendEvents(token, [jobEvent('job_started', 4)]);
    calls.length = 0;
    await send(token);
    return Promise.all(calls.map(async (c) => (await decryptPush(c.body ?? new Uint8Array())).title));
  }
  const READY = 'Ready: Calibration cube';
  const FINISHED = 'Print finished – clear the plate';
  const expiredFinish = () =>
    notice('print_finished', null, jobOf(4), {
      occurred_at: '2026-12-01T14:03:00Z',
      expires_at: '2026-12-01T15:03:00Z',
    });

  it('the notice never comes: the admin’s own print ends with the status push', async () => {
    expect(
      await ownPrintEnds((token) => sendEvents(token, [jobEvent('job_completed', 4, { open_jobs: 0 })])),
    ).toEqual([READY]);
  });

  it('the notice comes expired, in the same call or later: the status push', async () => {
    expect(
      await ownPrintEnds((token) =>
        sendEvents(token, [expiredFinish(), jobEvent('job_completed', 4, { open_jobs: 0 })]),
      ),
    ).toEqual([READY]);
  });

  it('the notice in the same call, before or after the job event: the notice, once', async () => {
    expect(
      await ownPrintEnds((token) =>
        sendEvents(token, [
          jobEvent('job_completed', 4, { open_jobs: 0 }),
          notice('print_finished', null, jobOf(4)),
        ]),
      ),
    ).toEqual([FINISHED]);
  });

  it('the notice comes after the status push went out: the status push, and the notice leaves the admin out', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    await subscribe(await loginAs('admin'), 'https://push.test/admin');
    await subscribe(await loginAs('max'), 'https://push.test/max');
    // Max is an admin here too, so the notice still has somebody to go to.
    await env.DB.prepare("UPDATE users SET role = 'admin' WHERE id = 2").run();
    await sendEvents(token, [jobEvent('job_started', 4)]);
    calls.length = 0;
    await sendEvents(token, [jobEvent('job_completed', 4, { open_jobs: 0 })]);
    await sendEvents(token, [notice('print_finished', null, jobOf(4))]);
    const got = await Promise.all(
      calls.map(async (c) => [c.url, (await decryptPush(c.body ?? new Uint8Array())).title]),
    );
    expect(got.sort()).toEqual([
      ['https://push.test/admin', READY],
      ['https://push.test/max', FINISHED],
    ]);
  });

  it('a notice of another plate’s job holds nothing back', async () => {
    expect(
      await ownPrintEnds(async (token) => {
        await sendEvents(token, [notice('print_finished', null, { ...jobOf(4), id: 40 })]);
        await sendEvents(token, [jobEvent('job_completed', 4, { open_jobs: 0 })]);
      }),
    ).toEqual([FINISHED, READY]);
  });

  it('five copies of a call at once: one push, with the notice or without', async () => {
    const completed = jobEvent('job_completed', 4, { open_jobs: 0 });
    expect(
      await ownPrintEnds((token) => Promise.all([1, 2, 3, 4, 5].map(() => sendEvents(token, [completed])))),
    ).toEqual([READY]);
  });

  it('five copies of a call with the notice at once: one push', async () => {
    const both = [jobEvent('job_completed', 4, { open_jobs: 0 }), notice('print_finished', null, jobOf(4))];
    expect(
      await ownPrintEnds((token) => Promise.all([1, 2, 3, 4, 5].map(() => sendEvents(token, both)))),
    ).toEqual([FINISHED]);
  });

  // A failure is no twin (owner 2026-12-20): the notice with the printer's text must reach the admin who owns it.
  const FAILED_NOTICE = 'Print failed with an error';
  const BACK_IN_QUEUE = 'Waiting: Calibration cube';
  const failedNotice = () =>
    notice('print_failed', { reason: 'error', print_error: null, message: null, name: null }, jobOf(4));
  const failedEvent = () => jobEvent('job_failed', 4, { open_jobs: 0, reason: 'print_failed' });

  it('the admin’s own print fails, the notice in a later call as the contract sends it: both pushes', async () => {
    const titles = await ownPrintEnds(async (token) => {
      await sendEvents(token, [failedEvent()]);
      await sendEvents(token, [failedNotice()]);
    });
    expect(titles.sort()).toEqual([FAILED_NOTICE, BACK_IN_QUEUE]);
  });

  it('the admin’s own print fails, both in one call: both pushes as well', async () => {
    const titles = await ownPrintEnds((token) => sendEvents(token, [failedEvent(), failedNotice()]));
    expect(titles.sort()).toEqual([FAILED_NOTICE, BACK_IN_QUEUE]);
  });

  it('with the notice switched off, the admin’s own print ends with the status push instead', async () => {
    const calls = pushService();
    const token = await bridgeToken();
    const admin = await loginAs('admin');
    await subscribe(admin, 'https://push.test/admin');
    await setSwitches(admin, { print_finished: false });
    await sendEvents(token, [jobEvent('job_started', 4)]);
    calls.length = 0;
    await sendEvents(token, [jobEvent('job_completed', 4, { open_jobs: 0 })]);
    await sendEvents(token, [notice('print_finished', null, jobOf(4))]);
    expect(calls).toHaveLength(1);
    expect(await decryptPush(calls[0]?.body ?? new Uint8Array())).toMatchObject({ url: '/job/4' });
  });
});
