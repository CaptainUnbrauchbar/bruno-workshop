// The top of a request's live part on its page: the camera for its owner with `camera.own` (camera for friends) and
// the progress card. The camera shows while the print prepares, prints or pauses and until ten minutes after it
// ended (lib/liveCamera.ts, `requestCameraWindow`: the client's guess – the Worker decides, and `denied` hides the
// camera again); the card then shows the colour of the filament that prints, from the camera's status, when the
// print is this request's. Admins watch in the printer view and get the card alone.

import { useEffect, useState } from 'react';
import type { JobWithMachine } from '../../api/client';
import type { SessionUser } from '../../../shared/schemas';
import {
  CAMERA_STATUS_POLL_MS,
  canWatchRequest,
  filamentOfRequest,
  requestCameraWindow,
} from '../../lib/liveCamera';
import type { ProgressView } from '../../lib/requestProgress';
import { RequestProgressCard } from '../RequestProgressCard';
import { RealtimeCamera } from './RealtimeCamera';
import { useCameraStatus } from './useCameraStatus';

/** Renders again at `until` (ms), when the camera's window closes by time alone. */
function useRenderAt(until: number | null): void {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (until === null) return;
    const timer = setTimeout(() => setTick((n) => n + 1), Math.max(0, until - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [until]);
}

interface RequestCameraProps {
  job: JobWithMachine;
  user: SessionUser;
  progress: ProgressView | null;
}

export function RequestCamera({ job, user, progress }: RequestCameraProps) {
  const watcher = canWatchRequest(user, job);
  const cameraWindow = requestCameraWindow(job, progress?.phase ?? null, Date.now());
  useRenderAt(cameraWindow.until);
  const open = watcher && cameraWindow.open;
  const status = useCameraStatus(open, CAMERA_STATUS_POLL_MS.request);

  return (
    <>
      {open && (
        <div className="-mx-4 lg:mx-0">
          <RealtimeCamera key={job.id} scope={{ kind: 'request', requestId: job.id }} />
        </div>
      )}
      {progress && (
        <RequestProgressCard
          view={progress}
          reserve={job.status === 'printing'}
          filamentHex={open ? filamentOfRequest(status.data, job.id) : null}
        />
      )}
    </>
  );
}
