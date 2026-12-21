// The calls to Cloudflare Realtime (the Serverless SFU) that the camera needs: a session, the publisher's local
// tracks, a viewer's remote track, the viewer's answer, closing tracks. The app id and secret are Worker secrets
// (`REALTIME_SFU_APP_ID`, `REALTIME_SFU_APP_SECRET`); they never leave the Worker and are never logged, and neither
// is a session id. No Hono import (the Durable Object uses this too). Contract: docs/CAMERA_CHANNEL.md (umbrella).

import { unavailable } from '../../lib/errors';

const API = 'https://rtc.live.cloudflare.com/v1/apps/';
/** A call to the SFU may take this long. */
const TIMEOUT_MS = 10_000;

export interface RealtimeConfig {
  appId: string;
  secret: string;
}

/** The secrets as the Worker has them; `null` when they are not set (the camera endpoints then answer 503). */
export function realtimeConfig(env: {
  REALTIME_SFU_APP_ID?: string;
  REALTIME_SFU_APP_SECRET?: string;
}): RealtimeConfig | null {
  const appId = env.REALTIME_SFU_APP_ID?.trim() ?? '';
  const secret = env.REALTIME_SFU_APP_SECRET?.trim() ?? '';
  return appId && secret ? { appId, secret } : null;
}

interface SfuTrack {
  mid?: string;
  trackName?: string;
  errorCode?: string;
  errorDescription?: string;
}

interface SfuResponse {
  sessionId?: string;
  sessionDescription?: { type: 'offer' | 'answer'; sdp: string };
  requiresImmediateRenegotiation?: boolean;
  tracks?: SfuTrack[];
  errorCode?: string;
  errorDescription?: string;
}

/** A refusal or failure of the SFU: 502 for the caller, the SFU's code in the log (never a session id). */
export class RealtimeError extends Error {
  /** The SFU's `errorCode` of the call or of a track, when it gave one. */
  readonly code: string | null;
  constructor(message: string, code: string | null = null) {
    super(message);
    this.name = 'RealtimeError';
    this.code = code;
  }
}

/**
 * The SFU knows a published track only once packets have arrived on it: a viewer of a feed the publisher has just
 * started is told to wait, not refused.
 */
export const isTrackNotYetThere = (err: unknown): boolean =>
  err instanceof RealtimeError && err.code === 'not_found_track_error';

async function sfu(
  cfg: RealtimeConfig,
  method: string,
  path: string,
  body?: unknown,
  fetcher: typeof fetch = fetch,
): Promise<SfuResponse> {
  const what = path.replace(/\/sessions\/[^/]+/, '/sessions/…');
  let res: Response;
  try {
    res = await fetcher(API + encodeURIComponent(cfg.appId) + path, {
      method,
      headers: { Authorization: `Bearer ${cfg.secret}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw new RealtimeError(`SFU ${what}: ${err instanceof Error ? err.name : 'network'}`);
  }
  const data = (await res.json().catch(() => ({}))) as SfuResponse;
  if (!res.ok || data.errorCode) {
    throw new RealtimeError(
      `SFU ${what}: ${res.status} ${data.errorCode ?? ''}`.trim(),
      data.errorCode ?? null,
    );
  }
  const failed = data.tracks?.find((t) => t.errorCode);
  if (failed)
    throw new RealtimeError(`SFU ${what}: track ${failed.errorCode ?? ''}`.trim(), failed.errorCode ?? null);
  return data;
}

/** Thrown by `forRoute` for a failure its `passOn` names: the route handles it itself. */
export const TRACK_NOT_YET_THERE = Symbol('track not yet there');

/**
 * Runs an SFU call for a route: a failure becomes `unavailable` (502) and is logged without ids; one that `passOn`
 * accepts is thrown as `TRACK_NOT_YET_THERE` instead.
 */
export async function forRoute<T>(work: () => Promise<T>, passOn?: (err: unknown) => boolean): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (passOn?.(err)) throw TRACK_NOT_YET_THERE;
    if (err instanceof RealtimeError) {
      console.warn('Camera:', err.message);
      throw unavailable((m) => m.errors.cameraFailed, 502);
    }
    throw err;
  }
}

export interface RealtimeClient {
  /** The publisher's offer with its local tracks: a new session, the SFU's answer. */
  publish(sdp: string, tracks: { mid: string; name: string }[]): Promise<{ sessionId: string; sdp: string }>;
  /** A viewer's session that pulls one track of the publication: the SFU's offer and the mids it made. */
  subscribe(
    publisherSessionId: string,
    trackName: string,
  ): Promise<{ sessionId: string; sdp: string; mids: string[] }>;
  /** The viewer's answer to that offer. */
  answer(sessionId: string, sdp: string): Promise<void>;
  /** Ends tracks of a session at once (`force`): the picture stops. */
  close(sessionId: string, mids: string[]): Promise<void>;
}

export function createRealtimeClient(cfg: RealtimeConfig, fetcher: typeof fetch = fetch): RealtimeClient {
  const call = (method: string, path: string, body?: unknown) => sfu(cfg, method, path, body, fetcher);
  return {
    async publish(sdp, tracks) {
      const session = await call('POST', '/sessions/new');
      if (!session.sessionId) throw new RealtimeError('SFU /sessions/new: no session');
      const answer = await call('POST', `/sessions/${session.sessionId}/tracks/new`, {
        sessionDescription: { type: 'offer', sdp },
        tracks: tracks.map((t) => ({ location: 'local', mid: t.mid, trackName: t.name })),
      });
      if (answer.sessionDescription?.type !== 'answer') throw new RealtimeError('SFU tracks/new: no answer');
      return { sessionId: session.sessionId, sdp: answer.sessionDescription.sdp };
    },

    async subscribe(publisherSessionId, trackName) {
      const session = await call('POST', '/sessions/new');
      if (!session.sessionId) throw new RealtimeError('SFU /sessions/new: no session');
      const offer = await call('POST', `/sessions/${session.sessionId}/tracks/new`, {
        tracks: [{ location: 'remote', sessionId: publisherSessionId, trackName }],
      });
      if (offer.sessionDescription?.type !== 'offer') throw new RealtimeError('SFU tracks/new: no offer');
      const mids = (offer.tracks ?? []).map((t) => t.mid).filter((m): m is string => typeof m === 'string');
      return { sessionId: session.sessionId, sdp: offer.sessionDescription.sdp, mids };
    },

    async answer(sessionId, sdp) {
      await call('PUT', `/sessions/${sessionId}/renegotiate`, {
        sessionDescription: { type: 'answer', sdp },
      });
    },

    async close(sessionId, mids) {
      if (mids.length === 0) return;
      await call('PUT', `/sessions/${sessionId}/tracks/close`, {
        tracks: mids.map((mid) => ({ mid })),
        force: true,
      });
    },
  };
}
