import { describe, expect, it, vi } from 'vitest';
import {
  BridgeError,
  bridgeApi,
  isBridgeRunoutForecast,
  releaseRequestBody,
} from '../../../src/client/api/bridge';
import { releaseRefusal } from '../../../src/client/lib/bridgeQueue';
import { confirmPlateAndStart, RELEASE_CANCELLED } from '../../../src/client/lib/plateConfirmStart';
import {
  releaseWithRunoutPrompt,
  runoutLines,
  runoutRefusal,
  runoutTitle,
} from '../../../src/client/lib/runoutPrompt';
import {
  BridgeReleaseConflictSchema,
  BridgeReleaseRequestSchema,
  type BridgeJob,
  type BridgeRunoutForecast,
  type PrinterSnapshot,
} from '../../../src/shared/bridge';
import { DE, EN } from './messages';

const SETTINGS = { url: 'https://bridge.example.net', token: 'test-token-'.padEnd(43, 'x') };
const FINGERPRINT = '3fa29c1b07.5d1e08a4c2.9b0c2d4e11';

const JOB: BridgeJob = {
  id: 4,
  request_id: null,
  filename: 'bracket.gcode.3mf',
  plate: 1,
  status: 'QUEUED',
  queue_position: 1,
  on_hold: false,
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
  filaments: [],
  objects: [],
  created_at: '2026-12-18T18:00:00.000Z',
  updated_at: '2026-12-18T19:00:00.000Z',
  started_at: null,
  finished_at: null,
  preflight_fingerprint: FINGERPRINT,
};

const A3: BridgeRunoutForecast = {
  target: { kind: 'ams', unit: 0, slot: 2 },
  remaining_grams: 350,
  needed_grams: 120,
  ahead_grams: 270,
  estimated: true,
};
const EXTERNAL: BridgeRunoutForecast = {
  target: { kind: 'external' },
  remaining_grams: 4.5,
  needed_grams: 8.25,
  ahead_grams: 0,
  estimated: false,
};

const RUNOUT_CONFLICT = {
  error: {
    code: 'conflict',
    message: 'A spool will probably run out during this job.',
    details: [
      { path: 'queue.runout_unacknowledged', message: 'A spool will probably run out during this job.' },
    ],
  },
  runout: [A3],
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** A fetch that answers in turn and records each body it got. */
function bridge(...answers: Response[]) {
  const bodies: unknown[] = [];
  const fetch = (async (_input: RequestInfo | URL, init: RequestInit = {}) => {
    bodies.push(typeof init.body === 'string' ? JSON.parse(init.body) : null);
    const answer = answers.shift();
    if (!answer) throw new Error('no answer left');
    return answer;
  }) as typeof globalThis.fetch;
  return { fetch, bodies };
}

async function refusal(promise: Promise<unknown>): Promise<BridgeError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof BridgeError) return error;
    throw error;
  }
  throw new Error('expected the release to be refused');
}

const tray = (slot: number, name: string | null, material: string | null, color: string | null) => ({
  slot,
  present: true,
  material,
  name,
  color_hex: color,
  remain_percent: null,
  bambu_spool: null,
  in_use: false,
});

const SNAPSHOT: PrinterSnapshot = {
  schema_version: 1,
  generated_at: '2026-12-19T10:00:00.000Z',
  source: 'printer',
  connection: {
    reachable: true,
    since: '2026-12-19T09:00:00.000Z',
    last_report_at: '2026-12-19T10:00:00.000Z',
  },
  state: 'idle',
  job: null,
  temperatures: { nozzle: { current: 25, target: 0 }, bed: { current: 25, target: 0 }, chamber: null },
  ams: [
    {
      id: 0,
      humidity_percent: null,
      temperature: null,
      firmware: null,
      trays: [tray(0, 'PLA Basic', 'PLA', '#000000FF'), tray(2, 'PLA Matte', 'PLA', '#00ae42ff')],
    },
    {
      id: 128,
      humidity_percent: null,
      temperature: null,
      firmware: null,
      trays: [tray(0, null, 'PETG', null)],
    },
  ],
  external_spool: {
    present: true,
    material: null,
    name: null,
    color_hex: null,
    remain_percent: null,
    bambu_spool: null,
    in_use: false,
  },
  plate: { state: 'clear', since: '2026-12-19T09:00:00.000Z', type: null },
  firmware: { printer: null },
  usb_stick: null,
  door_open: null,
};

