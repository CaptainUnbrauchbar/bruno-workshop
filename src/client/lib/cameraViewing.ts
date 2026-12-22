// What the app tells the bridge while an admin watches the printer's camera directly from it, for the badge on the
// touch panel at the printer ("who watches the camera", bruno-bridge docs/ARCHITECTURE.md): the person's name with
// the ticket of every connection, a report every 15 s while the picture plays – with WebRTC the relay's WebSocket
// closes once the video plays, so nothing else tells the bridge that somebody still watches – and the end. A bridge
// from before this ignores the ticket's body and answers the first report with 404: then nothing more is said.
// DOM-free; the calls are injected. People who watch through Cloudflare Realtime need none of this: the app's Worker
// knows them (worker/services/bridgeHub.ts).

import type { BridgeCameraViewing } from '../../shared/bridge';
import { CAMERA_TIMING } from '../../shared/realtimeCamera';
import { BridgeError } from '../api/bridge';

export interface CameraViewingOptions {
  /** The signed-in person, read anew for every report; `null` while unknown. */
  person: () => BridgeCameraViewing['person'];
  report: (viewing: BridgeCameraViewing) => Promise<unknown>;
  end: (viewing: { viewer_id: string }) => Promise<unknown>;
  newId?: () => string;
}

export interface CameraViewing {
  /** Goes with the ticket of every connection. */
  details: () => BridgeCameraViewing;
  /** The picture plays: report it until `stopped`. */
  playing: () => void;
  /** No picture any more, or no connection came about. */
  stopped: () => void;
}

/** One place that shows the live picture. How long it has watched counts on across a stop of up to 60 s. */
export function createCameraViewing(options: CameraViewingOptions): CameraViewing {
  const newId = options.newId ?? (() => crypto.randomUUID());
  let id: string | null = null;
  let since = 0;
  let lastAt = Number.NEGATIVE_INFINITY;
  let timer: ReturnType<typeof setInterval> | null = null;
  /** The bridge does not know the route. */
  let unknown = false;

  const details = (): BridgeCameraViewing => {
    const at = Date.now();
    // Also a computer that slept: nobody watched meanwhile.
    if (at - lastAt > CAMERA_TIMING.return_ms) since = at;
    lastAt = at;
    id ??= newId();
    return {
      viewer_id: id,
      person: options.person(),
      watching_seconds: Math.max(0, Math.floor((at - since) / 1000)),
    };
  };
  const stopTimer = () => {
    if (timer !== null) clearInterval(timer);
    timer = null;
  };
  const tell = () => {
    options.report(details()).catch((error: unknown) => {
      // Any other failure: the next report tries again, and the bridge forgets a silent viewer by itself.
      if (!(error instanceof BridgeError) || error.status !== 404) return;
      unknown = true;
      stopTimer();
    });
  };
  return {
    details,
    playing() {
      if (timer !== null || unknown) return;
      tell();
      timer = setInterval(tell, CAMERA_TIMING.heartbeat_ms);
    },
    stopped() {
      stopTimer();
      if (id === null) return;
      if (!unknown) options.end({ viewer_id: id }).catch(() => undefined);
      id = null;
    },
  };
}
