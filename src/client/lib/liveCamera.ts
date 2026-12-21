// The printer's camera for people who are not admins (camera for friends), DOM-free: when the camera shows on the
// page of a person's own request, who gets the Camera tab, and what the camera page says about the print. The
// Worker decides who may watch (the player then says `denied`); these rules only keep the app from asking when
// there is nothing to see. The permissions are `camera.own` and `camera.always` (src/shared/permissions.ts).

import { canSeeCameraAlways, canSeeOwnCamera, type PermissionHolder } from '../../shared/permissions';
import type { Job } from '../../shared/schemas';
import type { CameraStatus } from '../../shared/realtimeCamera';
import type { ProgressPhase, ProgressView } from './requestProgress';

/** After its print ended, the request's page keeps the camera this long: to see the part on the plate. */
export const CAMERA_AFTER_END_MS = 10 * 60_000;

const RUNNING: readonly ProgressPhase[] = ['preparing', 'printing', 'paused'];

type CameraRequest = Pick<Job, 'printer' | 'status' | 'finished_at'> & {
  machine?: { jobs: readonly { ended_at: string | null }[] };
};

/** The latest end of a print of the request that the page knows (milliseconds), or null. */
function lastEnd(job: CameraRequest): number | null {
  const ends = [...(job.machine?.jobs ?? []).map((j) => j.ended_at), job.finished_at]
    .map((value) => (value === null ? Number.NaN : Date.parse(value)))
    .filter((value) => !Number.isNaN(value));
  return ends.length > 0 ? Math.max(...ends) : null;
}

export interface CameraWindow {
  open: boolean;
  /** When the window closes by time alone (ms), so that the page can look again then; null otherwise. */
  until: number | null;
}

/**
 * Whether the request's page shows the camera now (the client's guess): while its print is preparing, printing or
 * paused – also while the request prints and the printer is silent – and until `CAMERA_AFTER_END_MS` after its last
 * print ended. Never for a paper request, nor for one that was rejected or picked up.
 */
export function requestCameraWindow(
  job: CameraRequest,
  phase: ProgressPhase | null,
  now: number,
): CameraWindow {
  const closed = { open: false, until: null };
  if (job.printer !== '3d' || job.status === 'rejected' || job.status === 'picked_up') return closed;
  if ((phase !== null && RUNNING.includes(phase)) || job.status === 'printing')
    return { open: true, until: null };
  const end = lastEnd(job);
  if (end === null) return closed;
  const until = end + CAMERA_AFTER_END_MS;
  return now < until ? { open: true, until } : closed;
}

/** The camera on the request's page: for its owner with `camera.own` (admins watch in the printer view). */
export function canWatchRequest(user: PermissionHolder & { id: number }, job: Pick<Job, 'user_id'>): boolean {
  return user.role !== 'admin' && job.user_id === user.id && canSeeOwnCamera(user);
}

/** The Camera tab and page: for people with `camera.always`, not for admins (they have the printer tab). */
export function hasCameraTab(user: PermissionHolder): boolean {
  return user.role !== 'admin' && canSeeCameraAlways(user);
}

/**
 * The colour of the filament printing now, when the print is the request's (the status names only own requests)
 * and the status is current.
 */
export function filamentOfRequest(status: CameraStatus | undefined, requestId: number): string | null {
  if (status === undefined || status.stale || status.own_request_id !== requestId) return null;
  return status.filament_hex;
}

/** What the camera page says about the print besides its figures. */
export type CameraPrint =
  | { kind: 'offline' }
  | { kind: 'idle' }
  /** The values are old: no figures and no state, only when the printer last reported (null: unknown). */
  | { kind: 'stale'; reportedAt: string | null }
  /** Someone else's request prints: that it does, nothing more. */
  | { kind: 'other' }
  | { kind: 'own'; requestId: number };

export function cameraPrint(status: CameraStatus): CameraPrint {
  if (status.state === 'offline') return { kind: 'offline' };
  if (status.stale) return { kind: 'stale', reportedAt: reportedAt(status) };
  if (status.state === 'idle') return { kind: 'idle' };
  return status.own_request_id === null
    ? { kind: 'other' }
    : { kind: 'own', requestId: status.own_request_id };
}

/** When the printer reported the values: the bridge's `captured_at`, else when the app received them. */
function reportedAt(status: CameraStatus): string | null {
  return status.captured_at ?? status.updated_at;
}

/**
 * The figures of a running print as the progress card shows them, or null while the printer is idle or offline or
 * the values are old (`stale`). “As of” is when the printer reported them (`fetchedAt` only when the status names
 * no time). A paused print has no end.
 */
export function cameraStatusView(status: CameraStatus, fetchedAt: number): ProgressView | null {
  if (status.state === 'offline' || status.state === 'idle' || status.stale) return null;
  const paused = status.state === 'paused';
  return {
    phase: status.state,
    percent: status.state === 'preparing' ? null : status.percent,
    layer: status.layer === null ? null : { current: status.layer, total: status.total_layers },
    remainingMinutes: paused ? null : status.remaining_minutes,
    expectedEndAt: paused ? null : status.expected_end_at,
    reportedAt: reportedAt(status) ?? new Date(fetchedAt).toISOString(),
    plate: null,
    platesDone: 0,
  };
}
