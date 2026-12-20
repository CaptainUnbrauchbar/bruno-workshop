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

/** Events that change no request and exist to become push messages to the admins (AP-40). */
export const NOTICE_TYPES = ['print_finished', 'print_failed', 'print_paused', 'hms_error'] as const;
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

/**
 * Why an event was understood and had no effect on its request. `superseded`: a person set the status of the
 * request after the event happened on the machine (a late event must not redo what a person decided).
 */
export const IGNORE_REASONS = [
  'request_not_found',
  'request_not_3d',
  'request_closed',
  'superseded',
] as const;
export type IgnoreReason = (typeof IGNORE_REASONS)[number];

export const PRINT_OUTCOMES = ['good', 'bad'] as const;
export type PrintOutcome = (typeof PRINT_OUTCOMES)[number];

export const PAUSE_CAUSES = ['filament_runout', 'filament_change', 'error', 'user', 'unknown'] as const;
/** Why a print failed, as far as the printer named it (`reason` of `print_failed`; contract 1, section 4.3). */
export const FAILURE_CAUSES = ['filament_runout', 'error', 'unknown'] as const;
export type FailureCause = (typeof FAILURE_CAUSES)[number];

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
export type HistoryLine =
  | 'job_failed'
  | 'job_cancelled'
  | 'outcome_bad'
  | 'job_removed'
  | 'plate_missing'
  | 'not_started'
  | 'start_after_end';

/** The facts of a job event the rule needs. */
export type JobEventFacts =
  | { type: 'job_started' }
  | { type: 'job_completed' | 'job_failed' | 'job_cancelled' | 'job_removed'; openJobs: number }
  | { type: 'job_outcome'; outcome: PrintOutcome };

/** What the app knows about the request and the job when the event arrives. */
export interface RequestContext {
  /**
   * A person set the status of the request after the event happened: the event is older than the last status change
   * that no event made.
   */
  setByHandSince: boolean;
  /**
   * The app saw this job start. A job that never printed takes nothing back – unless it was the last thing the
   * bridge held for a request that is printing.
   */
  sawStart: boolean;
  /** A job of the request has completed and was not called bad. */
  hasCompletedJob: boolean;
  /**
   * A `job_started` that happened before the end of its job, which the app has already (`bridge_jobs.ended_at`):
   * an entry an admin sent again after the job had ended. The bridge never takes a job out of a final state – a
   * print run again is a new job – so such a start opens nothing again. (A start after the stored end is a new
   * print under the same id: a bridge that starts over with an empty database counts its jobs from 1 again.)
   */
  lateStart: boolean;
  /**
   * A job of the request that printed and gave no good part (failed, cancelled, called bad) has no replacement
   * of its own yet: `hasMissingPart` below, with the job of this event counted as completed when it completes
   * now.
   */
  plateMissing: boolean;
}

export interface RequestDecision {
  /**
   * The event changes nothing: the request is picked up or rejected (`request_closed`), or a person set its status
   * after the event happened (`superseded`). `null`: the rule ran.
   */
  ignore: Extract<IgnoreReason, 'request_closed' | 'superseded'> | null;
  /** The status of the request afterwards (its present one when nothing changes). */
  status: JobStatus;
  /** A line to write into the history with it; `null` for a plain status change or none. */
  line: HistoryLine | null;
}

/**
 * The rule of the contract (section 4.2). `status` is the request's present status. Who says that a request is
 * complete: the bridge, with `openJobs` (the other jobs of the request that are queued or running there) – the app
 * never counts jobs to decide that, because a job that has not started is invisible to it. What the app adds from
 * its own record (`context`): it holds `done` back while a plate that failed has not been printed again.
 */
