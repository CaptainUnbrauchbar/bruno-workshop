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
  isBridgeEventType,
  type EventResult,
  type FailedJobPolicy,
  type IgnoreReason,
  type JobEventFacts,
  type MachineJobState,
  type ProgressState,
} from '../../../shared/bridgeRules';
import { API_MESSAGES } from '../../../shared/i18n/api';
import { isLanguage } from '../../../shared/i18n/core';
import { DEFAULT_LANGUAGE } from '../../../shared/i18n/instance';
import { JOB_STATUSES, type JobStatus, type Printer } from '../../../shared/jobs';
import { validationError, type ErrorDetail } from '../../lib/errors';
import { nowIso } from '../common';
import { channelTime, type StatusPush } from './common';

export interface EventsOutcome {
  /** One per event that was taken, in the order sent. */
  results: BridgeEventResult[];
  /** One per request whose status differs from the one before the call: the status push to send. */
  pushes: StatusPush[];
  /** What the app failed on, after the events of `results`; `null` when it took them all. */
  failure: unknown;
}

interface StoredEvent {
  id: string;
  result: 'applied' | 'recorded' | 'ignored';
  reason: string | null;
  request_id: number | null;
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
      ? { request: { id: stored.request_id, status: stored.status_after, changed: false } }
      : {}),
  };
}

