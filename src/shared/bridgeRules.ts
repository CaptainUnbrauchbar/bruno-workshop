// The bridge → app channel: its fixed values and the rule that says what a machine job does to its request.
// The contract is docs/BRIDGE_APP_CHANNEL.md in the umbrella repo `bruno`. No zod, no DOM, no Workers APIs, so
// that the client can import it. A "request" is a row of the app's `jobs`; a "job" here is a machine job of the
// bridge.

import { isOpenStatus, type JobStatus } from './jobs';

/** The contract this app speaks (`GET /api/bridge/hello`). */
export const BRIDGE_CONTRACT = 1;

/** The limits of a call; the bridge reads them from `hello`. The app runs on the Workers Free plan. */
export const BRIDGE_LIMITS = {
  events_per_call: 5,
  bookings_per_call: 10,
  body_bytes: 64 * 1024,
  progress_interval_seconds: 30,
  /** A snapshot that is not an end state and was received longer ago is stale. */
  progress_stale_seconds: 120,
} as const;

// ---------------------------------------------------------------------------------------------------------
// API tokens
// ---------------------------------------------------------------------------------------------------------

/** `personal` acts with the rights of its person; `bridge` is the bridge's own and reaches only what it needs. */
export const API_TOKEN_KINDS = ['personal', 'bridge'] as const;
export type ApiTokenKind = (typeof API_TOKEN_KINDS)[number];

// ---------------------------------------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------------------------------------

/** Events of a job that points to a request. */
export const JOB_EVENT_TYPES = [
  'job_started',
  'job_completed',
  'job_failed',
  'job_cancelled',
  'job_outcome',
  'job_removed',
] as const;
export type JobEventType = (typeof JOB_EVENT_TYPES)[number];

/** Events that change no request and exist to become push messages (AP-40). Stored, nothing sent yet. */
export const NOTICE_TYPES = ['print_finished', 'print_paused', 'hms_error'] as const;
export type NoticeType = (typeof NOTICE_TYPES)[number];

export const BRIDGE_EVENT_TYPES = [...JOB_EVENT_TYPES, ...NOTICE_TYPES] as const;
export type BridgeEventType = (typeof BRIDGE_EVENT_TYPES)[number];

export function isBridgeEventType(type: string): type is BridgeEventType {
  return (BRIDGE_EVENT_TYPES as readonly string[]).includes(type);
}

/**
 * What the app did with an event. Every one of them is final: the bridge is done with the event. An event the app
 * cannot take is no result but the status of the call (400: it never fits; 5xx: send it again).
 */
export const EVENT_RESULTS = ['applied', 'recorded', 'ignored', 'expired', 'unsupported'] as const;
export type EventResult = (typeof EVENT_RESULTS)[number];

/** Why an event was understood and had no effect. */
export const IGNORE_REASONS = ['request_not_found', 'request_not_3d', 'request_closed'] as const;
export type IgnoreReason = (typeof IGNORE_REASONS)[number];

export const PRINT_OUTCOMES = ['good', 'bad'] as const;
export type PrintOutcome = (typeof PRINT_OUTCOMES)[number];

export const PAUSE_CAUSES = ['filament_runout', 'filament_change', 'error', 'user', 'unknown'] as const;

/** What the app keeps about a machine job of a request. */
export const MACHINE_JOB_STATES = ['printing', 'completed', 'failed', 'cancelled'] as const;
export type MachineJobState = (typeof MACHINE_JOB_STATES)[number];

// ---------------------------------------------------------------------------------------------------------
// Bookings and progress
// ---------------------------------------------------------------------------------------------------------

export const BOOKING_CAUSES = ['completed', 'failed', 'cancelled'] as const;
export type BookingCause = (typeof BOOKING_CAUSES)[number];

/** `booked`: taken off the spool; `unassigned`: no spool was named; `spool_missing`: the spool no longer exists. */
export const BOOKING_STATUSES = ['booked', 'unassigned', 'spool_missing'] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

export const PROGRESS_STATES = [
  'preparing',
  'printing',
  'paused',
  'finished',
  'failed',
  'cancelled',
] as const;
export type ProgressState = (typeof PROGRESS_STATES)[number];

