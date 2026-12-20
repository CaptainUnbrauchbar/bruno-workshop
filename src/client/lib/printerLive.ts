// The live connection to the bridge's printer API (bridge step 1.10), DOM-free: fetch a single-use ticket, open the
// WebSocket `GET /api/printer/live?ticket=…`, hand every `snapshot` message on, and keep the connection alive. The
// WebSocket constructor, the ticket call and the timers are injected, so that the tests need neither a browser nor a
// bridge. The React side (visibility, the query cache, the polling fallback) is `useBridgePrinterLive` in
// api/bridgeQueries.ts.
//
// Messages are JSON objects with a `type`: `snapshot` (the whole snapshot, the contract of `GET /api/printer`),
// `slots` (the spools in the slots after every change of an assignment, the list of `GET /api/slots`; admin and
// panel only), `plug` (the smart plug whenever it changed, `GET /api/plug` in `plug`; admin and panel, only on a
// bridge with a plug) and `heartbeat` (every 30 s of silence). Every other type goes to `onOther` unchecked (the
// slicing view reads `slicing`, AP-61) and is otherwise ignored: the bridge may add kinds of message.

import type { BridgePlugStatus, BridgeSlotList, PrinterSnapshot } from '../../shared/bridge';
import { BridgeError, isBridgeSlotList, parsePrinterSnapshot, plugOfLiveMessage } from '../api/bridge';
import { slotListOf } from './slots';

/** No message at all (not even a heartbeat, they come every 30 s) for this long: the connection is dead. */
export const LIVE_SILENCE_MS = 60_000;
/** The first reconnect after a failure; every further failure doubles it … */
export const LIVE_RETRY_MIN_MS = 1_000;
/** … up to this. */
export const LIVE_RETRY_MAX_MS = 30_000;
/** The bridge is stopping (close code 1001): it is back in a moment, not worth a long wait. */
export const LIVE_RESTART_MS = 2_000;

/** `off`: not running. `connecting`: the first try. `live`: a snapshot arrived on the open socket. `retrying`: the
 * connection failed or broke off, the next try is waiting or running. `stopped`: gave up until the settings change
 * or the page loads again (token refused, no live API, a snapshot this app cannot read). */
export type LiveState = 'off' | 'connecting' | 'live' | 'retrying' | 'stopped';

/** The part of a browser `WebSocket` this code uses. */
export interface LiveSocket {
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
  close(code?: number, reason?: string): void;
}
export type LiveSocketConstructor = new (url: string) => LiveSocket;

/** `ws(s)://…/api/printer/live?ticket=…` from the bridge's address (its path prefix carries over). */
export function liveSocketUrl(bridgeUrl: string, ticket: string): string {
  const url = new URL(bridgeUrl);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `${url.pathname.replace(/\/+$/, '')}/api/printer/live`;
  url.search = `?ticket=${encodeURIComponent(ticket)}`;
  url.hash = '';
  return url.toString();
}

/** Milliseconds before reconnect number `failures + 1` (0 = the first one after a working connection). */
export function liveRetryDelay(failures: number): number {
  return Math.min(LIVE_RETRY_MIN_MS * 2 ** Math.min(failures, 16), LIVE_RETRY_MAX_MS);
}

export interface PrinterLiveOptions {
  /** The bridge's address (`settings.url`). */
  url: string;
  /** Fetches a new ticket for every connection (they are single use). Rejects with a `BridgeError`. */
  fetchTicket: (signal: AbortSignal) => Promise<string>;
  /** Every `snapshot` message that passed the guard of `GET /api/printer`. */
  onSnapshot: (snapshot: PrinterSnapshot) => void;
  /** Every `slots` message whose list passed the guard of `GET /api/slots` (with whether the slots are fresh, from a
   * newer bridge); one that does not is ignored. */
  onSlots?: (list: BridgeSlotList) => void;
  /** Every `plug` message whose plug passed the guard of `GET /api/plug`; one that does not is ignored. */
  onPlug?: (plug: BridgePlugStatus) => void;
  /** Every other message object with a `type` (e.g. `slicing`, admin only): a view that reads it checks it itself. */
  onOther?: (type: string, message: Record<string, unknown>) => void;
  /** The state changed; `error` explains `stopped`. */
  onState: (state: LiveState, error?: unknown) => void;
  /** Defaults to the browser's. */
  WebSocket?: LiveSocketConstructor;
}

export interface PrinterLive {
  /** Closes the socket and cancels every timer and call; reports nothing further. */
  stop: () => void;
}

type Timer = ReturnType<typeof setTimeout>;
const clearTimer = (timer: Timer | null) => {
  if (timer !== null) clearTimeout(timer);
};

