// The printer's camera in the app (AP-15), DOM-free: ask the bridge whether it offers a camera (`GET /api/camera`),
// fetch a single-use ticket for every connection (`POST /api/camera/live/ticket`), hand the URL of the bridge's
// camera relay (`GET /api/camera/live?ticket=…`, go2rtc's own protocol) to go2rtc's player, and decide after every
// close when to try again – with a growing pause, never in a tight loop. The token never goes into a URL, only the
// ticket does. The player (WebRTC first, MSE as the fallback) is components/printer/cameraPlayer.ts; the React side
// (open only while the view is open and the page visible, closed while the bridge does not answer, the frame) is
// components/printer/PrinterCamera.tsx. The calls, the player and the timers are injected, so that the tests need
// neither a browser nor a bridge.
//
// The printer usually allows one camera connection: go2rtc holds it and fans it out, the bridge lets 4 viewers in
// (close 1013 for one more; a handshake it refuses looks like 1006 in a browser) and closes a viewer with 1014 when
// go2rtc or the camera cannot be reached (bruno-bridge docs/ARCHITECTURE.md, "Camera relay").

import type { BridgeCameraStatus } from '../../shared/bridge';
import { BridgeError } from '../api/bridge';

/**
 * `checking`: asking whether there is a camera. `connecting`: ticket, WebSocket and negotiation, until the picture
 * plays. `live`: it plays. Given up until the view opens again or the settings change: `off` (the bridge offers no
 * camera), `unsupported` (this browser has neither WebRTC nor MSE). `refused`: the bridge refused the camera for this
 * sign-in (401 or 403) – nothing by itself, only when the person tries again. Tried again after a pause: `away`
 * (go2rtc or the camera cannot be reached, or no picture came), `busy` (too many viewers), `unreachable` (the bridge
 * does not answer), `failed` (anything else: an error answer, a broken connection).
 */
export type CameraPhase =
  | 'checking'
  | 'connecting'
  | 'live'
  | 'off'
  | 'refused'
  | 'unsupported'
  | 'away'
  | 'busy'
  | 'unreachable'
  | 'failed';

/** The phases after which the next try comes by itself. */
export type CameraRetryPhase = 'away' | 'busy' | 'unreachable' | 'failed';

export interface CameraState {
  phase: CameraPhase;
  /** When the next try starts by itself (milliseconds since the epoch); `null` when none is planned. */
  retryAt: number | null;
}

/** Close codes of the bridge's camera relay that change what happens next. */
export const CAMERA_CLOSE = {
  /** The bridge stops (a restart): back in a moment. */
  goingAway: 1001,
  /** Too many viewers. */
  tryAgainLater: 1013,
  /** go2rtc or the camera cannot be reached. */
  away: 1014,
} as const;

/** The first pause after a failure of each kind, doubled by every further failure up to `max`. A camera that is away
 * or a full relay will not change within a second; a broken connection might. */
export const CAMERA_RETRY: Record<CameraRetryPhase, { first: number; max: number }> = {
  away: { first: 5_000, max: 60_000 },
  busy: { first: 15_000, max: 60_000 },
  unreachable: { first: 2_000, max: 60_000 },
  failed: { first: 1_000, max: 30_000 },
};
/** The bridge is restarting (close 1001). */
export const CAMERA_RESTART_MS = 2_000;
/** No picture this long after the WebSocket was handed to the player: the camera counts as away. go2rtc opens the
 * printer's camera with its first viewer, and the picture starts with the next key frame. */
export const CAMERA_CONNECT_TIMEOUT_MS = 20_000;
/** A press of “try now” starts no attempt sooner than this after the last one began. */
export const CAMERA_RETRY_GAP_MS = 3_000;

/** Milliseconds before the next try after a failure of `phase`, `failures` failures (since the last picture) before it. */
export function cameraRetryDelay(phase: CameraRetryPhase, failures: number): number {
  const { first, max } = CAMERA_RETRY[phase];
  return Math.min(first * 2 ** Math.min(Math.max(failures, 0), 16), max);
}

/**
 * The picture the relay sends: `1080p` the camera's own (the bridge's default), `720p` a smaller one that the home
 * server re-encodes for phones while someone watches it (bruno-bridge docs/ARCHITECTURE.md, "Camera relay").
 */
export type CameraQuality = '1080p' | '720p';

/** The desktop layout (the rail beside the page): Tailwind's `lg`, the breakpoint of components/AppShell.tsx. Below
 * it is the phone layout (the tab bar at the bottom). */
export const CAMERA_DESKTOP_MEDIA = '(min-width: 1024px)';
/** A layout that changed while the camera plays (a tablet rotated, a window resized across the breakpoint) switches
 * the quality only once it stayed this long: one reconnect, not one per step of a resize. */
export const CAMERA_QUALITY_SETTLE_MS = 1_500;

/** The quality for the layout: 720p in the phone layout, the camera's 1080p on the desktop. */
export function cameraQualityFor(desktop: boolean): CameraQuality {
  return desktop ? '1080p' : '720p';
}