describe('the release body of the run-out prompt', () => {
  it('carries acknowledge_runout only when given', () => {
    const asked = releaseRequestBody(FINGERPRINT, undefined, false);
    expect(asked).toEqual({ preflight_fingerprint: FINGERPRINT, acknowledge_runout: false });
    expect(BridgeReleaseRequestSchema.safeParse(asked).success).toBe(true);
    expect(releaseRequestBody(undefined, true, true)).toEqual({
      power_off_after: true,
      acknowledge_runout: true,
    });
    expect(releaseRequestBody(FINGERPRINT)).toEqual({ preflight_fingerprint: FINGERPRINT });
    expect(releaseRequestBody(undefined)).toBeUndefined();
  });

  it('keeps the forecast of a 409, drops entries that are no forecast, and tells it from other refusals', async () => {
    expect(BridgeReleaseConflictSchema.safeParse(RUNOUT_CONFLICT).success).toBe(true);
    const { fetch, bodies } = bridge(
      json(409, {
        ...RUNOUT_CONFLICT,
        runout: [A3, { target: { kind: 'ams', unit: 0 } }, { ...A3, estimated: 1 }],
      }),
    );
    const error = await refusal(
      bridgeApi.releaseJob(SETTINGS, 4, FINGERPRINT, { fetch, acknowledgeRunout: false }),
    );
    expect(bodies).toEqual([{ preflight_fingerprint: FINGERPRINT, acknowledge_runout: false }]);
    expect(error.runout).toEqual([A3]);
    expect(runoutRefusal(error)).toEqual([A3]);
    // Any other 409 behaves as before: no prompt, the refusal kinds unchanged.
    expect(releaseRefusal(error)).toEqual({ kind: 'other' });
    expect(runoutRefusal(new BridgeError('http', 'Not queued.', 409, 'conflict'))).toBeNull();
    expect(runoutRefusal(new BridgeError('http', 'x', 409, 'conflict', [], null, []))).toBeNull();
    expect(runoutRefusal(new BridgeError('http', 'Gone.', 404, 'not_found', [], null, [A3]))).toBeNull();
    expect(runoutRefusal(new Error('x'))).toBeNull();
    // A forecast whose entries all fail the guard is none.
    const bad = bridge(json(409, { ...RUNOUT_CONFLICT, runout: [{ target: null }] }));
    const none = await refusal(
      bridgeApi.releaseJob(SETTINGS, 4, FINGERPRINT, { fetch: bad.fetch, acknowledgeRunout: false }),
    );
    expect(none.runout).toBeNull();
  });

  it('releases again without the field on a bridge from before the prompt (400 for the strict body)', async () => {
    const unknownKey = {
      error: {
        code: 'validation_error',
        message: 'Invalid input: (body): Unrecognized key: "acknowledge_runout"',
        details: [{ path: '(body)', message: 'Unrecognized key: "acknowledge_runout"' }],
      },
    };
    const { fetch, bodies } = bridge(json(400, unknownKey), json(200, JOB));
    await expect(
      bridgeApi.releaseJob(SETTINGS, 4, FINGERPRINT, { fetch, acknowledgeRunout: false }),
    ).resolves.toEqual(JOB);
    expect(bodies).toEqual([
      { preflight_fingerprint: FINGERPRINT, acknowledge_runout: false },
      { preflight_fingerprint: FINGERPRINT },
    ]);
    // No fingerprint either (a still older bridge): the second try has no body at all, as before.
    const older = bridge(json(400, unknownKey), json(200, JOB));
    await bridgeApi.releaseJob(SETTINGS, 4, undefined, { fetch: older.fetch, acknowledgeRunout: true });
    expect(older.bodies).toEqual([{ acknowledge_runout: true }, null]);
    // Without the field nothing is tried twice, and a refusal of the second try is the answer.
    const plain = bridge(json(400, unknownKey));
    await refusal(bridgeApi.releaseJob(SETTINGS, 4, FINGERPRINT, { fetch: plain.fetch }));
    expect(plain.bodies).toHaveLength(1);
    const twice = bridge(json(400, unknownKey), json(400, unknownKey));
    const error = await refusal(
      bridgeApi.releaseJob(SETTINGS, 4, FINGERPRINT, { fetch: twice.fetch, acknowledgeRunout: false }),
    );
    expect(error.status).toBe(400);
    expect(twice.bodies).toHaveLength(2);
    // Other refusals are not retried.
    const conflict = bridge(json(409, { error: { code: 'conflict', message: 'Not queued.' } }));
    await refusal(
      bridgeApi.releaseJob(SETTINGS, 4, FINGERPRINT, { fetch: conflict.fetch, acknowledgeRunout: false }),
    );
    expect(conflict.bodies).toHaveLength(1);
  });
});

