// The camera for viewers outside the VPN (camera contract 1, docs/CAMERA_CHANNEL.md in the umbrella repo): a WebRTC
// subscription to the printer's camera through Cloudflare Realtime, signalled through the app's own endpoints
// (api/camera.ts). The app decides who watches; the browser never holds a key of Realtime or of the bridge.
//
//   POST /api/camera/viewers     a lease, and the SFU's offer once the bridge publishes (else `waiting`, ask again)
//   PUT  …/{viewer}/answer       the browser's answer
//   POST …/{viewer}/heartbeat    every 15 s; 403 = no longer allowed (stop for good), 404 = lease gone (start over),
//                                a new publication id = the publisher restarted (subscribe again)
//   DELETE …/{viewer}            on stop()
//
// States: `connecting` (signalling), `waiting` (allowed, but no frame yet: the publisher is starting or the next key
// frame is due), `live` (frames are decoded), `denied` (403: the person may not watch here; nothing is tried
// again), `error` (anything else; tried again after a growing pause). The calls, the peer connection and the timers
// are injected for the tests (`createRealtimeCamera`).

import type { CameraScope, ViewerHeartbeat, ViewerOffer } from '../../shared/realtimeCamera';
import { CAMERA_TIMING } from '../../shared/realtimeCamera';
import { cameraApi } from '../api/camera';
import { ApiError } from '../api/client';
import type { CameraQuality } from './printerCamera';

export type RealtimeScope = { kind: 'request'; requestId: number } | { kind: 'printer' };
export type RealtimeCameraState = 'connecting' | 'waiting' | 'live' | 'denied' | 'error';

export interface RealtimeCameraOptions {
  scope: RealtimeScope;
  quality: CameraQuality;
  onState: (state: RealtimeCameraState) => void;
}

/** The one ICE server of a viewer: Cloudflare's STUN (no TURN yet, to-do camera-turn). */
export const REALTIME_ICE_SERVERS: { urls: string }[] = [{ urls: 'stun:stun.cloudflare.com:3478' }];

/** Timings of the viewer. */
export const REALTIME_VIEWER = {
  /** How often the decoder's progress is read. */
  statsEveryMs: 250,
  /** No frame this long after the answer: subscribe again. */
  firstFrameTimeoutMs: 15_000,
  /** No new bytes this long while live: the publisher is gone; subscribe again. */
  mediaTimeoutMs: 8_000,
  /** The first pause after an error, doubled by every further one up to `retryMaxMs`. */
  retryFirstMs: 1_000,
  retryMaxMs: 30_000,
  /** The app has no Realtime secrets (503): ask again rarely. */
  unavailableRetryMs: 60_000,
} as const;

/** What the viewer needs of its video element (an `HTMLVideoElement` in the browser). */
export interface RealtimeVideo {
  muted: boolean;
  playsInline: boolean;
  srcObject: unknown;
  play?: () => Promise<void>;
}

/**
 * What the viewer uses of an `RTCPeerConnection`, structurally, so this module stays free of DOM types (the unit
 * tests run without them).
 */
export interface RealtimePeer {
  ontrack: ((event: { track: unknown }) => void) | null;
  onconnectionstatechange: (() => void) | null;
  readonly connectionState: string;
  readonly localDescription: { sdp: string } | null;
  setRemoteDescription(description: { type: 'offer'; sdp: string }): Promise<void>;
  createAnswer(): Promise<{ type: string; sdp?: string }>;
  setLocalDescription(description: { type: string; sdp?: string }): Promise<void>;
  getStats(): Promise<{ forEach(fn: (stat: RealtimeStat) => void): void }>;
  close(): void;
}

/** The fields of a `getStats()` entry the viewer reads. */
interface RealtimeStat {
  type?: string;
  kind?: string;
  framesDecoded?: number;
  bytesReceived?: number;
}

export interface RealtimePeerConfig {
  iceServers: { urls: string }[];
  bundlePolicy: 'max-bundle';
}

