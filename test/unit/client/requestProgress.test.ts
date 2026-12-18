// The live progress of a request on its page: what stands there in each state, when a snapshot stops being a
// fact, and how often the page asks.
import { describe, expect, it } from 'vitest';
import type { RequestProgress } from '../../../src/shared/requestProgress';
import {
  PROGRESS_POLL_MS,
  barTone,
  isFresh,
  pollsPerHour,
  progressPollInterval,
  progressView,
  type ProgressPollContext,
} from '../../../src/client/lib/requestProgress';

const T0 = Date.parse('2026-12-18T14:03:00Z');
const at = (seconds: number) => ({ fetchedAt: T0, now: T0 + seconds * 1000 });

function live(overrides: Partial<RequestProgress> = {}, progress: Record<string, unknown> | null = {}) {
  return {
    status: 'printing',
    progress:
      progress === null
        ? null
        : {
            job_id: 41,
            state: 'printing',
            percent: 42,
            layer: 120,
            total_layers: 300,
            remaining_minutes: 95,
            expected_end_at: '2026-12-18T15:38:00Z',
            captured_at: '2026-12-18T14:02:55Z',
            received_at: '2026-12-18T14:02:56Z',
            stale: false,
            ...progress,
          },
    age_seconds: 4,
    plate: 2,
    plates_done: 1,
    revision: 'r1',
    ...overrides,
  } as RequestProgress;
}

describe('what the card shows', () => {
  it('printing: every figure of the snapshot, the plate and the finished plates', () => {
    expect(progressView(live(), at(0))).toEqual({
      phase: 'printing',
      percent: 42,
      layer: { current: 120, total: 300 },
      remainingMinutes: 95,
      expectedEndAt: '2026-12-18T15:38:00Z',
      reportedAt: '2026-12-18T14:02:55Z',
      plate: 2,
      platesDone: 1,
    });
  });

  it('values the printer did not tell stay unknown, never 0', () => {
    const view = progressView(
      live({ plate: null }, { percent: null, layer: null, remaining_minutes: null, expected_end_at: null }),
      at(0),
    );
    expect(view).toMatchObject({
      phase: 'printing',
      percent: null,
      layer: null,
      remainingMinutes: null,
      expectedEndAt: null,
      plate: null,
    });
    expect(progressView(live({}, { total_layers: null }), at(0))?.layer).toEqual({
      current: 120,
      total: null,
    });
  });

  it('preparing: the state and no figure', () => {
    expect(progressView(live({}, { state: 'preparing', percent: 0, layer: 0 }), at(0))).toMatchObject({
      phase: 'preparing',
      percent: null,
      layer: null,
      remainingMinutes: null,
      expectedEndAt: null,
    });
  });

  it('paused: where the print stands, but no time left and no end – it waits at the printer', () => {
    expect(progressView(live({}, { state: 'paused' }), at(0))).toMatchObject({
      phase: 'paused',
      percent: 42,
      layer: { current: 120, total: 300 },
      remainingMinutes: null,
      expectedEndAt: null,
    });
  });

  it('no snapshot, a closed request: no card', () => {
    expect(progressView(undefined, at(0))).toBeNull();
    expect(progressView(live({}, null), at(0))).toBeNull();
    for (const status of ['picked_up', 'rejected'] as const) {
      expect(progressView(live({ status }), at(0))).toBeNull();
    }
  });

  it('a fresh snapshot shows whatever the status of the request says: the machine is printing it', () => {
    // The start of the job is reported a moment after the first snapshot, or a person set the status by hand.
    for (const status of ['queued', 'done'] as const) {
      expect(progressView(live({ status }), at(0))?.phase).toBe('printing');
    }
  });

  it('the end of a plate shows while the request is still in production, and only then', () => {
    for (const state of ['finished', 'failed', 'cancelled'] as const) {
      // An end never goes stale, however old.
      const view = progressView(live({ age_seconds: 9000 }, { state, percent: 100 }), at(5000));
      expect(view).toMatchObject({ phase: state, percent: null, layer: null, remainingMinutes: null });
      for (const status of ['queued', 'done'] as const) {
        expect(progressView(live({ status }, { state }), at(0))).toBeNull();
      }
    }
  });
});

