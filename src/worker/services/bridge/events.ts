// Events from the bridge (POST /api/bridge/events): the inbox that makes a repeat harmless, and what a job event
// does to its request. The contract is docs/BRIDGE_APP_CHANNEL.md in the umbrella repo; the rule itself is
// `decideRequest` in src/shared/bridgeRules.ts. No Hono import.
//
// A "request" is a row of `jobs`; a "job" is a machine job of the bridge.

import {
  TypedBridgeEventSchema,
  type BridgeEvent,
  type BridgeEventResult,
  type BridgeJobEvent,
  type BridgeNotice,
  type TypedBridgeEvent,
} from '../../../shared/bridgeChannel';
import {
  FAILED_JOB_POLICY,
  decideRequest,
  hasMissingPart,
  isBridgeEventType,
  type EventResult,
  type FailedJobPolicy,
  type IgnoreReason,
  type JobEventFacts,
  type MachineJobState,
  type PlateJob,
  type ProgressState,
  type RemovedJob,
} from '../../../shared/bridgeRules';
import { API_MESSAGES } from '../../../shared/i18n/api';
import { isLanguage } from '../../../shared/i18n/core';
import { DEFAULT_LANGUAGE } from '../../../shared/i18n/instance';
import { JOB_STATUSES, type JobStatus, type Printer } from '../../../shared/jobs';
import { lateBy } from '../../../shared/pushEvents';
import {
  SLICING_ENDED_EVENT,
  SlicingEndedEventSchema,
  type SlicingEndedEvent,
} from '../../../shared/userSlicing';
import { validationError, type ErrorDetail } from '../../lib/errors';
import { nowIso } from '../common';
import { applyEnded, markReplaced, type EndedSlicing } from '../userSlicing';
import { channelTime, noticeTimeLeftMs, type StatusPush } from './common';

export interface EventsOutcome {
  /** One per event that was taken, in the order sent. */
  results: BridgeEventResult[];
  /** One per request whose status differs from the one before the call: the status push to send. */
  pushes: StatusPush[];
  /** The slicings through the app and the admins' that ended now (`slicing_ended`), for their pushes. */
  slicings: EndedSlicing[];
  /** Something of a slicing is left to do at the bridge or in R2 (`slicing_cleanup`). */
  slicingsLeft: boolean;
  /** What the app failed on, after the events of `results`; `null` when it took them all. */
  failure: unknown;
}

interface StoredEvent {
  id: string;
  result: 'applied' | 'recorded' | 'ignored';
  reason: string | null;
  request_id: number | null;
  status_before: string | null;
  status_after: string | null;
}

const isJobStatus = (value: string | null): value is JobStatus =>
  value !== null && (JOB_STATUSES as readonly string[]).includes(value);

const isJobEvent = (event: TypedBridgeEvent): event is BridgeJobEvent => event.type.startsWith('job_');

/** The answer to a repeat: what the app said the first time. */
function repeatOf(stored: StoredEvent): BridgeEventResult {
  return {
    id: stored.id,
    result: stored.result,
    duplicate: true,
    ...(stored.reason ? { reason: stored.reason } : {}),
    ...(stored.result === 'applied' && stored.request_id !== null && isJobStatus(stored.status_after)
      ? {
          request: {
            id: stored.request_id,
            status: stored.status_after,
            // As the first time: whether the event changed the status then, not whether it does now.
            changed: stored.status_before !== stored.status_after,
          },
        }
      : {}),
  };
}

