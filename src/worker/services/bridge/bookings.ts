// Filament bookings from the bridge (POST /api/bridge/bookings): only the bridge deducts filament, per spool and
// print, each booking exactly once. The contract is docs/BRIDGE_APP_CHANNEL.md in the umbrella repo. No Hono import.
//
// One booking is one D1 batch, which is one transaction: the booking row, the spool's new quantity with its gross
// weight, and the sums of the request. The first statement is a plain INSERT by the bridge's id, so a second booking
// with that id fails and takes its whole batch with it.
//
// A spool that ran out in the middle of a print and was empty, as a person said, has 0 g after its booking whatever the
// inventory had counted: `runout.empty` of the booking, or the answer of an admin afterwards (`answerRunout`). Only what
// was left when it ran out goes: once a person set its weight after that (`items.quantity_set_at`: weighed, filled again
// under its number), the answer is older than the weight and corrects nothing.

import type { BridgeBooking, BridgeBookingResult } from '../../../shared/bridgeChannel';
import type { BookingStatus } from '../../../shared/bridgeRules';
import { filamentCost, findMaterial, spoolPricePerKg } from '../../../shared/filaments';
import { numberAttribute, roundWeight, syncFilament } from '../../../shared/inventory/filament';
import type { ItemType } from '../../../shared/inventory/schemas';
import { nowIso } from '../common';
import { parseAttributes } from '../inventory/common';
import { channelTime } from './common';

interface StoredBooking {
  id: string;
  status: BookingStatus;
  spool_id: number | null;
  spool_remaining_after: number | null;
  cost_eur: number | null;
}

/** A spool as the call sees it; kept current after every booking, so that the next one starts from it. */
interface SpoolRow {
  id: number;
  item_type: ItemType;
  name: string;
  quantity: number;
  price: number | null;
  /** The stored JSON text, compared as it is. */
  attributes: string;
}

const idList = (values: readonly (string | number)[]) => JSON.stringify(values);

