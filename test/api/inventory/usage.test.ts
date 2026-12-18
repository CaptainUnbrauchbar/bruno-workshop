// The filament bookings of the bridge in the inventory: the usage of a spool, the bookings that deducted nothing, and
// assigning one to a spool afterwards (once, never below 0, with who did it). Bookings come in through the intake.
// Seed: #7 PETG Black (930 g left, empty spool 250 g, gross 1180 g), #8 PLA Orange (165 g, empty 230 g, gross
// 395 g), #1 a part; request #1 (Max) prints, #2 (Lea) waits.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type {
  BookingAssignResult,
  OpenBookingCount,
  OpenBookingList,
  SpoolUsage,
} from '../../../src/shared/inventory/usage';
import type { ErrorResponse } from '../../../src/shared/schemas';
import { assignBooking } from '../../../src/worker/services/bridge/bookings';
import { openBookingCount, spoolUsage } from '../../../src/worker/services/inventory/usage';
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

async function assign(
  id: string,
  spoolId: number,
  who: 'admin' | 'max' = 'admin',
  more: { deduct?: boolean } = {},
): Promise<Response> {
  return call(`/api/admin/inventory/bookings/${id}/assign`, {
    method: 'POST',
    cookie: await loginAs(who),
    body: { spool_id: spoolId, ...more },
  });
}

async function openCount(who: 'admin' | 'lea' = 'admin'): Promise<Response> {
  return call('/api/admin/inventory/bookings/open/count', { cookie: await loginAs(who) });
}

/**
 * The database, counting the rows its statements read (D1's `rows_read`): `first()` and `all()` go through `all()`
 * so that the count is there; `batch` passes as it is, with `before` run first (a write between check and batch).
 */
function countingDb(before?: () => Promise<unknown>): { db: D1Database; rowsRead: () => number } {
  let read = 0;
  const db = new Proxy(env.DB, {
    get(target, key) {
      if (key === 'batch') {
        return async (statements: D1PreparedStatement[]) => {
          await before?.();
          return target.batch(statements);
        };
      }
      if (key !== 'prepare') return Reflect.get(target, key, target) as unknown;
      return (sql: string) => {
        const wrap = (statement: D1PreparedStatement): D1PreparedStatement =>
          new Proxy(statement, {
            get(inner, name) {
              if (name === 'bind') return (...values: unknown[]) => wrap(inner.bind(...values));
              if (name === 'all') {
                return async () => {
                  const result = await inner.all();
                  read += result.meta.rows_read ?? 0;
                  return result;
                };
              }
              if (name === 'first') {
                return async () => {
                  const result = await inner.all();
                  read += result.meta.rows_read ?? 0;
                  return result.results[0] ?? null;
                };
              }
              return Reflect.get(inner, name, inner) as unknown;
            },
          });
        return wrap(target.prepare(sql));
      };
    },
  });
  return { db, rowsRead: () => read };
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
      weighed_at: null,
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
      deducted: true,
    });
    expect(await spool(PETG)).toEqual({ quantity: 900, bruttogewicht_g: 1150 });
    expect(await open()).toEqual([]);
    const request = await env.DB.prepare(
      'SELECT filament_used_g, filament_cost_eur, filament_deducted FROM jobs WHERE id = 2',
    ).first();
    expect(request).toEqual({ filament_used_g: 30, filament_cost_eur: 0.69, filament_deducted: 1 });
    const listed = (await json<SpoolUsage>(await usage(PETG))).bookings[0];
    expect(listed).toMatchObject({
      id: sent.id,
      assigned: { by: 'Admin' },
      remaining_after_g: 900,
      deducted: true,
    });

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

