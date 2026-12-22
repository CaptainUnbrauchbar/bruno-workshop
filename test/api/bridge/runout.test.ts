// A print whose filament ran out in the middle: the booking says which part it covers, and "the spool was empty" sets
// what the inventory still had to 0 – with the booking when somebody answered at the printer, or here afterwards, once.
// Seed: spool #7 PETG Black (930 g left, empty spool 250 g), #8 PLA Orange (165 g left, empty 230 g); request #1 (Max).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { JobDetail, MachineUsage } from '../../../src/shared/bridgeChannel';
import type { BookingRunoutResult } from '../../../src/shared/inventory/usage';
import type { ErrorResponse } from '../../../src/shared/schemas';
import { asBridge, booking, bridgeToken, call, json, loginAs, sendBookings, spool, uuid } from './helpers';

const REQUEST = 1;
const PETG = 7;
const PLA = 8;
const RAN_OUT_AT = '2026-12-18T13:03:00Z';

const ranOut = (empty: boolean | null, more: Record<string, unknown> = {}) => ({
  span: { from_percent: 0, to_percent: 62, from_layer: 0, to_layer: 142 },
  runout: {
    occurred_at: RAN_OUT_AT,
    percent: 62,
    layer: 142,
    waited_seconds: 3300,
    went_on_from: null,
    empty,
    ...more,
  },
});
const first = (empty: boolean | null, more: Record<string, unknown> = {}) =>
  booking({
    request_id: REQUEST,
    spool_id: PLA,
    grams: 121,
    slot: { ams_id: 0, tray_id: 1 },
    ...ranOut(empty),
    ...more,
  });

const usageOf = async (id = REQUEST): Promise<MachineUsage[]> =>
  (await json<JobDetail>(await call(`/api/jobs/${id}`, { cookie: await loginAs('admin') }))).machine.usage;
const answer = async (id: string, empty: unknown, who: 'admin' | 'max' = 'admin') =>
  call(`/api/admin/inventory/bookings/${id}/runout`, {
    method: 'PUT',
    cookie: await loginAs(who),
    body: { empty },
  });

describe('a booking of a spool that ran out', () => {
  it('answered empty at the printer: the grams off, then the rest to 0, in one go', async () => {
    const token = await bridgeToken();
    const sent = first(true);
    const rest = booking({
      request_id: REQUEST,
      spool_id: PETG,
      grams: 88,
      span: { from_percent: 62, to_percent: 100, from_layer: 142, to_layer: 230 },
    });
    const results = await sendBookings(token, [sent, rest]);
    expect(results[0]).toMatchObject({ result: 'booked', spool: { id: PLA, remaining_g: 0 } });
    expect(await spool(PLA)).toEqual({ quantity: 0, bruttogewicht_g: 230 });
    // The other spool of the print is a booking like any other.
    expect(await spool(PETG)).toEqual({ quantity: 842, bruttogewicht_g: 1092 });

    const usage = await usageOf();
    expect(usage[0]).toMatchObject({
      grams: 121,
      slot: { ams_id: 0, tray_id: 1 },
      span: { from_percent: 0, to_percent: 62, from_layer: 0, to_layer: 142 },
      runout: {
        occurred_at: RAN_OUT_AT,
        percent: 62,
        layer: 142,
        waited_seconds: 3300,
        went_on_from: null,
        empty: true,
        corrected_g: 44,
        answered: null,
        left_g: null,
      },
    });
    expect(usage[1]).toMatchObject({
      grams: 88,
      span: { from_percent: 62, to_percent: 100, from_layer: 142, to_layer: 230 },
      runout: null,
    });
    // What the print is charged stays what it used.
    const row = await env.DB.prepare('SELECT filament_used_g FROM jobs WHERE id = ?').bind(REQUEST).first();
    expect(row).toEqual({ filament_used_g: 209 });

    // The bridge sends it again: the first answer, nothing more.
    const [again] = await sendBookings(token, [sent]);
    expect(again).toMatchObject({ duplicate: true, spool: { id: PLA, remaining_g: 0 } });
  });

  it('answered not empty: a booking like any other', async () => {
    const [result] = await sendBookings(await bridgeToken(), [first(false)]);
    expect(result).toMatchObject({ spool: { id: PLA, remaining_g: 44 } });
    expect((await usageOf())[0]?.runout).toMatchObject({ empty: false, corrected_g: null, left_g: null });
  });

  it('nothing answered: booked as counted, and the question stays with what the inventory has', async () => {
    const [result] = await sendBookings(await bridgeToken(), [first(null)]);
    expect(result).toMatchObject({ spool: { id: PLA, remaining_g: 44 } });
    expect(await spool(PLA)).toEqual({ quantity: 44, bruttogewicht_g: 274 });
    expect((await usageOf())[0]?.runout).toMatchObject({ empty: null, corrected_g: null, left_g: 44 });
  });

  it('more used than the inventory had: empty takes nothing on top', async () => {
    await sendBookings(await bridgeToken(), [first(true, { grams: 200 })]);
    expect(await spool(PLA)).toEqual({ quantity: 0, bruttogewicht_g: 230 });
    expect((await usageOf())[0]?.runout).toMatchObject({ empty: true, corrected_g: 0 });
  });

  it('the printer went on by itself from another slot', async () => {
    await sendBookings(await bridgeToken(), [
      first(null, ranOut(null, { waited_seconds: 0, went_on_from: { ams_id: 0, tray_id: 3 } })),
    ]);
    expect((await usageOf())[0]?.runout).toMatchObject({
      waited_seconds: 0,
      went_on_from: { ams_id: 0, tray_id: 3 },
    });
  });

  it('empty for a spool that is gone corrects nothing; a booking without these fields shows none', async () => {
    const token = await bridgeToken();
    const [gone] = await sendBookings(token, [first(true, { spool_id: 999 })]);
    expect(gone).toMatchObject({ result: 'spool_missing' });
    await sendBookings(token, [booking({ request_id: REQUEST, spool_id: PLA, grams: 10 })]);
    const usage = await usageOf();
    expect(usage[0]?.runout).toMatchObject({ empty: true, corrected_g: null, left_g: null });
    expect(usage[1]).toMatchObject({ span: null, runout: null });
  });
});