describe('when a snapshot stops being a fact', () => {
  it('120 seconds after the app received it, counted on while the page shows it', () => {
    // 4 s old when it came: fresh for another 116 s.
    expect(isFresh(live(), at(0))).toBe(true);
    expect(isFresh(live(), at(116))).toBe(true);
    expect(isFresh(live(), at(117))).toBe(false);
    expect(progressView(live(), at(116))?.phase).toBe('printing');
    // No figure of it stands there afterwards: the page lost its connection and says so by itself.
    expect(progressView(live(), at(117))).toEqual({
      phase: 'stale',
      percent: null,
      layer: null,
      remainingMinutes: null,
      expectedEndAt: null,
      reportedAt: '2026-12-18T14:02:55Z',
      plate: 2,
      platesDone: 1,
    });
  });

  it('what the server calls stale is stale, also right after the answer', () => {
    expect(progressView(live({ age_seconds: 130 }, { stale: true }), at(0))?.phase).toBe('stale');
    expect(progressView(live({ age_seconds: 130 }), at(0))?.phase).toBe('stale');
    expect(progressView(live({ age_seconds: 5 }, { stale: true }), at(0))?.phase).toBe('stale');
    expect(isFresh(live({ age_seconds: null }), at(0))).toBe(false);
  });

  it('paused and preparing age like printing', () => {
    for (const state of ['paused', 'preparing'] as const) {
      expect(progressView(live({}, { state }), at(110))?.phase).toBe(state);
      expect(progressView(live({}, { state }), at(130))?.phase).toBe('stale');
    }
  });

  it('a clock of the device that jumps back does not make an old snapshot fresh', () => {
    expect(isFresh(live({ age_seconds: 119 }), { fetchedAt: T0, now: T0 - 60_000 })).toBe(true);
    expect(isFresh(live({ age_seconds: 121 }), { fetchedAt: T0, now: T0 - 60_000 })).toBe(false);
  });
});

describe('how often the open page asks', () => {
  const page: ProgressPollContext = { visible: true, printer: '3d', status: 'printing', phase: 'printing' };

  it('every 30 seconds while its request prints: 120 calls an hour', () => {
    expect(PROGRESS_POLL_MS.printing).toBe(30_000);
    expect(progressPollInterval(page)).toBe(30_000);
    expect(pollsPerHour(page)).toBe(120);
    // Also while it prepares or is paused, and when the status says printing before a snapshot came.
    for (const phase of ['preparing', 'paused', 'finished', null] as const) {
      expect(progressPollInterval({ ...page, phase })).toBe(30_000);
    }
    // The machine prints it although the status has not followed yet.
    expect(progressPollInterval({ ...page, status: 'queued', phase: 'printing' })).toBe(30_000);
  });

  it('half as often while the printer is silent', () => {
    expect(progressPollInterval({ ...page, phase: 'stale' })).toBe(60_000);
    expect(pollsPerHour({ ...page, phase: 'stale' })).toBe(60);
  });

  it('not at all for a request that waits, is done or closed, for paper, or in a hidden tab', () => {
    const silent: ProgressPollContext[] = [
      { ...page, status: 'queued', phase: null },
      { ...page, status: 'done', phase: null },
      { ...page, status: 'picked_up', phase: null },
      { ...page, status: 'rejected', phase: 'printing' },
      { ...page, printer: 'paper' },
      { ...page, visible: false },
      { ...page, visible: false, phase: 'stale' },
    ];
    for (const context of silent) {
      expect(progressPollInterval(context), JSON.stringify(context)).toBe(false);
      expect(pollsPerHour(context)).toBe(0);
    }
  });
});

describe('the bar', () => {
  it('takes the colour of the state', () => {
    expect(barTone('printing')).toBe('run');
    expect(barTone('preparing')).toBe('run');
    expect(barTone('paused')).toBe('warn');
    expect(barTone('finished')).toBe('ok');
    expect(barTone('failed')).toBe('bad');
    expect(barTone('cancelled')).toBe('quiet');
    expect(barTone('stale')).toBe('quiet');
  });
});