async function findStored(db: D1Database, ids: string[]): Promise<Map<string, StoredBooking>> {
  const { results } = await db
    .prepare(
      `SELECT id, status, spool_id, spool_remaining_after, cost_eur FROM bridge_bookings
       WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .bind(idList(ids))
    .all<StoredBooking>();
  return new Map(results.map((row) => [row.id, row]));
}

async function findSpools(db: D1Database, ids: number[]): Promise<Map<number, SpoolRow>> {
  if (ids.length === 0) return new Map();
  const { results } = await db
    .prepare(
      `SELECT id, item_type, name, quantity, price, attributes FROM items
       WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .bind(idList(ids))
    .all<SpoolRow>();
  return new Map(results.map((row) => [row.id, row]));
}

function answer(booking: StoredBooking, duplicate: boolean): BridgeBookingResult {
  const { id, status, spool_id: spoolId, spool_remaining_after: remaining } = booking;
  return {
    id,
    result: status,
    duplicate,
    ...(status === 'booked' && spoolId !== null && remaining !== null
      ? { spool: { id: spoolId, remaining_g: remaining } }
      : {}),
    cost_eur: booking.cost_eur,
  };
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

const hexColor = (value: unknown): string | null =>
  typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toUpperCase() : null;

/** More than any spool holds: taken off, it leaves 0. */
const EVERYTHING = 1_000_000;

/** Whether a person set the weight of spool `?` at or after `?`, when it ran out; both in whole seconds. */
export const WEIGHT_SET_SINCE = `EXISTS (SELECT 1 FROM items WHERE id = ? AND quantity_set_at >= ?)`;

/** A booking that `assignBooking` claimed in its batch and has not deducted yet. */
const CLAIMED = `id = ? AND status = 'booked' AND spool_id = ? AND spool_remaining_after IS NULL`;

/**
 * Takes the grams off a filament spool: the arithmetic of `adjustQuantity` (services/inventory/items.ts) – never
 * below 0, to four decimals – as one statement for a batch. The gross weight follows in the same statement
 * (`bruttogewicht_g = leergewicht_g + quantity`, as `syncFilament` keeps it) when the spool still has the
 * attributes this call read; if somebody changed them in between, `syncAfterwards` catches up. `only`: a condition
 * on a booking, with its values (`assignBooking` and `answerRunout` deduct for the row they claimed just before).
 */
function deductStatement(
  db: D1Database,
  spoolId: number,
  grams: number,
  seen: { attributes: string; tare: number } | null,
  now: string,
  only?: { where: string; values: readonly (string | number)[] },
): D1PreparedStatement {
  const guard = only ? ` AND EXISTS (SELECT 1 FROM bridge_bookings WHERE ${only.where})` : '';
  const statement = db.prepare(
    `UPDATE items SET
       quantity = max(0, round(quantity - ?, 4)),
       attributes = CASE WHEN ? IS NOT NULL AND attributes = ?
         THEN json_set(attributes, '$.bruttogewicht_g', round(? + max(0, round(quantity - ?, 4)), 2))
         ELSE attributes END,
       updated_at = ?
     WHERE id = ? AND item_type = 'filament'${guard}
     RETURNING quantity, attributes`,
  );
  return statement.bind(
    grams,
    seen?.tare ?? null,
    seen?.attributes ?? null,
    seen?.tare ?? null,
    grams,
    now,
    spoolId,
    ...(only?.values ?? []),
  );
}

/** The gross weight after a deduction whose statement could not set it; as the second step of `adjustQuantity`. */
async function syncAfterwards(
  db: D1Database,
  spoolId: number,
  row: { quantity: number; attributes: string },
): Promise<string> {
  const attributes = parseAttributes(row.attributes);
  const synced = syncFilament(attributes, row.quantity);
  if (numberAttribute(synced, 'bruttogewicht_g') === numberAttribute(attributes, 'bruttogewicht_g')) {
    return row.attributes;
  }
  const json = JSON.stringify(synced);
  const result = await db
    .prepare('UPDATE items SET attributes = ? WHERE id = ? AND quantity = ? AND attributes = ?')
    .bind(json, spoolId, row.quantity, row.attributes)
    .run();
  return result.meta.changes ? json : row.attributes;
}

/** The sums of a request's bookings, and the mark that stops a second deduction by hand. */
function totalsStatement(db: D1Database, requestId: number, now: string): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE jobs SET
         filament_used_g = (SELECT round(sum(b.grams), 2) FROM bridge_bookings b WHERE b.request_id = jobs.id),
         filament_cost_eur =
           (SELECT round(sum(b.cost_eur), 2) FROM bridge_bookings b WHERE b.request_id = jobs.id),
         filament_deducted = max(filament_deducted, (SELECT count(*) > 0 FROM bridge_bookings b
                                                     WHERE b.request_id = jobs.id AND b.status = 'booked')),
         updated_at = ?
       WHERE id = ? AND printer = '3d'`,
    )
    .bind(now, requestId);
}

async function book(
  db: D1Database,
  booking: IdentifiedBooking,
  spools: Map<number, SpoolRow>,
  now: string,
): Promise<StoredBooking> {
  const { spool_id: spoolId, request_id: requestId, span, runout } = booking;
  // At least a hundredth of a gram: the amount is more than nothing, and the table says so.
  const grams = Math.max(0.01, roundWeight(booking.grams));
  const seenSpool = spoolId !== null ? spools.get(spoolId) : undefined;
  const spool = seenSpool?.item_type === 'filament' ? seenSpool : undefined;
  const attributes = spool ? parseAttributes(spool.attributes) : {};
  const tare = numberAttribute(attributes, 'leergewicht_g');
  const material = text(attributes.material) ?? text(booking.filament?.material) ?? null;
  const pricePerKg =
    (spool ? spoolPricePerKg(spool.price, numberAttribute(attributes, 'nenngewicht_g') ?? null) : null) ??
    findMaterial(material)?.typicalEurPerKg ??
    null;
  const cost = pricePerKg !== null ? filamentCost(grams, pricePerKg) : null;
  const runoutAt = runout ? channelTime(runout.occurred_at) : null;
  const empty = runout?.empty === true;

  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO bridge_bookings (id, job_id, request_id, spool_id, grams, status, cause, share, spool_name,
                                      material, color_hex, price_per_kg, cost_eur, spool_remaining_before,
                                      filament_index, ams_id, tray_id, occurred_at, received_at,
                                      from_percent, to_percent, from_layer, to_layer, runout_at, runout_percent,
                                      runout_layer, runout_waited_seconds, runout_next_ams_id,
                                      runout_next_tray_id, runout_empty, runout_weight_changed)
         VALUES (?, ?, ?, ?, ?,
                 CASE WHEN ? IS NULL THEN 'unassigned'
                      WHEN EXISTS (SELECT 1 FROM items WHERE id = ? AND item_type = 'filament') THEN 'booked'
                      ELSE 'spool_missing' END,
                 ?, ?, ?, ?, ?, ?, ?,
                 (SELECT quantity FROM items WHERE id = ? AND item_type = 'filament'),
                 ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? AND ${WEIGHT_SET_SINCE})`,
      )
      .bind(
        booking.id,
        booking.job_id,
        requestId,
        spoolId,
        grams,
        spoolId,
        spoolId,
        booking.cause,
        booking.share ?? null,
        spool?.name ?? null,
        material,
        hexColor(attributes.farbe_hex) ?? hexColor(booking.filament?.color_hex) ?? null,
        pricePerKg,
        cost,
        spoolId,
        booking.filament?.index ?? null,
        booking.slot?.ams_id ?? null,
        booking.slot?.tray_id ?? null,
        channelTime(booking.occurred_at),
        now,
        span?.from_percent ?? null,
        span?.to_percent ?? null,
        span?.from_layer ?? null,
        span?.to_layer ?? null,
        runoutAt,
        runout?.percent ?? null,
        runout?.layer ?? null,
        runout?.waited_seconds ?? null,
        runout?.went_on_from?.ams_id ?? null,
        runout?.went_on_from?.tray_id ?? null,
        runout && runout.empty !== null ? (runout.empty ? 1 : 0) : null,
        empty ? 1 : 0,
        spoolId,
        runoutAt,
      ),
  ];
  // One of the two finds the spool: all that is left on it, or what the print used.
  const corrects = 'id = ? AND runout_empty = 1 AND runout_weight_changed = 0';
  const deductions = empty
    ? [
        { grams: EVERYTHING, only: { where: corrects, values: [booking.id] } },
        { grams, only: { where: 'id = ? AND runout_weight_changed = 1', values: [booking.id] } },
      ]
    : [{ grams, only: undefined }];
  if (spoolId !== null) {
    const seen = spool && tare !== undefined ? { attributes: spool.attributes, tare } : null;
    statements.push(
      ...deductions.map((part) => deductStatement(db, spoolId, part.grams, seen, now, part.only)),
      db
        .prepare(
          `UPDATE bridge_bookings SET
             spool_remaining_after = (SELECT quantity FROM items WHERE id = ? AND item_type = 'filament'),
             corrected_g = CASE WHEN runout_empty = 1 AND runout_weight_changed = 0 AND status = 'booked'
               THEN max(0, round(spool_remaining_before - grams, 4)) END
           WHERE id = ?`,
        )
        .bind(spoolId, booking.id),
    );
  }
  if (requestId !== null) statements.push(totalsStatement(db, requestId, now));

  const batch = await db.batch<{ quantity: number; attributes: string }>(statements);
  // The spool as the deduction left it; no row: there is no such filament (any more).
  const left =
    spoolId !== null
      ? batch.slice(1, 1 + deductions.length).flatMap((deducted) => deducted.results)[0]
      : undefined;
  if (spoolId !== null && left) {
    const stored = await syncAfterwards(db, spoolId, left);
    if (seenSpool) spools.set(spoolId, { ...seenSpool, quantity: left.quantity, attributes: stored });
  }
  return {
    id: booking.id,
    status: spoolId === null ? 'unassigned' : left ? 'booked' : 'spool_missing',
    spool_id: spoolId,
    spool_remaining_after: left?.quantity ?? null,
    cost_eur: cost,
  };
}

