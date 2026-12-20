// The printer's error a FAILED job keeps (bridge `print_error`, to-do `job-print-error-display`): the job guard
// agrees with the zod schema, and the card's view of it.
import { describe, expect, it } from 'vitest';
import { isBridgeJob } from '../../../src/client/api/bridge';
import { printErrorView } from '../../../src/client/lib/bridgeQueue';
import { BridgeJobSchema, type BridgeJob } from '../../../src/shared/bridge';

const JOB: BridgeJob = {
  id: 7,
  request_id: null,
  filename: 'bracket.gcode.3mf',
  plate: 1,
  status: 'FAILED',
  queue_position: null,
  on_hold: false,
  preflight: 'passed',
  cancel_requested: false,
  failure_reason: 'print_failed',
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
  filaments: [],
  objects: [],
  created_at: '2026-12-19T08:00:00.000Z',
  updated_at: '2026-12-19T08:00:00.000Z',
  started_at: '2026-12-19T08:01:00.000Z',
  finished_at: '2026-12-19T08:30:00.000Z',
  print_error: {
    code: 50348044,
    hex: '0300400C',
    message: 'The task was canceled.',
    hms: [{ code: '0300-9600-0003-0001', message: null }],
  },
};
const ERROR = JOB.print_error!;

describe('the job field print_error', () => {
  const samples: [string, unknown][] = [
    ['with code, text and HMS entries', JOB],
    ['without a text and without HMS entries', { ...JOB, print_error: { ...ERROR, message: null, hms: [] } }],
    ['null', { ...JOB, print_error: null }],
    ['an older bridge: absent', { ...JOB, print_error: undefined }],
    ['code 0', { ...JOB, print_error: { ...ERROR, code: 0 } }],
    ['hex in lower case', { ...JOB, print_error: { ...ERROR, hex: '0300400c' } }],
    ['hex with a dash', { ...JOB, print_error: { ...ERROR, hex: '0300-400C' } }],
    ['message missing', { ...JOB, print_error: { code: 1, hex: '00000001', hms: [] } }],
    ['hms missing', { ...JOB, print_error: { code: 1, hex: '00000001', message: null } }],
    [
      'an HMS entry without a code',
      { ...JOB, print_error: { ...ERROR, hms: [{ code: '', message: null }] } },
    ],
    ['an HMS text that is a number', { ...JOB, print_error: { ...ERROR, hms: [{ code: 'x', message: 1 }] } }],
    ['a string', { ...JOB, print_error: '0300-400C' }],
  ];
  it.each(samples)('the job guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isBridgeJob(sample)).toBe(BridgeJobSchema.safeParse(sample).success);
  });
});

describe('printErrorView', () => {
  it('writes the code as the printer does and keeps the texts, blank ones as none', () => {
    expect(printErrorView(JOB)).toEqual({
      code: '0300-400C',
      message: 'The task was canceled.',
      hms: [{ code: '0300-9600-0003-0001', message: null }],
    });
    expect(printErrorView({ ...JOB, print_error: { ...ERROR, message: ' ', hms: [] } })).toEqual({
      code: '0300-400C',
      message: null,
      hms: [],
    });
  });

  it('is null for a job that did not fail, without an error and on an older bridge', () => {
    expect(printErrorView({ ...JOB, status: 'COMPLETED' })).toBeNull();
    expect(printErrorView({ ...JOB, print_error: null })).toBeNull();
    expect(printErrorView({ ...JOB, print_error: undefined })).toBeNull();
  });
});
