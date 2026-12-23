import { describe, expect, it } from 'vitest';
import {
  BridgeError,
  bridgeApi,
  isBridgeJob,
  isBridgePlateStatus,
  isBridgeQueueOverview,
} from '../../../src/client/api/bridge';
import {
  bridgeActionErrorMessage,
  canConfirmPlate,
  cancelDialogTexts,
  cancelToast,
  describeQueueDecision,
  failureReasonText,
  filamentSlotDisplay,
  holdReasonText,
  isPlateType,
  jobActions,
  jobStartingAfterClear,
  jobWaitingForPlate,
  jobStatusView,
  outcomeView,
  preflightView,
  jobDurationText,
  jobWeightText,
  partitionBridgeJobs,
  plateTypeLabel,
  QUEUE_POLL_MS,
  queuePollInterval,
  queuePollStopped,
  supportsPreflightCheck,
  withBusyJob,
} from '../../../src/client/lib/bridgeQueue';
import {
  BridgeJobSchema,
  BridgePlateStatusSchema,
  BridgeQueueOverviewSchema,
  type BridgeJob,
  type BridgePlateStatus,
  type BridgePreflightResult,
  type BridgePrintMapping,
  type BridgeQueueOverview,
  type PrinterSnapshot,
} from '../../../src/shared/bridge';
import {
  BRIDGE_HOLD_REASONS,
  BRIDGE_WAIT_REASONS,
  PLATE_TYPE_NAMES,
  PLATE_TYPES,
} from '../../../src/shared/printer';
import { DE, EN } from './messages';

const SETTINGS = { url: 'https://bridge.example.net', token: 'test-token-'.padEnd(43, 'x') };
const APP = 'https://queue.example.org';

const PLATE: BridgePlateStatus = {
  state: 'unknown',
  since: '2026-12-17T14:00:00.000Z',
  type: 'textured_plate',
  last_job_id: null,
};

const MAPPING_AMS: BridgePrintMapping = {
  use_ams: true,
  ams_mapping: [0, 5, -1],
  ams_mapping2: [
    { ams_id: 0, slot_id: 0 },
    { ams_id: 1, slot_id: 1 },
    { ams_id: 255, slot_id: 255 },
  ],
};

const PREFLIGHT_PASSED: BridgePreflightResult = {
  phase: 'release',
  status: 'passed',
  checked_at: '2026-12-17T14:05:00.000Z',
  blockers: [],
  warnings: [
    {
      code: 'low_filament',
      scope: 'moment',
      message: 'Slot A1 has little filament left.',
    },
  ],
  print_mapping: MAPPING_AMS,
};

const PREFLIGHT_BLOCKED: BridgePreflightResult = {
  phase: 'release',
  status: 'blocked',
  checked_at: '2026-12-17T14:05:00.000Z',
  blockers: [
    {
      code: 'plate_type_mismatch',
      scope: 'moment',
      message: 'File needs Textured PEI Plate, bed has Smooth PEI.',
    },
  ],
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
  md5: '6C196557369032C6C4DD846594A41BD5',
  filaments: [
    {
      id: 1,
      type: 'PLA',
      color_hex: '#FFFFFF',
      tray_info_idx: 'GFL99',
      used_grams: 15.89,
      used_meters: 5.0,
    },
    {
      id: 2,
      type: 'PETG',
      color_hex: '#1A1A1AFF',
      tray_info_idx: 'OFu1evlr',
      used_grams: 11.02,
      used_meters: 3.4,
    },
  ],
  objects: [{ id: 139, name: 'Bracket', skipped: false, bbox: [10, 20, 80, 90] }],
  created_at: '2026-12-17T14:00:00.000Z',
  updated_at: '2026-12-17T14:05:00.000Z',
  started_at: null,
  finished_at: null,
};

const makeJob = (overrides: Partial<BridgeJob> = {}): BridgeJob => ({ ...BASE_JOB, ...overrides });

const OVERVIEW: BridgeQueueOverview = {
  plate: PLATE,
  decision: { action: 'wait', reason: 'plate_unknown' },
  jobs: [makeJob({ preflight_result: PREFLIGHT_PASSED })],
};

const IDLE_SNAPSHOT: PrinterSnapshot = {
  schema_version: 1,
  generated_at: '2026-12-17T14:05:00.000Z',
  source: 'simulation',
  connection: {
    reachable: true,
    since: '2026-12-17T14:00:00.000Z',
    last_report_at: '2026-12-17T14:05:00.000Z',
  },
  state: 'idle',
  job: null,
  temperatures: {
    nozzle: { current: 24, target: 0 },
    bed: { current: 23, target: 0 },
    chamber: { current: 24, target: null },
  },
  ams: [],
  external_spool: null,
  plate: { state: 'unknown', since: '2026-12-17T14:00:00.000Z', type: 'textured_plate' },
  firmware: { printer: '01.02.00.00' },
  usb_stick: true,
  door_open: false,
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

async function failure(promise: Promise<unknown>): Promise<BridgeError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BridgeError) return error;
    throw error;
  }
  throw new Error('expected the call to fail');
}

