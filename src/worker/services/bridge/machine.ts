// What the bridge reported for a request, as the request's detail shows it (`machine` in GET /api/jobs/{id}): the
// latest progress, its machine jobs and the filament bookings. Read by the owner of the request and by admins; the
// route has checked that already. No Hono import.

import type { Machine, MachineJob, MachineProgress, MachineUsage } from '../../../shared/bridgeChannel';
import { isProgressStale } from '../../../shared/bridgeRules';

type ProgressRow = Omit<MachineProgress, 'stale'>;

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
  const [progressResult, jobsResult, usageResult] = await db.batch<ProgressRow | MachineJob | MachineUsage>([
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
                energy_wh, energy_cost_eur
         FROM bridge_jobs WHERE request_id = ? ORDER BY coalesce(started_at, ended_at, updated_at), job_id`,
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
  const jobs = (jobsResult?.results ?? []) as MachineJob[];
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
