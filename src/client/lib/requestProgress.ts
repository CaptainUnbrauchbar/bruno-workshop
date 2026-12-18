// The live progress of a request as its page shows it (AP-47): what stands there in each state, how fresh a
// snapshot has to be, and how often the page asks. DOM-free; the texts are in the catalogs.
//
// A snapshot is a fact for 120 seconds after the app received it (the bridge sends one every 30 s). Its age is
// what the server said when the page got the answer plus the time since then, so a page that lost its
// connection turns to "no current values" by itself – it never keeps showing an old figure as the state of the
// print.

import { BRIDGE_LIMITS, isProgressEndState } from '../../shared/bridgeRules';
import type { JobStatus, Printer } from '../../shared/jobs';
import type { RequestProgress } from '../../shared/requestProgress';

/** What the card says: the three running states, the ends of a plate, or that there are no current values. */
export type ProgressPhase =
  'preparing' | 'printing' | 'paused' | 'stale' | 'finished' | 'failed' | 'cancelled';

export interface ProgressView {
  phase: ProgressPhase;
  /** The figure and the fill of the bar; `null`: no figure stands there. */
  percent: number | null;
  layer: { current: number; total: number | null } | null;
  /** `null`: unknown, or not a fact in this phase (a paused print has no end). */
  remainingMinutes: number | null;
  expectedEndAt: string | null;
  /** When the printer reported this (the bridge's time of the snapshot). */
  reportedAt: string;
  /** The plate of the file that prints, when known. */
  plate: number | null;
  /** Plates of the request that are finished. */
  platesDone: number;
}

export interface Fetched {
  /** When the page got the answer (its own clock, ms). */
  fetchedAt: number;
  /** Now, by the same clock. */
  now: number;
}

const RUNNING: readonly ProgressPhase[] = ['preparing', 'printing', 'paused'];
const isClosed = (status: JobStatus) => status === 'picked_up' || status === 'rejected';

/** Whether the snapshot is still a fact: received at most 120 s ago, counted on from the moment of the answer. */
export function isFresh(live: RequestProgress, { fetchedAt, now }: Fetched): boolean {
  if (!live.progress || live.progress.stale || live.age_seconds === null) return false;
  const sinceFetch = Math.max(0, now - fetchedAt) / 1000;
  return live.age_seconds + sinceFetch <= BRIDGE_LIMITS.progress_stale_seconds;
}

/** What the card shows, or `null` for no card. */
export function progressView(live: RequestProgress | undefined, fetched: Fetched): ProgressView | null {
  const snapshot = live?.progress;
  if (!live || !snapshot || isClosed(live.status)) return null;
  const base = { reportedAt: snapshot.captured_at, plate: live.plate, platesDone: live.plates_done };
  const none = { percent: null, layer: null, remainingMinutes: null, expectedEndAt: null };

  if (isProgressEndState(snapshot.state)) {
    // The end of a plate matters while the request is still in production (more plates follow, or it stays there
    // by the rule of the app). Otherwise the status of the request and its history say it.
    if (live.status !== 'printing') return null;
    return { phase: snapshot.state as ProgressPhase, ...none, ...base };
  }
  if (!isFresh(live, fetched)) return { phase: 'stale', ...none, ...base };
  if (snapshot.state === 'preparing') return { phase: 'preparing', ...none, ...base };

  const layer = snapshot.layer === null ? null : { current: snapshot.layer, total: snapshot.total_layers };
  if (snapshot.state === 'paused') {
    // Where the print stands is a fact; when it ends is not, while it waits at the printer.
    return {
      phase: 'paused',
      percent: snapshot.percent,
      layer,
      remainingMinutes: null,
      expectedEndAt: null,
      ...base,
    };
  }
  return {
    phase: 'printing',
    percent: snapshot.percent,
    layer,
    remainingMinutes: snapshot.remaining_minutes,
    expectedEndAt: snapshot.expected_end_at,
    ...base,
  };
}

export const isRunningPhase = (phase: ProgressPhase): boolean => RUNNING.includes(phase);

/** How often the open page asks for the live state. The bridge sends every 30 s: asking faster shows nothing new. */
export const PROGRESS_POLL_MS = {
  printing: BRIDGE_LIMITS.progress_interval_seconds * 1000,
  /** The printer is silent: look for its return, at half the pace. */
  silent: 60_000,
} as const;

export interface ProgressPollContext {
  /** The page is visible (`document.visibilityState`). */
  visible: boolean;
  printer: Printer;
  /** The status of the request as the page knows it, from the request or from the last answer. */
  status: JobStatus;
  /** What the card shows right now. */
  phase: ProgressPhase | null;
}

/**
 * Milliseconds until the next call, or `false` for none. Only a request that prints is asked about: a waiting or
 * finished one costs nothing here (the lists, which the page refreshes anyway, tell when its status changes).
 */
export function progressPollInterval({
  visible,
  printer,
  status,
  phase,
}: ProgressPollContext): number | false {
  if (!visible || printer !== '3d' || isClosed(status)) return false;
  if (phase === 'stale') return PROGRESS_POLL_MS.silent;
  if (status === 'printing' || (phase !== null && isRunningPhase(phase))) return PROGRESS_POLL_MS.printing;
  return false;
}

/** Calls per hour of one open page in a state, for the docs and the tests (`0` where it does not ask). */
export function pollsPerHour(context: ProgressPollContext): number {
  const every = progressPollInterval(context);
  return every === false ? 0 : Math.round(3_600_000 / every);
}

/** The tone of the bar: the mark colour while it runs, warning paused, ok finished, danger failed, quiet else. */
export type BarTone = 'run' | 'warn' | 'ok' | 'bad' | 'quiet';
export function barTone(phase: ProgressPhase): BarTone {
  switch (phase) {
    case 'printing':
    case 'preparing':
      return 'run';
    case 'paused':
      return 'warn';
    case 'finished':
      return 'ok';
    case 'failed':
      return 'bad';
    case 'cancelled':
    case 'stale':
      return 'quiet';
  }
}