describe('bridge queue & plate: schema and runtime guard agreement', () => {
  it('accepts jobs without preflight_result, with preflight_result: null, and with full preflight_result', () => {
    const legacyJob = makeJob();
    const pendingJob = makeJob({ preflight: 'pending', preflight_result: null });
    const checkedJob = makeJob({ preflight_result: PREFLIGHT_PASSED });
    const blockedJob = makeJob({ preflight: 'blocked', preflight_result: PREFLIGHT_BLOCKED });

    for (const job of [legacyJob, pendingJob, checkedJob, blockedJob]) {
      expect(BridgeJobSchema.safeParse(job).success).toBe(true);
      expect(isBridgeJob(job)).toBe(true);
    }

    const overview: BridgeQueueOverview = {
      plate: PLATE,
      decision: { action: 'start', job_id: 1 },
      jobs: [legacyJob, pendingJob, checkedJob, blockedJob],
    };
    expect(BridgeQueueOverviewSchema.safeParse(overview).success).toBe(true);
    expect(isBridgeQueueOverview(overview)).toBe(true);
  });

  const plateSamples: [string, unknown][] = [
    ['valid plate status', PLATE],
    ['plate with null type and last_job_id', { ...PLATE, type: null, last_job_id: 4 }],
    ['unknown future plate type string', { ...PLATE, type: 'custom_plate' }],
    ['invalid plate state', { ...PLATE, state: 'dirty' }],
    ['last_job_id 0', { ...PLATE, last_job_id: 0 }],
    ['empty since', { ...PLATE, since: '' }],
    ['null', null],
  ];

  it.each(plateSamples)('plate guard agrees with zod schema: %s', (_name, sample) => {
    expect(isBridgePlateStatus(sample)).toBe(BridgePlateStatusSchema.safeParse(sample).success);
  });

  const jobSamples: [string, unknown][] = [
    ['valid legacy job without preflight_result', BASE_JOB],
    ['valid job with null preflight_result', { ...BASE_JOB, preflight_result: null }],
    ['valid job with passed preflight_result', { ...BASE_JOB, preflight_result: PREFLIGHT_PASSED }],
    ['valid job with blocked preflight_result', { ...BASE_JOB, preflight_result: PREFLIGHT_BLOCKED }],
    [
      'valid ended job with outcome & failure_reason',
      { ...BASE_JOB, status: 'FAILED', queue_position: null, failure_reason: 'print_failed', outcome: 'bad' },
    ],
    ['extra unknown field (forward compatible)', { ...BASE_JOB, future_field: true }],
    ['unknown job status (newer bridge)', { ...BASE_JOB, status: 'WARMING' }],
    ['empty job status', { ...BASE_JOB, status: '' }],
    ['numeric job status', { ...BASE_JOB, status: 3 }],
    ['unknown preflight state (newer bridge)', { ...BASE_JOB, preflight: 'ok' }],
    ['queue_position 0', { ...BASE_JOB, queue_position: 0 }],
    ['unknown failure_reason (newer bridge)', { ...BASE_JOB, failure_reason: 'exploded' }],
    ['unknown outcome (newer bridge)', { ...BASE_JOB, outcome: 'meh' }],
    ['hold_reason upload_failed', { ...BASE_JOB, hold_reason: 'upload_failed' }],
    ['hold_reason null', { ...BASE_JOB, hold_reason: null }],
    ['unknown hold_reason (newer bridge)', { ...BASE_JOB, hold_reason: 'cosmic_rays' }],
    ['hold_reason not a string', { ...BASE_JOB, hold_reason: 1 }],
    ['id 0', { ...BASE_JOB, id: 0 }],
    ['negative weight', { ...BASE_JOB, weight_grams: -1 }],
    [
      'invalid color_hex lowercase',
      { ...BASE_JOB, filaments: [{ ...BASE_JOB.filaments[0]!, color_hex: '#ffffff' }] },
    ],
    ['invalid bbox length', { ...BASE_JOB, objects: [{ ...BASE_JOB.objects[0]!, bbox: [1, 2, 3] }] }],
    [
      'unknown preflight_result phase (newer bridge)',
      { ...BASE_JOB, preflight_result: { ...PREFLIGHT_PASSED, phase: 'upload' } },
    ],
    [
      'unknown preflight_result blocker scope (newer bridge)',
      {
        ...BASE_JOB,
        preflight_result: { ...PREFLIGHT_BLOCKED, blockers: [{ code: 'x', scope: 'printer', message: 'm' }] },
      },
    ],
    [
      'invalid preflight_result status',
      { ...BASE_JOB, preflight_result: { ...PREFLIGHT_PASSED, status: 'pending' } },
    ],
    ['missing filename', { ...BASE_JOB, filename: undefined }],
    ['null', null],
  ];

  it.each(jobSamples)('job guard agrees with zod schema: %s', (_name, sample) => {
    expect(isBridgeJob(sample)).toBe(BridgeJobSchema.safeParse(sample).success);
  });

  const overviewSamples: [string, unknown][] = [
    ['valid wait overview', OVERVIEW],
    ['valid start overview', { ...OVERVIEW, decision: { action: 'start', job_id: 1 } }],
    [
      'unknown wait reason (newer bridge)',
      { ...OVERVIEW, decision: { action: 'wait', reason: 'coffee_break' } },
    ],
    ['empty wait reason', { ...OVERVIEW, decision: { action: 'wait', reason: '' } }],
    ['start with job_id 0', { ...OVERVIEW, decision: { action: 'start', job_id: 0 } }],
    ['unknown decision action', { ...OVERVIEW, decision: { action: 'pause' } }],
    ['jobs not array', { ...OVERVIEW, jobs: {} }],
  ];

  it.each(overviewSamples)('overview guard agrees with zod schema: %s', (_name, sample) => {
    expect(isBridgeQueueOverview(sample)).toBe(BridgeQueueOverviewSchema.safeParse(sample).success);
  });

  it('reads a newer bridge with unknown statuses and reasons instead of refusing the whole queue', () => {
    const newer = {
      ...OVERVIEW,
      decision: { action: 'wait', reason: 'coffee_break' },
      jobs: [
        { ...BASE_JOB, status: 'WARMING', failure_reason: 'exploded', hold_reason: 'cosmic_rays' },
        { ...BASE_JOB, id: 2, preflight: 'stale', outcome: 'meh' },
      ],
    };
    expect(isBridgeQueueOverview(newer)).toBe(true);
    expect(BridgeQueueOverviewSchema.safeParse(newer).success).toBe(true);
    // Strict where it protects: ids, numbers and times.
    expect(isBridgeQueueOverview({ ...newer, jobs: [{ ...BASE_JOB, id: -3 }] })).toBe(false);
    expect(isBridgeQueueOverview({ ...newer, jobs: [{ ...BASE_JOB, created_at: '' }] })).toBe(false);
  });
});

