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

/** One round trip to D1 for the three parts. */
export async function getMachine(db: D1Database, requestId: number, now = new Date()): Promise<Machine> {
  const [progressResult, jobsResult, usageResult] = await db.batch<ProgressRow | JobRow | MachineUsage>([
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
        `SELECT id, job_id, spool_id, spool_name, material, color_hex, grams, cost_eur, status,
                received_at AS booked_at
         FROM bridge_bookings WHERE request_id = ? ORDER BY received_at, rowid`,
      )
      .bind(requestId),
  ]);
  const progress = (progressResult?.results[0] ?? null) as ProgressRow | null;
  const jobs = ((jobsResult?.results ?? []) as JobRow[]).map(({ failed_notice, ...job }): MachineJob => ({
    ...job,
    print_error: printErrorOf(job.state, failed_notice),
  }));
  const usage = (usageResult?.results ?? []) as MachineUsage[];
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