describe('a release with the prompt', () => {
  const runoutError = () => new BridgeError('http', 'Runs out.', 409, 'conflict', [], null, [A3]);

  it('releases at once when nothing runs out, without asking', async () => {
    const release = vi.fn(async (_acknowledge: boolean) => JOB);
    const ask = vi.fn(async () => true);
    await expect(releaseWithRunoutPrompt(release, ask)).resolves.toEqual({ released: true, value: JOB });
    expect(release.mock.calls).toEqual([[false]]);
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks on a forecast and sends the same release acknowledged once confirmed', async () => {
    const release = vi.fn(async (acknowledge: boolean) => {
      if (!acknowledge) throw runoutError();
      return JOB;
    });
    const ask = vi.fn(async (_runout: BridgeRunoutForecast[]) => true);
    await expect(releaseWithRunoutPrompt(release, ask)).resolves.toEqual({ released: true, value: JOB });
    expect(release.mock.calls).toEqual([[false], [true]]);
    expect(ask.mock.calls).toEqual([[[A3]]]);
  });

  it('leaves the job on hold when the person cancels', async () => {
    const release = vi.fn(async (_acknowledge: boolean): Promise<BridgeJob> => {
      throw runoutError();
    });
    await expect(releaseWithRunoutPrompt(release, async () => false)).resolves.toEqual({ released: false });
    expect(release.mock.calls).toEqual([[false]]);
  });

  it('throws every other refusal as before, also one of the confirmed release', async () => {
    const changed = new BridgeError('http', 'Changed.', 409, 'conflict', [], JOB);
    const ask = vi.fn(async () => true);
    await expect(releaseWithRunoutPrompt(async () => Promise.reject(changed), ask)).rejects.toBe(changed);
    expect(ask).not.toHaveBeenCalled();
    const second = vi.fn(async (acknowledge: boolean): Promise<BridgeJob> => {
      throw acknowledge ? changed : runoutError();
    });
    await expect(releaseWithRunoutPrompt(second, ask)).rejects.toBe(changed);
  });

  it('confirms no plate when the prompt was cancelled in the plate sheet', async () => {
    const confirm = vi.fn(async () => undefined);
    const hold = vi.fn(async () => undefined);
    const result = await confirmPlateAndStart(4, undefined, {
      release: async () => RELEASE_CANCELLED,
      confirm,
      hold,
    });
    expect(result).toEqual({ step: 'cancelled' });
    expect(confirm).not.toHaveBeenCalled();
    expect(hold).not.toHaveBeenCalled();
  });
});

