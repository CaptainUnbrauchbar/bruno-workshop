// TEMPORARY (camera for friends): stands in for what another branch brings, until it is on main. Delete this file
// and ./cameraPendingPlayer.ts then and import from the real places instead:
// - `startRealtimeCamera` and its types: lib/realtimeCamera.ts;
// - `fetchCameraStatus` and `CameraStatus`: the status query of `GET /api/camera/status`.
// The names and shapes here are the agreed interface; only the bodies are stand-ins. This half is DOM-free (the
// camera's rules and their unit tests import it); the player and the call are in ./cameraPendingPlayer.ts.

import type { CameraQuality } from './printerCamera';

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