describe('the answer in the app, after the print', () => {
  it('yes sets what the inventory still has to 0, with who said so; once', async () => {
    const sent = first(null);
    await sendBookings(await bridgeToken(), [sent]);
    const res = await answer(sent.id, true);
    expect(res.status).toBe(200);
    expect(await json<BookingRunoutResult>(res)).toEqual({
      spool_id: PLA,
      empty: true,
      corrected_g: 44,
      remaining_g: 0,
    });
    expect(await spool(PLA)).toEqual({ quantity: 0, bruttogewicht_g: 230 });
    expect((await usageOf())[0]?.runout).toMatchObject({
      empty: true,
      corrected_g: 44,
      left_g: null,
      answered: { by: 'Admin', at: expect.any(String) as string },
    });

    // The spool is filled again under the same number: a late second answer must not empty it.
    await env.DB.prepare('UPDATE items SET quantity = 1000 WHERE id = ?').bind(PLA).run();
    const second = await answer(sent.id, true);
    expect(second.status).toBe(409);
    expect((await json<ErrorResponse>(second)).error.code).toBe('conflict');
    expect((await spool(PLA))?.quantity).toBe(1000);
  });

  it('no leaves the spool as it is and closes the question', async () => {
    const sent = first(null);
    await sendBookings(await bridgeToken(), [sent]);
    expect(await json<BookingRunoutResult>(await answer(sent.id, false))).toEqual({
      spool_id: PLA,
      empty: false,
      corrected_g: null,
      remaining_g: 44,
    });
    expect((await usageOf())[0]?.runout).toMatchObject({ empty: false, left_g: null });
    expect((await answer(sent.id, true)).status).toBe(409);
    expect((await spool(PLA))?.quantity).toBe(44);
  });

  it('two answers at the same moment: one counts', async () => {
    const sent = first(null);
    await sendBookings(await bridgeToken(), [sent]);
    const answers = await Promise.all([answer(sent.id, true), answer(sent.id, true)]);
    expect(answers.map((res) => res.status).sort()).toEqual([200, 409]);
    expect((await usageOf())[0]?.runout).toMatchObject({ corrected_g: 44 });
  });

  it('there is no question without a run-out, with an answer already, or without the spool', async () => {
    const token = await bridgeToken();
    const [plain, answered, gone] = [
      booking({ request_id: REQUEST, spool_id: PLA, grams: 1 }),
      first(true),
      first(null, { spool_id: 999 }),
    ];
    await sendBookings(token, [plain, answered, gone]);
    expect((await answer(plain.id, true)).status).toBe(409);
    expect((await answer(answered.id, false)).status).toBe(409);
    expect((await answer(gone.id, true)).status).toBe(409);
    expect((await answer(uuid(), true)).status).toBe(404);
    expect((await answer(plain.id, 'yes')).status).toBe(400);
  });

  it('for admins only, and not for the bridge', async () => {
    const token = await bridgeToken();
    const sent = first(null);
    await sendBookings(token, [sent]);
    expect((await answer(sent.id, true, 'max')).status).toBe(403);
    const bridge = await asBridge(token, `/api/admin/inventory/bookings/${sent.id}/runout`, {
      method: 'PUT',
      body: { empty: true },
    });
    expect(bridge.status).toBe(403);
    expect((await spool(PLA))?.quantity).toBe(44);
  });

  it('a question whose spool has nothing left is none any more', async () => {
    await sendBookings(await bridgeToken(), [first(null, { grams: 165 })]);
    expect((await usageOf())[0]?.runout).toMatchObject({ empty: null, left_g: null });
  });
});
