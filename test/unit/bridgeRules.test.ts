// What a machine job of the bridge does to its request: every row of the contract's table
// (docs/BRIDGE_APP_CHANNEL.md in the umbrella repo, section 4.2), and when a progress snapshot is stale.
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_EVENT_TYPES,
  BRIDGE_LIMITS,
  FAILED_JOB_POLICY,
  IGNORE_REASONS,
  decideRequest,
  hasMissingPart,
  isBridgeEventType,
  isProgressStale,
  type JobEventFacts,
  type PlateJob,
  type RemovedJob,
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
  lateStart: false,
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
  it('a start that arrives after the end of its job changes nothing and says so', () => {
    for (const status of OPEN) {
      for (const context of [...EVERY_CONTEXT, given({ setByHandSince: true })]) {
        expect(decideRequest(status, started, { ...context, lateStart: true })).toEqual(
          applied(status, 'start_after_end'),
        );
      }
    }
    // A closed request stays closed, as for every event.
    expect(decideRequest('picked_up', started, given({ lateStart: true })).ignore).toBe('request_closed');
    // Only a start: the end of a job the app has ended already runs the rule as ever.
    expect(decideRequest('printing', ended('job_completed'), given({ lateStart: true }))).toEqual(
      applied('done'),
    );
  });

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

  it('a job that never printed leaves the request alone while anything else is open, or it is not printing', () => {
    // A failed upload or start, or a cancel before the print: the app never saw the job start.
    for (const never of [
      given({ sawStart: false, hasCompletedJob: true }),
      given({ sawStart: false, hasCompletedJob: false }),
    ]) {
      // Other jobs of the request are still queued or running: whatever its status.
      for (const status of OPEN) {
        for (const event of [ended('job_failed', 1), ended('job_cancelled', 1), ended('job_failed', 3)]) {
          expect(decideRequest(status, event, never)).toEqual(applied(status));
          expect(decideRequest(status, event, never, 'keep')).toEqual(applied(status));
        }
      }
      // Nothing else is open, but the request is not in production: a finished or waiting one stays.
      for (const status of ['queued', 'done'] as const) {
        for (const event of [ended('job_failed'), ended('job_cancelled')]) {
          expect(decideRequest(status, event, never)).toEqual(applied(status));
          expect(decideRequest(status, event, never, 'keep')).toEqual(applied(status));
        }
      }
    }
  });

  it('but it does not leave a request printing with nothing printing: back to the queue, with its own line', () => {
    // Plate 1 is finished and the request waits for plate 2; the job of plate 2 never starts, and the bridge
    // holds nothing else for the request (`open_jobs` 0).
    for (const never of [
      given({ sawStart: false, hasCompletedJob: true }),
      given({ sawStart: false, hasCompletedJob: false, plateMissing: true }),
    ]) {
      for (const event of [ended('job_failed'), ended('job_cancelled')]) {
        expect(decideRequest('printing', event, never)).toEqual(applied('queued', 'not_started'));
        // The other choice for failed jobs: the status stays, the line says it.
        expect(decideRequest('printing', event, never, 'keep')).toEqual(applied('printing', 'not_started'));
      }
    }
    // A job that did print keeps the lines of a failed print.
    expect(decideRequest('printing', ended('job_failed'), PRINTED)).toEqual(applied('queued', 'job_failed'));
    expect(decideRequest('printing', ended('job_cancelled'), PRINTED)).toEqual(
      applied('queued', 'job_cancelled'),
    );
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
    // A missing part keeps the request in production instead of re-queueing it.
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

describe('which parts of a request are missing', () => {
  // Times are minutes of one day; ids grow in the order the jobs were queued.
  const t = (minutes: number) =>
    `2026-12-18T${String(10 + Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}:00Z`;
  const FILE = 'bracket.gcode.3mf';
  /** A job of plate `plate` that started at `start`. */
  const job = (id: number, start: number, plate = 1, filename: string | null = FILE): PlateJob => ({
    id,
    filename,
    plate,
    at: t(start),
    good: false,
    lost: null,
  });
  const good = (id: number, start: number, plate = 1, filename: string | null = FILE): PlateJob => ({
    ...job(id, start, plate, filename),
    good: true,
  });
  /** A job that printed and failed at `end`, with `open` other jobs queued at that moment. */
  const lost = (id: number, start: number, end: number, open: number, plate = 1): PlateJob => ({
    ...job(id, start, plate),
    lost: { at: t(end), knownAt: t(end), openJobs: open },
  });
  const missing = (jobs: PlateJob[], removed: RemovedJob[] = [], since: string | null = null) =>
    hasMissingPart(jobs, removed, since);

  it('nothing was lost: nothing is missing', () => {
    expect(missing([])).toBe(false);
    expect(missing([good(41, 0), good(42, 30, 2), job(43, 60, 3)])).toBe(false);
  });

  it('one plate, failed and printed again as a new job: made good', () => {
    // Nothing else was queued when it failed, so the job that follows was queued after the failure.
    expect(missing([lost(41, 0, 10, 0)])).toBe(true);
    expect(missing([lost(41, 0, 10, 0), job(42, 20)])).toBe(true); // the reprint still runs
    expect(missing([lost(41, 0, 10, 0), good(42, 20)])).toBe(false);
  });

  it('two copies queued as two jobs, the first fails: the second copy does not make up for it', () => {
    // When copy 1 failed, copy 2 was queued already (`open_jobs` 1).
    const failed = lost(41, 0, 10, 1);
    expect(missing([failed, good(42, 20)])).toBe(true);
    // A third job, queued after the failure, is the replacement.
    expect(missing([failed, good(42, 20), job(43, 60)])).toBe(true);
    expect(missing([failed, good(42, 20), good(43, 60)])).toBe(false);
    // The order of printing does not matter, only the order of queueing: the reprint may run first.
    expect(missing([failed, good(43, 20), good(42, 60)])).toBe(false);
    // While the job that was queued at the loss has not shown itself, the app cannot tell which one it sees:
    // it holds back. The bridge decides the moment anyway – it reports `open_jobs` 0 only after that job.
    expect(missing([failed, good(43, 20)])).toBe(true);
  });

  it('two copies, the second fails after the first is finished: one job more makes it good', () => {
    const jobs = [good(41, 0), lost(42, 30, 40, 0)];
    expect(missing(jobs)).toBe(true);
    expect(missing([...jobs, good(43, 50)])).toBe(false);
  });

  it('three copies: every lost one needs a replacement of its own', () => {
    // Copies 1 and 2 fail, copy 3 is fine: two parts are missing.
    const two = [lost(41, 0, 10, 2), lost(42, 20, 30, 1), good(43, 40)];
    expect(missing(two)).toBe(true);
    // One reprint makes good one of them, not both.
    expect(missing([...two, good(44, 60)])).toBe(true);
    expect(missing([...two, good(44, 60), good(45, 80)])).toBe(false);
    // A reprint that fails as well needs its own replacement.
    const again = [...two, lost(44, 60, 70, 0), good(45, 80)];
    expect(missing(again)).toBe(true);
    expect(missing([...again, good(46, 100)])).toBe(true);
    expect(missing([...again, good(46, 100), good(47, 120)])).toBe(false);

    // Copy 1 fails, copies 2 and 3 are fine: one part is missing until a fourth job completes.
    const one = [lost(41, 0, 10, 2), good(42, 20), good(43, 40)];
    expect(missing(one)).toBe(true);
    expect(missing([...one, good(44, 60)])).toBe(false);
  });

  it('only a job of the same file and plate is a replacement', () => {
    // Plate 1 fails with plate 2 queued; plate 2 is fine.
    const jobs = [lost(41, 0, 10, 1), good(42, 20, 2)];
    expect(missing(jobs)).toBe(true);
    // Another plate, or the same plate of another file, queued afterwards: no replacement.
    expect(missing([...jobs, good(43, 40, 2)])).toBe(true);
    expect(missing([...jobs, good(43, 40, 1, 'other.gcode.3mf')])).toBe(true);
    expect(missing([...jobs, good(43, 40, 1)])).toBe(false);
    // The reprint of plate 1 may run before plate 2: plate 2 was the one that was queued anyway.
    expect(missing([lost(41, 0, 10, 1), good(43, 20, 1), good(42, 50, 2)])).toBe(false);
  });

  it('a job that was queued at the loss and then removed, or never started, still was one of the planned', () => {
    // Plate 1 fails with plate 2 queued; plate 2 is taken out of the queue, plate 1 is printed again.
    const failed = lost(41, 0, 10, 1);
    expect(missing([failed, good(43, 30)], [{ id: 42, at: t(15) }])).toBe(false);
    // Without knowing of the removal the reprint would look like the job that was queued anyway.
    expect(missing([failed, good(43, 30)])).toBe(true);
    // The planned job failed before it printed: it shows itself by its end.
    const neverStarted: PlateJob = { ...job(42, 0, 2), at: t(15) };
    expect(missing([failed, neverStarted, good(43, 30)])).toBe(false);
    // A job removed before the loss was not among the open ones.
    expect(missing([failed, good(43, 30)], [{ id: 40, at: t(5) }])).toBe(true);
  });

  it('a job that ended before the loss cannot make it good', () => {
    // The good copy was printed first; the failure of the second copy came later.
    expect(missing([good(41, 0), lost(42, 30, 40, 0)])).toBe(true);
    // A job the app knows nothing of the time of follows no loss.
    expect(missing([lost(41, 0, 10, 0), { ...good(42, 20), at: null }])).toBe(true);
  });

  it('a loss a person has answered since does not count', () => {
    const jobs = [lost(41, 0, 10, 1), good(42, 20)];
    expect(missing(jobs, [], null)).toBe(true);
    expect(missing(jobs, [], t(5))).toBe(true);
    expect(missing(jobs, [], t(10))).toBe(true); // the same moment: the loss counts
    expect(missing(jobs, [], t(11))).toBe(false);
    // A job called bad is lost from the moment that was said, not from the end of its print.
    const bad: PlateJob = { ...job(41, 0), lost: { at: t(30), knownAt: t(45), openJobs: 0 } };
    expect(missing([bad], [], t(40))).toBe(true);
    expect(missing([bad], [], t(50))).toBe(false);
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
      'print_failed',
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
