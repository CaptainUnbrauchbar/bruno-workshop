import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BridgeError, bridgeApi, isBridgeCameraStatus } from '../../../src/client/api/bridge';
import {
  CAMERA_CONNECT_TIMEOUT_MS,
  CAMERA_RETRY_GAP_MS,
  cameraClosePhase,
  cameraErrorPhase,
  cameraRetryDelay,
  cameraQualityFor,
  cameraSocketUrl,
  canPlayCamera,
  canRetryCamera,
  isBridgeAway,
  startPrinterCamera,
  type CameraPhase,
  type CameraPlayerHooks,
  type CameraQuality,
  type CameraState,
} from '../../../src/client/lib/printerCamera';
import { BridgeCameraStatusSchema, type BridgeCameraStatus } from '../../../src/shared/bridge';
import { DE, EN } from './messages';

const URL_BASE = 'https://bridge.example.net';
const TOKEN = 'secret-token-'.padEnd(43, 'x');

const network = () => new BridgeError('network', 'network');
const status = (code: number, kind: 'http' | 'unauthorized' | 'forbidden' = 'http') =>
  new BridgeError(kind, `HTTP ${code}`, code);

/** A stand-in for go2rtc's player: records what the controller asks of it; the test plays the browser's part. */
class FakePlayer {
  opened: string[] = [];
  closes = 0;
  constructor(readonly hooks: CameraPlayerHooks) {}
  open(url: string) {
    this.opened.push(url);
  }
  close() {
    this.closes += 1;
  }
}

interface Setup {
  status?: () => Promise<BridgeCameraStatus>;
  ticket?: (n: number) => Promise<string>;
  loadFails?: number;
  quality?: CameraQuality;
}

function setup(options: Setup = {}) {
  let tickets = 0;
  let loadFailures = options.loadFails ?? 0;
  const statusCalls = vi.fn(options.status ?? (async () => ({ available: true })));
  const ticketCalls = vi.fn(async () => {
    tickets += 1;
    return options.ticket ? options.ticket(tickets) : `t-${tickets}`;
  });
  const players: FakePlayer[] = [];
  const states: CameraState[] = [];
  const camera = startPrinterCamera({
    url: URL_BASE,
    ...(options.quality ? { quality: options.quality } : {}),
    fetchStatus: statusCalls,
    fetchTicket: ticketCalls,
    createPlayer: async (hooks) => {
      if (loadFailures > 0) {
        loadFailures -= 1;
        throw new Error('chunk failed');
      }
      const player = new FakePlayer(hooks);
      players.push(player);
      return player;
    },
    onState: (state) => states.push(state),
  });
  const player = () => players[0]!;
  const phases = () => states.map((s) => s.phase);
  const phase = (): CameraPhase => states[states.length - 1]!.phase;
  return { camera, statusCalls, ticketCalls, players, player, states, phases, phase };
}