describe('fallback texts for values a newer bridge adds', () => {
  it('shows an unknown job status neutrally, with its raw value, and offers no actions', () => {
    const job = makeJob({ status: 'WARMING', queue_position: null });
    expect(jobStatusView('WARMING', EN)).toEqual({
      light: { tone: 'muted', live: false },
      label: EN.bridgeQueue.jobStatusUnknown('WARMING'),
    });
    expect(jobStatusView('WARMING', DE).label).toBe(DE.bridgeQueue.jobStatusUnknown('WARMING'));
    expect(jobStatusView('PRINTING', EN)).toEqual({
      light: { tone: 'accent', live: true },
      label: EN.bridgeQueue.jobStatus.PRINTING,
    });
    expect(Object.values(jobActions(job, 0, EN)).every((action) => action === null)).toBe(true);
    // Listed with the ended jobs, never as the active one.
    const parts = partitionBridgeJobs([job]);
    expect(parts.active).toBeNull();
    expect(parts.ended.map((j) => j.id)).toEqual([job.id]);
  });

  it('labels unknown pre-flight states, failure reasons, outcomes and wait reasons', () => {
    expect(preflightView('stale', EN).label).toBe(EN.bridgeQueue.preflightStatusUnknown);
    expect(preflightView('stale', DE).label).toBe(DE.bridgeQueue.preflightStatusUnknown);
    expect(preflightView('passed', EN).label).toBe(EN.bridgeQueue.preflightStatus.passed);
    const stale = jobActions(makeJob({ preflight: 'stale' }), 1, EN);
    expect(stale.release?.enabled).toBe(false);

    expect(failureReasonText(null, EN)).toBeNull();
    expect(failureReasonText('print_failed', DE)).toBe(DE.bridgeQueue.failureReason.print_failed);
    expect(failureReasonText('exploded', EN)).toBe(EN.bridgeQueue.failureReasonUnknown);
    expect(failureReasonText('exploded', DE)).toBe(DE.bridgeQueue.failureReasonUnknown);

    expect(outcomeView(null, EN)).toBeNull();
    expect(outcomeView('meh', EN)).toBeNull();
    expect(outcomeView('good', DE)).toEqual({ good: true, text: DE.bridgeQueue.outcome.good });

    const wait = describeQueueDecision({ action: 'wait', reason: 'coffee_break' }, [], EN);
    expect(wait).toEqual({ light: { tone: 'muted', live: false }, text: EN.bridgeQueue.decisionWaitUnknown });
    expect(describeQueueDecision({ action: 'wait', reason: 'coffee_break' }, [], DE).text).toBe(
      DE.bridgeQueue.decisionWaitUnknown,
    );
  });

  it('does not claim a start for a pre-flight that took a release back, and calls a sliced result just sliced', () => {
    // A spool pulled out after the release blocks the job as well, with no start under way.
    expect(holdReasonText('preflight_blocked', EN)).toBe(
      'Back on hold: the pre-flight check found a problem (see below).',
    );
    expect(holdReasonText('preflight_blocked', DE)).toBe(
      'Wieder zurückgehalten: Die Vorabprüfung hat ein Problem gefunden (siehe unten).',
    );
    expect([EN.userSlicing.admin.ready, DE.userSlicing.admin.ready]).toEqual(['sliced', 'gesliced']);
    // The notification, and its name in the settings.
    expect([EN.api.push.machine.slicedTitle, DE.api.push.machine.slicedTitle]).toEqual([
      'Sliced by the requester',
      'Vom Auftraggeber gesliced',
    ]);
  });

  it('explains every hold reason in EN and DE, with a fallback and nothing for null or absent', () => {
    for (const reason of BRIDGE_HOLD_REASONS) {
      expect(holdReasonText(reason, EN)).toBe(EN.bridgeQueue.holdReason[reason]);
      expect(holdReasonText(reason, DE)).toBe(DE.bridgeQueue.holdReason[reason]);
      expect(EN.bridgeQueue.holdReason[reason]).not.toBe(DE.bridgeQueue.holdReason[reason]);
    }
    expect(holdReasonText('cosmic_rays', EN)).toBe(EN.bridgeQueue.holdReasonUnknown);
    expect(holdReasonText('cosmic_rays', DE)).toBe(DE.bridgeQueue.holdReasonUnknown);
    expect(holdReasonText(null, EN)).toBeNull();
    expect(holdReasonText(undefined, EN)).toBeNull();
  });
});

