// A job of the bridge in two colours whose spools a person chose (bruno-bridge PR 197), as `GET /api/queue` answers:
// both moved to other slots, and the black one taken out with another black one loaded. `JOB` is what a bridge before
// the chosen spools sends.
import type { BridgeJob, BridgePreflightResult } from '../../../src/shared/bridge';

export const JOB: BridgeJob = {
  id: 7,
  request_id: null,
  filename: 'two-colours.gcode.3mf',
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
  estimated_time_s: 1080,
  weight_grams: 13,
  plate_type: 'textured_plate',
  nozzle_diameter: 0.4,
  printer_model_id: 'N7',
  printer_model: 'Bambu Lab P2S',
  md5: null,
  filaments: [
    { id: 1, type: 'PLA', color_hex: '#161616', tray_info_idx: 'GFA00', used_grams: 12, used_meters: 4 },
    { id: 2, type: 'PLA', color_hex: '#FFFFFF', tray_info_idx: 'GFA00', used_grams: 0.6, used_meters: 0.2 },
  ],
  objects: [],
  created_at: '2026-12-23T03:00:00.000Z',
  updated_at: '2026-12-23T03:00:00.000Z',
  started_at: null,
  finished_at: null,
  preflight_fingerprint: 'a1.b2.c3',
};

const A1 = { kind: 'ams', unit: 0, slot: 0 } as const;
const A2 = { kind: 'ams', unit: 0, slot: 1 } as const;
const A3 = { kind: 'ams', unit: 0, slot: 2 } as const;

const FILAMENT_SPOOLS: BridgeJob['filament_spools'] = [
  { filament_id: 1, spool_id: 4, name: 'PLA Schwarz', code: 'F004' },
  { filament_id: 2, spool_id: 5, name: 'PLA Weiß', code: 'F005' },
];
const WHITE_IN_A1 = {
  filament_id: 2,
  status: 'mapped',
  match_kind: 'spool',
  target: A1,
  target_material: 'PLA',
  target_color_hex: '#FFFFFF',
};
const PASSED: BridgePreflightResult = {
  phase: 'release',
  status: 'passed',
  checked_at: '2026-12-23T03:00:00.000Z',
  blockers: [],
  warnings: [],
  notes: [
    {
      code: 'spool_moved',
      scope: 'job',
      message: 'PLA Schwarz (F004) is in slot A2 now instead of A1. The print takes it from there.',
    },
    {
      code: 'spool_moved',
      scope: 'job',
      message: 'PLA Weiß (F005) is in slot A1 now instead of A2. The print takes it from there.',
    },
  ],
  print_mapping: {
    use_ams: true,
    ams_mapping: [1, 0],
    ams_mapping2: [
      { ams_id: 0, slot_id: 1 },
      { ams_id: 0, slot_id: 0 },
    ],
  },
  filaments: [{ ...WHITE_IN_A1, filament_id: 1, target: A2, target_color_hex: '#161616' }, WHITE_IN_A1],
};

export const MOVED: BridgeJob = { ...JOB, filament_spools: FILAMENT_SPOOLS, preflight_result: PASSED };

export const MISSING: BridgeJob = {
  ...MOVED,
  preflight: 'blocked',
  preflight_result: {
    ...PASSED,
    status: 'blocked',
    notes: undefined,
    blockers: [
      {
        code: 'spool_not_loaded',
        scope: 'job',
        message: 'PLA Schwarz (F004) is in no slot. Load it, or take one of the same kind that is loaded.',
        filament_id: 1,
        substitutes: [{ spool_id: 6, name: 'PLA Schwarz', code: 'F006', target: A3 }],
      },
    ],
    print_mapping: null,
    filaments: [{ filament_id: 1, status: 'unmapped', match_kind: 'unmapped', target: null }, WHITE_IN_A1],
  },
};

/** After the other black spool was taken. */
export const TAKEN: BridgeJob = {
  ...MOVED,
  filament_spools: [{ filament_id: 1, spool_id: 6, name: 'PLA Schwarz', code: 'F006' }, FILAMENT_SPOOLS![1]!],
  preflight_fingerprint: 'd4.e5.f6',
  preflight_result: {
    ...PASSED,
    notes: PASSED.notes!.slice(1),
    print_mapping: {
      use_ams: true,
      ams_mapping: [2, 0],
      ams_mapping2: [
        { ams_id: 0, slot_id: 2 },
        { ams_id: 0, slot_id: 0 },
      ],
    },
    filaments: [{ ...WHITE_IN_A1, filament_id: 1, target: A3, target_color_hex: '#161616' }, WHITE_IN_A1],
  },
};
