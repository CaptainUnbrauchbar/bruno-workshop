// The printer's camera for admins (AP-15): go2rtc's player on the bridge's camera relay, 1080p as the camera sends
// it on the desktop, 720p re-encoded on the home server in the phone layout (./useCameraQuality.ts). It plays only
// while it is on the screen and the page is visible, and closes its connection at once when the view or sheet
// closes, the page is hidden or the bridge stops answering (the printer usually allows one camera connection; go2rtc
// fans it out, the bridge lets 4 viewers in). The connection logic is lib/printerCamera.ts; the
// player, loaded only when the bridge has a camera, is ./cameraPlayer.ts.
//
// The frame (docs/DESIGN.md, “Camera frame”: the chip, full screen, zoom in full screen) is ./CameraFrame.tsx, which
// the friends' Realtime camera (../camera/RealtimeCamera.tsx) shares. In the printer view it is on top:
// a card centred at most 960 px wide on the desktop, the full width on the phone; without a camera a compact box in
// its place (the printer-off state uses the same place). In
// the plate confirmation it is the frame alone: the sheet shows it only when the bridge has said before the sheet
// opened that it has a camera (`usePrinterCameraAvailable`), so that nothing under the finger moves afterwards.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { bridgeApi, BRIDGE_READ_RETRY_DELAY_MS, retryBridgeRead } from '../../api/bridge';
import { bridgeKeys, useDocumentVisible } from '../../api/bridgeQueries';
import { queryKeys } from '../../api/queries';
import { useT } from '../../i18n';
import type { AuthStatus } from '../../../shared/schemas';
import type { BridgeSettings } from '../../lib/bridge';
import { rememberBridgeFlag, rememberedBridgeFlag } from '../../lib/bridgeMemory';
import { createCameraViewing } from '../../lib/cameraViewing';
import { cn } from '../../lib/cn';
import { useCameraQuality } from './useCameraQuality';
import {
  canPlayCamera,
  canRetryCamera,
  isBridgeAway,
  startPrinterCamera,
  type CameraPhase,
  type CameraState,
  type PrinterCamera as CameraControl,
} from '../../lib/printerCamera';
import { CameraFrame } from './CameraFrame';

const INITIAL: CameraState = { phase: 'checking', retryAt: null };

/** The camera's place on the desktop: it fills its cell beside the job card (the row's height, the frame 16:9 in
 * it). */
export const CAMERA_PLACE = 'lg:h-full';
/** The camera's place when the bridge has no camera: a compact box of one height whatever it holds (the printer-off
 * state uses the same box). */
export const COMPACT_PLACE = 'min-h-40 lg:min-h-30';

/**
 * Whether the bridge offers a camera (`GET /api/camera`), kept for a few minutes: `undefined` while unknown, after an
 * error or for a bridge from before the camera. For a place that must know before it lays itself out (the plate
 * confirmation sheet, the printer-off state).
 */
