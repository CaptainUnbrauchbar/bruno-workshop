// What a machine job of the bridge does to its request: every row of the contract's table
// (docs/BRIDGE_APP_CHANNEL.md in the umbrella repo, section 4.2), and when a progress snapshot is stale.
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_EVENT_TYPES,
  BRIDGE_LIMITS,
  FAILED_JOB_POLICY,
  decideRequest,
  isBridgeEventType,
  isProgressStale,
  type JobEventFacts,
} from '../../src/shared/bridgeRules';
import { JOB_STATUSES, type JobStatus } from '../../src/shared/jobs';

const OPEN: JobStatus[] = ['queued', 'printing', 'done'];
const started: JobEventFacts = { type: 'job_started' };
const ended = (type: 'job_completed' | 'job_failed' | 'job_cancelled' | 'job_removed', openJobs = 0) =>
  ({ type, openJobs }) satisfies JobEventFacts;
const outcome = (value: 'good' | 'bad') => ({ type: 'job_outcome', outcome: value }) satisfies JobEventFacts;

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

describe('a request follows its machine jobs', () => {
  it('a closed request never changes, whatever happens', () => {
    for (const status of ['picked_up', 'rejected'] as const) {
      for (const event of EVERY_EVENT) {
        for (const completed of [false, true]) {
          expect(decideRequest(status, event, completed)).toEqual({ closed: true, status, line: null });
        }
      }
    }
  });

  it('a started job makes an open request printing, also one that was done', () => {
    expect(decideRequest('queued', started, false)).toEqual({
      closed: false,
      status: 'printing',
      line: null,
    });
    expect(decideRequest('done', started, true).status).toBe('printing');
    expect(decideRequest('printing', started, false)).toEqual({
      closed: false,
      status: 'printing',
      line: null,
    });
  });

  it('a completed job completes the request only when the bridge holds no other job for it', () => {
    for (const status of OPEN) {
      expect(decideRequest(status, ended('job_completed', 0), false).status).toBe('done');
      expect(decideRequest(status, ended('job_completed', 1), false).status).toBe('printing');
      expect(decideRequest(status, ended('job_completed', 3), true).status).toBe('printing');
    }
    // Whether the app knows of a completed job plays no part: the bridge's count decides.
    expect(decideRequest('printing', ended('job_completed', 0), false)).toEqual(
      decideRequest('printing', ended('job_completed', 0), true),
    );
    expect(decideRequest('printing', ended('job_completed', 0), false).line).toBeNull();
  });

  it('a failed or cancelled job puts the request back in the queue with a line (the default)', () => {
    expect(FAILED_JOB_POLICY).toBe('requeue');
    expect(decideRequest('printing', ended('job_failed'), false)).toEqual({
      closed: false,
      status: 'queued',
      line: 'job_failed',
    });
    expect(decideRequest('printing', ended('job_cancelled', 2), true)).toEqual({
      closed: false,
      status: 'queued',
      line: 'job_cancelled',
    });
    expect(decideRequest('done', ended('job_failed'), true)).toEqual({
      closed: false,
      status: 'queued',
      line: 'job_failed',
    });
  });

  it('a job that failed before it printed leaves a waiting request alone', () => {
    for (const event of [ended('job_failed'), ended('job_cancelled'), outcome('bad')]) {
      expect(decideRequest('queued', event, false)).toEqual({ closed: false, status: 'queued', line: null });
    }
  });

  it('“failed” at the plate counts as a failed job; “came out well” changes nothing', () => {
    expect(decideRequest('done', outcome('bad'), true)).toEqual({
      closed: false,
      status: 'queued',
      line: 'outcome_bad',
    });
    expect(decideRequest('printing', outcome('bad'), false).status).toBe('queued');
    for (const status of OPEN) {
      expect(decideRequest(status, outcome('good'), true)).toEqual({ closed: false, status, line: null });
    }
  });

  it('the other choice, keep: the status stays and only the line is written', () => {
    expect(decideRequest('printing', ended('job_failed'), false, 'keep')).toEqual({
      closed: false,
      status: 'printing',
      line: 'job_failed',
    });
    expect(decideRequest('done', outcome('bad'), true, 'keep')).toEqual({
      closed: false,
      status: 'done',
      line: 'outcome_bad',
    });
    expect(decideRequest('queued', ended('job_cancelled'), false, 'keep').line).toBeNull();
    // Everything else is the same under both choices.
    for (const status of JOB_STATUSES) {
      for (const event of [started, ended('job_completed'), ended('job_completed', 1), outcome('good')]) {
        expect(decideRequest(status, event, true, 'keep')).toEqual(decideRequest(status, event, true));
      }
    }
  });

  it('a removed job ends a printing request whose last open job it was', () => {
    // Something of it was printed: complete.
    expect(decideRequest('printing', ended('job_removed', 0), true)).toEqual({
      closed: false,
      status: 'done',
      line: null,
    });
    // Nothing was: it waits again.
    expect(decideRequest('printing', ended('job_removed', 0), false)).toEqual({
      closed: false,
      status: 'queued',
      line: 'job_removed',
    });
    // Other jobs are still to come, or the request is not in production: unchanged.
    expect(decideRequest('printing', ended('job_removed', 1), true).status).toBe('printing');
    expect(decideRequest('queued', ended('job_removed', 0), true).status).toBe('queued');
    expect(decideRequest('done', ended('job_removed', 0), false).status).toBe('done');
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