/** What assigning a booking to a spool afterwards came to (`assignBooking`). */
export type BookingAssignment =
  | {
      result: 'assigned';
      spool_id: number;
      grams: number;
      /** The spool's net weight before and after; less before than `grams`: it went down to 0, not below. */
      remaining_before_g: number;
      remaining_after_g: number;
      cost_eur: number | null;
      /** False: recorded on the spool without deducting (`deduct: false`). */
      deducted: boolean;
    }
  /** No booking with this id. */
  | { result: 'not_found' }
  /** It has its spool already (it came with one, or somebody assigned it first): nothing is deducted again. */
  | { result: 'already_booked' }
  /** The item does not exist or is no filament spool. */
  | { result: 'not_a_spool' };

/**
 * Assigns a booking that named no spool (`unassigned`) or a spool that no longer exists (`spool_missing`) to a
 * spool afterwards (an admin in the inventory, to-do spool-usage-view): it becomes `booked` and is deducted by the
 * rule of a booking that came with its spool – never below 0, the gross weight follows, the request's sums too –
 * with who did it and when. One batch: the row is claimed only while it is still unassigned, and the deduction runs
 * only on a row this batch claimed (`spool_remaining_after` is NULL just between the two), so a second assignment,
 * also at the same moment, deducts nothing. The claim also requires the spool to exist as a filament item, so a
 * spool deleted between the check and the batch leaves the booking open (`not_a_spool`). `deduct: false` gives the
 * booking its spool without taking anything off (a spool weighed after the print holds those grams already).
 */
