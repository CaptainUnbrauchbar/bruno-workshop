// POST /api/bridge/bookings: only the bridge deducts filament, per spool and print, each booking exactly once.
// Spools of the seed: #7 PETG Black (930 g left, empty spool 250 g, gross 1180 g, €22.99 per kg) and #8 PLA Orange
// (165 g left, empty 230 g, gross 395 g, €24.99 per kg). Request #1 (Max) is printing.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { BridgeBookingResult } from '../../../src/shared/bridgeChannel';
import type { Item } from '../../../src/shared/inventory/schemas';
import type { ErrorResponse, Job, SessionUser } from '../../../src/shared/schemas';
import { adminUpdateJob } from '../../../src/worker/services/jobs';
import { resetDatabase } from '../helpers';
import {
  asBridge,
  booking,
  bridgeToken,
  call,
  count,
  json,
  loginAs,
  request,
  sendBookings,
  spool,
} from './helpers';

const REQUEST = 1;
const PETG = 7;
const PLA = 8;

const bookingRow = (id: string) =>
  env.DB.prepare('SELECT * FROM bridge_bookings WHERE id = ?').bind(id).first<Record<string, unknown>>();

describe('a booking', () => {
  it('is stored, taken off the spool with its gross weight, and summed up in the request', async () => {
    const token = await bridgeToken();
    const sent = booking({
      request_id: REQUEST,
      spool_id: PETG,
      grams: 23.4,
      share: 1,
      filament: { index: 1, material: 'PETG', color_hex: '#1a1a1a' },
      slot: { ams_id: 0, tray_id: 2 },
    });
    const [result] = await sendBookings(token, [sent]);
    expect(result).toEqual({
      id: sent.id,
      result: 'booked',
      duplicate: false,
      spool: { id: PETG, remaining_g: 906.6 },
      cost_eur: 0.54,
    });
    expect(await spool(PETG)).toEqual({ quantity: 906.6, bruttogewicht_g: 1156.6 });

    expect(await bookingRow(sent.id)).toMatchObject({
      job_id: 41,
      request_id: REQUEST,
      spool_id: PETG,
      grams: 23.4,
      status: 'booked',
      cause: 'completed',
      share: 1,
      spool_name: 'PETG Black',
      material: 'PETG',
      color_hex: '#1A1A1A',
      price_per_kg: 22.99,
      cost_eur: 0.54,
      spool_remaining_before: 930,
      spool_remaining_after: 906.6,
      filament_index: 1,
      ams_id: 0,
      tray_id: 2,
      occurred_at: '2026-12-18T14:03:00Z',
    });

    const job = await request(REQUEST);
    expect(job).toMatchObject({
      status: 'printing', // a booking never changes the status
      filament_used_g: 23.4,
      filament_cost_eur: 0.54,
      filament_deducted: true,
    });
    expect(job.machine.usage).toEqual([
      expect.objectContaining({
        id: sent.id,
        job_id: 41,
        spool_id: PETG,
        spool_name: 'PETG Black',
        material: 'PETG',
        color_hex: '#1A1A1A',
        grams: 23.4,
        cost_eur: 0.54,
        status: 'booked',
      }),
    ]);
    expect(job.machine.totals).toMatchObject({ grams: 23.4, filament_cost_eur: 0.54 });
  });

  it('follows the quantity rule of the inventory: the same spool as after an adjust', async () => {
    const admin = () => loginAs('admin');
    const item = async (id: number) =>
      json<Item>(await call(`/api/admin/inventory/items/${id}`, { cookie: await admin() }));
    // A spool without an empty weight (nothing to keep in step) and one whose weights are texts.
    const prepare = async () => {
      const created = await call('/api/admin/inventory/items', {
        method: 'POST',
        cookie: await admin(),
        body: { item_type: 'filament', name: 'TPU Blue', quantity: 400, attributes: { material: 'TPU' } },
      });
      await env.DB.prepare(
        `UPDATE items SET attributes = json_set(attributes, '$.leergewicht_g', '230', '$.bruttogewicht_g', '395')
         WHERE id = ?`,
      )
        .bind(PLA)
        .run();
      return (await json<Item>(created)).id;
    };
    const cases = (noTare: number): [number, number][] => [
      [PETG, 23.4],
      [PETG, 0.07],
      [PLA, 12.34],
      [PLA, 500], // more than is left: never below 0
      [noTare, 99.9],
    ];
    const snapshot = async (ids: number[]) =>
      Promise.all(
        ids.map(async (id) => {
          const { quantity, attributes } = await item(id);
          return { id, quantity, attributes };
        }),
      );

    const viaAdjust = await prepare();
    for (const [id, grams] of cases(viaAdjust)) {
      const res = await call(`/api/admin/inventory/items/${id}/adjust`, {
        method: 'POST',
        cookie: await admin(),
        body: { delta: -grams },
      });
      expect(res.status).toBe(200);
    }
    const expected = await snapshot([PETG, PLA, viaAdjust]);

    await resetDatabase();
    const viaBooking = await prepare();
    expect(viaBooking).toBe(viaAdjust);
    const token = await bridgeToken();
    const results = await sendBookings(
      token,
      cases(viaBooking).map(([id, grams]) => booking({ request_id: null, spool_id: id, grams })),
    );
    expect(results.map((r) => r.result)).toEqual(['booked', 'booked', 'booked', 'booked', 'booked']);
    expect(await snapshot([PETG, PLA, viaBooking])).toEqual(expected);
    // What the numbers are: 930 − 23.4 − 0.07, PLA emptied, 400 − 99.9.
    expect(expected.map((s) => s.quantity)).toEqual([906.53, 0, 300.1]);
    expect(expected[0]?.attributes.bruttogewicht_g).toBe(1156.53);
    expect(expected[1]?.attributes.bruttogewicht_g).toBe(230);
    expect(expected[2]?.attributes.bruttogewicht_g).toBeUndefined();
  });

  it('several spools of one print, and one spool twice: every booking counts once', async () => {
    const token = await bridgeToken();
    const results = await sendBookings(token, [
      booking({ request_id: REQUEST, spool_id: PETG, grams: 20, filament: { index: 1 } }),
      booking({ request_id: REQUEST, spool_id: PLA, grams: 5.5, filament: { index: 2 } }),
      booking({ request_id: REQUEST, spool_id: PETG, grams: 10, filament: { index: 3 } }),
    ]);
    expect(results.map((r) => [r.result, r.spool?.remaining_g])).toEqual([
      ['booked', 910],
      ['booked', 159.5],
      ['booked', 900],
    ]);
    expect(await spool(PETG)).toEqual({ quantity: 900, bruttogewicht_g: 1150 });
    expect(await spool(PLA)).toEqual({ quantity: 159.5, bruttogewicht_g: 389.5 });

    const job = await request(REQUEST);
    // 20 g and 10 g of PETG at €22.99 per kg, 5.5 g of PLA at €24.99 per kg.
    expect(job).toMatchObject({ filament_used_g: 35.5, filament_cost_eur: 0.83, filament_deducted: true });
    expect(job.machine.usage.map((u) => [u.spool_id, u.grams, u.cost_eur])).toEqual([
      [PETG, 20, 0.46],
      [PLA, 5.5, 0.14],
      [PETG, 10, 0.23],
    ]);
    expect(job.machine.totals).toMatchObject({ grams: 35.5, filament_cost_eur: 0.83 });
    // The request keeps the spool its owner chose.
    expect(job.spool_id).toBe(PETG);
  });

  it('one filament of one print from two spools (a spool swapped in mid-print): each booking on its own spool', async () => {
    // The bridge books per segment: the same job, the same filament of the file and the same slot, another spool –
    // and a span of the print the slot had no spool assigned for. The share is the print's, not the span's.
    const token = await bridgeToken();
    const same = { request_id: REQUEST, share: 1, filament: { index: 1, material: 'PETG' } };
    const slot = { ams_id: 0, tray_id: 2 };
    const sent = [
      booking({ ...same, slot, spool_id: PETG, grams: 14.51 }),
      booking({ ...same, slot, spool_id: PLA, grams: 6.55 }),
      booking({ ...same, slot, spool_id: null, grams: 2.34 }),
    ];
    const results = await sendBookings(token, sent);
    expect(results.map((r) => [r.result, r.duplicate, r.spool?.remaining_g])).toEqual([
      ['booked', false, 915.49],
      ['booked', false, 158.45],
      ['unassigned', false, undefined],
    ]);
    expect(await spool(PETG)).toEqual({ quantity: 915.49, bruttogewicht_g: 1165.49 });
    expect(await spool(PLA)).toEqual({ quantity: 158.45, bruttogewicht_g: 388.45 });
    expect(await count('bridge_bookings')).toBe(3);

    const job = await request(REQUEST);
    // The request sums all three: what the print took, whichever spool it came from.
    expect(job).toMatchObject({ filament_used_g: 23.4, filament_deducted: true });
    expect(job.machine.usage.map((u) => [u.job_id, u.spool_id, u.grams, u.status])).toEqual([
      [41, PETG, 14.51, 'booked'],
      [41, PLA, 6.55, 'booked'],
      [41, null, 2.34, 'unassigned'],
    ]);
    expect(job.machine.totals).toMatchObject({ grams: 23.4 });

    // A repeat of the whole print books nothing again.
    const again = await sendBookings(token, sent);
    expect(again.map((r) => r.duplicate)).toEqual([true, true, true]);
    expect(await spool(PETG)).toEqual({ quantity: 915.49, bruttogewicht_g: 1165.49 });
    expect(await spool(PLA)).toEqual({ quantity: 158.45, bruttogewicht_g: 388.45 });
  });

  it('after a cancelled print the bridge sends the printed share; the app books what it is told', async () => {
    const token = await bridgeToken();
    const sent = booking({
      request_id: REQUEST,
      spool_id: PETG,
      grams: 9.83,
      cause: 'cancelled',
      share: 0.42,
    });
    const [result] = await sendBookings(token, [sent]);
    expect(result).toMatchObject({ result: 'booked', spool: { id: PETG, remaining_g: 920.17 } });
    expect(await bookingRow(sent.id)).toMatchObject({ cause: 'cancelled', share: 0.42, grams: 9.83 });
  });

  it('never below zero', async () => {
    const token = await bridgeToken();
    const [result] = await sendBookings(token, [booking({ request_id: null, spool_id: PLA, grams: 500 })]);
    expect(result).toMatchObject({ result: 'booked', spool: { id: PLA, remaining_g: 0 } });
    expect(await spool(PLA)).toEqual({ quantity: 0, bruttogewicht_g: 230 });
  });
});