/** Lets the pending promises (status, player, ticket) settle. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('cameraSocketUrl', () => {
  it('turns https into wss, keeps a path prefix and encodes the ticket', () => {
    expect(cameraSocketUrl('https://bridge.example.net', 'abc')).toBe(
      'wss://bridge.example.net/api/camera/live?ticket=abc',
    );
    expect(cameraSocketUrl('http://localhost:8788', 'abc')).toBe(
      'ws://localhost:8788/api/camera/live?ticket=abc',
    );
    expect(cameraSocketUrl('https://bridge.example.net/p/', 'a+b/c')).toBe(
      'wss://bridge.example.net/p/api/camera/live?ticket=a%2Bb%2Fc',
    );
  });

  it('asks for 720p by name and leaves the default 1080p out, so that an older bridge sees the same URL', () => {
    expect(cameraSocketUrl('https://bridge.example.net/p', 'abc', '720p')).toBe(
      'wss://bridge.example.net/p/api/camera/live?ticket=abc&quality=720p',
    );
    expect(cameraSocketUrl('https://bridge.example.net', 'abc', '1080p')).toBe(
      'wss://bridge.example.net/api/camera/live?ticket=abc',
    );
  });
});

describe('cameraQualityFor', () => {
  it('chooses 720p for the phone layout and the camera’s 1080p for the desktop', () => {
    expect(cameraQualityFor(false)).toBe('720p');
    expect(cameraQualityFor(true)).toBe('1080p');
  });
});

describe('cameraRetryDelay', () => {
  it('starts low for a broken connection and high for a full relay, and never exceeds the cap', () => {
    expect([0, 1, 2, 3, 4, 5, 30].map((n) => cameraRetryDelay('away', n))).toEqual([
      5_000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000,
    ]);
    expect([0, 1, 2, 3].map((n) => cameraRetryDelay('busy', n))).toEqual([15_000, 30_000, 60_000, 60_000]);
    expect([0, 1, 5, 6].map((n) => cameraRetryDelay('unreachable', n))).toEqual([
      2_000, 4_000, 60_000, 60_000,
    ]);
    expect([0, 1, 4, 5].map((n) => cameraRetryDelay('failed', n))).toEqual([1_000, 2_000, 16_000, 30_000]);
    expect(cameraRetryDelay('failed', -3)).toBe(1_000);
  });
});

describe('what a close or an error means', () => {
  it('reads the close codes of the relay', () => {
    expect(cameraClosePhase(1014, true)).toBe('away');
    expect(cameraClosePhase(1013, true)).toBe('busy');
    // A refused handshake shows as 1006 before the socket opened, full (503) or refused (401, 403) alike: the
    // controller has to ask.
    expect(cameraClosePhase(1006, false)).toBe('handshake');
    expect(cameraClosePhase(1001, true)).toBe('unreachable');
    expect(cameraClosePhase(1006, true)).toBe('failed');
    expect(cameraClosePhase(1008, true)).toBe('failed');
  });

  it('reads the errors of the bridge calls', () => {
    expect(cameraErrorPhase(status(401, 'unauthorized'))).toBe('refused');
    expect(cameraErrorPhase(status(403, 'forbidden'))).toBe('refused');
    expect(cameraErrorPhase(status(404))).toBe('off');
    expect(cameraErrorPhase(status(503))).toBe('off');
    expect(cameraErrorPhase(network())).toBe('unreachable');
    expect(cameraErrorPhase(new BridgeError('timeout', 'timeout'))).toBe('unreachable');
    expect(cameraErrorPhase(status(500))).toBe('failed');
    expect(cameraErrorPhase(new Error('chunk'))).toBe('failed');
  });

  it('takes only a missing answer of the snapshot as the bridge being away', () => {
    expect(isBridgeAway(network())).toBe(true);
    expect(isBridgeAway(new BridgeError('timeout', 'timeout'))).toBe(true);
    expect(isBridgeAway(status(401, 'unauthorized'))).toBe(false);
    expect(isBridgeAway(new BridgeError('unsupported_version', '2'))).toBe(false);
    expect(isBridgeAway(null)).toBe(false);
  });

  it('knows which browsers can play it and when “try now” helps', () => {
    expect(canPlayCamera({ RTCPeerConnection: 1 })).toBe(true);
    expect(canPlayCamera({ MediaSource: 1 })).toBe(true);
    expect(canPlayCamera({ ManagedMediaSource: 1 })).toBe(true);
    expect(canPlayCamera({})).toBe(false);
    const retryable: CameraPhase[] = ['away', 'busy', 'unreachable', 'failed', 'refused'];
    const final: CameraPhase[] = ['checking', 'connecting', 'live', 'off', 'unsupported'];
    expect(retryable.every(canRetryCamera)).toBe(true);
    expect(final.some(canRetryCamera)).toBe(false);
  });
});

describe('the camera routes of the bridge', () => {
  it('checks the status like the schema does', () => {
    for (const good of [{ available: true }, { available: false, extra: 1 }]) {
      expect(isBridgeCameraStatus(good)).toBe(true);
      expect(BridgeCameraStatusSchema.safeParse(good).success).toBe(true);
    }
    for (const bad of [null, {}, { available: 'yes' }, [true]]) {
      expect(isBridgeCameraStatus(bad)).toBe(false);
      expect(BridgeCameraStatusSchema.safeParse(bad).success).toBe(false);
    }
  });

  it('asks with the token in the header and fetches the ticket with POST', async () => {
    const calls: { url: string; method: string | undefined; auth: string | null }[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        method: init?.method,
        auth: new Headers(init?.headers).get('Authorization'),
      });
      const body = String(input).endsWith('/ticket')
        ? { ticket: 'xyz', expires_at: '2026-12-18T10:00:30Z', expires_in_seconds: 30 }
        : { available: true };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as typeof globalThis.fetch;
    const settings = { url: 'https://bridge.example.net/p', token: TOKEN };
    expect(await bridgeApi.camera(settings, { fetch })).toEqual({ available: true });
    expect((await bridgeApi.cameraTicket(settings, { fetch })).ticket).toBe('xyz');
    expect(calls).toEqual([
      { url: 'https://bridge.example.net/p/api/camera', method: 'GET', auth: `Bearer ${TOKEN}` },
      { url: 'https://bridge.example.net/p/api/camera/live/ticket', method: 'POST', auth: `Bearer ${TOKEN}` },
    ]);
  });
});

describe('startPrinterCamera', () => {
  it('opens the relay with the quality it was started with, on every try', async () => {
    const t = setup({ quality: '720p' });
    await settle();
    expect(t.player().opened).toEqual(['wss://bridge.example.net/api/camera/live?ticket=t-1&quality=720p']);
    t.player().hooks.closed(1006, true);
    await vi.advanceTimersByTimeAsync(cameraRetryDelay('failed', 0));
    expect(t.player().opened[1]).toBe('wss://bridge.example.net/api/camera/live?ticket=t-2&quality=720p');
    t.camera.stop();
  });

  it('asks for a camera, then opens the relay with a fresh ticket – never with the token', async () => {
    const t = setup();
    expect(t.phases()).toEqual(['checking']);
    await settle();
    expect(t.statusCalls).toHaveBeenCalledTimes(1);
    expect(t.ticketCalls).toHaveBeenCalledTimes(1);
    expect(t.player().opened).toEqual(['wss://bridge.example.net/api/camera/live?ticket=t-1']);
    expect(t.player().opened[0]).not.toContain(TOKEN);
    expect(t.phases()).toEqual(['checking', 'connecting']);

    t.player().hooks.playing();
    expect(t.phases()).toEqual(['checking', 'connecting', 'live']);
    // A stall and a new `playing` change nothing.
    t.player().hooks.playing();
    expect(t.phases()).toEqual(['checking', 'connecting', 'live']);
    t.camera.stop();
  });

  it('gives up without a camera, and loads no player', async () => {
    const t = setup({ status: async () => ({ available: false }) });
    await settle();
    expect(t.phase()).toBe('off');
    expect(t.players).toHaveLength(0);
    expect(t.ticketCalls).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.statusCalls).toHaveBeenCalledTimes(1);
  });

  it('takes a bridge from before the camera (404) as no camera, and a refused sign-in as final', async () => {
    const old = setup({
      status: async () => {
        throw status(404);
      },
    });
    await settle();
    expect(old.phase()).toBe('off');

    const refused = setup({
      ticket: async () => {
        throw status(401, 'unauthorized');
      },
    });
    await settle();
    expect(refused.phase()).toBe('refused');
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(refused.ticketCalls).toHaveBeenCalledTimes(1);
  });

  it('fetches a new ticket for every connection and keeps the answer of the first question', async () => {
    const t = setup();
    await settle();
    t.player().hooks.playing();
    // The picture broke off (the bridge closed the MSE socket).
    t.player().hooks.closed(1006, true);
    expect(t.phase()).toBe('failed');
    expect(t.player().closes).toBe(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(t.ticketCalls).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.player().opened).toEqual([
      'wss://bridge.example.net/api/camera/live?ticket=t-1',
      'wss://bridge.example.net/api/camera/live?ticket=t-2',
    ]);
    expect(t.statusCalls).toHaveBeenCalledTimes(1);
    expect(t.players).toHaveLength(1);
    t.camera.stop();
  });

  it('waits longer and longer while the camera is away (1014), and starts over after a picture', async () => {
    const t = setup();
    await settle();
    const delays: number[] = [];
    for (let i = 0; i < 6; i++) {
      t.player().hooks.closed(1014, true);
      expect(t.phase()).toBe('away');
      const retryAt = t.states[t.states.length - 1]!.retryAt!;
      delays.push(retryAt - Date.now());
      const before = t.ticketCalls.mock.calls.length;
      await vi.advanceTimersByTimeAsync(retryAt - Date.now() - 1);
      expect(t.ticketCalls.mock.calls.length).toBe(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.ticketCalls.mock.calls.length).toBe(before + 1);
      expect(t.phase()).toBe('connecting');
    }
    expect(delays).toEqual([5_000, 10_000, 20_000, 40_000, 60_000, 60_000]);

    t.player().hooks.playing();
    t.player().hooks.closed(1014, true);
    expect(t.states[t.states.length - 1]!.retryAt! - Date.now()).toBe(5_000);
    t.camera.stop();
  });

  it('waits 15 s when the relay is full (1013 or a refused handshake), 2 s when the bridge restarts', async () => {
    const t = setup();
    await settle();
    t.player().hooks.closed(1013, true);
    expect(t.phase()).toBe('busy');
    expect(t.states[t.states.length - 1]!.retryAt! - Date.now()).toBe(15_000);
    await vi.advanceTimersByTimeAsync(15_000);
    // A refused handshake: the bridge still takes the token, so the relay was full.
    t.player().hooks.closed(1006, false);
    expect(t.player().closes).toBe(2);
    await settle();
    expect(t.statusCalls).toHaveBeenCalledTimes(2);
    expect(t.phase()).toBe('busy');
    expect(t.states[t.states.length - 1]!.retryAt! - Date.now()).toBe(30_000);
    await vi.advanceTimersByTimeAsync(30_000);
    t.player().hooks.closed(1001, true);
    expect(t.phase()).toBe('unreachable');
    expect(t.states[t.states.length - 1]!.retryAt! - Date.now()).toBe(2_000);
    t.camera.stop();
  });

  it('shows a handshake refused for this sign-in as refused, and tries again only when asked', async () => {
    let refuse = false;
    const t = setup({
      status: async () => {
        if (refuse) throw status(403, 'forbidden');
        return { available: true };
      },
    });
    await settle();
    refuse = true;
    t.player().hooks.closed(1006, false);
    await settle();
    expect(t.phase()).toBe('refused');
    expect(t.states[t.states.length - 1]!.retryAt).toBeNull();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.ticketCalls).toHaveBeenCalledTimes(1);

    refuse = false;
    t.camera.retry();
    await settle();
    expect(t.ticketCalls).toHaveBeenCalledTimes(2);
    expect(t.player().opened).toHaveLength(2);
    expect(t.phase()).toBe('connecting');
    t.camera.stop();
  });

  it('starts again after a refused ticket only when asked', async () => {
    let refuse = true;
    const t = setup({
      ticket: async (n) => {
        if (refuse) throw status(401, 'unauthorized');
        return `t-${n}`;
      },
    });
    await settle();
    expect(t.phase()).toBe('refused');
    refuse = false;
    // Pressed at once: held until 3 s after the last try, then it starts.
    t.camera.retry();
    await settle();
    expect(t.player().opened).toEqual([]);
    await vi.advanceTimersByTimeAsync(CAMERA_RETRY_GAP_MS);
    expect(t.player().opened).toEqual(['wss://bridge.example.net/api/camera/live?ticket=t-2']);
    t.camera.stop();
  });

  it('says the bridge does not answer when the ticket call fails, and asks again later', async () => {
    let fail = true;
    const t = setup({
      ticket: async (n) => {
        if (fail) throw network();
        return `t-${n}`;
      },
    });
    await settle();
    expect(t.phase()).toBe('unreachable');
    expect(t.player().opened).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.ticketCalls).toHaveBeenCalledTimes(2);
    expect(t.phase()).toBe('unreachable');
    fail = false;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(t.player().opened).toEqual(['wss://bridge.example.net/api/camera/live?ticket=t-3']);
    expect(t.phase()).toBe('connecting');
    t.camera.stop();
  });

  it('asks again whether there is a camera when the first question found no bridge', async () => {
    let answer: () => Promise<BridgeCameraStatus> = async () => {
      throw network();
    };
    const t = setup({ status: () => answer() });
    await settle();
    expect(t.phase()).toBe('unreachable');
    answer = async () => ({ available: true });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(t.statusCalls).toHaveBeenCalledTimes(2);
    expect(t.player().opened).toHaveLength(1);
    t.camera.stop();
  });

  it('takes no picture within the time limit as the camera being away', async () => {
    const t = setup();
    await settle();
    await vi.advanceTimersByTimeAsync(CAMERA_CONNECT_TIMEOUT_MS - 1);
    expect(t.phase()).toBe('connecting');
    await vi.advanceTimersByTimeAsync(1);
    expect(t.phase()).toBe('away');
    expect(t.player().closes).toBe(1);
    t.camera.stop();
  });

  it('reconnects when the WebRTC connection drops, and ignores the player before it connected', async () => {
    const t = setup();
    await settle();
    t.player().hooks.playing();
    t.player().hooks.dropped();
    expect(t.phase()).toBe('failed');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.player().opened).toHaveLength(2);
    t.camera.stop();
    // After the stop nothing the player reports counts.
    t.player().hooks.dropped();
    t.player().hooks.closed(1014, true);
    t.player().hooks.playing();
    expect(t.phase()).toBe('connecting');
  });

  it('loads the player again after a chunk that did not load', async () => {
    const t = setup({ loadFails: 1 });
    await settle();
    expect(t.phase()).toBe('failed');
    expect(t.ticketCalls).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(t.players).toHaveLength(1);
    expect(t.player().opened).toHaveLength(1);
    t.camera.stop();
  });

  it('closes the player and stops every timer and call on stop', async () => {
    const t = setup();
    await settle();
    t.player().hooks.closed(1014, true);
    const count = t.states.length;
    t.camera.stop();
    expect(t.player().closes).toBe(2);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.ticketCalls).toHaveBeenCalledTimes(1);
    expect(t.states).toHaveLength(count);
  });

  it('opens nothing when it is stopped while the ticket is on its way', async () => {
    let release: (ticket: string) => void = () => undefined;
    const t = setup({ ticket: () => new Promise((resolve) => (release = resolve)) });
    await settle();
    t.camera.stop();
    release('late');
    await settle();
    expect(t.player().opened).toEqual([]);
  });

  it('tries now on request, but not sooner than 3 s after the last try, and only after a failure', async () => {
    const t = setup();
    await settle();
    t.camera.retry();
    expect(t.ticketCalls).toHaveBeenCalledTimes(1);

    t.player().hooks.closed(1013, true);
    t.camera.retry();
    // The first try began less than 3 s ago: the retry waits for the rest.
    expect(t.states[t.states.length - 1]!.retryAt! - Date.now()).toBe(CAMERA_RETRY_GAP_MS);
    await vi.advanceTimersByTimeAsync(CAMERA_RETRY_GAP_MS);
    expect(t.ticketCalls).toHaveBeenCalledTimes(2);

    t.player().hooks.closed(1013, true);
    await vi.advanceTimersByTimeAsync(5_000);
    t.camera.retry();
    await settle();
    expect(t.ticketCalls).toHaveBeenCalledTimes(3);
    expect(t.phase()).toBe('connecting');
    t.camera.stop();
  });
});

describe('texts', () => {
  it('has a word for every state and a line for every state without a picture, in both languages', () => {
    const phases: CameraPhase[] = [
      'checking',
      'connecting',
      'live',
      'off',
      'refused',
      'unsupported',
      'away',
      'busy',
      'unreachable',
      'failed',
    ];
    for (const messages of [EN, DE]) {
      for (const phase of phases) expect(messages.printerCamera.state[phase]).toBeTruthy();
      for (const key of Object.keys(messages.printerCamera.title)) {
        expect(messages.printerCamera.hint[key as keyof typeof messages.printerCamera.hint]).toBeTruthy();
      }
    }
    expect(DE.printerCamera.state.live).toBe('live');
  });
});
