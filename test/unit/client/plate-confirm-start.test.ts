import { describe, expect, it } from 'vitest';
import { BridgeError } from '../../../src/client/api/bridge';
import {
  confirmPlateAndStart,
  pickedStartJob,
  releaseRefusalBlockers,
  startableJobs,
  startFailureView,
  startOptionFacts,
  type ConfirmAndStartSteps,
} from '../../../src/client/lib/plateConfirmStart';
import type { BridgeJob, BridgePreflightResult } from '../../../src/shared/bridge';
import type { BridgePrintOutcome } from '../../../src/shared/printer';
import { DE, EN } from './messages';

const APP = 'https://queue.example.org';

const PASSED: BridgePreflightResult = {
  phase: 'release',
  status: 'passed',
  checked_at: '2026-12-18T09:00:00.000Z',
  blockers: [],
  warnings: [{ code: 'color_mismatch', scope: 'job', message: 'Filament 1 is white, slot A1 holds black.' }],
  print_mapping: { use_ams: true, ams_mapping: [0], ams_mapping2: [{ ams_id: 0, slot_id: 0 }] },
};

const BLOCKED: BridgePreflightResult = {
  phase: 'release',
  status: 'blocked',
  checked_at: '2026-12-18T09:05:00.000Z',
  blockers: [{ code: 'plate_type_mismatch', scope: 'job', message: 'File needs Textured PEI Plate.' }],
  warnings: [],
  print_mapping: null,
};

const BASE_JOB: BridgeJob = {
  id: 1,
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
  has_thumbnail: true,
  estimated_time_s: 5450,
  weight_grams: 26.91,
  plate_type: 'textured_plate',
  nozzle_diameter: 0.4,
  printer_model_id: 'N7',
  printer_model: 'Bambu Lab P2S',
  md5: null,
  filaments: [],
  objects: [],
  created_at: '2026-12-18T08:00:00.000Z',
  updated_at: '2026-12-18T09:00:00.000Z',
  started_at: null,
  finished_at: null,
  preflight_result: PASSED,
};

const makeJob = (overrides: Partial<BridgeJob> = {}): BridgeJob => ({ ...BASE_JOB, ...overrides });

const refusal = (message: string, details: { path: string; message: string }[] = []) =>
  new BridgeError('http', message, 409, 'conflict', details);

/** Steps that record their calls; each one fails when its entry in `fail` is set. */
function recordingSteps(fail: { release?: unknown; confirm?: unknown; hold?: unknown } = {}) {
  const calls: string[] = [];
  const steps: ConfirmAndStartSteps = {
    release: async (id) => {
      calls.push(`release ${id}`);
      if (fail.release) throw fail.release;
    },
    confirm: async (outcome?: BridgePrintOutcome) => {
      calls.push(`confirm ${outcome ?? '-'}`);
      if (fail.confirm) throw fail.confirm;
    },
    hold: async (id) => {
      calls.push(`hold ${id}`);
      if (fail.hold) throw fail.hold;
    },
  };
  return { calls, steps };
}

describe('startableJobs & pickedStartJob', () => {
  it('offers queued jobs on hold whose pre-flight passed and no cancel was asked for, in queue order', () => {
    const jobs = [
      makeJob({ id: 1, queue_position: 3 }),
      makeJob({ id: 2, queue_position: 1 }),
      makeJob({ id: 3, queue_position: 2, on_hold: false }),
      makeJob({ id: 4, queue_position: 4, preflight: 'blocked', preflight_result: BLOCKED }),
      makeJob({ id: 5, queue_position: 5, preflight: 'pending', preflight_result: null }),
      makeJob({ id: 6, queue_position: 6, cancel_requested: true }),
      makeJob({ id: 7, status: 'PRINTING', queue_position: null, on_hold: false }),
      makeJob({ id: 8, status: 'COMPLETED', queue_position: null }),
      makeJob({ id: 9, status: 'SOMETHING_NEW', queue_position: null }),
      makeJob({ id: 10, queue_position: 7, preflight: 'rechecking' }),
    ];
    expect(startableJobs(jobs).map((job) => job.id)).toEqual([2, 1]);
    expect(startableJobs([])).toEqual([]);
  });

  it('keeps a pick only while the job is still startable', () => {
    const startable = startableJobs([makeJob({ id: 1 }), makeJob({ id: 2, queue_position: 2 })]);
    expect(pickedStartJob(startable, 2)?.id).toBe(2);
    expect(pickedStartJob(startable, null)).toBeNull();
    // Released elsewhere, blocked meanwhile or deleted: no longer offered, so "only confirm".
    expect(pickedStartJob(startable, 9)).toBeNull();
  });
});

