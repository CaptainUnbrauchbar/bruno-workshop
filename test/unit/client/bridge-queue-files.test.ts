import { describe, expect, it } from 'vitest';
import { isBridgeJob, isBridgeQueueOverview } from '../../../src/client/api/bridge';
import { endedJobsCount, jobActions } from '../../../src/client/lib/bridgeQueue';
import {
  BridgeJobSchema,
  BridgeQueueOverviewSchema,
  type BridgeJob,
  type BridgeQueueOverview,
} from '../../../src/shared/bridge';
import { DE, EN } from './messages';

const ENDED: BridgeJob = {
  id: 7,
  request_id: null,
  filename: 'bracket.gcode.3mf',
  plate: 1,
  status: 'COMPLETED',
  queue_position: null,
  on_hold: false,
  preflight: 'passed',
  cancel_requested: false,
  failure_reason: null,
  outcome: 'good',
  requeued_from: null,
  has_thumbnail: true,
  estimated_time_s: 600,
  weight_grams: 12,
  plate_type: 'textured_plate',
  nozzle_diameter: 0.4,
  printer_model_id: 'N7',
  printer_model: 'Bambu Lab P2S',
  md5: null,
  filaments: [],
  objects: [],
  created_at: '2026-12-18T10:00:00.000Z',
  updated_at: '2026-12-18T11:00:00.000Z',
  started_at: '2026-12-18T10:05:00.000Z',
  finished_at: '2026-12-18T11:00:00.000Z',
};

const OVERVIEW: BridgeQueueOverview = {
  plate: { state: 'occupied', since: '2026-12-18T11:00:00.000Z', type: null, last_job_id: 7 },
  decision: { action: 'wait', reason: 'plate_occupied' },
  jobs: [ENDED],
};

describe('jobs whose file is gone (has_file, ended_total)', () => {
  const samples: [string, unknown][] = [
    ['an older bridge: no has_file', ENDED],
    ['the file kept', { ...ENDED, has_file: true }],
    ['the file gone', { ...ENDED, has_file: false }],
    ['has_file as text', { ...ENDED, has_file: 'no' }],
    ['has_file null', { ...ENDED, has_file: null }],
  ];
  it.each(samples)('the job guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isBridgeJob(sample)).toBe(BridgeJobSchema.safeParse(sample).success);
  });

  const lists: [string, unknown][] = [
    ['an older bridge: no ended_total', OVERVIEW],
    ['with ended_total', { ...OVERVIEW, ended_total: 132 }],
    ['ended_total 0', { ...OVERVIEW, ended_total: 0 }],
    ['a negative ended_total', { ...OVERVIEW, ended_total: -1 }],
    ['ended_total as text', { ...OVERVIEW, ended_total: '132' }],
  ];
  it.each(lists)('the queue guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isBridgeQueueOverview(sample)).toBe(BridgeQueueOverviewSchema.safeParse(sample).success);
  });

  it('offers "queue again" only while the bridge keeps the file, and says why not', () => {
    expect(jobActions(ENDED, 0, EN).requeue).toEqual({ enabled: true, reason: null });
    expect(jobActions({ ...ENDED, has_file: true }, 0, EN).requeue).toEqual({ enabled: true, reason: null });
    expect(jobActions({ ...ENDED, has_file: false }, 0, EN).requeue).toEqual({
      enabled: false,
      reason: EN.bridgeQueue.reasons.fileGone,
    });
    expect(jobActions({ ...ENDED, has_file: false }, 0, DE).requeue?.reason).toMatch(/erneut hoch/);
    // Deleting the ended job stays possible.
    expect(jobActions({ ...ENDED, has_file: false }, 0, EN).delete).toEqual({ enabled: true, reason: null });
  });

  it('counts the ended jobs by ended_total, and how many the list leaves out', () => {
    expect(endedJobsCount(50, 132)).toEqual({ total: 132, hidden: 82 });
    expect(endedJobsCount(12, 12)).toEqual({ total: 12, hidden: 0 });
    // An older bridge lists all of them.
    expect(endedJobsCount(70, undefined)).toEqual({ total: 70, hidden: 0 });
    // The job on the plate is listed whatever its rank: never fewer than listed.
    expect(endedJobsCount(51, 50)).toEqual({ total: 51, hidden: 0 });
    expect(EN.bridgeQueue.endedNewest('50', '132')).toContain('50 of 132');
  });
});
