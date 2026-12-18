// The live progress of a request as its page shows it (AP-47): what stands there in each state, how fresh a
// snapshot has to be, and how often the page asks. DOM-free; the texts are in the catalogs.
//
// A snapshot is a fact for 120 seconds after the app received it (the bridge sends one every 30 s). Its age is
// what the server said when the page got the answer plus the time since then, so a page that lost its
// connection turns to "no current values" by itself – it never keeps showing an old figure as the state of the
// print.

import { BRIDGE_LIMITS, isProgressEndState } from '../../shared/bridgeRules';
import type { JobStatus, Printer } from '../../shared/jobs';
import { BRIDGE_FAILURE_REASONS, type BridgeFailureReason } from '../../shared/printer';
import type { RequestProgress } from '../../shared/requestProgress';
import type { Messages } from '../i18n';

const isKnownFailureReason = (reason: string): reason is BridgeFailureReason =>
  (BRIDGE_FAILURE_REASONS as readonly string[]).includes(reason);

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
  /** When the app received the snapshot plus the minutes left then (the bridge's clock is no fact here). */
  expectedEndAt: string | null;
  /** When the app received the report (its own clock: the bridge's may be off). */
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

/** Whether the snapshot is still a fact: received at most 120 s ago, counted on from the moment of the answer. */
export function isFresh(live: RequestProgress, { fetchedAt, now }: Fetched): boolean {
  if (!live.progress || live.progress.stale || live.age_seconds === null) return false;
  const sinceFetch = Math.max(0, now - fetchedAt) / 1000;
  return live.age_seconds + sinceFetch <= BRIDGE_LIMITS.progress_stale_seconds;
}

/** The expected end by the app's clock: when the snapshot arrived plus the minutes it said were left. */
function endByArrival(receivedAt: string, remainingMinutes: number | null): string | null {
  const received = Date.parse(receivedAt);
  if (remainingMinutes === null || Number.isNaN(received)) return null;
  return new Date(received + remainingMinutes * 60_000).toISOString();
}

/**
 * What the card shows, or `null` for no card. The status of the request decides first: only a request that prints
 * shows a running print, its end or "no signal"; one that waits shows at most "preparing" (its print may be
 * starting before the bridge's "started" arrived); a finished or closed one shows nothing, whatever a late
 * snapshot says.
 */
export function progressView(live: RequestProgress | undefined, fetched: Fetched): ProgressView | null {
  const snapshot = live?.progress;
  if (!live || !snapshot || (live.status !== 'printing' && live.status !== 'queued')) return null;
  const base = { reportedAt: snapshot.received_at, plate: live.plate, platesDone: live.plates_done };
  const none = { percent: null, layer: null, remainingMinutes: null, expectedEndAt: null };

  if (live.status === 'queued') {
    const starting = !isProgressEndState(snapshot.state) && isFresh(live, fetched);
    return starting ? { phase: 'preparing', ...none, ...base } : null;
  }
  if (isProgressEndState(snapshot.state)) {
    // The end of a plate matters while the request is still in production (more plates follow, or it stays there
    // by the rule of the app). Otherwise the status of the request and its history say it.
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
    expectedEndAt: endByArrival(snapshot.received_at, snapshot.remaining_minutes),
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
 * Milliseconds until the next call, or `false` for none. Only a request that prints is asked about, and one that
 * waits while its print is starting: a waiting, finished or closed one costs nothing here (the lists, which the
 * page refreshes anyway, tell when its status changes) – also when a late snapshot came for it.
 */
export function progressPollInterval({
  visible,
  printer,
  status,
  phase,
}: ProgressPollContext): number | false {
  if (!visible || printer !== '3d') return false;
  if (status === 'printing') return phase === 'stale' ? PROGRESS_POLL_MS.silent : PROGRESS_POLL_MS.printing;
  if (status === 'queued' && phase === 'preparing') return PROGRESS_POLL_MS.printing;
  return false;
}

/** Calls per hour of one open page in a state, for the docs and the tests (`0` where it does not ask). */
export function pollsPerHour(context: ProgressPollContext): number {
  const every = progressPollInterval(context);
  return every === false ? 0 : Math.round(3_600_000 / every);
}

/**
 * The card to show while the request prints and its snapshot is gone: the bridge's "started" of the next plate
 * clears the end of the plate before, and the first snapshot of the new one follows about a minute later. Until
 * then the last card stays, so the card neither vanishes nor moves the page – unless it showed figures, which
 * belong to a print that is no longer reported. `null` when there is nothing to keep.
 */
export function keptView(
  current: ProgressView | null,
  last: ProgressView | null,
  live: RequestProgress | undefined,
): ProgressView | null {
  if (current !== null) return current;
  if (last === null || last.percent !== null) return null;
  return live?.status === 'printing' && live.progress === null ? last : null;
}

/** Why a machine job failed, in plain words; a reason the app does not know stays as the bridge wrote it. */
export function machineFailureText(reason: string, t: Messages): string {
  return isKnownFailureReason(reason) ? t.bridgeQueue.failureReason[reason] : reason;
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