/** The end of a job: such a snapshot never goes stale and is not replaced by an earlier state of the same job. */
export const PROGRESS_END_STATES: readonly ProgressState[] = ['finished', 'failed', 'cancelled'];

export function isProgressEndState(state: ProgressState): boolean {
  return PROGRESS_END_STATES.includes(state);
}

/** Whether a stored snapshot is too old to show (by the app's own clock, `received_at`). */
export function isProgressStale(state: ProgressState, receivedAt: string, now: Date): boolean {
  if (isProgressEndState(state)) return false;
  const received = Date.parse(receivedAt);
  if (Number.isNaN(received)) return true;
  return now.getTime() - received > BRIDGE_LIMITS.progress_stale_seconds * 1000;
}

// ---------------------------------------------------------------------------------------------------------
// What a job event does to its request
// ---------------------------------------------------------------------------------------------------------

/**
 * What happens to a request when a job of it gave no good part (failed, cancelled, or called "failed" by a person
 * at the plate): `requeue` puts it back to `queued` with a line in its history, `keep` leaves the status and only
 * writes the line.
 *
 * THE ONE PLACE TO CHANGE that decision (the owner's, docs/BRIDGE_APP_CHANNEL.md section 10).
 */
export type FailedJobPolicy = 'requeue' | 'keep';
export const FAILED_JOB_POLICY: FailedJobPolicy = 'requeue';

/** The lines the app writes into the history of a request; the texts are in the API catalogs (`bridge.history`). */
export type HistoryLine = 'job_failed' | 'job_cancelled' | 'outcome_bad' | 'job_removed';

/** The facts of a job event the rule needs. */
export type JobEventFacts =
  | { type: 'job_started' }
  | { type: 'job_completed' | 'job_failed' | 'job_cancelled' | 'job_removed'; openJobs: number }
  | { type: 'job_outcome'; outcome: PrintOutcome };

export interface RequestDecision {
  /** The request is picked up or rejected: no event changes it. */
  closed: boolean;
  /** The status of the request afterwards (its present one when nothing changes). */
  status: JobStatus;
  /** A line to write into the history with it; `null` for a plain status change or none. */
  line: HistoryLine | null;
}

/**
 * The rule of the contract (section 4.2). `status` is the request's present status; `hasCompletedJob` says whether a
 * job of it has completed and was not called bad (only `job_removed` asks). Who says that a request is complete: the
 * bridge, with `openJobs` (the other jobs of the request that are queued or running there) – the app never counts
 * jobs to decide, because a job that has not started is invisible to it.
 */
export function decideRequest(
  status: JobStatus,
  event: JobEventFacts,
  hasCompletedJob: boolean,
  policy: FailedJobPolicy = FAILED_JOB_POLICY,
): RequestDecision {
  if (!isOpenStatus(status)) return { closed: true, status, line: null };
  const stay: RequestDecision = { closed: false, status, line: null };
  // A request that already has the status stays as it is: no second line in its history.
  const change = (next: JobStatus, line: HistoryLine | null = null): RequestDecision =>
    next === status ? stay : { closed: false, status: next, line };
  // A job that gave no good part. Nothing to say for a request that is still waiting: its job never printed.
  const noGoodPart = (line: HistoryLine): RequestDecision => {
    if (status === 'queued') return stay;
    return policy === 'requeue' ? change('queued', line) : { closed: false, status, line };
  };

  switch (event.type) {
    case 'job_started':
      return change('printing');
    case 'job_completed':
      return change(event.openJobs === 0 ? 'done' : 'printing');
    case 'job_failed':
      return noGoodPart('job_failed');
    case 'job_cancelled':
      return noGoodPart('job_cancelled');
    case 'job_outcome':
      return event.outcome === 'bad' ? noGoodPart('outcome_bad') : stay;
    case 'job_removed':
      // The last job that was still to come is gone: the request is complete if something of it was printed.
      if (status !== 'printing' || event.openJobs > 0) return stay;
      return hasCompletedJob ? change('done') : change('queued', 'job_removed');
  }
}
