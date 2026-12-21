// Who may watch the camera (camera contract 1, section 5; docs/CAMERA_CHANNEL.md in the umbrella repo), and the
// status for viewers (section 4.1). Decided on every new viewer and every heartbeat, with the person's permissions
// as they are now. No Hono import.

import { canSeeCameraAlways, canSeeOwnCamera } from '../../../shared/cameraPermissions';
import {
  type CameraScope,
  type CameraStatus,
  isStatusFresh,
  ownRequestCameraOpen,
  viewerState,
  type RequestMachineFacts,
} from '../../../shared/realtimeCamera';
import type { SessionUser } from '../../../shared/schemas';
import type { HubSnapshot } from '../bridgeHub';

/** The owner of a 3D request and what the app stored about its jobs; `null` when there is no such 3D request. */
export async function requestFacts(
  db: D1Database,
  requestId: number,
): Promise<(RequestMachineFacts & { ownerId: number }) | null> {
  const row = await db
    .prepare(
      `SELECT j.user_id AS owner_id, p.state AS progress_state, p.received_at AS progress_received_at,
              (SELECT max(b.ended_at) FROM bridge_jobs b WHERE b.request_id = j.id) AS last_job_end
       FROM jobs j LEFT JOIN bridge_progress p ON p.request_id = j.id
       WHERE j.id = ? AND j.printer = '3d'`,
    )
    .bind(requestId)
    .first<{
      owner_id: number;
      progress_state: string | null;
      progress_received_at: string | null;
      last_job_end: string | null;
    }>();
  if (!row) return null;
  return {
    ownerId: row.owner_id,
    progress:
      row.progress_state !== null && row.progress_received_at !== null
        ? { state: row.progress_state, received_at: row.progress_received_at }
        : null,
    last_job_end: row.last_job_end,
  };
}

/** Whether `user` may watch the camera in `scope` now. */
export async function mayWatch(
  db: D1Database,
  user: SessionUser,
  scope: CameraScope,
  hub: Pick<HubSnapshot, 'status'>,
  now = Date.now(),
): Promise<boolean> {
  if (canSeeCameraAlways(user)) return true;
  if (scope.kind !== 'request' || !canSeeOwnCamera(user)) return false;
  const facts = await requestFacts(db, scope.request_id);
  if (!facts || facts.ownerId !== user.id) return false;
  return ownRequestCameraOpen(scope.request_id, hub.status, facts, now);
}

/** Whether `user` may read the camera status at all. */
export function mayReadStatus(user: SessionUser): boolean {
  return canSeeOwnCamera(user);
}

/** The status for `user` from the hub's latest state (section 4.1): reduced for a person with `camera.own` only. */
export async function cameraStatusFor(
  db: D1Database,
  user: SessionUser,
  hub: HubSnapshot,
  now = Date.now(),
): Promise<CameraStatus> {
  const held = hub.status;
  const fresh = isStatusFresh(held, hub.connected, now);
  const status = held?.status ?? null;
  let own: number | null = null;
  if (status?.request_id != null) {
    const owner = await db
      .prepare(`SELECT user_id FROM jobs WHERE id = ?`)
      .bind(status.request_id)
      .first<{ user_id: number }>();
    if (owner?.user_id === user.id) own = status.request_id;
  }
  const full = canSeeCameraAlways(user) || own !== null;
  const figure = <T>(value: T | null | undefined): T | null => (full && status ? (value ?? null) : null);
  return {
    state: fresh && status ? viewerState(status.state) : 'offline',
    percent: figure(status?.percent),
    layer: figure(status?.layer),
    total_layers: figure(status?.total_layers),
    remaining_minutes: figure(status?.remaining_minutes),
    expected_end_at: figure(status?.expected_end_at),
    filament_hex: figure(status?.filament_hex),
    own_request_id: own,
    live: isLive(hub),
    captured_at: status?.captured_at ?? null,
    updated_at: held ? new Date(held.received_at).toISOString().replace(/\.\d{3}Z$/, 'Z') : null,
    stale: !fresh,
  };
}

/** Whether a viewer can subscribe now: a publication, with the bridge's publisher saying it is up. */
export function isLive(hub: Pick<HubSnapshot, 'publication' | 'camera'>): boolean {
  return hub.publication !== null && hub.camera?.publishing === true;
}
