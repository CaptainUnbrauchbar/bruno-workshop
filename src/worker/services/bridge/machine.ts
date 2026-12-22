// What the bridge reported for a request, as the request's detail shows it (`machine` in GET /api/jobs/{id}): the
// latest progress, its machine jobs and the filament bookings. Read by the owner of the request and by admins; the
// route has checked that already. No Hono import.

import type {
  Machine,
  MachineJob,
  MachinePrintError,
  MachineProgress,
  MachineUsage,
} from '../../../shared/bridgeChannel';
import { isProgressStale } from '../../../shared/bridgeRules';

type ProgressRow = Omit<MachineProgress, 'stale'>;
/** A machine job as stored, with the inbox's notice `print_failed` about it (its payload, JSON) or `null`. */
type JobRow = Omit<MachineJob, 'print_error'> & { failed_notice: string | null };

/**
 * The printer's error of a failed job, from the payload of the notice `print_failed` the inbox recorded for it
 * (as the intake understood it, so its fields have their types); `null` when it names neither code nor text.
 */
export function printErrorOf(state: MachineJob['state'], payload: string | null): MachinePrintError | null {
  if (state !== 'failed' || payload === null) return null;
  let data: { print_error?: unknown; message?: unknown } | undefined;
  try {
    data = (JSON.parse(payload) as { data?: typeof data }).data;
  } catch {
    return null;
  }
  const code = typeof data?.print_error === 'number' && data.print_error > 0 ? data.print_error : null;
  const raw = data?.message as { en?: unknown; de?: unknown } | null | undefined;
  const message =
    raw && typeof raw.en === 'string' && typeof raw.de === 'string' && (raw.en || raw.de)
      ? { en: raw.en || raw.de, de: raw.de || raw.en }
      : null;
  return code === null && message === null ? null : { code, message };
}

const sumOrNull = (values: (number | null)[], digits: number): number | null => {
  const known = values.filter((value): value is number => value !== null);
  if (known.length === 0) return null;
  const factor = 10 ** digits;
  return Math.round(known.reduce((sum, value) => sum + value, 0) * factor) / factor;
};

export const EMPTY_MACHINE: Machine = {
  progress: null,
  jobs: [],
  usage: [],
  totals: { grams: 0, filament_cost_eur: null, energy_wh: null, energy_cost_eur: null },
};

type UsageRow = Omit<MachineUsage, 'slot' | 'span' | 'runout'> & {
  ams_id: number | null;
  tray_id: number | null;
  from_percent: number | null;
  to_percent: number | null;
  from_layer: number | null;
  to_layer: number | null;
  runout_at: string | null;
  runout_percent: number | null;
  runout_layer: number | null;
  runout_waited_seconds: number | null;
  runout_next_ams_id: number | null;
  runout_next_tray_id: number | null;
  runout_empty: number | null;
  corrected_g: number | null;
  weight_changed: number | null;
  answered_at: string | null;
  answered_by_name: string | null;
  left_g: number | null;
  spool_code: string | null;
};

const slotOf = (amsId: number | null, trayId: number | null) =>
  amsId !== null && trayId !== null ? { ams_id: amsId, tray_id: trayId } : null;

/**
 * A booking with the part of the print it covers and the run-out that ended it. The owner of the request reads what
 * the print used; what the inventory has on the spool, its code and who answered are for admins.
 */
function usageOf(row: UsageRow, isAdmin: boolean): MachineUsage {
  return {
    id: row.id,
    job_id: row.job_id,
    spool_id: row.spool_id,
    spool_name: row.spool_name,
    spool_code: isAdmin ? row.spool_code : null,
    material: row.material,
    color_hex: row.color_hex,
    grams: row.grams,
    cost_eur: row.cost_eur,
    status: row.status,
    booked_at: row.booked_at,
    slot: slotOf(row.ams_id, row.tray_id),
    span:
      row.from_percent !== null && row.to_percent !== null
        ? {
            from_percent: row.from_percent,
            to_percent: row.to_percent,
            from_layer: row.from_layer,
            to_layer: row.to_layer,
          }
        : null,
    runout:
      row.runout_at !== null
        ? {
            occurred_at: row.runout_at,
            percent: row.runout_percent ?? 0,
            layer: row.runout_layer,
            waited_seconds: row.runout_waited_seconds,
            went_on_from: slotOf(row.runout_next_ams_id, row.runout_next_tray_id),
            empty: row.runout_empty === null ? null : row.runout_empty === 1,
            corrected_g: isAdmin ? row.corrected_g : null,
            answered:
              isAdmin && row.answered_at !== null ? { by: row.answered_by_name, at: row.answered_at } : null,
            weight_changed: isAdmin && row.weight_changed === 1,
            // Nothing left on the spool, or a weight set since: there is nothing to ask.
            left_g:
              isAdmin && row.weight_changed !== 1 && row.left_g !== null && row.left_g > 0
                ? row.left_g
                : null,
          }
        : null,
  };
}