/** A refused token, or a bridge that has no live API: another ticket will not help. */
function isFinalTicketError(error: unknown): boolean {
  if (!(error instanceof BridgeError)) return false;
  return error.kind === 'unauthorized' || error.kind === 'forbidden' || error.status === 404;
}

/** Starts the connection (and keeps it up, with growing pauses, until `stop`). */
export function startPrinterLive(options: PrinterLiveOptions): PrinterLive {
  const Socket = options.WebSocket ?? (globalThis as { WebSocket?: LiveSocketConstructor }).WebSocket;
  let stopped = false;
  let state: LiveState = 'off';
  let failures = 0;
  let socket: LiveSocket | null = null;
  let retryTimer: Timer | null = null;
  let watchdog: Timer | null = null;
  let ticketCall: AbortController | null = null;

  const setState = (next: LiveState, error?: unknown) => {
    if (stopped || (next === state && error === undefined)) return;
    state = next;
    options.onState(next, error);
  };

  const release = () => {
    clearTimer(watchdog);
    watchdog = null;
    if (!socket) return;
    const old = socket;
    socket = null;
    old.onmessage = old.onclose = old.onerror = null;
    try {
      old.close(1000);
    } catch {
      // Already closed.
    }
  };

  /** Gives up for good: polling carries on, until the settings change. */
  const giveUp = (error: unknown) => {
    release();
    setState('stopped', error);
    stopped = true;
  };

  const retryLater = (delay: number) => {
    release();
    if (stopped) return;
    setState('retrying');
    clearTimer(retryTimer);
    retryTimer = setTimeout(connect, delay);
  };

  const failed = () => {
    const delay = liveRetryDelay(failures);
    failures += 1;
    retryLater(delay);
  };

  const armWatchdog = () => {
    clearTimer(watchdog);
    watchdog = setTimeout(failed, LIVE_SILENCE_MS);
  };

  const onMessage = (data: unknown) => {
    armWatchdog();
    if (typeof data !== 'string') return;
    let message: unknown;
    try {
      message = JSON.parse(data);
    } catch {
      return;
    }
    if (typeof message !== 'object' || message === null) return;
    const { type, snapshot } = message as { type?: unknown; snapshot?: unknown };
    if (type === 'slots') {
      // Not a reason to give up: the slots are an addition, the snapshot is what the connection is for.
      if (isBridgeSlotList(message)) options.onSlots?.(slotListOf(message));
      return;
    }
    if (type === 'plug') {
      const plug = plugOfLiveMessage(message);
      if (plug) options.onPlug?.(plug);
      return;
    }
    if (type !== 'snapshot') {
      if (typeof type === 'string' && type !== 'heartbeat') {
        options.onOther?.(type, message as Record<string, unknown>);
      }
      return;
    }
    let parsed: PrinterSnapshot;
    try {
      parsed = parsePrinterSnapshot(snapshot);
    } catch (error) {
      // The same guard as for `GET /api/printer`; its error is what that call would show: polling takes over.
      giveUp(error);
      return;
    }
    failures = 0;
    setState('live');
    options.onSnapshot(parsed);
  };

  function connect() {
    if (stopped) return;
    if (!Socket) {
      giveUp(new Error('no WebSocket'));
      return;
    }
    const call = new AbortController();
    ticketCall = call;
    options.fetchTicket(call.signal).then(
      (ticket) => {
        if (stopped || ticketCall !== call) return;
        ticketCall = null;
        let opened: LiveSocket;
        try {
          opened = new Socket(liveSocketUrl(options.url, ticket));
        } catch {
          failed();
          return;
        }
        socket = opened;
        // A connection that never opens or never speaks is as dead as one that falls silent.
        armWatchdog();
        opened.onmessage = (event) => {
          if (socket === opened) onMessage(event.data);
        };
        opened.onerror = () => {
          // The browser follows with `close`; that is where the connection is judged.
        };
        opened.onclose = (event) => {
          if (socket !== opened) return;
          // 1001: the bridge is stopping. 1006 without a status is also what a refused handshake looks like.
          if (event.code === 1001) retryLater(LIVE_RESTART_MS);
          else failed();
        };
      },
      (error: unknown) => {
        if (stopped || ticketCall !== call) return;
        ticketCall = null;
        if (isFinalTicketError(error)) giveUp(error);
        else failed();
      },
    );
  }

  setState('connecting');
  connect();

  return {
    stop() {
      if (stopped) {
        clearTimer(retryTimer);
        return;
      }
      stopped = true;
      clearTimer(retryTimer);
      ticketCall?.abort();
      ticketCall = null;
      release();
    },
  };
}