export async function assignBooking(
  db: D1Database,
  bookingId: string,
  spoolId: number,
  userId: number,
  { deduct = true, now = new Date() }: { deduct?: boolean; now?: Date } = {},
): Promise<BookingAssignment> {
  const id = bookingId.toLowerCase();
  const booking = await db
    .prepare('SELECT status, request_id, grams, material FROM bridge_bookings WHERE id = ?')
    .bind(id)
    .first<{ status: BookingStatus; request_id: number | null; grams: number; material: string | null }>();
  if (!booking) return { result: 'not_found' };
  if (booking.status === 'booked') return { result: 'already_booked' };
  const spool = (await findSpools(db, [spoolId])).get(spoolId);
  if (spool?.item_type !== 'filament') return { result: 'not_a_spool' };

  const stamp = nowIso(now);
  const attributes = parseAttributes(spool.attributes);
  const tare = numberAttribute(attributes, 'leergewicht_g');
  const material = text(attributes.material) ?? booking.material;
  const pricePerKg =
    spoolPricePerKg(spool.price, numberAttribute(attributes, 'nenngewicht_g') ?? null) ??
    findMaterial(material)?.typicalEurPerKg ??
    null;
  const cost = pricePerKg !== null ? filamentCost(booking.grams, pricePerKg) : null;

  const quantityNow = `(SELECT quantity FROM items WHERE id = ? AND item_type = 'filament')`;
  const statements: D1PreparedStatement[] = [
    // The claim: still waiting for a spool, and the spool still a filament item. Recorded without deducting, the
    // weight after is the weight before at once, so nothing below takes the row for one to deduct.
    db
      .prepare(
        `UPDATE bridge_bookings SET
           original_spool_id = spool_id, spool_id = ?, status = 'booked', spool_name = ?, material = ?,
           color_hex = coalesce(?, color_hex), price_per_kg = ?, cost_eur = ?,
           spool_remaining_before = ${quantityNow},
           spool_remaining_after = CASE WHEN ? THEN NULL ELSE ${quantityNow} END,
           deducted = ?, assigned_by = ?, assigned_at = ?
         WHERE id = ? AND status IN ('unassigned', 'spool_missing')
           AND EXISTS (SELECT 1 FROM items WHERE id = ? AND item_type = 'filament')
         RETURNING spool_remaining_before, spool_remaining_after`,
      )
      .bind(
        spoolId,
        spool.name,
        material,
        hexColor(attributes.farbe_hex),
        pricePerKg,
        cost,
        spoolId,
        deduct ? 1 : 0,
        spoolId,
        deduct ? 1 : 0,
        userId,
        stamp,
        id,
        spoolId,
      ),
  ];
  if (deduct) {
    statements.push(
      // The deduction of `book`, only for the row claimed just now.
      deductStatement(
        db,
        spoolId,
        booking.grams,
        tare !== undefined ? { attributes: spool.attributes, tare } : null,
        stamp,
        { where: CLAIMED, values: [id, spoolId] },
      ),
      db
        .prepare(`UPDATE bridge_bookings SET spool_remaining_after = ${quantityNow} WHERE ${CLAIMED}`)
        .bind(spoolId, id, spoolId),
    );
  }
  if (booking.request_id !== null) statements.push(totalsStatement(db, booking.request_id, stamp));

  const batch = await db.batch<{
    spool_remaining_before: number;
    spool_remaining_after: number | null;
    quantity: number;
    attributes: string;
  }>(statements);
  const claimed = batch[0]?.results[0];
  if (!claimed) {
    // Somebody assigned it between the read and the batch – or the spool went, and the booking still waits.
    const now = await db
      .prepare('SELECT status FROM bridge_bookings WHERE id = ?')
      .bind(id)
      .first<{ status: BookingStatus }>();
    return now?.status === 'booked' ? { result: 'already_booked' } : { result: 'not_a_spool' };
  }
  const base = {
    result: 'assigned' as const,
    spool_id: spoolId,
    grams: booking.grams,
    remaining_before_g: claimed.spool_remaining_before,
    cost_eur: cost,
  };
  if (!deduct) {
    return { ...base, remaining_after_g: claimed.spool_remaining_before, deducted: false };
  }
  const left = batch[1]?.results[0];
  if (!left) return { result: 'already_booked' };
  await syncAfterwards(db, spoolId, left);
  return { ...base, remaining_after_g: left.quantity, deducted: true };
}