export function decideRequest(
  status: JobStatus,
  event: JobEventFacts,
  context: RequestContext,
  policy: FailedJobPolicy = FAILED_JOB_POLICY,
): RequestDecision {
  if (!isOpenStatus(status)) return { ignore: 'request_closed', status, line: null };
  // A start that arrives after the end of its job opens nothing again: the history says so, nothing else changes.
  if (event.type === 'job_started' && context.lateStart)
    return { ignore: null, status, line: 'start_after_end' };
  if (context.setByHandSince) return { ignore: 'superseded', status, line: null };
  const stay: RequestDecision = { ignore: null, status, line: null };
  // A request that already has the status stays as it is: no second line in its history.
  const change = (next: JobStatus, line: HistoryLine | null = null): RequestDecision =>
    next === status ? stay : { ignore: null, status: next, line };
  // A job that gave no good part. Nothing to say for a request that is waiting anyway.
  const noGoodPart = (line: HistoryLine): RequestDecision => {
    if (status === 'queued') return stay;
    return policy === 'requeue' ? change('queued', line) : { ignore: null, status, line };
  };
  // Nothing is queued or running for the request any more: complete, unless a part of it is still missing.
  const complete = (): RequestDecision => {
    if (!context.plateMissing) return change('done');
    return policy === 'requeue' ? change('queued', 'plate_missing') : change('printing');
  };

  switch (event.type) {
    case 'job_started':
      return change('printing');
    case 'job_completed':
      return event.openJobs === 0 ? complete() : change('printing');
    case 'job_failed':
    case 'job_cancelled':
      if (context.sawStart) return noGoodPart(event.type);
      // A job that never printed (a failed upload or start, cancelled before the print) took nothing away. But
      // when it was the last job the bridge held for a request that is printing, nothing prints for that
      // request any more: it must not stay "printing".
      return status === 'printing' && event.openJobs === 0 ? noGoodPart('not_started') : stay;
    case 'job_outcome':
      return event.outcome === 'bad' ? noGoodPart('outcome_bad') : stay;
    case 'job_removed':
      // The last job that was still to come is gone: the request is complete if something of it was printed.
      if (status !== 'printing' || event.openJobs > 0) return stay;
      return context.hasCompletedJob ? complete() : change('queued', 'job_removed');
  }
}

// ---------------------------------------------------------------------------------------------------------
// Which parts of a request are still missing
// ---------------------------------------------------------------------------------------------------------

/** A machine job of a request, as far as the rule below needs it. */
export interface PlateJob {
  id: number;
  filename: string | null;
  plate: number | null;
  /**
   * When the job showed itself: its start, or – a job that never started – its end. `null`: the app does not know
   * (such a job follows no loss).
   */
  at: string | null;
  /** It completed and was not called bad (the job that completes right now counts). */
  good: boolean;
  /** It printed and gave no good part: it failed or was cancelled after its start, or was called bad. */
  lost: {
    /** The end of its print. */
    at: string;
    /** When the loss was known: the end, or for a job called bad the moment that was said. */
    knownAt: string;
    /** How many other jobs of the request the bridge held when the print ended (`open_jobs` of that event). */
    openJobs: number;
  } | null;
}

/** A job that left the bridge's queue without printing (`job_removed`). */
export interface RemovedJob {
  id: number;
  at: string;
}

/**
 * Whether a lost job of the request has no replacement of its own (the contract, section 4.2).
 *
 * A lost job is made good by a completed job of the same file and plate that was queued AFTER the loss, and one
 * such job makes good one lost job. A job that was queued anyway – the second copy of a plate, queued together
 * with the first – is no replacement: two copies of which one failed are one part short, however the other
 * ended.
 *
 * Which jobs were queued after a loss the app is not told directly. It knows two things: the event that ended the
 * lost job says how many other jobs of the request the bridge held at that moment (`openJobs`), and job ids grow
 * in the order in which jobs are queued. So of the jobs that show themselves after the loss – they start, end
 * without a start, or are removed – the `openJobs` with the lowest ids were queued before it, and only a job
 * beyond them can be a replacement.
 *
 * `since`: losses a person has answered by setting the status afterwards do not count (`null`: all count).
 */
export function hasMissingPart(
  jobs: readonly PlateJob[],
  removed: readonly RemovedJob[],
  since: string | null,
): boolean {
  const lost = jobs.filter((job) => job.lost !== null && (since === null || job.lost.knownAt >= since));
  if (lost.length === 0) return false;

  /** For each lost job the ids of the jobs that can replace it. */
  const candidates = lost.map((loss) => {
    const { at, openJobs } = loss.lost as NonNullable<PlateJob['lost']>;
    const followers = new Map<number, PlateJob | null>();
    for (const gone of removed) if (gone.id !== loss.id && gone.at >= at) followers.set(gone.id, null);
    for (const job of jobs) {
      if (job.id !== loss.id && job.at !== null && job.at >= at) followers.set(job.id, job);
    }
    return [...followers.entries()]
      .sort(([a], [b]) => a - b)
      .slice(openJobs)
      .flatMap(([id, job]) =>
        job !== null && job.good && job.filename === loss.filename && job.plate === loss.plate ? [id] : [],
      );
  });

  // Every lost job needs a replacement of its own: a matching of lost jobs to distinct replacements (augmenting
  // paths; a request has a handful of jobs).
  const takenBy = new Map<number, number>();
  const assign = (index: number, seen: Set<number>): boolean => {
    for (const id of candidates[index] ?? []) {
      if (seen.has(id)) continue;
      seen.add(id);
      const other = takenBy.get(id);
      if (other === undefined || assign(other, seen)) {
        takenBy.set(id, index);
        return true;
      }
    }
    return false;
  };
  return lost.some((_loss, index) => !assign(index, new Set()));
}