/**
 * `ws(s)://…/api/camera/live?ticket=…` from the bridge's address (its path prefix carries over), with
 * `&quality=720p` for the smaller picture. 1080p is the bridge's default and stays out of the URL; a bridge from
 * before the quality ignores the parameter and sends 1080p.
 */
export function cameraSocketUrl(bridgeUrl: string, ticket: string, quality: CameraQuality = '1080p'): string {
  const url = new URL(bridgeUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/api/camera/live`;
  url.search = `?ticket=${encodeURIComponent(ticket)}${quality === '1080p' ? '' : `&quality=${quality}`}`;
  url.hash = '';
  return url.toString();
}

/** What a failed call to the bridge means for the camera. */
export function cameraErrorPhase(error: unknown): 'off' | 'refused' | 'unreachable' | 'failed' {
  if (!(error instanceof BridgeError)) return 'failed';
  if (error.kind === 'unauthorized' || error.kind === 'forbidden') return 'refused';
  // 404: a bridge from before the camera; 503 on the ticket: it offers no camera (any more).
  if (error.status === 404 || error.status === 503) return 'off';
  if (error.kind === 'network' || error.kind === 'timeout') return 'unreachable';
  return 'failed';
}

/**
 * What a close of the relay's WebSocket before or without a WebRTC picture means. `opened`: the handshake went
 * through. A handshake the bridge refuses closes with 1006 before that, and a browser does not learn why – full (503)
 * looks the same as a refused sign-in (401, 403): `handshake`, the controller then asks the bridge with the token.
 */
export function cameraClosePhase(code: number, opened: boolean): CameraRetryPhase | 'handshake' {
  if (code === CAMERA_CLOSE.away) return 'away';
  if (code === CAMERA_CLOSE.tryAgainLater) return 'busy';
  if (!opened) return 'handshake';
  if (code === CAMERA_CLOSE.goingAway) return 'unreachable';
  return 'failed';
}

/** Whether the bridge itself does not answer, judged by an error of the printer snapshot's query: then the camera
 * stays closed until the snapshot comes through again. */
export function isBridgeAway(error: unknown): boolean {
  return error instanceof BridgeError && (error.kind === 'network' || error.kind === 'timeout');
}

/** Whether this browser can play the camera: WebRTC, or MSE (`ManagedMediaSource` on iOS 17.1 and later). */
export function canPlayCamera(scope: object): boolean {
  return 'RTCPeerConnection' in scope || 'MediaSource' in scope || 'ManagedMediaSource' in scope;
}

/** Whether “try now” makes sense: a try is planned anyway, or – after a refusal – only the person starts one. */
export function canRetryCamera(phase: CameraPhase): boolean {
  return (
    phase === 'away' ||
    phase === 'busy' ||
    phase === 'unreachable' ||
    phase === 'failed' ||
    phase === 'refused'
  );
}

/** What the player reports. */
export interface CameraPlayerHooks {
  /** The picture plays (the `<video>`'s `playing`). */
  playing: () => void;
  /** The relay's WebSocket closed while no WebRTC picture carried on; `opened`: after its handshake went through. */
  closed: (code: number, opened: boolean) => void;
  /** The player lost its connection by itself (a WebRTC connection that failed) and wants a new one. */
  dropped: () => void;
}

/** The player as the controller drives it. */
export interface CameraPlayerPort {
  /** Opens one connection to the relay with this URL (it holds a single-use ticket). */
  open: (url: string) => void;
  /** Closes the WebSocket and the WebRTC connection at once and empties the picture. */
  close: () => void;
}

export interface PrinterCameraOptions {
  /** The bridge's address (`settings.url`). */
  url: string;
  /** The picture to ask for; defaults to `1080p`. Another quality needs a new camera (`stop`, then start). */
  quality?: CameraQuality;
  fetchStatus: (signal: AbortSignal) => Promise<BridgeCameraStatus>;
  /** A new ticket for every connection (they are single use). Rejects with a `BridgeError`. */
  fetchTicket: (signal: AbortSignal) => Promise<string>;
  /** Loads and creates the player once the bridge says there is a camera. */
  createPlayer: (hooks: CameraPlayerHooks) => Promise<CameraPlayerPort>;
  onState: (state: CameraState) => void;
  /** Defaults to `Date.now`. */
  now?: () => number;
}

export interface PrinterCamera {
  /** Tries at once instead of waiting (not sooner than `CAMERA_RETRY_GAP_MS` after the last try began). */
  retry: () => void;
  /** Closes the player and cancels every timer and call; reports nothing further. */
  stop: () => void;
}

type Timer = ReturnType<typeof setTimeout>;
const clearTimer = (timer: Timer | null) => {
  if (timer !== null) clearTimeout(timer);
};

/** Starts the camera: asks, connects, and keeps trying with growing pauses until `stop`. */
export function startPrinterCamera(options: PrinterCameraOptions): PrinterCamera {
  const now = options.now ?? Date.now;
  let stopped = false;
  let state: CameraState = { phase: 'checking', retryAt: null };
  /** Failures since the last picture: they make the pauses grow. */
  let failures = 0;
  /** The bridge said it offers a camera: later tries skip the question. */
  let available = false;
  let player: CameraPlayerPort | null = null;
  let loading: Promise<CameraPlayerPort> | null = null;
  let call: AbortController | null = null;
  let retryTimer: Timer | null = null;
  let connectTimer: Timer | null = null;
  let lastTry = Number.NEGATIVE_INFINITY;

  const emit = (phase: CameraPhase, retryAt: number | null = null) => {
    if (stopped || (phase === state.phase && retryAt === state.retryAt)) return;
    state = { phase, retryAt };
    options.onState(state);
  };

  const closePlayer = () => {
    clearTimer(connectTimer);
    connectTimer = null;
    player?.close();
  };

  /** Gives up: until the view opens again or the settings change. */
  const giveUp = (phase: 'off' | 'refused') => {
    closePlayer();
    clearTimer(retryTimer);
    retryTimer = null;
    emit(phase);
  };

  /** Shows `phase` and tries again after its pause (or `delay`). */
  const later = (phase: CameraRetryPhase, delay = cameraRetryDelay(phase, failures)) => {
    closePlayer();
    failures += 1;
    clearTimer(retryTimer);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      attempt();
    }, delay);
    emit(phase, now() + delay);
  };

  const failed = (error: unknown) => {
    const phase = cameraErrorPhase(error);
    if (phase === 'off' || phase === 'refused') giveUp(phase);
    else later(phase);
  };

  /** The current connection, as long as nothing newer started and the camera was not stopped. */
  const connecting = () => !stopped && (state.phase === 'connecting' || state.phase === 'live');

  const hooks: CameraPlayerHooks = {
    playing: () => {
      if (stopped || state.phase !== 'connecting') return;
      clearTimer(connectTimer);
      connectTimer = null;
      failures = 0;
      emit('live');
    },
    closed: (code, opened) => {
      if (!connecting()) return;
      const phase = cameraClosePhase(code, opened);
      if (phase === 'handshake') probe();
      else if (code === CAMERA_CLOSE.goingAway) later(phase, CAMERA_RESTART_MS);
      else later(phase);
    },
    dropped: () => {
      if (connecting()) later('failed');
    },
  };

  /** After a refused handshake: asks the bridge with the token whether it refuses this sign-in (then `refused`, as
   * for the ticket) or not (then the relay was full, as a rule). */
  function probe() {
    closePlayer();
    call?.abort();
    const signal = new AbortController();
    call = signal;
    options.fetchStatus(signal.signal).then(
      (status) => {
        if (stopped || call !== signal) return;
        call = null;
        if (status.available) later('busy');
        else giveUp('off');
      },
      (error: unknown) => {
        if (stopped || call !== signal) return;
        call = null;
        failed(error);
      },
    );
  }

  const loadPlayer = (): Promise<CameraPlayerPort> => {
    loading ??= options.createPlayer(hooks).then(
      (created) => {
        player = created;
        if (stopped) created.close();
        return created;
      },
      (error: unknown) => {
        // A chunk that did not load (offline, a new version deployed): the next try loads it again.
        loading = null;
        throw error;
      },
    );
    return loading;
  };

  function connect(signal: AbortController) {
    emit('connecting');
    loadPlayer()
      .then(async (created) => ({ created, ticket: await options.fetchTicket(signal.signal) }))
      .then(
        ({ created, ticket }) => {
          if (stopped || call !== signal) return;
          call = null;
          created.open(cameraSocketUrl(options.url, ticket, options.quality));
          clearTimer(connectTimer);
          connectTimer = setTimeout(() => {
            connectTimer = null;
            if (state.phase === 'connecting') later('away');
          }, CAMERA_CONNECT_TIMEOUT_MS);
        },
        (error: unknown) => {
          if (stopped || call !== signal) return;
          call = null;
          failed(error);
        },
      );
  }

  function attempt() {
    if (stopped) return;
    lastTry = now();
    call?.abort();
    const signal = new AbortController();
    call = signal;
    if (available) {
      connect(signal);
      return;
    }
    emit('checking');
    options.fetchStatus(signal.signal).then(
      (status) => {
        if (stopped || call !== signal) return;
        if (!status.available) {
          call = null;
          giveUp('off');
          return;
        }
        available = true;
        connect(signal);
      },
      (error: unknown) => {
        if (stopped || call !== signal) return;
        call = null;
        failed(error);
      },
    );
  }

  options.onState(state);
  attempt();

  return {
    retry() {
      if (stopped || !canRetryCamera(state.phase)) return;
      clearTimer(retryTimer);
      retryTimer = null;
      const wait = lastTry + CAMERA_RETRY_GAP_MS - now();
      if (wait <= 0) {
        attempt();
        return;
      }
      retryTimer = setTimeout(() => {
        retryTimer = null;
        attempt();
      }, wait);
      emit(state.phase, now() + wait);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      clearTimer(retryTimer);
      retryTimer = null;
      call?.abort();
      call = null;
      closePlayer();
    },
  };
}
