import { describe, expect, it } from 'vitest';
import { BridgeError, bridgeApi, isBridgeJob, releaseRequestBody } from '../../../src/client/api/bridge';
import { filamentTargetView, releaseRefusal, withJob } from '../../../src/client/lib/bridgeQueue';
import {
  BridgeJobSchema,
  BridgeReleaseConflictSchema,
  BridgeReleaseRequestSchema,
  type BridgeJob,
  type BridgePreflightResult,
  type BridgeQueueOverview,
} from '../../../src/shared/bridge';

const SETTINGS = { url: 'https://bridge.example.net', token: 'test-token-'.padEnd(43, 'x') };

const RESULT: BridgePreflightResult = {
  phase: 'release',
  status: 'passed',
  checked_at: '2026-12-18T19:00:00.000Z',
  blockers: [],
  warnings: [],
  print_mapping: { use_ams: true, ams_mapping: [0, 1], ams_mapping2: [] },
  filaments: [
    { filament_id: 1, target_material: 'PLA', target_color_hex: '#ff0000ff' },
    { filament_id: 2, target_material: 'PETG', target_color_hex: null },
  ],
};

const JOB: BridgeJob = {
  id: 4,
  request_id: null,
  filename: 'bracket.gcode.3mf',
  plate: 1,
  status: 'QUEUED',
  queue_position: 1,
  on_hold: true,
  preflight: 'passed',
  cancel_requested: false,
  failure_reason: null,
  outcome: null,
  requeued_from: null,
  has_thumbnail: false,
  estimated_time_s: null,
  weight_grams: null,
  plate_type: null,
  nozzle_diameter: null,
  printer_model_id: null,
  printer_model: null,
  md5: null,
  filaments: [
    { id: 1, type: 'PLA', color_hex: '#00AE42', tray_info_idx: null, used_grams: 10, used_meters: null },
    { id: 2, type: 'PLA', color_hex: '#FFFFFF', tray_info_idx: null, used_grams: 2, used_meters: null },
  ],
  objects: [],
  created_at: '2026-12-18T18:00:00.000Z',
  updated_at: '2026-12-18T19:00:00.000Z',
  started_at: null,
  finished_at: null,
  preflight_result: RESULT,
  preflight_fingerprint: '3fa29c1b07.5d1e08a4c2.9b0c2d4e11',
};

const CHANGED: BridgeJob = {
  ...JOB,
  preflight_fingerprint: '77aa.5d1e08a4c2.9b0c2d4e11',
  preflight_result: {
    ...RESULT,
    warnings: [{ code: 'color_mismatch', scope: 'filament', message: 'A1 holds red, the file wants green.' }],
  },
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function refusal(promise: Promise<unknown>): Promise<BridgeError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BridgeError) return error;
    throw error;
  }
  throw new Error('expected the release to be refused');
}

describe('the contract of a release for what was seen', () => {
  const jobs: [string, unknown][] = [
    ['with the fingerprint and slot values', JOB],
    [
      'an older bridge: neither',
      { ...JOB, preflight_fingerprint: undefined, preflight_result: { ...RESULT, filaments: undefined } },
    ],
    [
      'a filament without a mapped slot',
      { ...JOB, preflight_result: { ...RESULT, filaments: [{ filament_id: 1 }] } },
    ],
    ['a fingerprint that is no string', { ...JOB, preflight_fingerprint: 42 }],
    [
      'a filament entry without its id',
      { ...JOB, preflight_result: { ...RESULT, filaments: [{ target_material: 'PLA' }] } },
    ],
  ];
  it.each(jobs)('the job guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isBridgeJob(sample)).toBe(BridgeJobSchema.safeParse(sample).success);
  });

  it('sends the value it was shown as the body, and no body without one', () => {
    const body = releaseRequestBody(JOB.preflight_fingerprint);
    expect(body).toEqual({ preflight_fingerprint: JOB.preflight_fingerprint });
    expect(BridgeReleaseRequestSchema.safeParse(body).success).toBe(true);
    expect(releaseRequestBody(undefined)).toBeUndefined();
    expect(releaseRequestBody('')).toBeUndefined();
  });

  it('posts the fingerprint as JSON, and nothing for an older bridge', async () => {
    const calls: { body: unknown; type: string | null }[] = [];
    const fetch = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      calls.push({
        body: typeof init.body === 'string' ? JSON.parse(init.body) : null,
        type: headers.get('Content-Type'),
      });
      return json(200, { ...JOB, on_hold: false });
    }) as typeof globalThis.fetch;
    await bridgeApi.releaseJob(SETTINGS, 4, JOB.preflight_fingerprint, { fetch });
    await bridgeApi.releaseJob(SETTINGS, 4, undefined, { fetch });
    expect(calls).toEqual([
      { body: { preflight_fingerprint: JOB.preflight_fingerprint }, type: 'application/json' },
      { body: null, type: null },
    ]);
  });
});