describe('startOptionFacts', () => {
  it('lists plate, estimated time and weight through the format helpers', () => {
    expect(startOptionFacts(BASE_JOB, EN, 'en')).toEqual(['Plate 1', '1 h 31 min', '27 g']);
    expect(startOptionFacts(makeJob({ plate: 2, weight_grams: 4.25 }), DE, 'de')).toEqual([
      'Platte 2',
      '1 h 31 min',
      '4,3 g',
    ]);
  });

  it('leaves out what the file does not say', () => {
    expect(startOptionFacts(makeJob({ estimated_time_s: null, weight_grams: null }), EN, 'en')).toEqual([
      'Plate 1',
    ]);
  });
});

describe('confirmPlateAndStart', () => {
  it('releases the job first, then confirms the plate with the chosen outcome', async () => {
    const { calls, steps } = recordingSteps();
    await expect(confirmPlateAndStart(4, 'good', steps)).resolves.toEqual({ step: 'started' });
    expect(calls).toEqual(['release 4', 'confirm good']);

    const plain = recordingSteps();
    await confirmPlateAndStart(4, undefined, plain.steps);
    expect(plain.calls).toEqual(['release 4', 'confirm -']);
  });

  it('never confirms the plate when the release is refused', async () => {
    const error = refusal('Pre-flight check has not passed yet.');
    const { calls, steps } = recordingSteps({ release: error });
    await expect(confirmPlateAndStart(4, 'bad', steps)).resolves.toEqual({ step: 'release_refused', error });
    expect(calls).toEqual(['release 4']);
  });

  it('puts the job back on hold when the confirmation fails after the release', async () => {
    const error = refusal('The printer is printing.');
    const { calls, steps } = recordingSteps({ confirm: error });
    await expect(confirmPlateAndStart(4, undefined, steps)).resolves.toEqual({
      step: 'confirm_failed',
      error,
      stillReleased: false,
    });
    expect(calls).toEqual(['release 4', 'confirm -', 'hold 4']);
  });

  it('says the job stays released when the hold fails too, and keeps the error of the confirmation', async () => {
    const error = new BridgeError('timeout', 'timeout');
    const { calls, steps } = recordingSteps({ confirm: error, hold: new BridgeError('network', 'network') });
    await expect(confirmPlateAndStart(4, undefined, steps)).resolves.toEqual({
      step: 'confirm_failed',
      error,
      stillReleased: true,
    });
    expect(calls).toEqual(['release 4', 'confirm -', 'hold 4']);
  });
});

describe('releaseRefusalBlockers', () => {
  it('takes the blockers from the refusal details (`preflight.<code>`)', () => {
    const error = refusal('Pre-flight check has not passed yet.', [
      { path: 'preflight.plate_type_mismatch', message: 'File needs Textured PEI Plate.' },
      { path: 'preflight.nozzle_mismatch', message: 'File needs a 0.6 mm nozzle.' },
      { path: 'body.outcome', message: 'Not a pre-flight blocker.' },
    ]);
    expect(releaseRefusalBlockers(error, BASE_JOB)).toEqual([
      'File needs Textured PEI Plate.',
      'File needs a 0.6 mm nozzle.',
    ]);
  });

  it("falls back to the job's fresh pre-flight result when the refusal carries none", () => {
    const blockedJob = makeJob({ preflight: 'blocked', preflight_result: BLOCKED });
    expect(releaseRefusalBlockers(refusal('Pre-flight check has not passed yet.'), blockedJob)).toEqual([
      'File needs Textured PEI Plate.',
    ]);
  });

  it('has none for a changed mapping, a job that is gone, or a failed request', () => {
    const mappingChanged = refusal('The filament mapping changed. Check it and release again.');
    expect(releaseRefusalBlockers(mappingChanged, BASE_JOB)).toEqual([]);
    expect(releaseRefusalBlockers(new BridgeError('http', 'Job 4 was not found.', 404), undefined)).toEqual(
      [],
    );
    expect(releaseRefusalBlockers(new BridgeError('network', 'network'), BASE_JOB)).toEqual([]);
  });
});