describe('filamentSlotDisplay', () => {
  it('maps AMS unit 0 and unit 1 indices to A1..A4 and B1..B4', () => {
    const mapping: BridgePrintMapping = {
      use_ams: true,
      ams_mapping: [0, 1, 2, 3, 4, 5, 6, 7],
      ams_mapping2: [],
    };
    const expected = ['A1', 'A2', 'A3', 'A4', 'B1', 'B2', 'B3', 'B4'];
    expected.forEach((label, idx) => {
      expect(filamentSlotDisplay({ id: idx + 1 }, mapping, EN)).toEqual({ kind: 'slot', label });
    });
  });

  it('marks -1 as unused in both languages', () => {
    expect(filamentSlotDisplay({ id: 3 }, MAPPING_AMS, EN)).toEqual({ kind: 'unused', label: 'unused' });
    expect(filamentSlotDisplay({ id: 3 }, MAPPING_AMS, DE)).toEqual({ kind: 'unused', label: 'ungenutzt' });
  });

  it('marks use_ams: false as external spool ("Ext")', () => {
    const external: BridgePrintMapping = {
      use_ams: false,
      ams_mapping: [-1],
      ams_mapping2: [{ ams_id: 255, slot_id: 0 }],
    };
    expect(filamentSlotDisplay({ id: 1 }, external, EN)).toEqual({ kind: 'external', label: 'Ext' });
    expect(filamentSlotDisplay({ id: 1 }, external, DE)).toEqual({ kind: 'external', label: 'Ext' });
  });

  it('recognises external spool via ams_mapping2 { ams_id: 255, slot_id: 0 } even when use_ams is true', () => {
    const hybrid: BridgePrintMapping = {
      use_ams: true,
      ams_mapping: [255],
      ams_mapping2: [{ ams_id: 255, slot_id: 0 }],
    };
    expect(filamentSlotDisplay({ id: 1 }, hybrid, EN)).toEqual({ kind: 'external', label: 'Ext' });
  });

  it('takes unit and slot from ams_mapping2 when it names an AMS unit', () => {
    const mapping: BridgePrintMapping = {
      use_ams: true,
      ams_mapping: [1, 6],
      ams_mapping2: [
        { ams_id: 0, slot_id: 1 },
        { ams_id: 1, slot_id: 2 },
      ],
    };
    expect(filamentSlotDisplay({ id: 1 }, mapping, EN)).toEqual({ kind: 'slot', label: 'A2' });
    expect(filamentSlotDisplay({ id: 2 }, mapping, EN)).toEqual({ kind: 'slot', label: 'B3' });
  });

  it('labels an AMS HT (ams_id from 128) as HT1, HT2 … from ams_mapping2 or ams_mapping', () => {
    const mapping: BridgePrintMapping = {
      use_ams: true,
      ams_mapping: [128, 129, 129],
      ams_mapping2: [
        { ams_id: 128, slot_id: 0 },
        { ams_id: 129, slot_id: 0 },
      ],
    };
    expect(filamentSlotDisplay({ id: 1 }, mapping, EN)).toEqual({ kind: 'slot', label: 'HT1' });
    expect(filamentSlotDisplay({ id: 2 }, mapping, DE)).toEqual({ kind: 'slot', label: 'HT2' });
    // No ams_mapping2 entry: the ams_mapping value of an AMS HT is its unit id.
    expect(filamentSlotDisplay({ id: 3 }, mapping, EN)).toEqual({ kind: 'slot', label: 'HT2' });
  });

  it('marks { ams_id: 255, slot_id: 255 } as unused even when ams_mapping disagrees', () => {
    const mapping: BridgePrintMapping = {
      use_ams: true,
      ams_mapping: [0],
      ams_mapping2: [{ ams_id: 255, slot_id: 255 }],
    };
    expect(filamentSlotDisplay({ id: 1 }, mapping, EN)).toEqual({ kind: 'unused', label: 'unused' });
  });

  it('returns unmapped when mapping is null, missing, or out of bounds', () => {
    expect(filamentSlotDisplay({ id: 1 }, null, EN)).toEqual({ kind: 'unmapped' });
    expect(filamentSlotDisplay({ id: 1 }, undefined, EN)).toEqual({ kind: 'unmapped' });
    expect(filamentSlotDisplay({ id: 99 }, MAPPING_AMS, EN)).toEqual({ kind: 'unmapped' });
  });
});

describe('plateTypeLabel & isPlateType', () => {
  it('names every canonical plate type by its English original name, in German too', () => {
    for (const type of PLATE_TYPES) {
      expect(isPlateType(type)).toBe(true);
      expect(plateTypeLabel(type, EN)).toBe(PLATE_TYPE_NAMES[type]);
      expect(plateTypeLabel(type, DE)).toBe(PLATE_TYPE_NAMES[type]);
    }
    expect(plateTypeLabel('textured_plate', DE)).toBe('Textured PEI Plate');
    expect(plateTypeLabel('hot_plate', DE)).toBe('High Temp / Smooth PEI');
    // "Not set" stays in the app's language.
    expect(plateTypeLabel(null, DE)).toBe(DE.printer.plateTypeUnset);
  });

  it('falls back cleanly for null and unknown future types', () => {
    expect(isPlateType(null)).toBe(false);
    expect(isPlateType('future_plate')).toBe(false);
    expect(plateTypeLabel(null, EN)).toBe(EN.printer.plateTypeUnset);
    expect(plateTypeLabel(null, DE)).toBe(DE.printer.plateTypeUnset);
    expect(plateTypeLabel('future_plate', EN)).toBe('future_plate');
  });
});

describe('describeQueueDecision', () => {
  it('names the job when ready to start and falls back to #id if missing', () => {
    const found = describeQueueDecision({ action: 'start', job_id: 1 }, [BASE_JOB], EN);
    expect(found).toEqual({
      light: { tone: 'ok', live: false },
      text: EN.bridgeQueue.decisionStart('bracket.gcode.3mf'),
    });

    const missing = describeQueueDecision({ action: 'start', job_id: 42 }, [], DE);
    expect(missing.text).toBe(DE.bridgeQueue.decisionStart('#42'));
  });

  it('has plain-language texts for every wait reason in EN and DE', () => {
    for (const reason of BRIDGE_WAIT_REASONS) {
      const en = describeQueueDecision({ action: 'wait', reason }, [], EN);
      const de = describeQueueDecision({ action: 'wait', reason }, [], DE);
      expect(en.text).toBe(EN.bridgeQueue.decisionWait[reason]);
      expect(de.text).toBe(DE.bridgeQueue.decisionWait[reason]);
    }
  });
});

describe('jobStartingAfterClear', () => {
  it('names the job the decision would start', () => {
    const jobs = [makeJob({ id: 1, on_hold: true }), makeJob({ id: 2, on_hold: false, queue_position: 2 })];
    expect(jobStartingAfterClear({ action: 'start', job_id: 2 }, jobs)?.id).toBe(2);
  });

  it('while the plate is not clear, takes the first released queued job whose pre-flight passed', () => {
    const jobs = [
      makeJob({ id: 1, queue_position: 1, on_hold: true, preflight: 'passed' }),
      makeJob({ id: 2, queue_position: 3, on_hold: false, preflight: 'passed' }),
      makeJob({ id: 3, queue_position: 2, on_hold: false, preflight: 'blocked' }),
      makeJob({ id: 4, status: 'COMPLETED', queue_position: null, on_hold: false }),
    ];
    const found = jobStartingAfterClear({ action: 'wait', reason: 'plate_occupied' }, jobs);
    expect(found?.id).toBe(2);
    expect(EN.bridgeQueue.plateConfirmStartsNext(found!.filename)).toBe(
      'The bridge will start “bracket.gcode.3mf” right away.',
    );
    expect(DE.bridgeQueue.plateConfirmStartsNext(found!.filename)).toBe(
      'Die Bridge startet danach sofort „bracket.gcode.3mf“.',
    );
  });

  it('returns null when nothing would start', () => {
    const held = [makeJob({ on_hold: true }), makeJob({ id: 2, on_hold: false, preflight: 'pending' })];
    expect(jobStartingAfterClear({ action: 'wait', reason: 'plate_unknown' }, held)).toBeNull();
    expect(jobStartingAfterClear({ action: 'wait', reason: 'queue_empty' }, [])).toBeNull();
    // A decision naming a job that is no longer queued falls back to the queue itself.
    expect(jobStartingAfterClear({ action: 'start', job_id: 9 }, held)).toBeNull();
  });
});

