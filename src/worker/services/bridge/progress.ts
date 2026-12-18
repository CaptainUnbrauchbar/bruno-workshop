// The live progress of a request (PUT /api/bridge/requests/{request_id}/progress, AP-47): only the latest snapshot
// of the bridge per request. The contract is docs/BRIDGE_APP_CHANNEL.md in the umbrella repo. No Hono import.

import type { BridgeProgress, BridgeProgressResult } from '../../../shared/bridgeChannel';
import { isProgressEndState, type ProgressState } from '../../../shared/bridgeRules';
import { notFound } from '../../lib/errors';
import { nowIso } from '../common';
import { channelTime } from './common';

/**
 * How far a snapshot's `captured_at` may lie ahead of the app's clock and still count as the bridge's time. Beyond
 * it the bridge's clock is ahead, and the snapshot counts as taken when it arrived: otherwise every snapshot after
 * the clock was set right would be older than that one and refused (and the page would say "no signal" while the
 * printer reports). Small, so a clock that is set right loses one snapshot at most (the bridge sends every 30 s).
 */
export const FUTURE_CAPTURE_MARGIN_MS = 30_000;

/** `captured_at` as stored: the bridge's time, or the arrival when that lies too far ahead of the app's clock. */
export function capturedTime(capturedAt: string, now: Date): string {
  const at = channelTime(capturedAt);
  return Date.parse(at) - now.getTime() > FUTURE_CAPTURE_MARGIN_MS ? nowIso(now) : at;
}

/**
 * Stores the snapshot in place of the one before. Not stored: one that is older than the stored one (`older`), and
 * one that says a job is still running after its end was stored (`ended`; a late snapshot must not start a finished
 * print again). 404 for a request that does not exist or is not a 3D request.
 */
export async function storeProgress(
  db: D1Database,
  requestId: number,
  snapshot: BridgeProgress,
  now = new Date(),
): Promise<BridgeProgressResult> {
  const capturedAt = capturedTime(snapshot.captured_at, now);
  const stored = await db
    .prepare(
      `INSERT INTO bridge_progress (request_id, job_id, state, percent, layer, total_layers, remaining_minutes,
                                    expected_end_at, captured_at, received_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (SELECT 1 FROM jobs WHERE id = ? AND printer = '3d')
       ON CONFLICT (request_id) DO UPDATE SET
         job_id = excluded.job_id, state = excluded.state, percent = excluded.percent, layer = excluded.layer,
         total_layers = excluded.total_layers, remaining_minutes = excluded.remaining_minutes,
         expected_end_at = excluded.expected_end_at, captured_at = excluded.captured_at,
         received_at = excluded.received_at
       WHERE excluded.captured_at >= bridge_progress.captured_at
         AND NOT (excluded.job_id = bridge_progress.job_id
                  AND bridge_progress.state IN ('finished', 'failed', 'cancelled')
                  AND excluded.state NOT IN ('finished', 'failed', 'cancelled'))
       RETURNING request_id`,
    )
    .bind(
      requestId,
      snapshot.job_id,
      snapshot.state,
      snapshot.percent,
      snapshot.layer,
      snapshot.total_layers,
      snapshot.remaining_minutes,
      snapshot.expected_end_at === null ? null : channelTime(snapshot.expected_end_at),
      capturedAt,
      nowIso(now),
      requestId,
    )
    .first<{ request_id: number }>();
  if (stored) return { stored: true };

  // Nothing was written: there is no such request, or the stored snapshot stays.
  const kept = await db
    .prepare(
      `SELECT p.job_id, p.state, p.captured_at FROM jobs j LEFT JOIN bridge_progress p ON p.request_id = j.id
       WHERE j.id = ? AND j.printer = '3d'`,
    )
    .bind(requestId)
    .first<{ job_id: number | null; state: ProgressState | null; captured_at: string | null }>();
  if (!kept) throw notFound((m) => m.errors.jobNotFound(requestId));
  const ended =
    kept.state !== null &&
    kept.job_id === snapshot.job_id &&
    isProgressEndState(kept.state) &&
    !isProgressEndState(snapshot.state) &&
    (kept.captured_at === null || capturedAt >= kept.captured_at);
  return { stored: false, reason: ended ? 'ended' : 'older' };
}
