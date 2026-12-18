// The filament bookings of the bridge in the inventory: the usage of a spool, the bookings that deducted nothing, and
// assigning one to a spool afterwards (once, never below 0, with who did it). Bookings come in through the intake.
// Seed: #7 PETG Black (930 g left, empty spool 250 g, gross 1180 g), #8 PLA Orange (165 g, empty 230 g, gross
// 395 g), #1 a part; request #1 (Max) prints, #2 (Lea) waits.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { BookingAssignResult, OpenBookingList, SpoolUsage } from '../../../src/shared/inventory/usage';
import type { ErrorResponse } from '../../../src/shared/schemas';
import { booking, bridgeToken, jobEvent, sendBookings, sendEvents, spool } from '../bridge/helpers';
import { call, json, loginAs } from '../helpers';

const PETG = 7;
const PLA = 8;
const PART = 1;

async function usage(id: number): Promise<Response> {
  return call(`/api/admin/inventory/items/${id}/usage`, { cookie: await loginAs('admin') });
}

async function open(): Promise<OpenBookingList['bookings']> {
  const res = await call('/api/admin/inventory/bookings/open', { cookie: await loginAs('admin') });
  expect(res.status).toBe(200);
  return (await json<OpenBookingList>(res)).bookings;
}

async function assign(id: string, spoolId: number, who: 'admin' | 'max' = 'admin'): Promise<Response> {
  return call(`/api/admin/inventory/bookings/${id}/assign`, {
    method: 'POST',
    cookie: await loginAs(who),
    body: { spool_id: spoolId },
  });
}

describe('the usage of a spool', () => {
  it('lists the bookings deducted from it, newest first, with request, file, weights and the sum', async () => {
    const token = await bridgeToken();
    // The app knows the file of a job it heard start.
    await sendEvents(token, [jobEvent('job_started', 1)]);
    const first = booking({ request_id: 1, spool_id: PETG, grams: 23.4, slot: { ams_id: 0, tray_id: 2 } });
    const own = booking({
      request_id: null,
      job_id: 52,
      spool_id: PETG,
      grams: 10,
      occurred_at: '2026-12-18T16:00:00Z',
      cause: 'cancelled',
      share: 0.4,
    });
    await sendBookings(token, [first, own]);

    const res = await usage(PETG);
    expect(res.status).toBe(200);
    const body = await json<SpoolUsage>(res);
    expect(body).toMatchObject({ spool_id: PETG, count: 2, total_g: 33.4 });
    expect(body.bookings.map((b) => b.id)).toEqual([own.id, first.id]);
    expect(body.bookings[0]).toMatchObject({
      cause: 'cancelled',
      share: 0.4,
      grams: 10,
      request: null,
      job: { id: 52, filename: null, plate: null },
      remaining_before_g: 906.6,
      remaining_after_g: 896.6,
      assigned: null,
    });
    expect(body.bookings[1]).toMatchObject({
      request: { id: 1, title: 'Bike phone mount' },
      job: { id: 41, filename: 'bracket.gcode.3mf', plate: 1 },
      slot: { ams_id: 0, tray_id: 2 },
      remaining_before_g: 930,
      remaining_after_g: 906.6,
    });
  });

  it('a spool without bookings has an empty list; a part and a deleted spool have none', async () => {
    expect(await json<SpoolUsage>(await usage(PLA))).toEqual({
      spool_id: PLA,
      total_g: 0,
      count: 0,
      bookings: [],
    });
    expect((await usage(PART)).status).toBe(404);
    const admin = await loginAs('admin');
    expect(
      (await call(`/api/admin/inventory/items/${PLA}`, { method: 'DELETE', cookie: admin })).status,
    ).toBe(204);
    expect((await usage(PLA)).status).toBe(404);
  });

  it('is for admins only', async () => {
    const res = await call(`/api/admin/inventory/items/${PETG}/usage`, { cookie: await loginAs('lea') });
    expect(res.status).toBe(403);
  });
});

describe('usage without a spool', () => {
  it('lists what named no spool or a deleted one, with what is known, and nothing when there is none', async () => {
    expect(await open()).toEqual([]);
    const token = await bridgeToken();
    const none = booking({
      request_id: null,
      spool_id: null,
      grams: 12.5,
      filament: { index: 2, material: 'PLA', color_hex: '#ffffff' },
      slot: { ams_id: 0, tray_id: 3 },
    });
    await sendBookings(token, [none]);
    const admin = await loginAs('admin');
    await call(`/api/admin/inventory/items/${PLA}`, { method: 'DELETE', cookie: admin });
    const missing = booking({ request_id: 2, spool_id: PLA, grams: 8, occurred_at: '2026-12-18T17:00:00Z' });
    await sendBookings(token, [missing]);
    // A booking with its spool is not listed.
    await sendBookings(token, [booking({ request_id: null, spool_id: PETG, grams: 5 })]);

    expect(await open()).toEqual([
      expect.objectContaining({
        id: missing.id,
        status: 'spool_missing',
        missing_spool_id: PLA,
        grams: 8,
        request: { id: 2, title: 'Replacement clip for a roller blind' },
      }),
      expect.objectContaining({
        id: none.id,
        status: 'unassigned',
        missing_spool_id: null,
        grams: 12.5,
        material: 'PLA',
        color_hex: '#FFFFFF',
        filament_index: 2,
        slot: { ams_id: 0, tray_id: 3 },
        request: null,
      }),
    ]);
  });
});