async function findStored(db: D1Database, ids: string[]): Promise<Map<string, StoredEvent>> {
  const { results } = await db
    .prepare(
      `SELECT id, result, reason, request_id, status_after FROM bridge_events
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
  completed_jobs: number;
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
      // A start is a fresh print: whatever an earlier job with this id left behind is replaced.
      return db
        .prepare(
          `INSERT INTO bridge_jobs (request_id, job_id, filename, plate, state, started_at, updated_at)
           VALUES (?, ?, ?, ?, 'printing', ?, ?)
           ON CONFLICT (request_id, job_id) DO UPDATE SET
             filename = excluded.filename, plate = excluded.plate, state = 'printing', failure_reason = NULL,
             outcome = NULL, started_at = excluded.started_at, ended_at = NULL, print_seconds = NULL,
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
          `INSERT INTO bridge_jobs (request_id, job_id, filename, plate, state, outcome, updated_at)
           VALUES (?, ?, ?, ?, 'completed', ?, ?)
           ON CONFLICT (request_id, job_id) DO UPDATE SET
             outcome = excluded.outcome, updated_at = excluded.updated_at`,
        )
        .bind(...key, event.data.outcome, now);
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

/** The line in the history, by nobody (`user_id` NULL: the machine). Only if the request has the status meant. */
function historyStatement(
  db: D1Database,
  requestId: number,
  status: JobStatus,
  body: string | null,
  now: string,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO job_events (job_id, user_id, kind, status, body, created_at)
       SELECT ?, NULL, 'status', ?, ?, ? WHERE EXISTS (SELECT 1 FROM jobs WHERE id = ? AND status = ?)`,
    )
    .bind(requestId, status, body, now, requestId, status);
}

interface Applied {
  result: BridgeEventResult;
  stored: StoredEvent;
  /** The request as it is now, when the event changed its status. */
  change: { request: RequestRow; before: JobStatus; after: JobStatus; body: string | null } | null;
}

async function applyJobEvent(
  db: D1Database,
  event: BridgeJobEvent,
  now: Date,
  policy: FailedJobPolicy,
): Promise<Applied> {
  const stamp = nowIso(now);
  const requestId = event.job.request_id;
  const request = await db
    .prepare(
      `SELECT j.id, j.user_id, j.printer, j.status, j.title, u.language,
              (SELECT count(*) FROM bridge_jobs b
               WHERE b.request_id = j.id AND b.state = 'completed' AND coalesce(b.outcome, 'good') <> 'bad'
              ) AS completed_jobs
       FROM jobs j JOIN users u ON u.id = j.user_id WHERE j.id = ?`,
    )
    .bind(requestId)
    .first<RequestRow>();

  const ignore = async (reason: IgnoreReason): Promise<Applied> => {
    await inboxStatement(db, event, stamp, { result: 'ignored', reason }).run();
    return {
      result: { id: event.id, result: 'ignored', duplicate: false, reason },
      stored: { id: event.id, result: 'ignored', reason, request_id: requestId, status_after: null },
      change: null,
    };
  };
  if (!request) return ignore('request_not_found');
  if (request.printer !== '3d') return ignore('request_not_3d');
  const decision = decideRequest(request.status, factsOf(event), request.completed_jobs > 0, policy);
  if (decision.closed) return ignore('request_closed');

  const before = request.status;
  const lang = isLanguage(request.language) ? request.language : DEFAULT_LANGUAGE;
  const body = decision.line ? API_MESSAGES[lang].bridge.history[decision.line] : null;
  // The machine's time, but never ahead of the app's clock.
  const occurred = channelTime(event.occurred_at);
  const at = occurred > stamp ? stamp : occurred;

  const statements: D1PreparedStatement[] = [
    inboxStatement(db, event, stamp, { result: 'applied', before, after: decision.status }),
  ];
  const machineJob = machineJobStatement(db, event, at, stamp);
  if (machineJob) statements.push(machineJob);
  const ended = event.type === 'job_completed' ? 'finished' : (END_STATES[event.type] ?? null);
  if (ended) {
    // The end of the job is the end of its progress, also when its last snapshot never arrived.
    statements.push(
      db
        .prepare(
          `UPDATE bridge_progress SET state = ?, received_at = ?
           WHERE request_id = ? AND job_id = ? AND state NOT IN ('finished', 'failed', 'cancelled')`,
        )
        .bind(ended, stamp, requestId, event.job.id),
    );
  }
  if (decision.status !== before) {
    statements.push(statusStatement(db, requestId, before, decision.status, at, stamp));
  }
  if (decision.status !== before || body !== null) {
    statements.push(historyStatement(db, requestId, decision.status, body, stamp));
  }
  statements.push(db.prepare('SELECT status FROM jobs WHERE id = ?').bind(requestId));

  const batch = await db.batch<{ status: JobStatus }>(statements);
  // An admin who changed the status in the same moment wins: the request then has neither status.
  const after = batch.at(-1)?.results[0]?.status ?? decision.status;
  const changed = after !== before && after === decision.status;
  return {
    result: {
      id: event.id,
      result: 'applied',
      duplicate: false,
      request: { id: requestId, status: after, changed },
    },
    stored: { id: event.id, result: 'applied', reason: null, request_id: requestId, status_after: after },
    change: changed ? { request, before, after, body } : null,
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
    status_after: null,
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
  { id: string; kind: 'repeat' | 'unsupported' } | { id: string; kind: 'event'; event: TypedBridgeEvent };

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
 */
export async function receiveEvents(
  db: D1Database,
  events: IdentifiedEvent[],
  now = new Date(),
  policy: FailedJobPolicy = FAILED_JOB_POLICY,
): Promise<EventsOutcome> {
  const stored = await findStored(
    db,
    events.map((event) => event.id.toLowerCase()),
  );
  const checked = checkEvents(events, stored);
  const results: BridgeEventResult[] = [];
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
    if (entry.kind !== 'event') {
      answer(id, 'unsupported');
      continue;
    }
    const { event } = entry;
    if (event.expires_at && Date.parse(event.expires_at) <= now.getTime()) {
      answer(id, 'expired');
      continue;
    }

    try {
      if (isJobEvent(event)) {
        const applied = await applyJobEvent(db, event, now, policy);
        results.push(applied.result);
        stored.set(id, applied.stored);
        if (applied.change) {
          const { request, before, after, body } = applied.change;
          changes.set(request.id, {
            // The status before the call is the one before the first change in it.
            before: changes.get(request.id)?.before ?? before,
            request: { id: request.id, user_id: request.user_id, title: request.title, status: after },
            body,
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
    .map(({ request, body }) => ({ request, body }));
  return { results, pushes, failure };
}
