// The printer's camera for admins (AP-15): go2rtc's player on the bridge's camera relay, 1080p as the camera sends
// it on the desktop, 720p re-encoded on the home server in the phone layout (./useCameraQuality.ts). It plays only
// while it is on the screen and the page is visible, and closes its connection at once when the view or sheet
// closes, the page is hidden or the bridge stops answering (the printer usually allows one camera connection; go2rtc
// fans it out, the bridge lets 4 viewers in). The connection logic is lib/printerCamera.ts; the
// player, loaded only when the bridge has a camera, is ./cameraPlayer.ts.
//
// The frame (docs/DESIGN.md, “Camera frame”): 16:9 on a dark ground in both modes, the state at the top left on an
// opaque dark chip – `[live]` in light red – and full screen at the bottom right (the browser's, or on the iPhone the
// frame's own: ./useCameraFullscreen.ts); only in full screen the picture zooms (./useCameraZoom.ts). In the printer
// view it is on top:
// a card centred at most 960 px wide on the desktop, the full width on the phone; without a camera a compact box in
// its place (the printer-off state uses the same place). In
// the plate confirmation it is the frame alone: the sheet shows it only when the bridge has said before the sheet
// opened that it has a camera (`usePrinterCameraAvailable`), so that nothing under the finger moves afterwards.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle, Maximize, Minimize } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { bridgeApi, BRIDGE_READ_RETRY_DELAY_MS, retryBridgeRead } from '../../api/bridge';
import { bridgeKeys, useDocumentVisible } from '../../api/bridgeQueries';
import { useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { rememberBridgeFlag, rememberedBridgeFlag } from '../../lib/bridgeMemory';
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
import { useCameraFullscreen } from './useCameraFullscreen';
import { useCameraZoom } from './useCameraZoom';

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
  const frameRef = useRef<HTMLDivElement>(null);
  const controlRef = useRef<CameraControl | null>(null);
  const queryClient = useQueryClient();
  const fullscreen = useCameraFullscreen(frameRef);
  // Pinch, pan and double tap only in full screen (the owner's decision of 2026-12-21).
  const zoomed = useCameraZoom(frameRef, hostRef, fullscreen.full);
  const ownFull = fullscreen.full && fullscreen.mode === 'own';
  // The view starts from what is known about the camera: a bridge known (or last seen) without one gets the compact
  // box at once, instead of a 16:9 frame that collapses once the bridge answers. The sheet mounts only with a camera.
  const expected = usePrinterCameraExpected(variant === 'view' ? settings : null, revision);
  const noCamera = variant === 'view' && expected === false;

  const running = visible && !bridgeAway && supported;
  useEffect(() => {
    const host = hostRef.current;
    if (!running || !host || noCamera) return;
    let closed = false;
    const control = startPrinterCamera({
      url: settings.url,
      quality,
      fetchStatus: (signal) => bridgeApi.camera(settings, { signal }),
      fetchTicket: async (signal) => (await bridgeApi.cameraTicket(settings, { signal })).ticket,
      createPlayer: async (hooks) => {
        const { createCameraPlayer } = await import('./cameraPlayer');
        if (closed) throw new Error('closed');
        return createCameraPlayer(host, hooks);
      },
      onState: setState,
    });
    controlRef.current = control;
    return () => {
      closed = true;
      control.stop();
      controlRef.current = null;
      host.replaceChildren();
      setState(INITIAL);
    };
    // Another quality is another stream: the camera starts again with it.
  }, [running, settings, noCamera, quality]);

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
    <div
      ref={frameRef}
      role="group"
      aria-label={c.label}
      className={cn(
        'camera-frame w-full overflow-hidden [&:fullscreen]:rounded-none',
        // The frame's own full screen (the iPhone): fixed over the page and the tab bar, on its dark ground.
        ownFull ? 'fixed inset-0 z-60 rounded-none' : 'relative aspect-video',
        !ownFull && (variant === 'view' ? 'rounded-none lg:rounded-card' : 'rounded-card'),
        fullscreen.full && 'camera-full touch-none select-none',
        zoomed && 'cursor-grab',
      )}
    >
      <div ref={hostRef} className="camera-zoom absolute inset-0" />
      <span className="camera-chip">
        <span className={cn('led', live && 'led-live camera-live')}>{c.state[phase]}</span>
      </span>
      {waiting && (
        <div className="absolute inset-0 flex items-center justify-center" role="status">
          <LoaderCircle className="camera-muted size-6 animate-spin" aria-hidden />
          <span className="sr-only">{c.state[phase]}</span>
        </div>
      )}
      {message && (
        <div
          role="status"
          className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-6 pt-6 text-center"
        >
          <p className="camera-ink m-0 text-sm font-medium">{c.title[message]}</p>
          <p className="camera-muted m-0 max-w-sm text-xs">{c.hint[message]}</p>
          {canRetryCamera(message) && (
            <button
              type="button"
              className="btn btn-secondary btn-sm mt-2"
              disabled={bridgeAway && printer.fetching}
              onClick={retry}
            >
              {bridgeAway && printer.fetching && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
              {c.retry}
            </button>
          )}
        </div>
      )}
      {/* Also without a picture while in full screen: the frame's own full screen has no other way out on a phone. */}
      {(live || fullscreen.full) && (
        <button
          type="button"
          className="camera-button absolute right-2 bottom-2"
          aria-label={fullscreen.full ? c.exitFullscreen : c.fullscreen}
          onClick={fullscreen.toggle}
        >
          {fullscreen.full ? (
            <Minimize className="size-[18px]" aria-hidden />
          ) : (
            <Maximize className="size-[18px]" aria-hidden />
          )}
        </button>
      )}
    </div>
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