describe('exactly once', () => {
  it('a repeat books nothing and gets the first answer', async () => {
    const token = await bridgeToken();
    const sent = booking({ request_id: REQUEST, spool_id: PETG, grams: 23.4 });
    const [first] = await sendBookings(token, [sent]);
    // Something else changes the spool in between; the repeat still tells what was left after the booking.
    await sendBookings(token, [booking({ request_id: null, spool_id: PETG, grams: 100 })]);

    const [again] = await sendBookings(token, [{ ...sent, id: sent.id.toUpperCase(), grams: 999 }]);
    expect(again).toEqual({ ...first, duplicate: true });
    expect(await spool(PETG)).toEqual({ quantity: 806.6, bruttogewicht_g: 1056.6 });
    expect((await request(REQUEST)).filament_used_g).toBe(23.4);
    expect(await count('bridge_bookings')).toBe(2);
  });

  it('an id the app has booked is always answered 200 with the first result, whatever comes with it', async () => {
    const token = await bridgeToken();
    const send = (bookings: unknown[], key?: string) =>
      asBridge(token, '/api/bridge/bookings', {
        method: 'POST',
        body: { bookings },
        headers: key === undefined ? {} : { 'Idempotency-Key': key },
      });
    const sent = booking({ request_id: REQUEST, spool_id: PETG, grams: 30 });
    const [first] = await sendBookings(token, [sent]);
    const { id, ...withoutId } = sent;

    // The bridge parks an entry on any 4xx for good: a repeat never gets one, however its body looks now.
    for (const res of [
      await send([{ ...sent, grams: -5 }]),
      await send([{ ...sent, cause: 'paused', spool_id: 'seven' }]),
      await send([{ id }]),
      await send([{ ...withoutId, grams: 0 }], id),
    ]) {
      expect(res.status).toBe(200);
      expect((await json<{ results: BridgeBookingResult[] }>(res)).results).toEqual([
        { ...first, duplicate: true },
      ]);
    }
    expect((await spool(PETG))?.quantity).toBe(900);
    expect(await count('bridge_bookings')).toBe(1);

    // An id the app does not have gets no such favour, alone or next to a repeat.
    const fresh = { ...booking({ request_id: null, spool_id: PETG, grams: 1 }), grams: -1 };
    for (const bookings of [[fresh], [sent, fresh], [{ ...sent, grams: -5 }, fresh]]) {
      expect((await send(bookings)).status).toBe(400);
    }
    expect((await spool(PETG))?.quantity).toBe(900);
  });

  it('twice in one call, and in two calls at the same moment: one deduction', async () => {
    const token = await bridgeToken();
    const sent = booking({ request_id: REQUEST, spool_id: PETG, grams: 30 });
    const results = await sendBookings(token, [sent, sent]);
    expect(results.map((r) => [r.result, r.duplicate])).toEqual([
      ['booked', false],
      ['booked', true],
    ]);
    expect((await spool(PETG))?.quantity).toBe(900);

    const other = booking({ request_id: REQUEST, spool_id: PETG, grams: 50 });
    const both = await Promise.all([sendBookings(token, [other]), sendBookings(token, [other])]);
    expect(both.map(([r]) => r?.result)).toEqual(['booked', 'booked']);
    expect(await spool(PETG)).toEqual({ quantity: 850, bruttogewicht_g: 1100 });
    expect(await count('bridge_bookings')).toBe(2);
    expect((await request(REQUEST)).filament_used_g).toBe(80);
  });

  it('a booking the app fails on: the call fails, nothing of it is kept, and the repeat books it once', async () => {
    const token = await bridgeToken();
    // The last statement of the booking for request #3 fails: its whole transaction does.
    await env.DB.prepare(
      `CREATE TRIGGER break_totals BEFORE UPDATE ON jobs WHEN NEW.id = 3
       BEGIN SELECT RAISE(ABORT, 'broken'); END`,
    ).run();
    const fine = booking({ request_id: REQUEST, spool_id: PETG, grams: 10 });
    const failing = booking({ request_id: 3, spool_id: PETG, grams: 40 });
    const send = () =>
      asBridge(token, '/api/bridge/bookings', { method: 'POST', body: { bookings: [fine, failing] } });

    // 5xx: the bridge keeps the call and sends it again.
    const failed = await send();
    expect(failed.status).toBe(500);
    expect((await json<ErrorResponse>(failed)).error.code).toBe('internal');
    // The deduction of the failed booking was taken back with it; the one before it stays.
    expect(await spool(PETG)).toEqual({ quantity: 920, bruttogewicht_g: 1170 });
    expect(await bookingRow(failing.id)).toBeNull();
    expect(await count('bridge_bookings')).toBe(1);

    await env.DB.prepare('DROP TRIGGER break_totals').run();
    const again = await send();
    expect(again.status).toBe(200);
    const { results } = await json<{ results: BridgeBookingResult[] }>(again);
    expect(results.map((r) => [r.result, r.duplicate, r.spool?.remaining_g])).toEqual([
      ['booked', true, 920],
      ['booked', false, 880],
    ]);
    expect((await spool(PETG))?.quantity).toBe(880);
  });

  it('the id may come as the header Idempotency-Key, as the outbox of the bridge sends it', async () => {
    const token = await bridgeToken();
    const { id, ...sent } = booking({ request_id: REQUEST, spool_id: PETG, grams: 30 });
    const send = (key?: string) =>
      asBridge(token, '/api/bridge/bookings', {
        method: 'POST',
        body: { bookings: [sent] },
        headers: key === undefined ? {} : { 'Idempotency-Key': key },
      });
    const first = await json<{ results: BridgeBookingResult[] }>(await send(id));
    expect(first.results[0]).toMatchObject({ id, result: 'booked', duplicate: false });
    const again = await json<{ results: BridgeBookingResult[] }>(await send(id));
    expect(again.results[0]).toMatchObject({ id, result: 'booked', duplicate: true });
    expect((await spool(PETG))?.quantity).toBe(900);

    const none = await send();
    expect(none.status).toBe(400);
    expect((await json<ErrorResponse>(none)).error.details?.[0]?.path).toBe('bookings.0.id');
    expect((await spool(PETG))?.quantity).toBe(900);
  });
});

