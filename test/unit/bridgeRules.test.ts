// What a machine job of the bridge does to its request: every row of the contract's table
// (docs/BRIDGE_APP_CHANNEL.md in the umbrella repo, section 4.2), and when a progress snapshot is stale.
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_EVENT_TYPES,
  BRIDGE_LIMITS,
  FAILED_JOB_POLICY,
  IGNORE_REASONS,
  decideRequest,
  isBridgeEventType,
  isProgressStale,
  type JobEventFacts,
  type RequestContext,
} from '../../src/shared/bridgeRules';
import { JOB_STATUSES, type JobStatus } from '../../src/shared/jobs';

const OPEN: JobStatus[] = ['queued', 'printing', 'done'];
const started: JobEventFacts = { type: 'job_started' };
const ended = (type: 'job_completed' | 'job_failed' | 'job_cancelled' | 'job_removed', openJobs = 0) =>
  ({ type, openJobs }) satisfies JobEventFacts;
const outcome = (value: 'good' | 'bad') => ({ type: 'job_outcome', outcome: value }) satisfies JobEventFacts;

/** The ordinary case: the app saw the job start, nobody touched the request, nothing is missing. */
const PRINTED: RequestContext = {
  setByHandSince: false,
  sawStart: true,
  hasCompletedJob: false,
  plateMissing: false,
};
const given = (changes: Partial<RequestContext>): RequestContext => ({ ...PRINTED, ...changes });
const applied = (status: JobStatus, line: string | null = null) => ({ ignore: null, status, line });

const EVERY_EVENT: JobEventFacts[] = [
  started,
  ended('job_completed'),
  ended('job_completed', 2),
  ended('job_failed'),
  ended('job_cancelled'),
  ended('job_removed'),
  outcome('good'),
  outcome('bad'),
];
const EVERY_CONTEXT: RequestContext[] = [true, false].flatMap((sawStart) =>
  [true, false].flatMap((hasCompletedJob) =>
    [true, false].map((plateMissing) => given({ sawStart, hasCompletedJob, plateMissing })),
  ),
);