export function usePrinterCameraAvailable(
  settings: BridgeSettings | null,
  revision: number,
): boolean | undefined {
  const query = useQuery({
    queryKey: [...bridgeKeys.all, 'camera', revision],
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.camera(settings, { signal });
    },
    enabled: settings !== null,
    staleTime: 5 * 60_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
  const available = query.data?.available;
  const url = settings?.url;
  useEffect(() => {
    if (url !== undefined && available !== undefined) rememberBridgeFlag('camera', url, available);
  }, [url, available]);
  return available;
}

/**
 * Whether the view should expect a camera before it lays itself out: the cached answer of `usePrinterCameraAvailable`
 * when it is known, else the last answer this device kept for this bridge (`undefined`: never asked).
 */
export function usePrinterCameraExpected(
  settings: BridgeSettings | null,
  revision: number,
): boolean | undefined {
  const available = usePrinterCameraAvailable(settings, revision);
  const url = settings?.url;
  const [remembered] = useState(() => (url === undefined ? undefined : rememberedBridgeFlag('camera', url)));
  return available ?? remembered;
}

/**
 * The printer snapshot's query of the printer view, only read: its error says whether the bridge answers. Read from
 * the cache rather than through a second observer, which would poll the bridge as well.
 */
function usePrinterQuery(revision: number): { error: unknown; fetching: boolean } {
  const queryClient = useQueryClient();
  const subscribe = useCallback(
    (listener: () => void) => queryClient.getQueryCache().subscribe(listener),
    [queryClient],
  );
  const error = useSyncExternalStore(
    subscribe,
    () => queryClient.getQueryState(bridgeKeys.printer(revision))?.error ?? null,
  );
  const fetching = useSyncExternalStore(
    subscribe,
    () => queryClient.getQueryState(bridgeKeys.printer(revision))?.fetchStatus === 'fetching',
  );
  return { error, fetching };
}

/** The phases that show a line of text in the frame instead of a picture or the spinner. */
type MessagePhase = Exclude<CameraPhase, 'checking' | 'connecting' | 'live'>;
const isMessagePhase = (phase: CameraPhase): phase is MessagePhase =>
  phase !== 'checking' && phase !== 'connecting' && phase !== 'live';

interface PrinterCameraProps {
  settings: BridgeSettings;
  revision: number;
  /** `view`: the printer view (a card on the desktop, the full width on top on the phone). `sheet`: the frame
   * alone, for the plate confirmation; mount it only when `usePrinterCameraAvailable` said yes. */
  variant?: 'view' | 'sheet';
}

export function PrinterCamera({ settings, revision, variant = 'view' }: PrinterCameraProps) {
  const t = useT();
  const c = t.printerCamera;
  const headingId = useId();
  const visible = useDocumentVisible();
  const printer = usePrinterQuery(revision);
  const bridgeAway = isBridgeAway(printer.error);
  const [supported] = useState(() => canPlayCamera(window));
  const quality = useCameraQuality();
  const [state, setState] = useState<CameraState>(INITIAL);
  const hostRef = useRef<HTMLDivElement>(null);
  const controlRef = useRef<CameraControl | null>(null);
  const queryClient = useQueryClient();
  // The view starts from what is known about the camera: a bridge known (or last seen) without one gets the compact
  // box at once, instead of a 16:9 frame that collapses once the bridge answers. The sheet mounts only with a camera.
  const expected = usePrinterCameraExpected(variant === 'view' ? settings : null, revision);
  const noCamera = variant === 'view' && expected === false;

  // Who watches, for the touch panel at the printer; one for the view, so that a reconnect or another quality goes on.
  const viewing = useMemo(
    () =>
      createCameraViewing({
        person: () => {
          const user = queryClient.getQueryData<AuthStatus>(queryKeys.auth)?.user;
          return user ? { id: `user:${user.id}`, name: user.name } : null;
        },
        report: (details) => bridgeApi.cameraViewing(settings, details),
        end: (details) => bridgeApi.cameraViewingEnd(settings, details),
      }),
    [settings, queryClient],
  );

  const running = visible && !bridgeAway && supported;
  useEffect(() => {
    const host = hostRef.current;
    if (!running || !host || noCamera) return;
    let closed = false;
    const control = startPrinterCamera({
      url: settings.url,
      quality,
      fetchStatus: (signal) => bridgeApi.camera(settings, { signal }),
      fetchTicket: async (signal) =>
        (await bridgeApi.cameraTicket(settings, { signal, viewing: viewing.details() })).ticket,
      createPlayer: async (hooks) => {
        const { createCameraPlayer } = await import('./cameraPlayer');
        if (closed) throw new Error('closed');
        return createCameraPlayer(host, hooks);
      },
      onState: (next) => {
        setState(next);
        if (next.phase === 'live') viewing.playing();
        else if (next.phase !== 'checking' && next.phase !== 'connecting') viewing.stopped();
      },
    });
    controlRef.current = control;
    return () => {
      closed = true;
      control.stop();
      viewing.stopped();
      controlRef.current = null;
      host.replaceChildren();
      setState(INITIAL);
    };
    // Another quality is another stream: the camera starts again with it.
  }, [running, settings, noCamera, quality, viewing]);

  const phase: CameraPhase = !supported ? 'unsupported' : bridgeAway ? 'unreachable' : state.phase;
  const retry = () => {
    // The bridge does not answer: ask it again with the printer view's own query; the camera follows.
    if (bridgeAway) void queryClient.refetchQueries({ queryKey: bridgeKeys.printer(revision) });
    else controlRef.current?.retry();
  };

  // The sheet keeps its frame (with the line) once it has one: nothing in it moves.
  if ((phase === 'off' || noCamera) && variant === 'view') {
    return (
      <section
        className={cn('card flex flex-col justify-center gap-1 p-4 lg:px-5', COMPACT_PLACE, CAMERA_PLACE)}
        aria-labelledby={headingId}
      >
        <h2 id={headingId} className="m-0 text-[15px] font-semibold">
          {t.printer.camera}
        </h2>
        <p className="muted m-0 text-sm">{c.title.off}</p>
        <p className="muted m-0 text-xs">{c.hint.off}</p>
      </section>
    );
  }

  const live = phase === 'live';
  const waiting = phase === 'checking' || phase === 'connecting';
  const message = isMessagePhase(phase) ? phase : null;
  const frame = (
    <CameraFrame
      hostRef={hostRef}
      chip={c.state[phase]}
      live={live}
      waiting={waiting}
      shape={variant === 'view' ? 'edge' : 'card'}
      message={
        message && {
          title: c.title[message],
          hint: c.hint[message],
          action: canRetryCamera(message) && (
            <button
              type="button"
              className="btn btn-secondary btn-sm mt-2"
              disabled={bridgeAway && printer.fetching}
              onClick={retry}
            >
              {bridgeAway && printer.fetching && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
              {c.retry}
            </button>
          ),
        }
      }
    />
  );

  if (variant === 'sheet') return frame;
  return (
    <div className={CAMERA_PLACE}>
      <section
        className="-mx-4 lg:mx-0 lg:flex lg:h-full lg:flex-col lg:gap-3 lg:rounded-card lg:bg-surface lg:p-4 lg:inset-ring lg:inset-ring-line"
        aria-labelledby={headingId}
      >
        <h2 id={headingId} className="section-title sr-only lg:not-sr-only">
          {t.printer.camera}
        </h2>
        {/* A job card taller than the frame: the frame in the middle of the room left. */}
        <div className="lg:flex lg:flex-1 lg:items-center">{frame}</div>
      </section>
    </div>
  );
}
