// What the pages of a request read besides the request (shared/requestProgress.ts): its live state for the page
// that stays open, and the reports of the bridge for the admin. No Hono import.

import type { MachineProgress } from '../../../shared/bridgeChannel';
import { isProgressStale } from '../../../shared/bridgeRules';
import type { JobStatus } from '../../../shared/jobs';
import type { BridgeReport, RequestProgress } from '../../../shared/requestProgress';
import type { SessionUser } from '../../../shared/schemas';
import { notFound } from '../../lib/errors';

type ProgressRow = {
  [K in keyof Omit<MachineProgress, 'stale'>]: Omit<MachineProgress, 'stale'>[K] | null;
};

interface LiveRow extends ProgressRow {
  status: JobStatus;
  status_changed_at: string | null;
  plate: number | null;
  plates_done: number;
  /** Machine jobs: how many, how many ended, how many with an outcome, the last change. */
  jobs_mark: string;
  bookings: number;
}

/**
 * One statement for the page that asks every 30 seconds: the request (only for its owner and for admins – for
 * anybody else it does not exist), its snapshot, the plate of the snapshot's machine job and what `revision` is
 * made of. It reads a handful of rows by their keys.
 */
export const LIVE_SQL = `
  SELECT j.status, j.status_changed_at,
         p.job_id, p.state, p.percent, p.layer, p.total_layers, p.remaining_minutes, p.expected_end_at,
         p.captured_at, p.received_at,
         b.plate,
         (SELECT count(*) FROM (SELECT DISTINCT d.filename, d.plate FROM bridge_jobs d
                                WHERE d.request_id = j.id AND d.state = 'completed'
                                  AND coalesce(d.outcome, 'good') <> 'bad')) AS plates_done,
         (SELECT count(*) || '.' || coalesce(sum(m.state <> 'printing'), 0) || '.' || count(m.outcome) || '.'
                 || coalesce(max(m.updated_at), '')
          FROM bridge_jobs m WHERE m.request_id = j.id) AS jobs_mark,
         (SELECT count(*) FROM bridge_bookings u WHERE u.request_id = j.id) AS bookings
  FROM jobs j
  LEFT JOIN bridge_progress p ON p.request_id = j.id
  LEFT JOIN bridge_jobs b ON b.request_id = j.id AND b.job_id = p.job_id
  WHERE j.id = ?1 AND (j.user_id = ?2 OR ?3 = 1)`;

export async function getRequestProgress(
  db: D1Database,
  actor: SessionUser,
  id: number,
  now = new Date(),
): Promise<RequestProgress> {
  const row = await db
    .prepare(LIVE_SQL)
    .bind(id, actor.id, actor.role === 'admin' ? 1 : 0)
    .first<LiveRow>();
  // Somebody else's request is "not found", as everywhere: it does not say that it exists.
  if (!row) throw notFound((m) => m.errors.jobNotFound(id));

  const snapshot =
    row.job_id !== null && row.state !== null && row.captured_at !== null && row.received_at !== null
      ? {
          job_id: row.job_id,
          state: row.state,
          percent: row.percent,
          layer: row.layer,
          total_layers: row.total_layers,
          remaining_minutes: row.remaining_minutes,
          expected_end_at: row.expected_end_at,
          captured_at: row.captured_at,
          received_at: row.received_at,
        }
      : null;
  const received = snapshot ? Date.parse(snapshot.received_at) : Number.NaN;
  return {
    status: row.status,
    progress: snapshot
      ? { ...snapshot, stale: isProgressStale(snapshot.state, snapshot.received_at, now) }
      : null,
    age_seconds: Number.isNaN(received) ? null : Math.max(0, Math.round((now.getTime() - received) / 1000)),
    plate: snapshot ? row.plate : null,
    plates_done: row.plates_done,
    revision: [row.status, row.status_changed_at ?? '', row.jobs_mark, row.bookings].join('|'),
  };
}

const REPORT_LIMIT = 200;

/** The reports of the bridge about a request, oldest first (the newest 200). 404 when there is no such request. */
export async function listBridgeReports(db: D1Database, id: number): Promise<BridgeReport[]> {
  const [request, reports] = await db.batch<{ id: number } | BridgeReport>([
    db.prepare('SELECT id FROM jobs WHERE id = ?').bind(id),
    db
      .prepare(
        `SELECT id, type, job_id, json_extract(payload, '$.job.filename') AS filename,
                json_extract(payload, '$.job.plate') AS plate, occurred_at, received_at, result, reason,
                status_before, status_after, json_extract(payload, '$.data.reason') AS failure_reason,
                json_extract(payload, '$.data.outcome') AS outcome,
                json_extract(payload, '$.data.open_jobs') AS open_jobs
         FROM bridge_events WHERE request_id = ? ORDER BY rowid DESC LIMIT ?`,
      )
      .bind(id, REPORT_LIMIT),
  ]);
  if (!request?.results[0]) throw notFound((m) => m.errors.jobNotFound(id));
  return ((reports?.results ?? []) as BridgeReport[]).reverse();
}