describe('review of the assignment (pull request 86)', () => {
  it('a spool deleted between the check and the batch leaves the booking open and deducts nothing', async () => {
    const token = await bridgeToken();
    const sent = booking({ request_id: 2, spool_id: null, grams: 12 });
    await sendBookings(token, [sent]);
    const { db } = countingDb(() => env.DB.prepare('DELETE FROM items WHERE id = ?').bind(PLA).run());

    expect(await assignBooking(db, sent.id, PLA, 1)).toEqual({ result: 'not_a_spool' });
    expect((await open()).map((b) => b.id)).toEqual([sent.id]);
    const row = await env.DB.prepare('SELECT status, spool_id, assigned_by FROM bridge_bookings WHERE id = ?')
      .bind(sent.id)
      .first();
    expect(row).toEqual({ status: 'unassigned', spool_id: null, assigned_by: null });
    const request = await env.DB.prepare('SELECT filament_deducted FROM jobs WHERE id = 2').first();
    expect(request).toEqual({ filament_deducted: 0 });
    // It can go to a spool that is there.
    expect((await assign(sent.id, PETG)).status).toBe(200);
    expect((await spool(PETG))?.quantity).toBe(918);
  });

  it('assigned without deducting: it gets its spool, the weight stays, the usage says so', async () => {
    const token = await bridgeToken();
    const sent = booking({ request_id: 2, spool_id: null, grams: 30 });
    await sendBookings(token, [sent]);

    const res = await assign(sent.id, PETG, 'admin', { deduct: false });
    expect(res.status).toBe(200);
    expect(await json<BookingAssignResult>(res)).toMatchObject({
      grams: 30,
      remaining_before_g: 930,
      remaining_after_g: 930,
      deducted: false,
    });
    expect(await spool(PETG)).toEqual({ quantity: 930, bruttogewicht_g: 1180 });
    expect(await open()).toEqual([]);
    const listed = await json<SpoolUsage>(await usage(PETG));
    expect(listed).toMatchObject({ count: 1, total_g: 30 });
    expect(listed.bookings[0]).toMatchObject({ id: sent.id, deducted: false, assigned: { by: 'Admin' } });
    // Once only, as with a deduction.
    expect((await assign(sent.id, PETG)).status).toBe(409);
    expect((await spool(PETG))?.quantity).toBe(930);
  });

  it('the usage says when the spool was last weighed: by weigh, or a gross weight typed into its form', async () => {
    const cookie = await loginAs('admin');
    const weighedAt = async () => (await json<SpoolUsage>(await usage(PETG))).weighed_at;
    expect(await weighedAt()).toBeNull();

    await call(`/api/admin/inventory/items/${PETG}/weigh`, {
      method: 'POST',
      cookie,
      body: { bruttogewicht_g: 1100 },
    });
    const weighed = await weighedAt();
    expect(weighed).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    // A booking or a save without a new gross weight is no weighing.
    await env.DB.prepare('UPDATE items SET weighed_at = ? WHERE id = ?')
      .bind('2026-12-01T10:00:00Z', PETG)
      .run();
    await call(`/api/admin/inventory/items/${PETG}`, { method: 'PATCH', cookie, body: { notes: 'Dry box' } });
    await call(`/api/admin/inventory/items/${PETG}/adjust`, { method: 'POST', cookie, body: { delta: -5 } });
    expect(await weighedAt()).toBe('2026-12-01T10:00:00Z');

    const item = await json<{ attributes: Record<string, unknown> }>(
      await call(`/api/admin/inventory/items/${PETG}`, { cookie }),
    );
    await call(`/api/admin/inventory/items/${PETG}`, {
      method: 'PATCH',
      cookie,
      body: { attributes: { ...item.attributes, bruttogewicht_g: 1000 } },
    });
    expect(await weighedAt()).not.toBe('2026-12-01T10:00:00Z');
  });
});

describe('the notice’s count', () => {
  it('counts what waits for a spool, for admins only', async () => {
    expect(await json<OpenBookingCount>(await openCount())).toEqual({ count: 0 });
    const token = await bridgeToken();
    await sendBookings(token, [
      booking({ request_id: null, spool_id: null, grams: 4 }),
      booking({ request_id: null, spool_id: 31, grams: 5 }),
      booking({ request_id: null, spool_id: PETG, grams: 6 }),
    ]);
    expect(await json<OpenBookingCount>(await openCount())).toEqual({ count: 2 });
    expect((await openCount('lea')).status).toBe(403);
  });

  it('reads only the open bookings, and the usage of a spool reads its newest ones, however many there are', async () => {
    // 2,000 bookings: 1,600 on spool 7, 400 waiting for a spool.
    const rows = Array.from({ length: 2000 }, (_, i) => ({
      id: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      spool: i < 1600 ? PETG : null,
      status: i < 1600 ? 'booked' : 'unassigned',
      at: new Date(Date.parse('2026-12-01T00:00:00Z') + i * 60_000).toISOString().replace('.000Z', 'Z'),
    }));
    for (let start = 0; start < rows.length; start += 400) {
      await env.DB.prepare(
        `INSERT INTO bridge_bookings (id, job_id, request_id, spool_id, grams, status, cause, occurred_at, received_at)
         SELECT json_extract(value, '$.id'), 41, NULL, json_extract(value, '$.spool'), 1.5,
                json_extract(value, '$.status'), 'completed', json_extract(value, '$.at'), json_extract(value, '$.at')
         FROM json_each(?)`,
      )
        .bind(JSON.stringify(rows.slice(start, start + 400)))
        .run();
    }
    const counting = countingDb();
    expect(await openBookingCount(counting.db)).toBe(400);
    // The partial index holds the 400 open ones only.
    expect(counting.rowsRead()).toBeLessThanOrEqual(401);

    const listing = countingDb();
    const used = await spoolUsage(listing.db, PETG);
    expect(used).toMatchObject({ count: 1600, total_g: 2400 });
    expect(used?.bookings).toHaveLength(200);
    expect(used?.bookings[0]?.occurred_at).toBe(rows[1599]?.at);
    // The sum needs every booking of the spool (1,600); the list walks the index from the newest and stops at 200
    // (before the index by spool and print time: 4,805 rows).
    expect(listing.rowsRead()).toBeLessThan(1900);
  });
});
