import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BridgeError, bridgeApi, isLiveTicket } from '../../../src/client/api/bridge';
import {
  LIVE_RESTART_MS,
  LIVE_RETRY_MAX_MS,
  LIVE_SILENCE_MS,
  liveRetryDelay,
  liveSocketUrl,
  startPrinterLive,
  type LiveSocket,
  type LiveState,
} from '../../../src/client/lib/printerLive';
import { LiveTicketSchema, type PrinterSnapshot } from '../../../src/shared/bridge';

const URL_BASE = 'https://bridge.example.net';

const IDLE: PrinterSnapshot = {
  schema_version: 1,
  generated_at: '2026-12-17T10:00:00.000Z',
  source: 'printer',
  connection: {
    reachable: true,
    since: '2026-12-17T09:00:00.000Z',
    last_report_at: '2026-12-17T10:00:00.000Z',
  },
  state: 'idle',
  job: null,
  temperatures: {
    nozzle: { current: 25, target: 0 },
    bed: { current: 24, target: 0 },
    chamber: null,
  },
  ams: [],
  external_spool: null,
  plate: { state: 'clear', since: '2026-12-17T09:30:00.000Z', type: null },
  firmware: { printer: null },
  usb_stick: true,
  door_open: false,
};

class FakeSocket implements LiveSocket {
  static all: FakeSocket[] = [];
  onmessage: LiveSocket['onmessage'] = null;
  onclose: LiveSocket['onclose'] = null;
  onerror: LiveSocket['onerror'] = null;
  closed = false;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  close() {
    this.closed = true;
  }
  /** What the bridge sends. */
  send(message: unknown) {
    this.onmessage?.({ data: typeof message === 'string' ? message : JSON.stringify(message) });
  }
  drop(code = 1006) {
    this.onclose?.({ code });
  }
}

const snapshotMessage = (changes: Partial<PrinterSnapshot> = {}) => ({
  type: 'snapshot',
  snapshot: { ...IDLE, ...changes },
});

function setup(fetchTicket?: (signal: AbortSignal) => Promise<string>) {
  let n = 0;
  const tickets = vi.fn(fetchTicket ?? (async () => `ticket-${++n}`));
  const snapshots: PrinterSnapshot[] = [];
  const states: { state: LiveState; error?: unknown }[] = [];
  const live = startPrinterLive({
    url: URL_BASE,
    fetchTicket: tickets,
    onSnapshot: (snapshot) => snapshots.push(snapshot),
    onState: (state, error) => states.push({ state, error }),
    WebSocket: FakeSocket,
  });
  const last = () => FakeSocket.all[FakeSocket.all.length - 1]!;
  const stateNames = () => states.map((s) => s.state);
  return { live, tickets, snapshots, states, stateNames, last };
}

/** Lets the pending promises (the ticket call) settle. */
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  FakeSocket.all = [];
});
afterEach(() => {
  vi.useRealTimers();
});

describe('liveSocketUrl', () => {
  it('turns https into wss and http into ws', () => {
    expect(liveSocketUrl('https://bridge.example.net', 'abc')).toBe(
      'wss://bridge.example.net/api/printer/live?ticket=abc',
    );
    expect(liveSocketUrl('http://localhost:8788', 'abc')).toBe(
      'ws://localhost:8788/api/printer/live?ticket=abc',
    );
  });

  it('keeps the path prefix, with or without a trailing slash', () => {
    expect(liveSocketUrl('https://bridge.example.net/printer', 'abc')).toBe(
      'wss://bridge.example.net/printer/api/printer/live?ticket=abc',
    );
    expect(liveSocketUrl('https://bridge.example.net/printer/', 'abc')).toBe(
      'wss://bridge.example.net/printer/api/printer/live?ticket=abc',
    );
  });

  it('encodes the ticket', () => {
    expect(liveSocketUrl(URL_BASE, 'a+b/c=d&e')).toBe(
      'wss://bridge.example.net/api/printer/live?ticket=a%2Bb%2Fc%3Dd%26e',
    );
  });
});

