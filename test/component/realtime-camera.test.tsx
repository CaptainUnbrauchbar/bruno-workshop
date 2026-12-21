// The viewer of the camera through Cloudflare Realtime (lib/realtimeCamera.ts), with a fake peer connection, fake
// calls and fake timers: its states, retries, heartbeats and the end on a refusal. Among the component tests for the
// DOM types of the API layer it imports; it renders nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/client/api/client';
import {
  createRealtimeCamera,
  REALTIME_VIEWER,
  type RealtimeCameraDeps,
  type RealtimeCameraState,
  type RealtimeVideo,
  realtimeRetryDelay,
} from '../../src/client/lib/realtimeCamera';
import type { ViewerHeartbeat, ViewerOffer } from '../../src/shared/realtimeCamera';

const VIEWER = '00000000-0000-4000-8000-000000000001';

class FakePeer {
  ontrack: ((e: { track: unknown }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  connectionState = 'new';
  localDescription: { sdp: string } | null = null;
  remote: string | null = null;
  closed = false;
  frames = 0;
  bytes = 0;
  async setRemoteDescription(d: { sdp: string }) {
    this.remote = d.sdp;
  }
  async createAnswer() {
    return { type: 'answer', sdp: 'browser-answer' as string | undefined };
  }
  async setLocalDescription(d: { type: string; sdp?: string }) {
    this.localDescription = { sdp: d.sdp ?? '' };
  }
  async getStats() {
    const stats = new Map([
      ['in', { type: 'inbound-rtp', kind: 'video', framesDecoded: this.frames, bytesReceived: this.bytes }],
    ]);
    return stats;
  }
  close() {
    this.closed = true;
  }
}

const offer = (publication = 'pub-1'): ViewerOffer => ({
  state: 'offer',
  viewer_id: VIEWER,
  publication_id: publication,
  session_id: 'session-2',
  sdp: 'sfu-offer',
});

function setup(openViewer: () => Promise<ViewerOffer>, heartbeat?: () => Promise<ViewerHeartbeat>) {
  const peers: FakePeer[] = [];
  const states: RealtimeCameraState[] = [];
  const api = {
    openViewer: vi.fn((_body: object) => openViewer()),
    answer: vi.fn(async () => {}),
    heartbeat: vi.fn(heartbeat ?? (async () => ({ state: 'live' as const, publication_id: 'pub-1' }))),
    closeViewer: vi.fn(),
  };
  const deps: RealtimeCameraDeps = {
    api,
    createPeerConnection: () => {
      const peer = new FakePeer();
      peers.push(peer);
      return peer;
    },
    createStream: (track) => ({ track }),
    setTimeout: (fn, ms) => setTimeout(fn, ms) as unknown as number,
    clearTimeout: (id) => clearTimeout(id),
    setInterval: (fn, ms) => setInterval(fn, ms) as unknown as number,
    clearInterval: (id) => clearInterval(id),
  };
  const video = {
    muted: false,
    playsInline: false,
    srcObject: null,
    play: async () => {},
  } as RealtimeVideo;
  const stop = createRealtimeCamera(
    video,
    { scope: { kind: 'request', requestId: 17 }, quality: '720p', onState: (s) => states.push(s) },
    deps,
  );
  return { api, peers, states, stop, video };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('realtime camera viewer', () => {
  it('connects, answers and goes live with the first decoded frame', async () => {
    const t = setup(async () => offer());
    await vi.advanceTimersByTimeAsync(0);
    expect(t.api.openViewer).toHaveBeenCalledWith({
      scope: { kind: 'request', request_id: 17 },
      quality: '720p',
      viewer_id: undefined,
    });
    expect(t.peers[0]!.remote).toBe('sfu-offer');
    expect(t.api.answer).toHaveBeenCalledWith(VIEWER, 'browser-answer');
    expect(t.states).toEqual(['connecting', 'waiting']);
    t.peers[0]!.frames = 1;
    t.peers[0]!.bytes = 1000;
    await vi.advanceTimersByTimeAsync(REALTIME_VIEWER.statsEveryMs);
    expect(t.states.at(-1)).toBe('live');
    t.stop();
    expect(t.api.closeViewer).toHaveBeenCalledWith(VIEWER);
    expect(t.peers[0]!.closed).toBe(true);
  });

  it('waits while nothing is published and asks again with its viewer id', async () => {
    let calls = 0;
    const t = setup(async () =>
      ++calls < 3 ? { state: 'waiting', viewer_id: VIEWER, retry_ms: 1000 } : offer(),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(t.states).toEqual(['connecting', 'waiting']);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.api.openViewer).toHaveBeenCalledTimes(3);
    expect(t.api.openViewer.mock.calls[2]![0]).toMatchObject({ viewer_id: VIEWER });
    expect(t.peers).toHaveLength(1);
    t.stop();
  });

  it('stops for good when refused, at the start and at a heartbeat', async () => {
    const refused = setup(async () => {
      throw new ApiError('no', 403, 'forbidden');
    });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(refused.states).toEqual(['connecting', 'denied']);
    expect(refused.api.openViewer).toHaveBeenCalledTimes(1);

    const t = setup(
      async () => offer(),
      async () => {
        throw new ApiError('no', 403, 'forbidden');
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(t.states.at(-1)).toBe('denied');
    expect(t.peers[0]!.closed).toBe(true);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(t.api.openViewer).toHaveBeenCalledTimes(1);
  });

  it('tries again after a growing pause on errors', async () => {
    let calls = 0;
    const t = setup(async () => {
      if (++calls < 3) throw new ApiError('down', 502, 'unavailable');
      return offer();
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(t.states).toEqual(['connecting', 'error']);
    await vi.advanceTimersByTimeAsync(realtimeRetryDelay(1));
    expect(t.api.openViewer).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(realtimeRetryDelay(2));
    expect(t.api.openViewer).toHaveBeenCalledTimes(3);
    expect(t.states.at(-1)).toBe('waiting');
    expect(realtimeRetryDelay(1)).toBe(1000);
    expect(realtimeRetryDelay(20)).toBe(30_000);
    t.stop();
  });

  it('subscribes again when the publication changes or the media stops', async () => {
    let publication = 'pub-1';
    const t = setup(
      async () => offer(publication),
      async () => ({ state: 'live', publication_id: publication }),
    );
    await vi.advanceTimersByTimeAsync(0);
    t.peers[0]!.frames = 1;
    t.peers[0]!.bytes = 1;
    await vi.advanceTimersByTimeAsync(REALTIME_VIEWER.statsEveryMs);
    publication = 'pub-2';
    await vi.advanceTimersByTimeAsync(15_000);
    expect(t.peers).toHaveLength(2);
    expect(t.peers[0]!.closed).toBe(true);
    // Media stops on the new one after its first frame: subscribe again.
    t.peers[1]!.frames = 1;
    t.peers[1]!.bytes = 5;
    await vi.advanceTimersByTimeAsync(REALTIME_VIEWER.statsEveryMs);
    await vi.advanceTimersByTimeAsync(REALTIME_VIEWER.mediaTimeoutMs + 500);
    expect(t.peers.length).toBeGreaterThanOrEqual(3);
    t.stop();
  });

  it('starts over with a new lease after a 404', async () => {
    const t = setup(
      async () => offer(),
      async () => {
        throw new ApiError('gone', 404, 'not_found');
      },
    );
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(15_001);
    expect(t.api.openViewer).toHaveBeenCalledTimes(2);
    expect(t.api.openViewer.mock.calls[1]![0]).toMatchObject({ viewer_id: undefined });
    t.stop();
  });
});