/** What the controller needs from the outside. */
export interface RealtimeCameraDeps {
  api: {
    openViewer(body: {
      scope: CameraScope;
      quality: CameraQuality;
      viewer_id?: string;
    }): Promise<ViewerOffer>;
    answer(viewerId: string, sdp: string): Promise<void>;
    heartbeat(viewerId: string): Promise<ViewerHeartbeat>;
    closeViewer(viewerId: string): void;
  };
  createPeerConnection(config: RealtimePeerConfig): RealtimePeer;
  createStream(track: unknown): unknown;
  setTimeout(fn: () => void, ms: number): number;
  clearTimeout(id: number): void;
  setInterval(fn: () => void, ms: number): number;
  clearInterval(id: number): void;
}

/** The browser's own classes, typed by what this module uses of them. */
const browser = globalThis as unknown as {
  RTCPeerConnection: new (config: RealtimePeerConfig) => RealtimePeer;
  MediaStream: new (tracks: unknown[]) => unknown;
};

const browserDeps = (): RealtimeCameraDeps => ({
  api: cameraApi,
  createPeerConnection: (config) => new browser.RTCPeerConnection(config),
  createStream: (track) => new browser.MediaStream([track]),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms) as unknown as number,
  clearTimeout: (id) => globalThis.clearTimeout(id),
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms) as unknown as number,
  clearInterval: (id) => globalThis.clearInterval(id),
});

/** The pause before the next try after `failures` errors in a row. */
export function realtimeRetryDelay(failures: number): number {
  return Math.min(
    REALTIME_VIEWER.retryFirstMs * 2 ** Math.min(Math.max(failures - 1, 0), 16),
    REALTIME_VIEWER.retryMaxMs,
  );
}

function toScope(scope: RealtimeScope): CameraScope {
  return scope.kind === 'request' ? { kind: 'request', request_id: scope.requestId } : { kind: 'printer' };
}

/** Starts the WebRTC subscription into `video`; returns stop(). Retries on its own while not denied. */
export function startRealtimeCamera(video: HTMLVideoElement, options: RealtimeCameraOptions): () => void {
  return createRealtimeCamera(video as HTMLVideoElement & RealtimeVideo, options, browserDeps());
}