describe('jobWaitingForPlate', () => {
  const occupied: BridgePlateStatus = { ...PLATE, state: 'occupied' };
  const wait = { action: 'wait', reason: 'plate_occupied' } as const;
  const released = makeJob({ id: 2, on_hold: false, preflight: 'passed' });

  it('names the released job that starts once the plate is confirmed, while the plate may be confirmed', () => {
    expect(jobWaitingForPlate(occupied, wait, [released], IDLE_SNAPSHOT, EN)?.id).toBe(2);
    expect(
      jobWaitingForPlate(PLATE, { action: 'wait', reason: 'plate_unknown' }, [released], IDLE_SNAPSHOT, EN)
        ?.id,
    ).toBe(2);
    // Before the printer's snapshot arrived the bridge decides; the plate is still what it waits for.
    expect(jobWaitingForPlate(occupied, wait, [released], undefined, EN)?.id).toBe(2);
  });

  it('is null when nothing released waits for the plate alone', () => {
    // The plate clear, a job only on hold, or none passed.
    expect(jobWaitingForPlate({ ...PLATE, state: 'clear' }, wait, [released], IDLE_SNAPSHOT, EN)).toBeNull();
    expect(jobWaitingForPlate(occupied, wait, [makeJob({ on_hold: true })], IDLE_SNAPSHOT, EN)).toBeNull();
    expect(jobWaitingForPlate(occupied, wait, [], IDLE_SNAPSHOT, EN)).toBeNull();
    // Something else first: a job active, the printer working or out of sight.
    const active = makeJob({ id: 9, status: 'PRINTING', queue_position: null });
    expect(jobWaitingForPlate(occupied, wait, [released, active], IDLE_SNAPSHOT, EN)).toBeNull();
    expect(
      jobWaitingForPlate(occupied, wait, [released], { ...IDLE_SNAPSHOT, state: 'printing' }, EN),
    ).toBeNull();
    const away = { ...IDLE_SNAPSHOT, connection: { ...IDLE_SNAPSHOT.connection, reachable: false } };
    expect(jobWaitingForPlate(occupied, wait, [released], away, EN)).toBeNull();
  });
});

describe('canConfirmPlate', () => {
  it('disables confirmation when plate is already clear', () => {
    const res = canConfirmPlate({ ...PLATE, state: 'clear' }, IDLE_SNAPSHOT, null, EN);
    expect(res).toEqual({ enabled: false, reason: EN.bridgeQueue.plateAlreadyClear });
  });

  it('disables confirmation when an active job exists', () => {
    const active = makeJob({ status: 'PRINTING', queue_position: null });
    const res = canConfirmPlate(PLATE, IDLE_SNAPSHOT, active, EN);
    expect(res).toEqual({ enabled: false, reason: EN.bridgeQueue.plateBlockedJobActive });
  });

  it('disables confirmation when printer is unreachable, unknown, or working', () => {
    expect(
      canConfirmPlate(
        PLATE,
        { ...IDLE_SNAPSHOT, connection: { ...IDLE_SNAPSHOT.connection, reachable: false } },
        null,
        EN,
      ),
    ).toEqual({ enabled: false, reason: EN.bridgeQueue.plateBlockedPrinterUnknown });

    expect(canConfirmPlate(PLATE, { ...IDLE_SNAPSHOT, state: 'unknown' }, null, EN)).toEqual({
      enabled: false,
      reason: EN.bridgeQueue.plateBlockedPrinterUnknown,
    });

    for (const state of ['preparing', 'printing', 'paused'] as const) {
      expect(canConfirmPlate(PLATE, { ...IDLE_SNAPSHOT, state }, null, EN)).toEqual({
        enabled: false,
        reason: EN.bridgeQueue.plateBlockedPrinterWorking,
      });
    }
  });

  it('allows confirmation when occupied or unknown and printer is idle, finished, or failed', () => {
    for (const plateState of ['occupied', 'unknown'] as const) {
      for (const printerState of ['idle', 'finished', 'failed'] as const) {
        expect(
          canConfirmPlate(
            { ...PLATE, state: plateState },
            { ...IDLE_SNAPSHOT, state: printerState },
            null,
            EN,
          ),
        ).toEqual({ enabled: true, reason: null });
      }
    }
    expect(canConfirmPlate(PLATE, undefined, null, EN)).toEqual({ enabled: true, reason: null });
  });
});