describe('startFailureView', () => {
  const job = { id: 1, filename: 'bracket.gcode.3mf' };

  it('names the refused job, keeps the plate unconfirmed and shows the bridge message with the blockers', () => {
    const error = refusal('Pre-flight check has not passed yet.', [
      { path: 'preflight.plate_type_mismatch', message: 'File needs Textured PEI Plate.' },
    ]);
    const view = startFailureView({ job, result: { step: 'release_refused', error } }, [], EN, APP);
    expect(view).toEqual({
      title: '“bracket.gcode.3mf” was not released. The plate is not confirmed.',
      message: 'Pre-flight check has not passed yet.',
      blockers: ['File needs Textured PEI Plate.'],
    });
    expect(startFailureView({ job, result: { step: 'release_refused', error } }, [], DE, APP).title).toBe(
      '„bracket.gcode.3mf“ wurde nicht freigegeben. Die Platte ist nicht bestätigt.',
    );
  });

  it('reads the blockers of the refused job from the latest queue when the refusal has none', () => {
    const jobs = [makeJob({ preflight: 'blocked', preflight_result: BLOCKED })];
    const view = startFailureView(
      { job, result: { step: 'release_refused', error: refusal('Pre-flight check has not passed yet.') } },
      jobs,
      EN,
      APP,
    );
    expect(view.blockers).toEqual(['File needs Textured PEI Plate.']);
  });

  it('tells whether a job whose confirmation failed is back on hold or could not be held again', () => {
    const error = refusal('Cannot confirm while the printer is printing.');
    const held = startFailureView(
      { job, result: { step: 'confirm_failed', error, stillReleased: false } },
      [],
      EN,
      APP,
    );
    expect(held).toEqual({
      title: 'The plate is not confirmed. “bracket.gcode.3mf” is back on hold.',
      message: 'Cannot confirm while the printer is printing.',
      blockers: [],
    });
    const released = startFailureView(
      { job, result: { step: 'confirm_failed', error, stillReleased: true } },
      [],
      DE,
      APP,
    );
    expect(released.title).toBe(
      '„bracket.gcode.3mf“ ließ sich nicht wieder zurückhalten. Sieh in der Warteschlange nach: Ein freigegebener Job startet, sobald die Platte als frei bestätigt ist.',
    );
  });

  it('shows a friendly title for a request that got no answer', () => {
    const view = startFailureView(
      {
        job,
        result: { step: 'confirm_failed', error: new BridgeError('network', 'network'), stillReleased: true },
      },
      [],
      EN,
      APP,
    );
    expect(view.message).toBe(EN.bridge.errors.network);
  });
});

describe('texts of the job choice', () => {
  it('has every text in EN and DE', () => {
    expect(EN.bridgeQueue.plateConfirmStartLabel).toBe('Start a job afterwards');
    expect(DE.bridgeQueue.plateConfirmStartLabel).toBe('Danach einen Auftrag starten');
    expect(EN.bridgeQueue.plateConfirmOnly).toBe('Only confirm the plate');
    expect(DE.bridgeQueue.plateConfirmOnly).toBe('Nur die Platte bestätigen');
    expect(EN.bridgeQueue.plateConfirmStartSubmit).toBe('Confirm and start');
    expect(DE.bridgeQueue.plateConfirmStartSubmit).toBe('Bestätigen und starten');
    expect(EN.bridgeQueue.plateConfirmStarted('bracket.gcode.3mf')).toBe(
      'Plate confirmed – “bracket.gcode.3mf” starts now.',
    );
    expect(DE.bridgeQueue.plateConfirmStarted('bracket.gcode.3mf')).toBe(
      'Platte bestätigt – „bracket.gcode.3mf“ startet jetzt.',
    );
  });
});
