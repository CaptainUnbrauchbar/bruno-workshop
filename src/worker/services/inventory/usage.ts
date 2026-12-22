// The filament bookings of the bridge as the inventory shows them (to-do spool-usage-view), read only: the usage of
// a spool, and the bookings that deducted nothing because they named no spool or one that no longer exists. The
// bookings are written by the intake (services/bridge/bookings.ts, which also assigns one afterwards). No Hono import.

import type {
  OpenBooking,
  OpenBookingStatus,
  SpoolBooking,
  SpoolUsage,
} from '../../../shared/inventory/usage';

/** The columns every list shows: the booking, its request and the machine job the app heard of. */
const PRINT_COLUMNS = `b.id, b.occurred_at, b.cause, b.share, b.grams, b.request_id, r.title AS request_title,
  b.job_id, bj.filename, bj.plate, b.ams_id, b.tray_id`;
const PRINT_JOINS = `LEFT JOIN jobs r ON r.id = b.request_id
  LEFT JOIN bridge_jobs bj ON bj.request_id = b.request_id AND bj.job_id = b.job_id`;

interface PrintRow {
  id: string;
  occurred_at: string;
  cause: SpoolBooking['cause'];
  share: number | null;
  grams: number;
  request_id: number | null;
  request_title: string | null;
  job_id: number;
  filename: string | null;
  plate: number | null;
  ams_id: number | null;
  tray_id: number | null;
}

function printFields(row: PrintRow) {
  return {
    id: row.id,
    occurred_at: row.occurred_at,
    cause: row.cause,
    share: row.share,
    grams: row.grams,
    request: row.request_id === null ? null : { id: row.request_id, title: row.request_title },
    job: { id: row.job_id, filename: row.filename, plate: row.plate },
    slot: row.ams_id !== null && row.tray_id !== null ? { ams_id: row.ams_id, tray_id: row.tray_id } : null,
  };
}

/** At most this many bookings of a spool are listed (the sum counts all of them). */
export const SPOOL_BOOKINGS_MAX = 200;

type SpoolBookingRow = PrintRow & {
  cost_eur: number | null;
  spool_remaining_before: number | null;
  spool_remaining_after: number | null;
  assigned_at: string | null;
  assigned_by_name: string | null;
  deducted: number | null;
  corrected_g: number | null;
};

/** The bookings deducted from a spool, newest first, with their sum; `null` when the item is no filament spool. */
export async function spoolUsage(db: D1Database, itemId: number): Promise<SpoolUsage | null> {
  const [item, sums, list] = await Promise.all([
    db
      .prepare("SELECT id, weighed_at FROM items WHERE id = ? AND item_type = 'filament'")
      .bind(itemId)
      .first<{ id: number; weighed_at: string | null }>(),
    db
      .prepare(
        `SELECT count(*) AS count, coalesce(round(sum(grams), 2), 0) AS total_g FROM bridge_bookings
         WHERE spool_id = ? AND status = 'booked'`,
      )
      .bind(itemId)
      .first<{ count: number; total_g: number }>(),
    db
      .prepare(
        `SELECT ${PRINT_COLUMNS}, b.cost_eur, b.spool_remaining_before, b.spool_remaining_after,
                b.assigned_at, u.name AS assigned_by_name, b.deducted, b.corrected_g
         FROM bridge_bookings b ${PRINT_JOINS}
         LEFT JOIN users u ON u.id = b.assigned_by
         WHERE b.spool_id = ? AND b.status = 'booked'
         ORDER BY b.occurred_at DESC, b.received_at DESC
         LIMIT ?`,
      )
      .bind(itemId, SPOOL_BOOKINGS_MAX)
      .all<SpoolBookingRow>(),
  ]);
  if (!item) return null;
  return {
    spool_id: itemId,
    total_g: sums?.total_g ?? 0,
    count: sums?.count ?? 0,
    weighed_at: item.weighed_at,
    bookings: list.results.map((row): SpoolBooking => ({
      ...printFields(row),
      cost_eur: row.cost_eur,
      remaining_before_g: row.spool_remaining_before,
      remaining_after_g: row.spool_remaining_after,
      assigned: row.assigned_at ? { by: row.assigned_by_name, at: row.assigned_at } : null,
      deducted: row.deducted !== 0,
      corrected_g: row.corrected_g,
    })),
  };
}

/** How many bookings wait for a spool: what the notice in the head of the item list needs (a partial index). */
export async function openBookingCount(db: D1Database): Promise<number> {
  const row = await db
    .prepare("SELECT count(*) AS count FROM bridge_bookings WHERE status IN ('unassigned', 'spool_missing')")
    .first<{ count: number }>();
  return row?.count ?? 0;
}

/** The bookings that deducted nothing: no spool named, or one that no longer exists. Newest first. */
export async function openBookings(db: D1Database): Promise<OpenBooking[]> {
  const { results } = await db
    .prepare(
      `SELECT ${PRINT_COLUMNS}, b.status, b.spool_id, b.material, b.color_hex, b.filament_index
       FROM bridge_bookings b ${PRINT_JOINS}
       WHERE b.status IN ('unassigned', 'spool_missing')
       ORDER BY b.occurred_at DESC, b.received_at DESC`,
    )
    .all<
      PrintRow & {
        status: OpenBookingStatus;
        spool_id: number | null;
        material: string | null;
        color_hex: string | null;
        filament_index: number | null;
      }
    >();
  return results.map((row) => ({
    ...printFields(row),
    status: row.status,
    missing_spool_id: row.status === 'spool_missing' ? row.spool_id : null,
    material: row.material,
    color_hex: row.color_hex,
    filament_index: row.filament_index,
  }));
}