describe('jobActions & supportsPreflightCheck', () => {
  it('enables release only when QUEUED, on_hold, and preflight passed; explains disabled states', () => {
    const passed = jobActions(makeJob({ on_hold: true, preflight: 'passed', queue_position: 1 }), 2, EN);
    expect(passed.release).toEqual({ enabled: true, reason: null });
    expect(passed.hold).toBeNull();
    expect(passed.moveUp).toEqual({ enabled: false, reason: EN.bridgeQueue.reasons.alreadyFirst });
    expect(passed.moveDown).toEqual({ enabled: true, reason: null });
    expect(passed.delete).toEqual({ enabled: true, reason: null });
    expect(passed.cancel).toBeNull();
    expect(passed.requeue).toBeNull();

    const pending = jobActions(makeJob({ on_hold: true, preflight: 'pending', queue_position: 2 }), 2, EN);
    expect(pending.release).toEqual({ enabled: false, reason: EN.bridgeQueue.reasons.preflightPending });
    expect(pending.moveUp).toEqual({ enabled: true, reason: null });
    expect(pending.moveDown).toEqual({ enabled: false, reason: EN.bridgeQueue.reasons.alreadyLast });

    const blockedNoDetail = jobActions(makeJob({ on_hold: true, preflight: 'blocked' }), 1, EN);
    expect(blockedNoDetail.release).toEqual({
      enabled: false,
      reason: EN.bridgeQueue.reasons.preflightBlocked,
    });

    const blockedWithDetail = jobActions(
      makeJob({ on_hold: true, preflight: 'blocked', preflight_result: PREFLIGHT_BLOCKED }),
      1,
      EN,
    );
    expect(blockedWithDetail.release).toEqual({
      enabled: false,
      reason: PREFLIGHT_BLOCKED.blockers[0]!.message,
    });
  });

  it('shows hold instead of release when a queued job is already released', () => {
    const released = jobActions(makeJob({ on_hold: false, preflight: 'passed', queue_position: 2 }), 3, EN);
    expect(released.release).toBeNull();
    expect(released.hold).toEqual({ enabled: true, reason: null });
    expect(released.moveUp).toEqual({ enabled: true, reason: null });
    expect(released.moveDown).toEqual({ enabled: true, reason: null });
  });

  it('tells an older bridge without the pre-flight route only by preflight_result missing', () => {
    const legacyJob = makeJob();
    const parallelJobNull = makeJob({ preflight_result: null });
    const parallelJobChecked = makeJob({ preflight_result: PREFLIGHT_PASSED });

    expect(supportsPreflightCheck(legacyJob)).toBe(false);
    expect(supportsPreflightCheck(parallelJobNull)).toBe(true);
    expect(supportsPreflightCheck(parallelJobChecked)).toBe(true);

    expect(jobActions(legacyJob, 1, EN).checkPreflight).toBeNull();
    expect(jobActions(parallelJobNull, 1, EN).checkPreflight).toEqual({ enabled: true, reason: null });
    expect(jobActions(parallelJobChecked, 1, EN).checkPreflight).toEqual({ enabled: true, reason: null });
  });

  it('keeps busy state per job: the end of an action on B never frees A while A still runs', () => {
    let busy: ReadonlySet<number> = new Set();
    busy = withBusyJob(busy, 1, true);
    busy = withBusyJob(busy, 2, true);
    busy = withBusyJob(busy, 2, false);
    expect(busy.has(1)).toBe(true);
    expect(busy.has(2)).toBe(false);
    busy = withBusyJob(busy, 1, false);
    expect(busy.size).toBe(0);
    // No change returns the same set (no needless re-render).
    expect(withBusyJob(busy, 3, false)).toBe(busy);
  });

  it('only allows cancel on active jobs', () => {
    for (const status of ['UPLOADING', 'STARTING', 'PRINTING', 'PAUSED'] as const) {
      const active = jobActions(makeJob({ status, queue_position: null, cancel_requested: false }), 0, EN);
      expect(active.cancel).toEqual({ enabled: true, reason: null, resendStop: false });
      expect(active.release).toBeNull();
      expect(active.hold).toBeNull();
      expect(active.delete).toBeNull();
      expect(active.requeue).toBeNull();
    }
  });

  it('keeps cancel enabled as "send stop again" while a starting, printing or paused job is stopping', () => {
    for (const status of ['STARTING', 'PRINTING', 'PAUSED'] as const) {
      const stopping = jobActions(makeJob({ status, queue_position: null, cancel_requested: true }), 0, EN);
      expect(stopping.cancel).toEqual({ enabled: true, reason: null, resendStop: true });
    }
    // A cancelled upload ends at once on the bridge: nothing to send again.
    const upload = jobActions(
      makeJob({ status: 'UPLOADING', queue_position: null, cancel_requested: true }),
      0,
      EN,
    );
    expect(upload.cancel).toEqual({
      enabled: false,
      reason: EN.bridgeQueue.reasons.cancelRequested,
      resendStop: false,
    });
    expect(EN.bridgeQueue.actions.stopAgain).toBe('Send stop again');
    expect(DE.bridgeQueue.actions.stopAgain).toBe('Stopp erneut senden');
  });

  it('says plainly what a cancel does: an upload is cancelled, a print is stopped on the printer now', () => {
    const name = 'bracket.gcode.3mf';
    const upload = cancelDialogTexts({ filename: name, status: 'UPLOADING', cancel_requested: false }, EN);
    expect(upload).toEqual({
      title: EN.bridgeQueue.confirmCancel.uploadTitle,
      text: EN.bridgeQueue.confirmCancel.uploadText(name),
      submit: EN.bridgeQueue.confirmCancel.uploadSubmit,
    });
    for (const status of ['STARTING', 'PRINTING', 'PAUSED'] as const) {
      const print = cancelDialogTexts({ filename: name, status, cancel_requested: false }, DE);
      expect(print.title).toBe(DE.bridgeQueue.confirmCancel.printTitle);
      expect(print.text).toBe(DE.bridgeQueue.confirmCancel.printText(name));
      expect(print.submit).toBe(DE.bridgeQueue.confirmCancel.printSubmit);
      const again = cancelDialogTexts({ filename: name, status, cancel_requested: true }, EN);
      expect(again.submit).toBe(EN.bridgeQueue.confirmCancel.againSubmit);
      expect(again.text).toContain(name);
    }
    expect(EN.bridgeQueue.confirmCancel.printText(name)).toMatch(/stops the print on the printer right away/);
    expect(DE.bridgeQueue.confirmCancel.printText(name)).toMatch(/stoppt den Druck sofort am Drucker/);

    expect(cancelToast({ status: 'CANCELLED' }, EN)).toBe(EN.bridgeQueue.toasts.cancelled);
    expect(cancelToast({ status: 'PRINTING' }, EN)).toBe(EN.bridgeQueue.toasts.stopSent);
    expect(cancelToast({ status: 'PAUSED' }, DE)).toBe(DE.bridgeQueue.toasts.stopSent);
  });

  it('allows requeue and delete on ended jobs', () => {
    for (const status of ['COMPLETED', 'FAILED', 'CANCELLED'] as const) {
      const ended = jobActions(makeJob({ status, queue_position: null }), 0, EN);
      expect(ended.requeue).toEqual({ enabled: true, reason: null });
      expect(ended.delete).toEqual({ enabled: true, reason: null });
      expect(ended.release).toBeNull();
      expect(ended.hold).toBeNull();
      expect(ended.cancel).toBeNull();
    }
  });
});