describe('bookings without a spool to take from', () => {
  it('a spool that no longer exists: stored for the request, nothing deducted, never an error', async () => {
    const token = await bridgeToken();
    const deleted = await call(`/api/admin/inventory/items/${PLA}`, {
      method: 'DELETE',
      cookie: await loginAs('admin'),
    });
    expect(deleted.status).toBe(204);

    const gone = booking({
      request_id: REQUEST,
      spool_id: PLA,
      grams: 12,
      filament: { index: 1, material: 'PLA', color_hex: '#F57C00' },
    });
    const never = booking({ request_id: REQUEST, spool_id: 4242, grams: 3 });
    // Item #1 is a part (screws), not a spool.
    const part = booking({ request_id: null, spool_id: 1, grams: 5 });
    const results = await sendBookings(token, [gone, never, part]);
    expect(results.map((r) => [r.result, r.spool])).toEqual([
      ['spool_missing', undefined],
      ['spool_missing', undefined],
      ['spool_missing', undefined],
    ]);
    // The typical price of the material stands in where the bridge named one.
    expect(results[0]?.cost_eur).toBeGreaterThan(0);
    expect(results[1]?.cost_eur).toBeNull();
    expect(
      (await env.DB.prepare('SELECT quantity FROM items WHERE id = 1').first<{ quantity: number }>())
        ?.quantity,
    ).toBe(180);
    expect(await bookingRow(gone.id)).toMatchObject({
      status: 'spool_missing',
      spool_id: PLA,
      spool_name: null,
      material: 'PLA',
      color_hex: '#F57C00',
      spool_remaining_before: null,
      spool_remaining_after: null,
    });

    // The request shows the grams; nothing was deducted, so a deduction by hand stays possible.
    const job = await request(REQUEST);
    expect(job).toMatchObject({ filament_used_g: 15, filament_deducted: false });
    expect(job.machine.usage.map((u) => [u.status, u.grams])).toEqual([
      ['spool_missing', 12],
      ['spool_missing', 3],
    ]);

    const again = await sendBookings(token, [gone]);
    expect(again[0]).toMatchObject({ result: 'spool_missing', duplicate: true });
  });

  it('a slot without a spool: recorded as unassigned, so the usage is not lost silently', async () => {
    const token = await bridgeToken();
    const sent = booking({
      request_id: REQUEST,
      spool_id: null,
      grams: 8.25,
      filament: { index: 2, material: 'PETG', color_hex: null },
      slot: { ams_id: 255, tray_id: 254 },
    });
    const [result] = await sendBookings(token, [sent]);
    expect(result).toMatchObject({ id: sent.id, result: 'unassigned', duplicate: false });
    expect(result?.spool).toBeUndefined();
    expect(await bookingRow(sent.id)).toMatchObject({
      status: 'unassigned',
      spool_id: null,
      material: 'PETG',
      ams_id: 255,
      tray_id: 254,
    });
    expect(await request(REQUEST)).toMatchObject({ filament_used_g: 8.25, filament_deducted: false });
    expect((await spool(PETG))?.quantity).toBe(930);
  });

  it('a request the app does not have, or none: the spool is booked all the same', async () => {
    const token = await bridgeToken();
    const results = await sendBookings(token, [
      booking({ request_id: 999, spool_id: PETG, grams: 10 }),
      booking({ request_id: null, spool_id: PETG, grams: 10 }),
      // A paper request never shows filament.
      booking({ request_id: 5, spool_id: PETG, grams: 10 }),
    ]);
    expect(results.map((r) => r.result)).toEqual(['booked', 'booked', 'booked']);
    expect((await spool(PETG))?.quantity).toBe(900);
    expect((await request(5)).filament_used_g).toBeNull();
  });
});