describe('assigning a booking afterwards', () => {
  it('deducts it once from the spool, with the gross weight, the request’s sums and who did it', async () => {
    const token = await bridgeToken();
    const sent = booking({ request_id: 2, spool_id: null, grams: 30 });
    await sendBookings(token, [sent]);

    const res = await assign(sent.id, PETG);
    expect(res.status).toBe(200);
    expect(await json<BookingAssignResult>(res)).toEqual({
      spool_id: PETG,
      grams: 30,
      remaining_before_g: 930,
      remaining_after_g: 900,
      cost_eur: 0.69,
    });
    expect(await spool(PETG)).toEqual({ quantity: 900, bruttogewicht_g: 1150 });
    expect(await open()).toEqual([]);
    const request = await env.DB.prepare(
      'SELECT filament_used_g, filament_cost_eur, filament_deducted FROM jobs WHERE id = 2',
    ).first();
    expect(request).toEqual({ filament_used_g: 30, filament_cost_eur: 0.69, filament_deducted: 1 });
    const listed = (await json<SpoolUsage>(await usage(PETG))).bookings[0];
    expect(listed).toMatchObject({ id: sent.id, assigned: { by: 'Admin' }, remaining_after_g: 900 });

    // A second time: refused, nothing deducted again – also onto another spool.
    const again = await assign(sent.id, PETG);
    expect(again.status).toBe(409);
    expect((await json<ErrorResponse>(again)).error.code).toBe('conflict');
    expect((await assign(sent.id, PLA)).status).toBe(409);
    expect(await spool(PETG)).toEqual({ quantity: 900, bruttogewicht_g: 1150 });
    expect((await spool(PLA))?.quantity).toBe(165);
  });

  it('two at the same moment: one deducts, the other is refused', async () => {
    const token = await bridgeToken();
    const sent = booking({ request_id: null, spool_id: null, grams: 40 });
    await sendBookings(token, [sent]);
    const statuses = (await Promise.all([assign(sent.id, PETG), assign(sent.id, PETG)])).map((r) => r.status);
    expect(statuses.sort()).toEqual([200, 409]);
    expect((await spool(PETG))?.quantity).toBe(890);
  });

  it('a spool with less left than booked goes to 0, not below, and the answer says so', async () => {
    const token = await bridgeToken();
    const sent = booking({ request_id: null, spool_id: null, grams: 200 });
    await sendBookings(token, [sent]);
    const body = await json<BookingAssignResult>(await assign(sent.id, PLA));
    expect(body).toMatchObject({ grams: 200, remaining_before_g: 165, remaining_after_g: 0 });
    expect(await spool(PLA)).toEqual({ quantity: 0, bruttogewicht_g: 230 });
  });

  it('a booking whose spool was deleted can go to another spool', async () => {
    const token = await bridgeToken();
    await call(`/api/admin/inventory/items/${PLA}`, { method: 'DELETE', cookie: await loginAs('admin') });
    const sent = booking({ request_id: null, spool_id: PLA, grams: 15 });
    expect((await sendBookings(token, [sent]))[0]?.result).toBe('spool_missing');
    expect((await assign(sent.id, PETG)).status).toBe(200);
    const row = await env.DB.prepare(
      'SELECT status, spool_id, original_spool_id, assigned_by FROM bridge_bookings WHERE id = ?',
    )
      .bind(sent.id)
      .first();
    expect(row).toEqual({ status: 'booked', spool_id: PETG, original_spool_id: PLA, assigned_by: 1 });
  });

  it('refuses a part, an unknown booking, a booking with its spool, and a non-admin', async () => {
    const token = await bridgeToken();
    const sent = booking({ request_id: null, spool_id: null, grams: 5 });
    const booked = booking({ request_id: null, spool_id: PETG, grams: 5 });
    await sendBookings(token, [sent, booked]);

    const part = await assign(sent.id, PART);
    expect(part.status).toBe(400);
    expect((await json<ErrorResponse>(part)).error.details?.[0]?.path).toBe('spool_id');
    expect((await assign(sent.id, 999)).status).toBe(400);
    expect((await assign('0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6e', PETG)).status).toBe(404);
    expect((await assign(booked.id, PLA)).status).toBe(409);
    expect((await assign(sent.id, PETG, 'max')).status).toBe(403);
    // None of it changed a spool or the open booking.
    expect((await spool(PETG))?.quantity).toBe(925);
    expect((await spool(PLA))?.quantity).toBe(165);
    expect((await open()).map((b) => b.id)).toEqual([sent.id]);
  });
});