describe('partitionBridgeJobs, polling, formatting & errors', () => {
  it('partitions jobs into active, sorted queued, and ended', () => {
    const q2 = makeJob({ id: 2, status: 'QUEUED', queue_position: 2 });
    const q1 = makeJob({ id: 1, status: 'QUEUED', queue_position: 1 });
    const active = makeJob({ id: 3, status: 'PRINTING', queue_position: null });
    const done = makeJob({ id: 4, status: 'COMPLETED', queue_position: null });
    const failed = makeJob({ id: 5, status: 'FAILED', queue_position: null });

    const result = partitionBridgeJobs([done, q2, active, failed, q1]);
    expect(result.active?.id).toBe(3);
    expect(result.queued.map((j) => j.id)).toEqual([1, 2]);
    expect(result.ended.map((j) => j.id)).toEqual([4, 5]);
  });

  it('polls every 3 s while visible, stops when hidden or refused/404, backs off on transient errors', () => {
    expect(queuePollInterval({ visible: true, error: null })).toBe(QUEUE_POLL_MS.visible);
    expect(queuePollInterval({ visible: false, error: null })).toBe(false);
    expect(queuePollInterval({ visible: true, error: new BridgeError('unauthorized', 'u', 401) })).toBe(
      false,
    );
    expect(queuePollInterval({ visible: true, error: new BridgeError('forbidden', 'f', 403) })).toBe(false);
    expect(queuePollInterval({ visible: true, error: new BridgeError('http', 'not found', 404) })).toBe(
      false,
    );
    expect(queuePollInterval({ visible: true, error: new BridgeError('network', 'n') })).toBe(
      QUEUE_POLL_MS.error,
    );
    expect(queuePollInterval({ visible: true, error: new BridgeError('http', 'boom', 500) })).toBe(
      QUEUE_POLL_MS.error,
    );
  });

  it('offers a retry by hand only once polling stopped for good', () => {
    expect(queuePollStopped(null)).toBe(false);
    expect(queuePollStopped(new BridgeError('unauthorized', 'u', 401))).toBe(true);
    expect(queuePollStopped(new BridgeError('forbidden', 'f', 403))).toBe(true);
    expect(queuePollStopped(new BridgeError('network', 'n'))).toBe(false);
    expect(queuePollStopped(new BridgeError('http', 'boom', 500))).toBe(false);
  });

  it('uses one term for the pre-flight check and plain German for a requeue', () => {
    for (const text of Object.values(DE.bridgeQueue.preflightStatus)) expect(text).toMatch(/^Vorabprüfung /);
    for (const text of Object.values(EN.bridgeQueue.preflightStatus)) expect(text).toMatch(/^pre-flight /);
    expect(DE.bridgeQueue.toasts.requeued).toBe('Als neuer Job eingereiht (zurückgehalten).');
    expect(DE.bridgeQueue.emptyText).toContain('gesliceten');
  });

  it('formats job duration and weight cleanly in EN and DE', () => {
    expect(jobDurationText(null, 'en')).toBeNull();
    expect(jobDurationText(0, 'en')).toBe('0 min');
    expect(jobDurationText(25, 'en')).toBe('1 min');
    expect(jobDurationText(5450, 'de')).toBe('1 h 31 min');

    expect(jobWeightText(null, 'en')).toBeNull();
    expect(jobWeightText(26.91, 'en')).toBe('27 g');
    expect(jobWeightText(4.25, 'en')).toBe('4.3 g');
    expect(jobWeightText(4.25, 'de')).toBe('4,3 g');
  });

  it('prefers the bridge localized message for HTTP/409/401/403 errors and falls back to friendly title otherwise', () => {
    const conflict = new BridgeError(
      'http',
      'Pre-flight check has not passed yet.',
      409,
      'preflight_not_passed',
    );
    expect(bridgeActionErrorMessage(conflict, EN, APP)).toBe('Pre-flight check has not passed yet.');

    // A job deleted meanwhile: the bridge's 404 message is shown like any other refusal.
    const gone = new BridgeError('http', 'Job 7 was not found.', 404, 'not_found');
    expect(bridgeActionErrorMessage(gone, EN, APP)).toBe('Job 7 was not found.');

    const net = new BridgeError('network', 'network');
    expect(bridgeActionErrorMessage(net, EN, APP)).toBe(EN.bridge.errors.network);
    expect(bridgeActionErrorMessage(new Error('boom'), DE, APP)).toBe(DE.bridge.errors.unknown);
  });
});