describe('a request follows its machine jobs', () => {
  it('a closed request never changes, whatever happens', () => {
    for (const status of ['picked_up', 'rejected'] as const) {
      for (const event of EVERY_EVENT) {
        for (const context of [...EVERY_CONTEXT, given({ setByHandSince: true })]) {
          expect(decideRequest(status, event, context)).toEqual({
            ignore: 'request_closed',
            status,
            line: null,
          });
        }
      }
    }
  });

  it('an event older than a status a person set changes nothing: the person decided later', () => {
    for (const status of OPEN) {
      for (const event of EVERY_EVENT) {
        for (const context of EVERY_CONTEXT) {
          expect(decideRequest(status, event, { ...context, setByHandSince: true })).toEqual({
            ignore: 'superseded',
            status,
            line: null,
          });
        }
      }
    }
    expect(IGNORE_REASONS).toContain('superseded');
  });

  it('a started job makes an open request printing, also one that was done', () => {
    expect(decideRequest('queued', started, PRINTED)).toEqual(applied('printing'));
    expect(decideRequest('done', started, PRINTED)).toEqual(applied('printing'));
    expect(decideRequest('printing', started, PRINTED)).toEqual(applied('printing'));
  });

  it('a completed job completes the request only when the bridge holds no other job for it', () => {
    for (const status of OPEN) {
      expect(decideRequest(status, ended('job_completed', 0), PRINTED).status).toBe('done');
      expect(decideRequest(status, ended('job_completed', 1), PRINTED).status).toBe('printing');
      expect(decideRequest(status, ended('job_completed', 3), PRINTED).status).toBe('printing');
    }
    // Whether the app knows of a completed job or saw the start plays no part: the bridge's count decides.
    for (const context of EVERY_CONTEXT.filter((c) => !c.plateMissing)) {
      expect(decideRequest('printing', ended('job_completed', 0), context)).toEqual(applied('done'));
    }
  });

  it('done is held back while a plate that failed has not been printed again', () => {
    const missing = given({ plateMissing: true, hasCompletedJob: true });
    expect(decideRequest('printing', ended('job_completed', 0), missing)).toEqual(
      applied('queued', 'plate_missing'),
    );
    expect(decideRequest('done', ended('job_completed', 0), missing)).toEqual(
      applied('queued', 'plate_missing'),
    );
    // Already waiting: no second line.
    expect(decideRequest('queued', ended('job_completed', 0), missing)).toEqual(applied('queued'));
    // More plates follow anyway: in production.
    expect(decideRequest('printing', ended('job_completed', 1), missing)).toEqual(applied('printing'));
    // The last open job is deleted instead of printed: the same.
    expect(decideRequest('printing', ended('job_removed', 0), missing)).toEqual(
      applied('queued', 'plate_missing'),
    );
  });

  it('a failed or cancelled job puts the request back in the queue with a line (the default)', () => {
    expect(FAILED_JOB_POLICY).toBe('requeue');
    expect(decideRequest('printing', ended('job_failed'), PRINTED)).toEqual(applied('queued', 'job_failed'));
    expect(decideRequest('printing', ended('job_cancelled', 2), PRINTED)).toEqual(
      applied('queued', 'job_cancelled'),
    );
    expect(decideRequest('done', ended('job_failed'), given({ hasCompletedJob: true }))).toEqual(
      applied('queued', 'job_failed'),
    );
    // A request that waits anyway gets no line.
    expect(decideRequest('queued', ended('job_failed'), PRINTED)).toEqual(applied('queued'));
  });

  it('a job that never printed leaves the request alone, whatever its status', () => {
    // A failed upload or start, or a cancel before the print: the app never saw the job start.
    const never = given({ sawStart: false, hasCompletedJob: true });
    for (const status of OPEN) {
      for (const event of [ended('job_failed'), ended('job_cancelled'), ended('job_cancelled', 1)]) {
        expect(decideRequest(status, event, never)).toEqual(applied(status));
        expect(decideRequest(status, event, never, 'keep')).toEqual(applied(status));
      }
    }
  });

  it('“failed” at the plate counts as a failed job; “came out well” changes nothing', () => {
    expect(decideRequest('done', outcome('bad'), given({ hasCompletedJob: true }))).toEqual(
      applied('queued', 'outcome_bad'),
    );
    expect(decideRequest('printing', outcome('bad'), PRINTED).status).toBe('queued');
    // The outcome is said of a print that was on the plate, whether or not the app saw it start.
    expect(decideRequest('done', outcome('bad'), given({ sawStart: false })).status).toBe('queued');
    for (const status of OPEN) {
      for (const context of EVERY_CONTEXT) {
        expect(decideRequest(status, outcome('good'), context)).toEqual(applied(status));
      }
    }
  });

  it('the other choice, keep: the status stays and only the line is written', () => {
    expect(decideRequest('printing', ended('job_failed'), PRINTED, 'keep')).toEqual(
      applied('printing', 'job_failed'),
    );
    expect(decideRequest('done', outcome('bad'), PRINTED, 'keep')).toEqual(applied('done', 'outcome_bad'));
    expect(decideRequest('queued', ended('job_cancelled'), PRINTED, 'keep')).toEqual(applied('queued'));
    // A missing plate keeps the request in production instead of re-queueing it.
    const missing = given({ plateMissing: true, hasCompletedJob: true });
    expect(decideRequest('printing', ended('job_completed', 0), missing, 'keep')).toEqual(
      applied('printing'),
    );
    expect(decideRequest('done', ended('job_completed', 0), missing, 'keep')).toEqual(applied('printing'));
    // Everything else is the same under both choices.
    for (const status of JOB_STATUSES) {
      for (const event of [started, ended('job_completed'), ended('job_completed', 1), outcome('good')]) {
        expect(decideRequest(status, event, PRINTED, 'keep')).toEqual(decideRequest(status, event, PRINTED));
      }
    }
  });

  it('a removed job ends a printing request whose last open job it was', () => {
    // Something of it was printed: complete.
    expect(decideRequest('printing', ended('job_removed', 0), given({ hasCompletedJob: true }))).toEqual(
      applied('done'),
    );
    // Nothing was: it waits again.
    expect(decideRequest('printing', ended('job_removed', 0), PRINTED)).toEqual(
      applied('queued', 'job_removed'),
    );
    // Other jobs are still to come, or the request is not in production: unchanged.
    const printed = given({ hasCompletedJob: true });
    expect(decideRequest('printing', ended('job_removed', 1), printed)).toEqual(applied('printing'));
    expect(decideRequest('queued', ended('job_removed', 0), printed)).toEqual(applied('queued'));
    expect(decideRequest('done', ended('job_removed', 0), PRINTED)).toEqual(applied('done'));
  });
});

describe('event types', () => {
  it('knows the job events and the notices of the contract, and nothing else', () => {
    expect([...BRIDGE_EVENT_TYPES]).toEqual([
      'job_started',
      'job_completed',
      'job_failed',
      'job_cancelled',
      'job_outcome',
      'job_removed',
      'print_finished',
      'print_paused',
      'hms_error',
    ]);
    expect(isBridgeEventType('job_started')).toBe(true);
    expect(isBridgeEventType('bed_cooled')).toBe(false);
  });
});

describe('a progress snapshot goes stale by the clock of the app', () => {
  const received = '2026-12-18T14:00:00Z';
  const after = (seconds: number) => new Date(Date.parse(received) + seconds * 1000);

  it('fresh up to the limit, stale after it', () => {
    expect(BRIDGE_LIMITS.progress_stale_seconds).toBe(120);
    expect(isProgressStale('printing', received, after(0))).toBe(false);
    expect(isProgressStale('printing', received, after(120))).toBe(false);
    expect(isProgressStale('printing', received, after(121))).toBe(true);
    expect(isProgressStale('paused', received, after(600))).toBe(true);
    expect(isProgressStale('preparing', received, after(600))).toBe(true);
  });

  it('the end of a job never goes stale', () => {
    for (const state of ['finished', 'failed', 'cancelled'] as const) {
      expect(isProgressStale(state, received, after(86_400))).toBe(false);
    }
  });

  it('a time it cannot read is stale', () => {
    expect(isProgressStale('printing', 'yesterday', after(0))).toBe(true);
  });
});
