// TEMPORARY (camera for friends): stands in for what two other branches bring, until they are on main. Delete this
// file and ./cameraPendingPlayer.ts then and import from the real places instead:
// - `canSeeOwnCamera`, `canSeeCameraAlways`: src/shared/permissions.ts (the permission codes `camera.own` and
//   `camera.always`; `camera.always` implies `camera.own`, admins have both);
// - `startRealtimeCamera` and its types: lib/realtimeCamera.ts;
// - `fetchCameraStatus` and `CameraStatus`: the status query of `GET /api/camera/status`.
// The names and shapes here are the agreed interface; only the bodies are stand-ins. This half is DOM-free (the
// access rules and their unit tests import it); the player and the call are in ./cameraPendingPlayer.ts.

import type { PermissionHolder } from '../../shared/permissions';
import type { CameraQuality } from './printerCamera';

// --- Permissions (src/shared/permissions.ts) ------------------------------------------------------------------

const granted = (user: PermissionHolder, code: string): boolean =>
  user.role === 'admin' || (user.permissions as readonly string[]).includes(code);

/** Sees the camera on the page of their own request while it prints (`camera.own`, or `camera.always`). */
export function canSeeOwnCamera(user: PermissionHolder): boolean {
  return granted(user, 'camera.own') || granted(user, 'camera.always');
}

/** Sees the camera at any time, on a tab of its own (`camera.always`). */
export function canSeeCameraAlways(user: PermissionHolder): boolean {
  return granted(user, 'camera.always');
}

// --- The Realtime player (lib/realtimeCamera.ts) --------------------------------------------------------------

export type RealtimeScope = { kind: 'request'; requestId: number } | { kind: 'printer' };
export type RealtimeCameraState = 'connecting' | 'waiting' | 'live' | 'denied' | 'error';
export interface RealtimeCameraOptions {
  scope: RealtimeScope;
  quality: CameraQuality;
  onState: (state: RealtimeCameraState) => void;
}

// --- The status query (GET /api/camera/status) ----------------------------------------------------------------

/** The printer as someone who may watch the camera sees it: no name or file of anybody's request. */
export interface CameraStatus {
  state: 'offline' | 'idle' | 'preparing' | 'printing' | 'paused';
  percent: number | null;
  layer: number | null;
  total_layers: number | null;
  remaining_minutes: number | null;
  expected_end_at: string | null;
  /** The colour of the filament printing now, `#RRGGBB`, or null. */
  filament_hex: string | null;
  /** The viewer's own request that prints right now, or null (also while someone else's prints). */
  own_request_id: number | null;
  live: boolean;
}