/** `startRealtimeCamera` with the outside injected. */
export function createRealtimeCamera(
  video: RealtimeVideo,
  options: RealtimeCameraOptions,
  deps: RealtimeCameraDeps,
): () => void {
  const scope = toScope(options.scope);
  let stopped = false;
  let state: RealtimeCameraState | null = null;
  /** Bumped by every new attempt: an answer of an older one is dropped. */
  let generation = 0;
  let viewerId: string | undefined;
  let publicationId: string | null = null;
  let pc: RealtimePeer | null = null;
  let failures = 0;
  let retryTimer: number | null = null;
  let statsTimer: number | null = null;
  let heartbeatTimer: number | null = null;

  const setState = (next: RealtimeCameraState) => {
    if (stopped || next === state) return;
    state = next;
    options.onState(next);
  };

  function closePeer(): void {
    if (statsTimer !== null) deps.clearInterval(statsTimer);
    statsTimer = null;
    if (pc) {
      pc.ontrack = null;
      pc.onconnectionstatechange = null;
      pc.close();
    }
    pc = null;
  }

  function schedule(ms: number): void {
    if (stopped) return;
    if (retryTimer !== null) deps.clearTimeout(retryTimer);
    retryTimer = deps.setTimeout(() => {
      retryTimer = null;
      void connect();
    }, ms);
  }

  function deny(): void {
    setState('denied');
    shutDown(false);
  }

  /** What an error of a call means: denied for good, start over, or try again after a pause. */
  function failed(error: unknown, gen: number): void {
    if (stopped || gen !== generation) return;
    if (error instanceof ApiError) {
      if (error.status === 403) return deny();
      if (error.status === 404) {
        viewerId = undefined;
        return schedule(0);
      }
      if (error.status === 401) {
        // Signed out: the app goes to the sign-in page by itself.
        setState('error');
        return shutDown(false);
      }
    }
    closePeer();
    failures += 1;
    setState('error');
    schedule(
      error instanceof ApiError && error.status === 503
        ? REALTIME_VIEWER.unavailableRetryMs
        : realtimeRetryDelay(failures),
    );
  }

  function startHeartbeat(): void {
    if (heartbeatTimer !== null) return;
    heartbeatTimer = deps.setInterval(() => void beat(), CAMERA_TIMING.heartbeat_ms);
  }

  async function beat(): Promise<void> {
    const id = viewerId;
    if (stopped || !id) return;
    const gen = generation;
    let answer: ViewerHeartbeat;
    try {
      answer = await deps.api.heartbeat(id);
    } catch (error) {
      if (stopped) return;
      if (error instanceof ApiError && (error.status === 403 || error.status === 404))
        return failed(error, generation);
      // A heartbeat lost on the way: the lease lasts three of them.
      return;
    }
    if (stopped || gen !== generation || !pc) return;
    // The publisher restarted (a new publication) or stopped: subscribe again.
    if (answer.publication_id !== publicationId) void connect();
  }

  function watchFrames(peer: RealtimePeer, gen: number): void {
    const startedAt = Date.now();
    let lastBytes = -1;
    let lastChange = Date.now();
    let decoded = false;
    statsTimer = deps.setInterval(() => {
      void peer
        .getStats()
        .then((report) => {
          if (stopped || gen !== generation) return;
          let frames = 0;
          let bytes = 0;
          report.forEach((s) => {
            if (s.type === 'inbound-rtp' && s.kind === 'video') {
              frames = s.framesDecoded ?? 0;
              bytes = s.bytesReceived ?? 0;
            }
          });
          const now = Date.now();
          if (bytes !== lastBytes) {
            lastBytes = bytes;
            lastChange = now;
          }
          if (!decoded && frames > 0) {
            decoded = true;
            failures = 0;
            setState('live');
          }
          if (!decoded && now - startedAt > REALTIME_VIEWER.firstFrameTimeoutMs) {
            void connect();
          } else if (decoded && now - lastChange > REALTIME_VIEWER.mediaTimeoutMs) {
            setState('waiting');
            void connect();
          }
        })
        .catch(() => {});
    }, REALTIME_VIEWER.statsEveryMs);
  }

  async function connect(): Promise<void> {
    if (stopped) return;
    if (retryTimer !== null) deps.clearTimeout(retryTimer);
    retryTimer = null;
    const gen = ++generation;
    closePeer();
    if (state !== 'waiting') setState('connecting');

    let offer: ViewerOffer;
    try {
      offer = await deps.api.openViewer({ scope, quality: options.quality, viewer_id: viewerId });
    } catch (error) {
      return failed(error, gen);
    }
    if (stopped || gen !== generation) return;
    viewerId = offer.viewer_id;
    startHeartbeat();
    if (offer.state === 'waiting') {
      publicationId = null;
      setState('waiting');
      return schedule(offer.retry_ms);
    }

    const peer = deps.createPeerConnection({ iceServers: REALTIME_ICE_SERVERS, bundlePolicy: 'max-bundle' });
    pc = peer;
    publicationId = offer.publication_id;
    peer.ontrack = (event) => {
      video.muted = true;
      video.playsInline = true;
      video.srcObject = deps.createStream(event.track);
      void video.play?.()?.catch(() => {});
    };
    peer.onconnectionstatechange = () => {
      if (gen !== generation) return;
      if (peer.connectionState === 'failed') failed(new Error('connection failed'), gen);
    };
    try {
      await peer.setRemoteDescription({ type: 'offer', sdp: offer.sdp });
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      if (stopped || gen !== generation) return;
      await deps.api.answer(offer.viewer_id, peer.localDescription?.sdp ?? answer.sdp ?? '');
    } catch (error) {
      return failed(error, gen);
    }
    if (stopped || gen !== generation) return;
    if (state !== 'live') setState('waiting');
    watchFrames(peer, gen);
  }

  function shutDown(leave: boolean): void {
    generation += 1;
    if (retryTimer !== null) deps.clearTimeout(retryTimer);
    if (heartbeatTimer !== null) deps.clearInterval(heartbeatTimer);
    retryTimer = null;
    heartbeatTimer = null;
    closePeer();
    if (leave && viewerId) deps.api.closeViewer(viewerId);
    viewerId = undefined;
  }

  void connect();

  return () => {
    if (stopped) return;
    shutDown(true);
    stopped = true;
    video.srcObject = null;
  };
}