describe('liveRetryDelay', () => {
  it('doubles from 1 s up to 30 s', () => {
    expect([0, 1, 2, 3, 4, 5, 6, 40].map(liveRetryDelay)).toEqual([
      1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000, 30_000,
    ]);
    expect(LIVE_RETRY_MAX_MS).toBe(30_000);
  });
});

describe('live ticket', () => {
  it('is fetched with POST and checked', async () => {
    const ticket = { ticket: 'xyz', expires_at: '2026-12-17T10:00:30Z', expires_in_seconds: 30 };
    expect(isLiveTicket(ticket)).toBe(true);
    expect(LiveTicketSchema.safeParse(ticket).success).toBe(true);
    for (const bad of [null, {}, { ...ticket, ticket: '' }, { ...ticket, expires_in_seconds: 'x' }]) {
      expect(isLiveTicket(bad)).toBe(false);
      expect(LiveTicketSchema.safeParse(bad).success).toBe(false);
    }
    const calls: { url: string; method: string | undefined }[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method });
      return new Response(JSON.stringify(ticket), { status: 200 });
    }) as typeof globalThis.fetch;
    const answer = await bridgeApi.liveTicket(
      { url: 'https://bridge.example.net/p', token: 't'.repeat(40) },
      { fetch },
    );
    expect(answer.ticket).toBe('xyz');
    expect(calls).toEqual([{ url: 'https://bridge.example.net/p/api/printer/live/ticket', method: 'POST' }]);
  });
});