describe('a refused release', () => {
  const conflict = {
    error: { code: 'conflict', message: 'The pre-flight changed: A1 holds another spool.' },
    job: CHANGED,
  };

  it('keeps the job of a 409 conflict, and shows it at once', async () => {
    expect(BridgeReleaseConflictSchema.safeParse(conflict).success).toBe(true);
    const fetch = (async () => json(409, conflict)) as typeof globalThis.fetch;
    const error = await refusal(bridgeApi.releaseJob(SETTINGS, 4, JOB.preflight_fingerprint, { fetch }));
    expect(error.job).toEqual(CHANGED);
    expect(releaseRefusal(error)).toEqual({ kind: 'changed', job: CHANGED, message: conflict.error.message });

    const overview: BridgeQueueOverview = {
      plate: { state: 'clear', since: '2026-12-18T18:00:00.000Z', type: null, last_job_id: null },
      decision: { action: 'wait', reason: 'nothing_released' },
      jobs: [{ ...JOB, id: 3 }, JOB],
    };
    const next = withJob(overview, CHANGED);
    expect(next.jobs[1]).toBe(CHANGED);
    expect(next.jobs[0]).toBe(overview.jobs[0]);
    // A job the list no longer holds is not added.
    expect(withJob(overview, { ...CHANGED, id: 99 })).toBe(overview);
  });

  it('keeps a blocked release (preflight.<code> details) and every other refusal as before', async () => {
    const blocked = new BridgeError('http', 'Blocked.', 409, 'conflict', [
      { path: 'preflight.plate_type_mismatch', message: 'Wrong plate.' },
    ]);
    expect(releaseRefusal(blocked)).toEqual({ kind: 'blocked' });
    expect(releaseRefusal(new BridgeError('http', 'Not queued.', 409, 'conflict'))).toEqual({
      kind: 'other',
    });
    expect(releaseRefusal(new BridgeError('http', 'Gone.', 404, 'not_found'))).toEqual({ kind: 'other' });
    expect(releaseRefusal(new Error('x'))).toEqual({ kind: 'other' });
    // A `job` that does not pass the guard is not taken.
    const fetch = (async () => json(409, { ...conflict, job: { id: 'x' } })) as typeof globalThis.fetch;
    const error = await refusal(bridgeApi.releaseJob(SETTINGS, 4, JOB.preflight_fingerprint, { fetch }));
    expect(error.job).toBeNull();
    expect(releaseRefusal(error)).toEqual({ kind: 'other' });
  });
});

describe('file colour → slot colour on the mapping chips', () => {
  it('draws what the mapped slot held, its material only when it differs', () => {
    expect(filamentTargetView(JOB.filaments[0]!, RESULT)).toEqual({ color: '#FF0000FF', material: null });
    expect(filamentTargetView(JOB.filaments[1]!, RESULT)).toEqual({ color: null, material: 'PETG' });
  });

  it('draws nothing without the values (an older bridge, no mapped slot, nothing reported)', () => {
    expect(filamentTargetView(JOB.filaments[0]!, { ...RESULT, filaments: undefined })).toBeNull();
    expect(filamentTargetView(JOB.filaments[0]!, null)).toBeNull();
    expect(filamentTargetView(JOB.filaments[0]!, { ...RESULT, filaments: [{ filament_id: 1 }] })).toBeNull();
    expect(
      filamentTargetView(JOB.filaments[0]!, {
        ...RESULT,
        filaments: [{ filament_id: 1, target_material: null, target_color_hex: 'red' }],
      }),
    ).toBeNull();
  });
});