describe('bridgeApi queue & plate routes (mocked fetch)', () => {
  it('fetches queue overview and single job with Bearer token and Accept-Language', async () => {
    const seen: { method?: string; url: string; auth: string | null; lang: string | null }[] = [];
    const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      seen.push({
        method: init.method,
        url: String(input),
        auth: headers.get('Authorization'),
        lang: headers.get('Accept-Language'),
      });
      if (String(input).endsWith('/api/queue')) return json(200, OVERVIEW);
      return json(200, BASE_JOB);
    }) as typeof globalThis.fetch;

    await expect(bridgeApi.queue(SETTINGS, { fetch, language: 'de' })).resolves.toEqual(OVERVIEW);
    await expect(bridgeApi.job(SETTINGS, 1, { fetch, language: 'en' })).resolves.toEqual(BASE_JOB);
    expect(seen).toEqual([
      {
        method: 'GET',
        url: 'https://bridge.example.net/api/queue',
        auth: `Bearer ${SETTINGS.token}`,
        lang: 'de',
      },
      {
        method: 'GET',
        url: 'https://bridge.example.net/api/jobs/1',
        auth: `Bearer ${SETTINGS.token}`,
        lang: 'en',
      },
    ]);
  });

  it('fetches authenticated PNG thumbnail as Blob and turns 404/401 into BridgeError', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
    const okFetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      expect(String(input)).toBe('https://bridge.example.net/api/jobs/7/thumbnail');
      expect(headers.get('Authorization')).toBe(`Bearer ${SETTINGS.token}`);
      expect(headers.get('Accept')).toContain('image/png');
      return new Response(pngBytes, { status: 200, headers: { 'Content-Type': 'image/png' } });
    }) as typeof globalThis.fetch;

    let cacheMode: unknown = 'unset';
    const cachingFetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      cacheMode = init.cache;
      return okFetch(input, init);
    }) as typeof globalThis.fetch;
    const blob = await bridgeApi.jobThumbnail(SETTINGS, 7, undefined, { fetch: cachingFetch });
    // The browser's cache may serve a thumbnail (the bridge sends `private, max-age`).
    expect(cacheMode).toBeUndefined();
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.size).toBe(4);

    const notFoundFetch = (async () =>
      json(404, { error: { code: 'not_found', message: 'Thumbnail missing.' } })) as typeof globalThis.fetch;
    const err = await failure(bridgeApi.jobThumbnail(SETTINGS, 7, undefined, { fetch: notFoundFetch }));
    expect(err.kind).toBe('http');
    expect(err.status).toBe(404);
    expect(err.code).toBe('not_found');
  });

  it('sends release, hold, cancel, requeue, move, delete and preflight requests with expected verbs & bodies', async () => {
    const calls: { method?: string; path: string; body: string | null }[] = [];
    const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      calls.push({
        method: init.method,
        path: url.pathname,
        body: typeof init.body === 'string' ? init.body : null,
      });
      if (init.method === 'DELETE') return new Response(null, { status: 204 });
      if (url.pathname.endsWith('/requeue')) return json(201, makeJob({ id: 9 }));
      return json(200, makeJob({ id: 3 }));
    }) as typeof globalThis.fetch;

    await bridgeApi.releaseJob(SETTINGS, 3, undefined, { fetch });
    await bridgeApi.holdJob(SETTINGS, 3, { fetch });
    await bridgeApi.cancelJob(SETTINGS, 3, { fetch });
    await bridgeApi.requeueJob(SETTINGS, 3, { fetch });
    await bridgeApi.moveJob(SETTINGS, 3, 'up', { fetch });
    await bridgeApi.checkJobPreflight(SETTINGS, 3, { fetch });
    await bridgeApi.deleteJob(SETTINGS, 3, { fetch });

    expect(calls).toEqual([
      { method: 'POST', path: '/api/jobs/3/release', body: null },
      { method: 'POST', path: '/api/jobs/3/hold', body: null },
      { method: 'POST', path: '/api/jobs/3/cancel', body: null },
      { method: 'POST', path: '/api/jobs/3/requeue', body: null },
      { method: 'POST', path: '/api/jobs/3/move', body: JSON.stringify({ to: 'up' }) },
      { method: 'POST', path: '/api/jobs/3/preflight', body: null },
      { method: 'DELETE', path: '/api/jobs/3', body: null },
    ]);
  });

  it('propagates localized 409 error messages (e.g. preflight_not_passed) and 404 on preflight check', async () => {
    const conflictFetch = (async () =>
      json(409, {
        error: { code: 'preflight_not_passed', message: 'Vorabprüfung nicht bestanden.' },
      })) as typeof globalThis.fetch;
    const conflict = await failure(
      bridgeApi.releaseJob(SETTINGS, 1, undefined, { fetch: conflictFetch, language: 'de' }),
    );
    expect(conflict.kind).toBe('http');
    expect(conflict.status).toBe(409);
    expect(conflict.code).toBe('preflight_not_passed');
    expect(conflict.message).toBe('Vorabprüfung nicht bestanden.');

    const missingRouteFetch = (async () =>
      json(404, { error: { code: 'not_found', message: 'Not found.' } })) as typeof globalThis.fetch;
    const missing = await failure(bridgeApi.checkJobPreflight(SETTINGS, 1, { fetch: missingRouteFetch }));
    expect(missing.status).toBe(404);
  });

  it('reads plate, confirms plate with and without outcome, and updates plate type including null', async () => {
    const calls: { method?: string; path: string; body: string | null }[] = [];
    const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      calls.push({
        method: init.method,
        path: url.pathname,
        body: typeof init.body === 'string' ? init.body : null,
      });
      return json(200, { ...PLATE, state: 'clear' });
    }) as typeof globalThis.fetch;

    await bridgeApi.plate(SETTINGS, { fetch });
    await bridgeApi.confirmPlate(SETTINGS, undefined, { fetch });
    await bridgeApi.confirmPlate(SETTINGS, 'good', { fetch });
    await bridgeApi.setPlateType(SETTINGS, 'supertack_plate', { fetch });
    await bridgeApi.setPlateType(SETTINGS, null, { fetch });

    expect(calls).toEqual([
      { method: 'GET', path: '/api/plate', body: null },
      { method: 'POST', path: '/api/plate/confirm', body: JSON.stringify({}) },
      { method: 'POST', path: '/api/plate/confirm', body: JSON.stringify({ outcome: 'good' }) },
      { method: 'PUT', path: '/api/plate/type', body: JSON.stringify({ type: 'supertack_plate' }) },
      { method: 'PUT', path: '/api/plate/type', body: JSON.stringify({ type: null }) },
    ]);
  });
});