async function findStored(db: D1Database, ids: string[]): Promise<Map<string, StoredEvent>> {
  const { results } = await db
    .prepare(
      `SELECT id, result, reason, request_id, status_before, status_after FROM bridge_events
       WHERE id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .all<StoredEvent>();
  return new Map(results.map((row) => [row.id, row]));
}

/** The inbox row of an event. A plain INSERT: a second one with the same id fails and takes its batch with it. */
function inboxStatement(
  db: D1Database,
  event: TypedBridgeEvent,
  now: string,
  outcome: {
    result: StoredEvent['result'];
    reason?: IgnoreReason;
    before?: JobStatus;
    after?: JobStatus;
  },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO bridge_events (id, type, request_id, job_id, occurred_at, received_at, result, reason,
                                  status_before, status_after, payload)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      event.id,
      event.type,
      event.job?.request_id ?? null,
      event.job?.id ?? null,
      channelTime(event.occurred_at),
      now,
      outcome.result,
      outcome.reason ?? null,
      outcome.before ?? null,
      outcome.after ?? null,
      JSON.stringify(event),
    );
}

// ---------------------------------------------------------------------------------------------------------
// Job events
// ---------------------------------------------------------------------------------------------------------

interface RequestRow {
  id: number;
  user_id: number;
  printer: Printer;
  status: JobStatus;
  title: string;
  language: string | null;
  /** The last status change a person made (a line of the history that no event wrote); `null`: none. */
  set_by_hand_at: string | null;
  saw_start: number;
  has_completed: number;
}

function factsOf(event: BridgeJobEvent): JobEventFacts {
  switch (event.type) {
    case 'job_started':
      return { type: event.type };
    case 'job_outcome':
      return { type: event.type, outcome: event.data.outcome };
    default:
      return { type: event.type, openJobs: event.data.open_jobs };
  }
}

const END_STATES: Partial<Record<BridgeJobEvent['type'], MachineJobState & ProgressState>> = {
  job_failed: 'failed',
  job_cancelled: 'cancelled',
};

/** What the app keeps about the job of the event, to show it with the request. `null`: nothing to keep. */
function machineJobStatement(
  db: D1Database,
  event: BridgeJobEvent,
  at: string,
  now: string,
): D1PreparedStatement | null {
  const { job } = event;
  const key = [job.request_id, job.id, job.filename, job.plate] as const;
  switch (event.type) {
    case 'job_started':
      // The start of a job that has not ended (a start before its stored end never comes here: `lateStart` in
      // applyJobEvent); a row an outcome wrote before is taken over.
      return db
        .prepare(
          `INSERT INTO bridge_jobs (request_id, job_id, filename, plate, state, started_at, updated_at)
           VALUES (?, ?, ?, ?, 'printing', ?, ?)
           ON CONFLICT (request_id, job_id) DO UPDATE SET
             filename = excluded.filename, plate = excluded.plate, state = 'printing', failure_reason = NULL,
             outcome = NULL, outcome_at = NULL, started_at = excluded.started_at, ended_at = NULL,
             print_seconds = NULL,
             energy_wh = NULL, energy_cost_eur = NULL, energy_eur_per_kwh = NULL,
             updated_at = excluded.updated_at`,
        )
        .bind(...key, at, now);
    case 'job_completed':
    case 'job_failed':
    case 'job_cancelled': {
      const { data } = event;
      return db
        .prepare(
          `INSERT INTO bridge_jobs (request_id, job_id, filename, plate, state, failure_reason, ended_at,
                                    print_seconds, energy_wh, energy_cost_eur, energy_eur_per_kwh, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT (request_id, job_id) DO UPDATE SET
             filename = excluded.filename, plate = excluded.plate, state = excluded.state,
             failure_reason = excluded.failure_reason, ended_at = excluded.ended_at,
             print_seconds = excluded.print_seconds, energy_wh = excluded.energy_wh,
             energy_cost_eur = excluded.energy_cost_eur, energy_eur_per_kwh = excluded.energy_eur_per_kwh,
             updated_at = excluded.updated_at`,
        )
        .bind(
          ...key,
          END_STATES[event.type] ?? 'completed',
          event.type === 'job_failed' ? event.data.reason : null,
          at,
          data.print_seconds ?? null,
          data.energy?.wh ?? null,
          data.energy?.cost_eur ?? null,
          data.energy?.eur_per_kwh ?? null,
          now,
        );
    }
    case 'job_outcome':
      // An outcome is only asked about a print that ended; a job the app never heard of counts as completed.
      return db
        .prepare(
          `INSERT INTO bridge_jobs (request_id, job_id, filename, plate, state, outcome, outcome_at, updated_at)
           VALUES (?, ?, ?, ?, 'completed', ?, ?, ?)
           ON CONFLICT (request_id, job_id) DO UPDATE SET
             outcome = excluded.outcome, outcome_at = excluded.outcome_at, updated_at = excluded.updated_at`,
        )
        .bind(...key, event.data.outcome, at, now);
    case 'job_removed':
      return null;
  }
}

/**
 * The status of the request and its times, as `adminUpdateJob` sets them: `started_at` on the change to `printing`,
 * `finished_at` on `done`, back to `queued` clears both and puts the request at the front of its queue. Only while
 * the request still has the status the decision was made for.
 */
function statusStatement(
  db: D1Database,
  requestId: number,
  before: JobStatus,
  after: JobStatus,
  at: string,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE jobs SET
         status = ?,
         queue_pos = CASE WHEN ? = 'queued'
           THEN (SELECT coalesce(min(q.queue_pos), 1) - 1 FROM jobs q
                 WHERE q.printer = jobs.printer AND q.status = 'queued')
           ELSE queue_pos END,
         started_at = CASE ? WHEN 'printing' THEN ? WHEN 'queued' THEN NULL ELSE started_at END,
         finished_at = CASE ? WHEN 'done' THEN ? ELSE NULL END,
         status_changed_at = ?, updated_at = ?
       WHERE id = ? AND status = ?`,
    )
    .bind(after, after, after, at, after, at, now, now, requestId, before);
}

/**
 * The line in the history, by nobody (`user_id` NULL) and with the id of the event that wrote it: that id tells a
 * status change the machine reported from one a person made. Only if the request has the status meant.
 */
function historyStatement(
  db: D1Database,
  eventId: string,
  requestId: number,
  status: JobStatus,
  body: string | null,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO job_events (job_id, user_id, kind, status, body, created_at, bridge_event_id)
       SELECT ?, NULL, 'status', ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM jobs WHERE id = ? AND status = ?)`,
    )
    .bind(requestId, status, body, now, eventId, requestId, status);
}

/**
 * What an event says about the machine, kept whatever becomes of the request: the job itself, and its progress –
 * ended with the job, and cleared when a job starts. A start removes what was captured before it: the progress of
 * another job, and an end state captured before it, which would otherwise refuse every snapshot of the new print as
 * late. A snapshot of the starting job itself stays, and so does everything captured after the start: the event may
 * arrive long after the print it reports. Not for a start that arrives after the end of its job (`lateStart`).
 */
function machineStatements(
  db: D1Database,
  event: BridgeJobEvent,
  at: string,
  now: string,
): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  const machineJob = machineJobStatement(db, event, at, now);
  if (machineJob) statements.push(machineJob);
  const requestId = event.job.request_id;
  if (event.type === 'job_started') {
    statements.push(
      db
        .prepare(
          `DELETE FROM bridge_progress
           WHERE request_id = ? AND captured_at < ?
             AND (job_id <> ? OR state IN ('finished', 'failed', 'cancelled'))`,
        )
        // Both times are the bridge's: its own clock orders them, not the app's.
        .bind(requestId, channelTime(event.occurred_at), event.job.id),
    );
  }
  const ended = event.type === 'job_completed' ? 'finished' : (END_STATES[event.type] ?? null);
  if (ended) {
    // The end of the job is the end of its progress, also when its last snapshot never arrived.
    statements.push(
      db
        .prepare(
          `UPDATE bridge_progress SET state = ?, received_at = ?
           WHERE request_id = ? AND job_id = ? AND state NOT IN ('finished', 'failed', 'cancelled')`,
        )
        .bind(ended, now, requestId, event.job.id),
    );
  }
  return statements;
}

interface Applied {
  result: BridgeEventResult;
  stored: StoredEvent;
  /** The request as it is now, when the event changed its status; `late`: it arrived too late to push. */
  change: {
    request: RequestRow;
    before: JobStatus;
    after: JobStatus;
    body: string | null;
    late: boolean;
  } | null;
}

/**
 * The request of a job event with what the rule asks of the app's own record (?1 the request, ?2 the job).
 * `set_by_hand_at`: the last status change a person made – a status line of the history that no event wrote.
 */
const REQUEST_SQL = `
  SELECT j.id, j.user_id, j.printer, j.status, j.title, u.language,
         (SELECT max(e.created_at) FROM job_events e
          WHERE e.job_id = j.id AND e.kind = 'status' AND e.bridge_event_id IS NULL) AS set_by_hand_at,
         EXISTS (SELECT 1 FROM bridge_jobs b
                 WHERE b.request_id = j.id AND b.job_id = ?2 AND b.started_at IS NOT NULL) AS saw_start,
         EXISTS (SELECT 1 FROM bridge_jobs b
                 WHERE b.request_id = j.id AND b.state = 'completed'
                   AND coalesce(b.outcome, 'good') <> 'bad') AS has_completed
  FROM jobs j JOIN users u ON u.id = j.user_id
  WHERE j.id = ?1`;

/**
 * The machine jobs of the request for the question whether a part is still missing (`hasMissingPart`), each with
 * the `open_jobs` the bridge reported when its print ended: that count is in the event of the end, which the
 * inbox keeps. The inbox also keeps the bridge's own time of the end and of an outcome (`bridge_jobs` holds them
 * capped at the app's clock): with the clock offset of the call they become the app's time of the loss, for the
 * comparison with a person's change.
 */
const PLATE_JOBS_SQL = `
  SELECT b.job_id, b.filename, b.plate, b.state, b.outcome, b.outcome_at, b.started_at, b.ended_at, b.updated_at,
         (SELECT json_extract(e.payload, '$.data.open_jobs') FROM bridge_events e
          WHERE e.request_id = b.request_id AND e.job_id = b.job_id
            AND e.type IN ('job_completed', 'job_failed', 'job_cancelled')
          ORDER BY e.rowid DESC LIMIT 1) AS open_jobs,
         (SELECT e.occurred_at FROM bridge_events e
          WHERE e.request_id = b.request_id AND e.job_id = b.job_id
            AND e.type IN ('job_completed', 'job_failed', 'job_cancelled')
          ORDER BY e.rowid DESC LIMIT 1) AS end_occurred_at,
         (SELECT e.occurred_at FROM bridge_events e
          WHERE e.request_id = b.request_id AND e.job_id = b.job_id AND e.type = 'job_outcome'
          ORDER BY e.rowid DESC LIMIT 1) AS outcome_occurred_at
  FROM bridge_jobs b WHERE b.request_id = ?`;

/**
 * The jobs of the request that left the bridge's queue without printing, at the bridge's time but never later than
 * their arrival – the same cap as the times of `bridge_jobs`, so a bridge clock that is ahead does not move a
 * removal past a loss.
 */
const REMOVED_JOBS_SQL = `
  SELECT job_id, min(occurred_at, received_at) AS occurred_at FROM bridge_events
  WHERE request_id = ? AND type = 'job_removed' AND job_id IS NOT NULL`;

interface PlateJobRow {
  job_id: number;
  filename: string | null;
  plate: number | null;
  state: MachineJobState;
  outcome: string | null;
  outcome_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  updated_at: string;
  open_jobs: number | null;
  /** The bridge's own time of the job's end and of its outcome, as the inbox has them (uncapped). */
  end_occurred_at: string | null;
  outcome_occurred_at: string | null;
}

/** A time of the bridge by the app's clock: plus the offset of the call (`bridgeClockOffset`). */
function byAppClock(bridgeTime: string, clockOffsetMs: number): string {
  return nowIso(new Date(Date.parse(bridgeTime) + clockOffsetMs));
}

/**
 * Whether a part of the request is missing once this event is applied (`hasMissingPart`): the job of a
 * `job_completed` counts as completed, the job of a `job_removed` as removed. `knownAt` of a loss is compared with
 * a person's change (the app's clock): with a clock offset it is the bridge's time of the end or the outcome plus
 * that offset, as for the event itself (`judged`); without one the stored time, as before.
 */
function partMissing(
  rows: PlateJobRow[],
  removedRows: { job_id: number; occurred_at: string }[],
  event: BridgeJobEvent,
  at: string,
  setByHandAt: string | null,
  clockOffsetMs: number,
): boolean {
  const completes = event.type === 'job_completed';
  const jobs: PlateJob[] = rows.map((row) => {
    const current = row.job_id === event.job.id;
    const state: MachineJobState = current && completes ? 'completed' : row.state;
    const bad = row.outcome === 'bad' && !(current && completes);
    const printed = row.started_at !== null;
    const ended = row.ended_at ?? row.updated_at;
    const stored = bad ? (row.outcome_at ?? ended) : ended;
    const raw = bad ? (row.outcome_occurred_at ?? row.end_occurred_at) : row.end_occurred_at;
    const knownAt = clockOffsetMs !== 0 && raw !== null ? byAppClock(raw, clockOffsetMs) : stored;
    const lost =
      bad || (printed && (state === 'failed' || state === 'cancelled'))
        ? { at: ended, knownAt, openJobs: row.open_jobs ?? 0 }
        : null;
    return {
      id: row.job_id,
      filename: row.filename,
      plate: row.plate,
      at: row.started_at ?? row.ended_at,
      good: state === 'completed' && !bad,
      lost,
    };
  });
  // A job the app never saw start that completes now.
  if (completes && !rows.some((row) => row.job_id === event.job.id)) {
    jobs.push({
      id: event.job.id,
      filename: event.job.filename,
      plate: event.job.plate,
      at,
      good: true,
      lost: null,
    });
  }
  const removed: RemovedJob[] = removedRows.map((row) => ({ id: row.job_id, at: row.occurred_at }));
  if (event.type === 'job_removed') removed.push({ id: event.job.id, at });
  return hasMissingPart(jobs, removed, setByHandAt);
}

async function applyJobEvent(
  db: D1Database,
  event: BridgeJobEvent,
  now: Date,
  policy: FailedJobPolicy,
  clockOffsetMs: number,
): Promise<Applied> {
  const stamp = nowIso(now);
  const { job } = event;
  const requestId = job.request_id;
  // The machine's time, but never ahead of the app's clock.
  const occurred = channelTime(event.occurred_at);
  const at = occurred > stamp ? stamp : occurred;
  // The same moment by the app's clock, for the one comparison with something a person did: the bridge's time
  // plus how far its clock is behind (`X-Bridge-Time`; 0 when the bridge did not say).
  const judged = clockOffsetMs === 0 ? occurred : byAppClock(event.occurred_at, clockOffsetMs);
  // One round trip: the request, its machine jobs and the jobs that were removed.
  const [requestResult, jobsResult, removedResult] = await db.batch<
    RequestRow | PlateJobRow | { job_id: number; occurred_at: string }
  >([
    db.prepare(REQUEST_SQL).bind(requestId, job.id),
    db.prepare(PLATE_JOBS_SQL).bind(requestId),
    db.prepare(REMOVED_JOBS_SQL).bind(requestId),
  ]);
  const request = (requestResult?.results[0] ?? null) as RequestRow | null;
  const plateJobs = (jobsResult?.results ?? []) as PlateJobRow[];
  // A start that happened before the end the app has of its job is late: an entry sent again after the end (the
  // bridge never runs an ended job again). Both times are the bridge's: the end as the inbox has it, uncapped.
  const endOfJob = plateJobs.find((row) => row.job_id === job.id && row.ended_at !== null);
  const lateStart =
    event.type === 'job_started' &&
    endOfJob !== undefined &&
    occurred <= (endOfJob.end_occurred_at ?? endOfJob.ended_at ?? occurred);

  const ignored = (reason: IgnoreReason): Applied => ({
    result: { id: event.id, result: 'ignored', duplicate: false, reason },
    stored: {
      id: event.id,
      result: 'ignored',
      reason,
      request_id: requestId,
      status_before: null,
      status_after: null,
    },
    change: null,
  });
  if (!request || request.printer !== '3d') {
    const reason = request ? 'request_not_3d' : 'request_not_found';
    await inboxStatement(db, event, stamp, { result: 'ignored', reason }).run();
    return ignored(reason);
  }
  const decision = decideRequest(
    request.status,
    factsOf(event),
    {
      // By the app's clock: the bridge's time of the event, corrected by how far its clock is off.
      setByHandSince: request.set_by_hand_at !== null && judged < request.set_by_hand_at,
      sawStart: request.saw_start === 1,
      hasCompletedJob: request.has_completed === 1,
      lateStart,
      plateMissing: partMissing(
        plateJobs,
        (removedResult?.results ?? []) as { job_id: number; occurred_at: string }[],
        event,
        at,
        request.set_by_hand_at,
        clockOffsetMs,
      ),
    },
    policy,
  );
  if (decision.ignore === 'request_closed') {
    await inboxStatement(db, event, stamp, { result: 'ignored', reason: decision.ignore }).run();
    return ignored(decision.ignore);
  }
  if (decision.ignore === 'superseded') {
    // A person set the status after this happened: the request stays theirs. What the event says about the
    // machine is kept all the same.
    await db.batch([
      inboxStatement(db, event, stamp, { result: 'ignored', reason: decision.ignore }),
      ...machineStatements(db, event, at, stamp),
    ]);
    return ignored(decision.ignore);
  }

  const before = request.status;
  const lang = isLanguage(request.language) ? request.language : DEFAULT_LANGUAGE;
  const line = decision.line ? API_MESSAGES[lang].bridge.history[decision.line] : null;
  // Applied however late it comes, but a status it changes long after the fact sends no push (`lateBy`, decided
  // in machinePush.ts), and its line in the history says why.
  const late = decision.status !== before ? lateBy(event.occurred_at, now, clockOffsetMs) : null;
  const body = late === null ? line : [line, API_MESSAGES[lang].bridge.late(late)].filter(Boolean).join(' ');
  const statements: D1PreparedStatement[] = [
    inboxStatement(db, event, stamp, { result: 'applied', before, after: decision.status }),
    // A late start leaves the ended job and its progress as they are.
    ...(lateStart ? [] : machineStatements(db, event, at, stamp)),
  ];
  if (decision.status !== before) {
    statements.push(statusStatement(db, requestId, before, decision.status, at, stamp));
  }
  if (decision.status !== before || body !== null) {
    statements.push(historyStatement(db, event.id, requestId, decision.status, body, stamp));
  }
  // An admin who changed the status in the same moment wins: the request then has neither status, and the inbox
  // row says what a repeat is to be told – this event changed nothing.
  statements.push(
    db
      .prepare(
        `UPDATE bridge_events SET status_before = j.status, status_after = j.status
         FROM (SELECT status FROM jobs WHERE id = ?) AS j
         WHERE bridge_events.id = ? AND j.status <> ?`,
      )
      .bind(requestId, event.id, decision.status),
    db.prepare('SELECT status FROM jobs WHERE id = ?').bind(requestId),
  );

  const batch = await db.batch<{ status: JobStatus }>(statements);
  const after = batch.at(-1)?.results[0]?.status ?? decision.status;
  const changed = after !== before && after === decision.status;
  return {
    result: {
      id: event.id,
      result: 'applied',
      duplicate: false,
      request: { id: requestId, status: after, changed },
    },
    stored: {
      id: event.id,
      result: 'applied',
      reason: null,
      request_id: requestId,
      status_before: changed ? before : after,
      status_after: after,
    },
    change: changed ? { request, before, after, body, late: late !== null } : null,
  };
}

// ---------------------------------------------------------------------------------------------------------
// The call
// ---------------------------------------------------------------------------------------------------------

async function recordNotice(db: D1Database, event: BridgeNotice, now: Date): Promise<StoredEvent> {
  await inboxStatement(db, event, nowIso(now), { result: 'recorded' }).run();
  return {
    id: event.id,
    result: 'recorded',
    reason: null,
    request_id: event.job?.request_id ?? null,
    status_before: null,
    status_after: null,
  };
}

/**
 * `slicing_ended`: a slicing through the app gets its result (services/userSlicing.ts); an admin's is only kept in
 * the inbox, for its push. Either may have taken the place of a job that was somebody's result. The inbox row is written after the slicing's own change: a failure in between leaves no
 * row, and the bridge's repeat finds the slicing ended and changes nothing again.
 */
async function recordSlicingEnded(
  db: D1Database,
  event: SlicingEndedEvent,
  now: Date,
): Promise<{ stored: StoredEvent; ended: EndedSlicing | null; cleanup: boolean }> {
  const { data } = event;
  let ended: EndedSlicing | null = null;
  let reason: 'slicing_not_found' | null = null;
  let cleanup = await markReplaced(db, data, now);
  if (data.origin === 'app') {
    const outcome = await applyEnded(db, data, now);
    cleanup ||= outcome.cleanup;
    if (outcome.result === 'ignored') reason = outcome.reason;
    else if (outcome.fresh) ended = { origin: 'app', data, row: outcome.row };
  } else {
    ended = { origin: 'admin', data, row: null };
  }
  const result = reason ? 'ignored' : 'recorded';
  await db
    .prepare(
      `INSERT INTO bridge_events (id, type, request_id, job_id, occurred_at, received_at, result, reason,
                                  status_before, status_after, payload)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?)`,
    )
    .bind(
      event.id,
      event.type,
      data.request_id,
      data.job_id,
      channelTime(event.occurred_at),
      nowIso(now),
      result,
      reason,
      JSON.stringify(event),
    )
    .run();
  return {
    stored: {
      id: event.id,
      result,
      reason,
      request_id: data.request_id,
      status_before: null,
      status_after: null,
    },
    ended,
    cleanup,
  };
}

/**
 * The answers to a call in which every event is a repeat, or `null` when the inbox does not have them all. For a
 * call that no longer fits (the route asks before it refuses): an id the app has acted on is answered with its
 * first result, whatever came with it this time.
 */
export async function repeatedEvents(db: D1Database, ids: string[]): Promise<BridgeEventResult[] | null> {
  const stored = await findStored(db, ids);
  const results = ids.flatMap((id) => {
    const known = stored.get(id);
    return known ? [repeatOf(known)] : [];
  });
  return results.length === ids.length ? results : null;
}

/** An event with its id, from the body or from the header of the call. */
export type IdentifiedEvent = BridgeEvent & { id: string };

type Checked =
  | { id: string; kind: 'repeat' | 'unsupported' }
  | { id: string; kind: 'event'; event: TypedBridgeEvent }
  | { id: string; kind: 'slicing'; event: SlicingEndedEvent };

/**
 * Every new event of a type this app knows must fit that type; otherwise the call is refused as a whole, before
 * anything is applied (400: it will never fit, the bridge parks it). An event whose id the inbox has is not looked
 * at again: a repeat is always answered with its first result.
 */
function checkEvents(events: IdentifiedEvent[], stored: Map<string, StoredEvent>): Checked[] {
  const details: ErrorDetail[] = [];
  const checked = events.map((raw, index): Checked => {
    const id = raw.id.toLowerCase();
    if (stored.has(id)) return { id, kind: 'repeat' };
    if (raw.type === SLICING_ENDED_EVENT) {
      const slicing = SlicingEndedEventSchema.safeParse({ ...raw, id });
      if (slicing.success) return { id, kind: 'slicing', event: slicing.data };
      for (const issue of slicing.error.issues) {
        const { message } = issue;
        details.push({
          path: ['events', index, ...issue.path].map(String).join('.'),
          message: () => message,
        });
      }
      return { id, kind: 'unsupported' };
    }
    if (!isBridgeEventType(raw.type)) return { id, kind: 'unsupported' };
    const parsed = TypedBridgeEventSchema.safeParse({ ...raw, id });
    if (parsed.success) return { id, kind: 'event', event: parsed.data };
    for (const issue of parsed.error.issues) {
      const { message } = issue;
      details.push({ path: ['events', index, ...issue.path].map(String).join('.'), message: () => message });
    }
    return { id, kind: 'unsupported' };
  });
  if (details.length > 0) {
    throw validationError(
      (m) => m.errors.invalidInput(details.map((d) => `${d.path}: ${d.message(m)}`).join('; ')),
      details,
    );
  }
  return checked;
}

/**
 * Takes the events of one call in their order. Every event has exactly one effect, however often it is sent: an
 * id the inbox knows is answered with its first result. When the app fails on an event, the call ends there with
 * `failure` (the route answers 5xx and the bridge sends the call again): nothing of that event is stored, nothing
 * later overtakes it, and the ones before it are repeats the next time. `policy`: what a job without a good part
 * does to its request; the app's choice is FAILED_JOB_POLICY (src/shared/bridgeRules.ts), tests try the other.
 * `clockOffsetMs`: how far the bridge's clock is behind the app's, for judging how late an event arrived, for every
 * comparison with a person's change and for the time a notice counts.
 */
export async function receiveEvents(
  db: D1Database,
  events: IdentifiedEvent[],
  now = new Date(),
  policy: FailedJobPolicy = FAILED_JOB_POLICY,
  /** `bridgeClockOffset` of the call: what to add to the bridge's times to get the app's. */
  clockOffsetMs = 0,
): Promise<EventsOutcome> {
  const stored = await findStored(
    db,
    events.map((event) => event.id.toLowerCase()),
  );
  const checked = checkEvents(events, stored);
  const results: BridgeEventResult[] = [];
  const slicings: EndedSlicing[] = [];
  let slicingsLeft = false;
  const changes = new Map<number, StatusPush & { before: JobStatus }>();
  const answer = (id: string, result: EventResult) => results.push({ id, result, duplicate: false });
  let failure: unknown = null;

  for (const entry of checked) {
    const { id } = entry;
    const known = stored.get(id);
    if (known) {
      results.push(repeatOf(known));
      continue;
    }
    if (entry.kind === 'slicing') {
      if (noticeTimeLeftMs(entry.event.expires_at, now, clockOffsetMs) <= 0) {
        answer(id, 'expired');
        continue;
      }
      try {
        const taken = await recordSlicingEnded(db, entry.event, now);
        stored.set(id, taken.stored);
        results.push({
          id,
          result: taken.stored.result,
          duplicate: false,
          ...(taken.stored.reason ? { reason: taken.stored.reason } : {}),
        });
        if (taken.ended) slicings.push(taken.ended);
        slicingsLeft ||= taken.cleanup;
      } catch (error) {
        const other = (await findStored(db, [id])).get(id);
        if (other) {
          stored.set(id, other);
          results.push(repeatOf(other));
          continue;
        }
        failure = error;
        break;
      }
      continue;
    }
    if (entry.kind !== 'event') {
      answer(id, 'unsupported');
      continue;
    }
    const { event } = entry;
    // Only a notice has a time to live (by the app's clock); a job event is taken however late it comes.
    if (!isJobEvent(event) && noticeTimeLeftMs(event.expires_at, now, clockOffsetMs) <= 0) {
      answer(id, 'expired');
      continue;
    }

    try {
      if (isJobEvent(event)) {
        const applied = await applyJobEvent(db, event, now, policy, clockOffsetMs);
        results.push(applied.result);
        stored.set(id, applied.stored);
        if (applied.change) {
          const { request, before, after, body, late } = applied.change;
          changes.set(request.id, {
            // The status before the call is the one before the first change in it.
            before: changes.get(request.id)?.before ?? before,
            request: { id: request.id, user_id: request.user_id, title: request.title, status: after },
            body,
            late,
          });
        }
      } else {
        stored.set(id, await recordNotice(db, event, now));
        answer(id, 'recorded');
      }
    } catch (error) {
      // The same event sent twice at the same moment: the other call stored it, this one changed nothing.
      const other = (await findStored(db, [id])).get(id);
      if (other) {
        stored.set(id, other);
        results.push(repeatOf(other));
        continue;
      }
      failure = error;
      break;
    }
  }

  const pushes = [...changes.values()]
    .filter((change) => change.request.status !== change.before)
    .map(({ request, body, late }) => ({ request, body, late }));
  return { results, pushes, slicings, slicingsLeft, failure };
}