describe('with the rest of the app', () => {
  it('after a booking the admin cannot deduct or overwrite the same print by hand', async () => {
    const token = await bridgeToken();
    await sendBookings(token, [booking({ request_id: REQUEST, spool_id: PETG, grams: 23.4 })]);
    const res = await call(`/api/admin/jobs/${REQUEST}`, {
      method: 'PATCH',
      cookie: await loginAs('admin'),
      body: { status: 'done', filament: { spool_id: PETG, grams: 23, deduct: true } },
    });
    // An old client still marks it done; what the bridge booked stays and nothing is deducted again.
    expect(res.status).toBe(200);
    expect(await json<Job>(res)).toMatchObject({
      status: 'done',
      filament_used_g: 23.4,
      filament_deducted: true,
    });
    expect((await spool(PETG))?.quantity).toBe(906.6);
  });

  it('a booking that lands between the admin route’s check and its write keeps its grams', async () => {
    // The route reads `filament_deducted` and resolves the usage first; the bridge can book in between.
    const token = await bridgeToken();
    await sendBookings(token, [booking({ request_id: REQUEST, spool_id: PETG, grams: 23.4 })]);
    const admin: SessionUser = { id: 1, name: 'Admin', role: 'admin', permissions: [] };
    const { job } = await adminUpdateJob(env.DB, admin, REQUEST, {
      status: 'done',
      filament: { spoolId: PLA, grams: 23, costEur: 0.5 },
    });
    // The status still applies; spool, grams and cost stay what the bridge booked.
    expect(job).toMatchObject({
      status: 'done',
      spool_id: PETG,
      filament_used_g: 23.4,
      filament_cost_eur: 0.54,
      filament_deducted: true,
    });
  });

  it('a print marked done by hand with deduct: true is deducted by its booking only, once', async () => {
    const admin = await loginAs('admin');
    const done = await call(`/api/admin/jobs/${REQUEST}`, {
      method: 'PATCH',
      cookie: admin,
      body: { status: 'done', filament: { spool_id: PETG, grams: 23, deduct: true } },
    });
    expect(done.status).toBe(200);
    expect(await json<Job>(done)).toMatchObject({ filament_used_g: 23, filament_deducted: false });
    expect((await spool(PETG))?.quantity).toBe(930);

    const token = await bridgeToken();
    const sent = booking({ request_id: REQUEST, spool_id: PETG, grams: 23.4 });
    await sendBookings(token, [sent]);
    await sendBookings(token, [sent]);
    expect((await spool(PETG))?.quantity).toBe(906.6);
    expect(await request(REQUEST)).toMatchObject({ filament_used_g: 23.4, filament_deducted: true });
  });

  it('a call that does not fit is refused as a whole, and nothing is booked', async () => {
    const token = await bridgeToken();
    const send = (bookings: unknown) =>
      asBridge(token, '/api/bridge/bookings', { method: 'POST', body: { bookings } });
    const ok = () => booking({ request_id: null, spool_id: PETG, grams: 1 });
    for (const bookings of [
      Array.from({ length: 11 }, ok),
      [],
      [{ ...ok(), grams: 0 }],
      [{ ...ok(), grams: -5 }],
      [{ ...ok(), grams: 10_001 }],
      [{ ...ok(), cause: 'paused' }],
      [{ ...ok(), id: '41' }],
      [{ ...ok(), job_id: undefined }],
      [ok(), { ...ok(), spool_id: 'seven' }],
      [ok(), { ...ok(), id: undefined }],
    ]) {
      const res = await send(bookings);
      expect(res.status).toBe(400);
      expect((await json<ErrorResponse>(res)).error.code).toBe('validation_error');
    }
    expect(await count('bridge_bookings')).toBe(0);
    expect((await spool(PETG))?.quantity).toBe(930);

    const ten = await send(Array.from({ length: 10 }, ok));
    expect(ten.status).toBe(200);
    expect((await spool(PETG))?.quantity).toBe(920);
  });
});