describe('startPrinterLive', () => {
  it('opens the socket with a fresh ticket and hands on the first snapshot', async () => {
    const t = setup();
    expect(t.stateNames()).toEqual(['connecting']);
    await settle();
    expect(t.tickets).toHaveBeenCalledTimes(1);
    expect(t.last().url).toBe('wss://bridge.example.net/api/printer/live?ticket=ticket-1');
    expect(t.snapshots).toHaveLength(0);

    t.last().send(snapshotMessage());
    expect(t.snapshots).toEqual([IDLE]);
    expect(t.stateNames()).toEqual(['connecting', 'live']);

    t.last().send(snapshotMessage({ state: 'printing' }));
    expect(t.snapshots.map((s) => s.state)).toEqual(['idle', 'printing']);
    expect(t.stateNames()).toEqual(['connecting', 'live']);
    t.live.stop();
  });

  it('ignores unknown types, text that is not JSON and other data', async () => {
    const t = setup();
    await settle();
    t.last().send({ type: 'camera_frame', data: 1 });
    t.last().send('not json');
    t.last().send('"a string"');
    t.last().send('null');
    t.last().send({ no: 'type' });
    t.last().onmessage?.({ data: new ArrayBuffer(4) });
    expect(t.snapshots).toHaveLength(0);
    expect(t.stateNames()).toEqual(['connecting']);
    expect(FakeSocket.all).toHaveLength(1);
    t.live.stop();
  });

  it('hands every other type to onOther, but not heartbeats, snapshots or data without a type', async () => {
    const other: [string, Record<string, unknown>][] = [];
    const live = startPrinterLive({
      url: URL_BASE,
      fetchTicket: async () => 'ticket',
      onSnapshot: () => {},
      onOther: (type, message) => other.push([type, message]),
      onState: () => {},
      WebSocket: FakeSocket,
    });
    await settle();
    const socket = FakeSocket.all[FakeSocket.all.length - 1]!;
    socket.send({ type: 'slicing', slicing: { id: 'a' } });
    socket.send({ type: 'heartbeat' });
    socket.send(snapshotMessage());
    socket.send({ no: 'type' });
    socket.send({ type: 7 });
    expect(other).toEqual([['slicing', { type: 'slicing', slicing: { id: 'a' } }]]);
    live.stop();
  });

  it('keeps the connection with heartbeats and reconnects after 60 s of silence', async () => {
    const t = setup();
    await settle();
    t.last().send(snapshotMessage());
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(30_000);
      t.last().send({ type: 'heartbeat', sent_at: '2026-12-17T10:00:30Z' });
    }
    expect(FakeSocket.all).toHaveLength(1);
    expect(t.snapshots).toHaveLength(1);

    const first = t.last();
    await vi.advanceTimersByTimeAsync(LIVE_SILENCE_MS);
    expect(first.closed).toBe(true);
    expect(t.stateNames().at(-1)).toBe('retrying');
    // Reset by the snapshot: the pause is 1 s, then a NEW ticket.
    await vi.advanceTimersByTimeAsync(999);
    expect(FakeSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(t.tickets).toHaveBeenCalledTimes(2);
    expect(t.last().url).toContain('ticket=ticket-2');
    expect(t.last()).not.toBe(first);
    t.live.stop();
  });

  it('treats a socket that never speaks as dead, too', async () => {
    const t = setup();
    await settle();
    await vi.advanceTimersByTimeAsync(LIVE_SILENCE_MS);
    expect(FakeSocket.all[0]?.closed).toBe(true);
    expect(t.stateNames()).toEqual(['connecting', 'retrying']);
    t.live.stop();
  });

  it('ignores events of a socket it has already dropped', async () => {
    const t = setup();
    await settle();
    const first = t.last();
    await vi.advanceTimersByTimeAsync(LIVE_SILENCE_MS);
    first.send(snapshotMessage());
    first.drop();
    expect(t.snapshots).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeSocket.all).toHaveLength(2);
    t.live.stop();
  });

  it('waits longer after every failure and starts again after a snapshot', async () => {
    const t = setup();
    const delays: number[] = [];
    // Three refused handshakes in a row (1006 without a status): 1 s, 2 s, 4 s.
    for (const expected of [1_000, 2_000, 4_000]) {
      await settle();
      const socket = t.last();
      const before = FakeSocket.all.length;
      socket.drop(1006);
      expect(socket.closed).toBe(true);
      await vi.advanceTimersByTimeAsync(expected - 1);
      expect(FakeSocket.all.length).toBe(before);
      await vi.advanceTimersByTimeAsync(1);
      delays.push(expected);
      await settle();
      expect(FakeSocket.all.length).toBe(before + 1);
    }
    expect(t.tickets).toHaveBeenCalledTimes(4);
    expect(t.stateNames()).toEqual(['connecting', 'retrying']);

    // The fourth connection works and delivers: the pause is back to 1 s.
    t.last().send(snapshotMessage());
    expect(t.stateNames().at(-1)).toBe('live');
    const live = t.last();
    live.drop(1006);
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    expect(FakeSocket.all).toHaveLength(5);
    expect(delays).toEqual([1_000, 2_000, 4_000]);
    t.live.stop();
  });

  it('caps the pause at 30 s', async () => {
    const t = setup();
    for (let i = 0; i < 8; i++) {
      await settle();
      t.last().drop();
      await vi.advanceTimersByTimeAsync(LIVE_RETRY_MAX_MS);
    }
    await settle();
    const count = FakeSocket.all.length;
    t.last().drop();
    await vi.advanceTimersByTimeAsync(LIVE_RETRY_MAX_MS - 1);
    expect(FakeSocket.all).toHaveLength(count);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(FakeSocket.all).toHaveLength(count + 1);
    t.live.stop();
  });

  it('keeps trying when the ticket call fails for another reason, with growing pauses', async () => {
    let calls = 0;
    const t = setup(async () => {
      calls += 1;
      if (calls < 3) throw new BridgeError('network', 'network');
      return `ticket-${calls}`;
    });
    await settle();
    expect(calls).toBe(1);
    expect(t.stateNames()).toEqual(['connecting', 'retrying']);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(1_999);
    expect(calls).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(3);
    expect(t.last().url).toContain('ticket=ticket-3');
    t.live.stop();
  });

  it('reconnects soon after 1001 (the bridge is stopping), whatever the earlier failures', async () => {
    const t = setup();
    await settle();
    t.last().drop(1006);
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();
    t.last().drop(1001);
    await vi.advanceTimersByTimeAsync(LIVE_RESTART_MS - 1);
    expect(FakeSocket.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await settle();
    expect(FakeSocket.all).toHaveLength(3);
    expect(t.tickets).toHaveBeenCalledTimes(3);
    t.live.stop();
  });

  it.each([
    ['unauthorized', 401],
    ['forbidden', 403],
  ] as const)('stops for good when the ticket call says %s', async (kind, status) => {
    const error = new BridgeError(kind, 'no', status);
    const t = setup(async () => {
      throw error;
    });
    await settle();
    expect(t.states.at(-1)).toEqual({ state: 'stopped', error });
    await vi.advanceTimersByTimeAsync(10 * LIVE_RETRY_MAX_MS);
    expect(t.tickets).toHaveBeenCalledTimes(1);
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('stops for good on a bridge without the live API (404)', async () => {
    const t = setup(async () => {
      throw new BridgeError('http', 'not found', 404, 'not_found');
    });
    await settle();
    expect(t.stateNames().at(-1)).toBe('stopped');
    await vi.advanceTimersByTimeAsync(LIVE_RETRY_MAX_MS);
    expect(t.tickets).toHaveBeenCalledTimes(1);
  });

  it('stops for good on a snapshot of another version, with the error the REST call would give', async () => {
    const t = setup();
    await settle();
    const socket = t.last();
    socket.send({ type: 'snapshot', snapshot: { ...IDLE, schema_version: 2 } });
    expect(socket.closed).toBe(true);
    expect(t.snapshots).toHaveLength(0);
    expect(t.states.at(-1)?.state).toBe('stopped');
    expect(t.states.at(-1)?.error).toMatchObject({ kind: 'unsupported_version', message: '2' });
    await vi.advanceTimersByTimeAsync(LIVE_RETRY_MAX_MS);
    expect(FakeSocket.all).toHaveLength(1);
  });

  it('stops for good on a snapshot that does not fit', async () => {
    const t = setup();
    await settle();
    t.last().send({ type: 'snapshot', snapshot: { ...IDLE, state: 'exploding' } });
    expect(t.states.at(-1)?.error).toMatchObject({ kind: 'invalid_response' });
    expect(t.snapshots).toHaveLength(0);
  });

  it('closes the socket on stop and does not come back', async () => {
    const t = setup();
    await settle();
    const socket = t.last();
    socket.send(snapshotMessage());
    const seen = t.states.length;
    t.live.stop();
    expect(socket.closed).toBe(true);
    socket.send(snapshotMessage());
    socket.drop(1006);
    await vi.advanceTimersByTimeAsync(10 * LIVE_RETRY_MAX_MS);
    expect(FakeSocket.all).toHaveLength(1);
    expect(t.tickets).toHaveBeenCalledTimes(1);
    expect(t.snapshots).toHaveLength(1);
    expect(t.states).toHaveLength(seen);
  });

  it('stop while the ticket is on its way opens nothing and aborts the call', async () => {
    let signal: AbortSignal | undefined;
    let release: (ticket: string) => void = () => {};
    const t = setup((s) => {
      signal = s;
      return new Promise<string>((resolve) => {
        release = resolve;
      });
    });
    t.live.stop();
    expect(signal?.aborted).toBe(true);
    release('late');
    await settle();
    expect(FakeSocket.all).toHaveLength(0);
  });

  it('stop while it waits for the next try cancels it', async () => {
    const t = setup();
    await settle();
    t.last().drop();
    t.live.stop();
    await vi.advanceTimersByTimeAsync(LIVE_RETRY_MAX_MS);
    expect(t.tickets).toHaveBeenCalledTimes(1);
  });

  it('retries when the browser refuses to build the socket', async () => {
    let throwing = true;
    class Picky extends FakeSocket {
      constructor(url: string) {
        if (throwing) throw new Error('SecurityError');
        super(url);
      }
    }
    const states: LiveState[] = [];
    let n = 0;
    const live = startPrinterLive({
      url: URL_BASE,
      fetchTicket: async () => `t${++n}`,
      onSnapshot: () => {},
      onState: (state) => states.push(state),
      WebSocket: Picky,
    });
    await settle();
    expect(states).toEqual(['connecting', 'retrying']);
    throwing = false;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(FakeSocket.all).toHaveLength(1);
    live.stop();
  });
});