describe('the lines of the prompt', () => {
  it('names slot, filament, what is left and what the queue needs, in English and German', () => {
    expect(runoutLines([A3], SNAPSHOT, EN, 'en')).toEqual([
      {
        key: '0/2',
        text: 'A3 · PLA Matte: about 350 g left, the queue needs about 390 g (AMS estimate)',
        color: '#00AE42FF',
      },
    ]);
    expect(runoutLines([A3], SNAPSHOT, DE, 'de')[0]?.text).toBe(
      'A3 · PLA Matte: noch etwa 350 g, die Warteschlange braucht etwa 390 g (Schätzung des AMS)',
    );
  });

  it("uses the job's own wording with nothing ahead, a decimal comma in German, and no estimate mark", () => {
    expect(runoutLines([EXTERNAL], SNAPSHOT, EN, 'en')[0]).toEqual({
      key: '255/254',
      text: 'External · unknown: about 4.5 g left, the job needs about 8.3 g',
      color: null,
    });
    expect(runoutLines([EXTERNAL], SNAPSHOT, DE, 'de')[0]?.text).toBe(
      'Extern · unbekannt: noch etwa 4,5 g, der Auftrag braucht etwa 8,3 g',
    );
  });

  it('says tight, not short, for a spool that holds with the reserve of 20 g or less', () => {
    const tight: BridgeRunoutForecast = { ...A3, remaining_grams: 400, estimated: false, tight: true };
    expect(runoutLines([tight], SNAPSHOT, EN, 'en')[0]?.text).toBe(
      'A3 · PLA Matte: about 400 g left, the queue needs about 390 g – tight, 20 g or less to spare',
    );
    expect(runoutLines([tight], SNAPSHOT, DE, 'de')[0]?.text).toBe(
      'A3 · PLA Matte: noch etwa 400 g, die Warteschlange braucht etwa 390 g – knapp, höchstens 20 g Reserve',
    );
    // The estimate mark stays last.
    expect(runoutLines([{ ...tight, estimated: true }], SNAPSHOT, EN, 'en')[0]?.text).toBe(
      'A3 · PLA Matte: about 400 g left, the queue needs about 390 g – tight, 20 g or less to spare (AMS estimate)',
    );
    // The title follows only when every spool named is tight.
    expect(runoutTitle([tight], EN)).toBe('A spool will likely get tight');
    expect(runoutTitle([tight], DE)).toBe('Eine Spule wird wahrscheinlich knapp');
    expect(runoutTitle([tight, EXTERNAL], DE)).toBe('Eine Spule geht wahrscheinlich aus');
    expect(runoutTitle([A3], EN)).toBe('A spool will likely run out');
    expect(runoutTitle([], EN)).toBe('A spool will likely run out');
    // The bridge's answer with the mark passes the schema and the client's guard.
    const body = { error: { code: 'conflict', message: 'x' }, runout: [tight] };
    expect(BridgeReleaseConflictSchema.parse(body).runout).toEqual([tight]);
    expect(isBridgeRunoutForecast(tight)).toBe(true);
    expect(isBridgeRunoutForecast({ ...tight, tight: 'yes' })).toBe(false);
  });

  it('falls back to the material, names an AMS HT, and copes without a snapshot', () => {
    const ht: BridgeRunoutForecast = {
      ...EXTERNAL,
      target: { kind: 'ams', unit: 128, slot: 0 },
      remaining_grams: 12,
    };
    expect(runoutLines([ht], SNAPSHOT, EN, 'en')[0]?.text).toBe(
      'HT1 · PETG: about 12 g left, the job needs about 8.3 g',
    );
    expect(runoutLines([A3, ht], undefined, EN, 'en').map((line) => line.text)).toEqual([
      'A3 · unknown: about 350 g left, the queue needs about 390 g (AMS estimate)',
      'HT1 · unknown: about 12 g left, the job needs about 8.3 g',
    ]);
  });
});