/** What the answer to "was the spool empty?" came to (`answerRunout`). */
export type RunoutAnswer =
  | {
      result: 'answered';
      spool_id: number;
      /** What came off the spool to bring it to 0; `null` when it was not empty, or nothing was corrected. */
      corrected_g: number | null;
      /** It was empty, but a person set its weight after it ran out: that weight stays. */
      weight_changed: boolean;
      remaining_g: number;
    }
  /** No booking with this id. */
  | { result: 'not_found' }
  /** Nothing to answer: no run-out, answered already, not taken off a spool, or the spool is gone. */
  | { result: 'no_question' };

/**
 * The answer of an admin to the question a run-out left open, once: `empty` takes what the inventory still has off
 * the spool, with the gross weight – unless a person set its weight after it ran out –; otherwise nothing changes but
 * the question. One batch: the row is claimed only
 * while it is unanswered, and the spool is emptied only for the answer this call stored, so a second answer – also at
 * the same moment, also after the spool was filled again under its number – changes nothing.
 */
export async function answerRunout(
  db: D1Database,
  bookingId: string,
  empty: boolean,
  userId: number,
  now = new Date(),
): Promise<RunoutAnswer> {
  const id = bookingId.toLowerCase();
  const booking = await db
    .prepare('SELECT spool_id, runout_at FROM bridge_bookings WHERE id = ?')
    .bind(id)
    .first<{ spool_id: number | null; runout_at: string | null }>();
  if (!booking) return { result: 'not_found' };
  const spoolId = booking.spool_id;
  const spool = spoolId === null ? undefined : (await findSpools(db, [spoolId])).get(spoolId);
  if (spoolId === null || spool?.item_type !== 'filament') return { result: 'no_question' };

  // To the millisecond, so that it names this answer in the batch.
  const stamp = now.toISOString();
  const tare = numberAttribute(parseAttributes(spool.attributes), 'leergewicht_g');
  const statements: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE bridge_bookings SET runout_empty = ?, answered_by = ?, answered_at = ?,
           runout_weight_changed = ? AND ${WEIGHT_SET_SINCE},
           corrected_g = CASE WHEN ? AND NOT ${WEIGHT_SET_SINCE}
             THEN (SELECT quantity FROM items WHERE id = ? AND item_type = 'filament') END
         WHERE id = ? AND status = 'booked' AND runout_at IS NOT NULL AND runout_empty IS NULL
           AND EXISTS (SELECT 1 FROM items WHERE id = ? AND item_type = 'filament')
         RETURNING corrected_g, runout_weight_changed AS changed,
                   (SELECT quantity FROM items WHERE id = ?) AS quantity`,
      )
      .bind(
        empty ? 1 : 0,
        userId,
        stamp,
        empty ? 1 : 0,
        spoolId,
        booking.runout_at,
        empty ? 1 : 0,
        spoolId,
        booking.runout_at,
        spoolId,
        id,
        spoolId,
        spoolId,
      ),
  ];
  if (empty) {
    statements.push(
      deductStatement(
        db,
        spoolId,
        EVERYTHING,
        tare !== undefined ? { attributes: spool.attributes, tare } : null,
        nowIso(now),
        {
          where:
            'id = ? AND runout_empty = 1 AND runout_weight_changed = 0 AND answered_by = ? AND answered_at = ?',
          values: [id, userId, stamp],
        },
      ),
    );
  }
  const batch = await db.batch<{
    corrected_g: number | null;
    changed: number;
    quantity: number;
    attributes: string;
  }>(statements);
  const claimed = batch[0]?.results[0];
  if (!claimed) return { result: 'no_question' };
  const left = batch[1]?.results[0];
  if (left) await syncAfterwards(db, spoolId, left);
  return {
    result: 'answered',
    spool_id: spoolId,
    corrected_g: claimed.corrected_g,
    weight_changed: claimed.changed === 1,
    remaining_g: left?.quantity ?? claimed.quantity,
  };
}

/**
 * The answers to a call in which every booking is a repeat, or `null` when not all of them are stored. For a call
 * that no longer fits (the route asks before it refuses): an id the app has booked is answered with its first
 * result, whatever came with it this time.
 */
export async function repeatedBookings(db: D1Database, ids: string[]): Promise<BridgeBookingResult[] | null> {
  const stored = await findStored(db, ids);
  const results = ids.flatMap((id) => {
    const known = stored.get(id);
    return known ? [answer(known, true)] : [];
  });
  return results.length === ids.length ? results : null;
}

/** A booking with its id, from the body or from the header of the call. */
export type IdentifiedBooking = BridgeBooking & { id: string };

/**
 * Takes the bookings of one call. Each is its own transaction. When the app fails on one, the call fails (the
 * route answers 5xx and the bridge sends it again): nothing of that booking is stored, and the ones before it are
 * repeats the next time.
 */
export async function receiveBookings(
  db: D1Database,
  bookings: IdentifiedBooking[],
  now = new Date(),
): Promise<BridgeBookingResult[]> {
  const stamp = nowIso(now);
  const ids = bookings.map((booking) => booking.id.toLowerCase());
  const stored = await findStored(db, ids);
  const spoolIds = bookings.flatMap((booking) => (booking.spool_id === null ? [] : [booking.spool_id]));
  const spools = await findSpools(db, [...new Set(spoolIds)]);

  const results: BridgeBookingResult[] = [];
  for (const [index, raw] of bookings.entries()) {
    const id = ids[index] ?? raw.id;
    const known = stored.get(id);
    if (known) {
      results.push(answer(known, true));
      continue;
    }
    try {
      const booked = await book(db, { ...raw, id }, spools, stamp);
      stored.set(id, booked);
      results.push(answer(booked, false));
    } catch (error) {
      // The same booking sent twice at the same moment: the other call stored it, this one changed nothing.
      const other = (await findStored(db, [id])).get(id);
      if (!other) throw error;
      stored.set(id, other);
      results.push(answer(other, true));
    }
  }
  return results;
}
