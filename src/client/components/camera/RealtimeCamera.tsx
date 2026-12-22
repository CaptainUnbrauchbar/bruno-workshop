// The printer's camera for people who are not admins (camera for friends): the Realtime player of
// lib/realtimeCamera.ts in the same frame as the admins' camera (../printer/CameraFrame.tsx), at the quality of the
// layout (720p on the phone, 1080p on the desktop: ../printer/useCameraQuality.ts). It plays only while the page is
// visible and closes the connection when the page is hidden or the component goes. The Worker decides who may watch
// what: `denied` hides the camera (or shows `fallback`), connecting and waiting show the frame's spinner, an error a
// line – the player tries again by itself after a growing pause, “Try now” starts it again at once. A line below the
// frame says that the touch panel at the printer shows the viewer's name.

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useDocumentVisible } from '../../api/bridgeQueries';
import { useT } from '../../i18n';
import { startRealtimeCamera, type RealtimeCameraState, type RealtimeScope } from '../../lib/realtimeCamera';
import { CameraFrame } from '../printer/CameraFrame';
import { useCameraQuality } from '../printer/useCameraQuality';

interface RealtimeCameraProps {
  scope: RealtimeScope;
  /** Shown instead of the camera when the Worker refuses it; nothing by default. */
  fallback?: ReactNode;
}

export function RealtimeCamera({ scope, fallback = null }: RealtimeCameraProps) {
  const t = useT();
  const l = t.liveCamera;
  const visible = useDocumentVisible();
  const quality = useCameraQuality();
  const [state, setState] = useState<RealtimeCameraState>('connecting');
  const [attempt, setAttempt] = useState(0);
  const hostRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const denied = state === 'denied';
  // One value for the effect: another request is another connection.
  const scopeKey = scope.kind === 'request' ? `request:${scope.requestId}` : 'printer';

  useEffect(() => {
    const video = videoRef.current;
    if (!visible || denied || !video) return;
    const stop = startRealtimeCamera(video, {
      scope,
      quality,
      onState: setState,
    });
    return () => {
      stop();
      setState((now) => (now === 'denied' ? now : 'connecting'));
    };
    // `scope` is in `scopeKey`; another quality is another stream, a retry a new connection.
  }, [visible, denied, scopeKey, quality, attempt]);

  if (denied) return fallback;
  const live = state === 'live';
  return (
    <>
      <CameraFrame
        hostRef={hostRef}
        chip={l.state[state]}
        live={live}
        waiting={state === 'connecting' || state === 'waiting'}
        shape="edge"
        message={
          state === 'error'
            ? {
                title: l.errorTitle,
                hint: l.errorHint,
                action: (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm mt-2"
                    onClick={() => {
                      setState('connecting');
                      setAttempt((n) => n + 1);
                    }}
                  >
                    {t.printerCamera.retry}
                  </button>
                ),
              }
            : null
        }
      >
        {/* The picture stays in its layer also before it plays, so that the player has its element at once. */}
        <video ref={videoRef} className="size-full" muted playsInline autoPlay aria-hidden={!live} />
      </CameraFrame>
      <p className="muted m-0 px-4 pt-2 text-xs lg:px-0">{l.nameShown}</p>
    </>
  );
}