/** One round trip to D1 for the three parts. `isAdmin`: who reads it (`usageOf`). */
export async function getMachine(
  db: D1Database,
  requestId: number,
  isAdmin: boolean,
  now = new Date(),
): Promise<Machine> {
  const [progressResult, jobsResult, usageResult] = await db.batch<ProgressRow | JobRow | UsageRow>([
    db
      .prepare(
        `SELECT job_id, state, percent, layer, total_layers, remaining_minutes, expected_end_at, captured_at,
                received_at
         FROM bridge_progress WHERE request_id = ?`,
      )
      .bind(requestId),
    db
      .prepare(
        `SELECT job_id, filename, plate, state, failure_reason, outcome, started_at, ended_at, print_seconds,
                energy_wh, energy_cost_eur,
                (SELECT e.payload FROM bridge_events e
                 WHERE e.type = 'print_failed' AND e.result = 'recorded' AND e.request_id = j.request_id
                   AND e.job_id = j.job_id
                 ORDER BY e.rowid DESC LIMIT 1) AS failed_notice
         FROM bridge_jobs j WHERE request_id = ? ORDER BY coalesce(started_at, ended_at, updated_at), job_id`,
      )
      .bind(requestId),
    db
      .prepare(
        `SELECT b.id, b.job_id, b.spool_id, b.spool_name, b.material, b.color_hex, b.grams, b.cost_eur, b.status,
                b.received_at AS booked_at, b.ams_id, b.tray_id, b.from_percent, b.to_percent, b.from_layer,
                b.to_layer, b.runout_at, b.runout_percent, b.runout_layer, b.runout_waited_seconds,
                b.runout_next_ams_id, b.runout_next_tray_id, b.runout_empty, b.corrected_g, b.answered_at,
                u.name AS answered_by_name,
                CASE WHEN b.runout_at IS NOT NULL AND b.runout_empty IS NULL AND b.status = 'booked'
                     THEN i.quantity END AS left_g,
                CASE WHEN b.runout_at IS NULL OR b.status <> 'booked' THEN 0
                     WHEN b.runout_empty IS NULL THEN i.quantity_set_at >= b.runout_at
                     ELSE b.runout_weight_changed END AS weight_changed,
                i.code AS spool_code
         FROM bridge_bookings b
         LEFT JOIN users u ON u.id = b.answered_by
         LEFT JOIN items i ON i.id = b.spool_id AND i.item_type = 'filament'
         WHERE b.request_id = ? ORDER BY b.received_at, b.rowid`,
      )
      .bind(requestId),
  ]);
  const progress = (progressResult?.results[0] ?? null) as ProgressRow | null;
  const jobs = ((jobsResult?.results ?? []) as JobRow[]).map(({ failed_notice, ...job }): MachineJob => ({
    ...job,
    print_error: printErrorOf(job.state, failed_notice),
  }));
  const usage = ((usageResult?.results ?? []) as UsageRow[]).map((row) => usageOf(row, isAdmin));
  return {
    progress: progress
      ? { ...progress, stale: isProgressStale(progress.state, progress.received_at, now) }
      : null,
    jobs,
    usage,
    totals: {
      grams:
        sumOrNull(
          usage.map((booking) => booking.grams),
          2,
        ) ?? 0,
      filament_cost_eur: sumOrNull(
        usage.map((booking) => booking.cost_eur),
        2,
      ),
      energy_wh: sumOrNull(
        jobs.map((job) => job.energy_wh),
        1,
      ),
      energy_cost_eur: sumOrNull(
        jobs.map((job) => job.energy_cost_eur),
        2,
      ),
    },
  };
}
