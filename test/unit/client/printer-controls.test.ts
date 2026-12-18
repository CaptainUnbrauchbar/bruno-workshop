import { describe, expect, it, vi } from 'vitest';
import {
  BRIDGE_CONTROL_TIMEOUT_MS,
  BRIDGE_TIMEOUT_MS,
  BridgeError,
  bridgeApi,
  isLightControlResult,
  isPrinterSnapshot,
  isSpeedControlResult,
} from '../../../src/client/api/bridge';
import {
  nextLight,
  printerControlState,
  printerInSight,
  printName,
  queueJobIdOfPrint,
} from '../../../src/client/lib/printerControls';
import {
  LightControlResultSchema,
  PrinterSnapshotSchema,
  SpeedControlResultSchema,
  type PrinterSnapshot,
} from '../../../src/shared/bridge';
import { SPEED_LEVELS } from '../../../src/shared/printer';
import { DE, EN } from './messages';

const SETTINGS = { url: 'https://bridge.example.net', token: 'test-token-'.padEnd(43, 'x') };

/** A print running, the printer in sight: its last report 1 s before the snapshot. */
const PRINTING: PrinterSnapshot = {
  schema_version: 1,
  generated_at: '2026-12-18T14:03:01.000Z',
  source: 'printer',
  connection: {
    reachable: true,
    since: '2026-12-18T14:00:00.000Z',
    last_report_at: '2026-12-18T14:03:00.000Z',
  },
  state: 'printing',
  job: {
    name: 'bracket',
    plate: 1,
    progress_percent: 64,
    layer_current: 76,
    layer_total: 120,
    remaining_minutes: 80,
    started_at: '2026-12-18T14:01:00.000Z',
  },
  temperatures: {
    nozzle: { current: 219.6, target: 220 },
    bed: { current: 55.2, target: 55 },
    chamber: null,
  },
  ams: [],
  external_spool: null,
  plate: { state: 'occupied', since: '2026-12-18T14:01:00.000Z', type: 'textured_plate' },
  firmware: { printer: '01.03.00.00' },
  usb_stick: true,
  door_open: false,
  speed_level: 'standard',
  chamber_light: true,
};

const ready = { bridgeAnswers: true, busy: false };
const at = (snapshot: Partial<PrinterSnapshot>): PrinterSnapshot => ({ ...PRINTING, ...snapshot });
const connection = (changes: Partial<PrinterSnapshot['connection']>) =>
  at({ connection: { ...PRINTING.connection, ...changes } });

describe('the printer in sight (the bridge takes a command)', () => {
  it('needs a connection and a report at most 10 s old, by the bridge’s clock', () => {
    expect(printerInSight(PRINTING)).toBe(true);
    expect(printerInSight(at({ generated_at: '2026-12-18T14:03:10.000Z' }))).toBe(true);
    expect(printerInSight(at({ generated_at: '2026-12-18T14:03:10.001Z' }))).toBe(false);
  });

  it('is out of sight unreachable, without a report, with a report from before the connection, or unknown', () => {
    expect(printerInSight(connection({ reachable: false }))).toBe(false);
    expect(printerInSight(connection({ last_report_at: null }))).toBe(false);
    expect(printerInSight(connection({ since: '2026-12-18T14:03:00.500Z' }))).toBe(false);
    expect(printerInSight(connection({ since: null }))).toBe(true);
    expect(printerInSight(at({ state: 'unknown' }))).toBe(false);
    expect(printerInSight(at({ generated_at: 'not a time' }))).toBe(false);
  });
});

describe('which control the printer view offers', () => {
  it('pauses, stops and changes speed while printing; switches the light', () => {
    const state = printerControlState(PRINTING, ready);
    expect(state).toMatchObject({ print: true, paused: false, blocked: null });
    expect(state.enabled).toEqual({ pause: true, resume: false, stop: true, speed: true, light: true });
    expect(state.speedLevel).toBe('standard');
    expect(state.chamberLight).toBe(true);
  });

  it('pauses while preparing, as the bridge does', () => {
    expect(printerControlState(at({ state: 'preparing' }), ready).enabled).toMatchObject({
      pause: true,
      resume: false,
      stop: true,
      speed: true,
    });
  });

  it('resumes and stops while paused, but does not pause again', () => {
    const state = printerControlState(at({ state: 'paused' }), ready);
    expect(state.paused).toBe(true);
    expect(state.enabled).toEqual({ pause: false, resume: true, stop: true, speed: true, light: true });
  });

  it('offers only the light without a print', () => {
    for (const printer of ['idle', 'finished', 'failed'] as const) {
      const state = printerControlState(at({ state: printer }), ready);
      expect(state.print).toBe(false);
      expect(state.enabled).toEqual({ pause: false, resume: false, stop: false, speed: false, light: true });
    }
  });

  it('turns everything off out of sight and says why', () => {
    const away = printerControlState(connection({ reachable: false }), ready);
    expect(Object.values(away.enabled).some(Boolean)).toBe(false);
    expect(away.blocked).toBe('printer');
    const silent = printerControlState(PRINTING, { bridgeAnswers: false, busy: false });
    expect(Object.values(silent.enabled).some(Boolean)).toBe(false);
    expect(silent.blocked).toBe('bridge');
  });

  it('sends one command at a time', () => {
    const state = printerControlState(PRINTING, { bridgeAnswers: true, busy: true });
    expect(Object.values(state.enabled).some(Boolean)).toBe(false);
    expect(state.blocked).toBeNull();
  });

  it('has no speed or light control on a bridge that does not report them, and keeps unknown values unknown', () => {
    const { speed_level: _speed, chamber_light: _light, ...older } = PRINTING;
    const state = printerControlState(older, ready);
    expect(state.enabled.speed).toBe(false);
    expect(state.enabled.light).toBe(false);
    expect(state.speedLevel).toBeUndefined();
    const unknown = printerControlState(at({ speed_level: null, chamber_light: null }), ready);
    expect(unknown.enabled.speed).toBe(true);
    expect(unknown.enabled.light).toBe(true);
    expect(unknown.speedLevel).toBeNull();
    expect(unknown.chamberLight).toBeNull();
  });

  describe('the name of the print the stop names', () => {
    const job = (id: number, filename: string) => ({ id, filename });
    const printingFile = (name: string) => at({ job: PRINTING.job && { ...PRINTING.job, name } });
    const jobFour = printingFile('bonzai-4-bracket');

    it('reads the queue job from the name of the file on the stick', () => {
      expect(queueJobIdOfPrint('bonzai-4-bracket')).toBe(4);
      expect(queueJobIdOfPrint('bonzai-12-a.gcode.3mf')).toBe(12);
      for (const name of [
        'bracket',
        'bonzai-notes',
        'bonzai-4-',
        'my-bonzai-4-bracket',
        '',
        null,
        undefined,
      ]) {
        expect(queueJobIdOfPrint(name)).toBeNull();
      }
    });

    it('names the queue job the printer prints by its file, as the queue shows it', () => {
      expect(printName(jobFour, [job(1, 'clip.gcode.3mf'), job(4, 'Bracket v2.gcode.3mf')])).toBe(
        'Bracket v2.gcode.3mf',
      );
      expect(printName(printingFile('bonzai-4-bracket.gcode.3mf'), [job(4, 'Bracket v2.gcode.3mf')])).toBe(
        'Bracket v2.gcode.3mf',
      );
    });

    it('never names another job from a queue fetched earlier: the printer’s name then', () => {
      // Seen at the queue tab while job 1 printed; job 4 runs now.
      expect(printName(jobFour, [job(1, 'clip.gcode.3mf'), job(2, 'hook.gcode.3mf')])).toBe(
        'bonzai-4-bracket',
      );
    });

    it('takes the printer’s name without queue data (a failed or pending fetch)', () => {
      expect(printName(jobFour, undefined)).toBe('bonzai-4-bracket');
      expect(printName(jobFour, [])).toBe('bonzai-4-bracket');
    });

    it('takes the printer’s name for a print of no queue job, and none without a name', () => {
      expect(printName(printingFile('bracket'), [job(4, 'Bracket v2.gcode.3mf')])).toBe('bracket');
      expect(printName(at({ job: null }), [job(4, 'Bracket v2.gcode.3mf')])).toBeNull();
    });
  });

  it('switches the light to the other state, an unknown light on', () => {
    expect(nextLight(true)).toBe(false);
    expect(nextLight(false)).toBe(true);
    expect(nextLight(null)).toBe(true);
    expect(nextLight(undefined)).toBe(true);
  });
});

describe('the contract of the controls', () => {
  const snapshots: [string, unknown][] = [
    ['speed and light', PRINTING],
    ['every speed level', at({ speed_level: 'ludicrous' })],
    ['both unknown', at({ speed_level: null, chamber_light: null })],
    ['a speed level this app does not know', at({ speed_level: 'warp' as never })],
    ['the light as text', { ...PRINTING, chamber_light: 'on' }],
  ];
  it.each(snapshots)('the snapshot guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isPrinterSnapshot(sample)).toBe(PrinterSnapshotSchema.safeParse(sample).success);
  });

  const confirmed = '2026-12-18T14:04:00.000Z';
  const speedResults: [string, unknown][] = [
    ['a level', { speed_level: 'sport', confirmed_at: confirmed }],
    [
      'a level this app does not know (it waits for the snapshot)',
      { speed_level: 'warp', confirmed_at: confirmed },
    ],
    ['an empty level', { speed_level: '', confirmed_at: confirmed }],
    ['without the time', { speed_level: 'sport' }],
  ];
  it.each(speedResults)('the speed guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isSpeedControlResult(sample)).toBe(SpeedControlResultSchema.safeParse(sample).success);
  });

  const lightResults: [string, unknown][] = [
    ['on', { chamber_light: true, confirmed_at: confirmed }],
    ['off', { chamber_light: false, confirmed_at: confirmed }],
    ['as text', { chamber_light: 'on', confirmed_at: confirmed }],
    ['unknown', { chamber_light: null, confirmed_at: confirmed }],
  ];
  it.each(lightResults)('the light guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isLightControlResult(sample)).toBe(LightControlResultSchema.safeParse(sample).success);
  });

  it('posts each command to its route, with the level or the light as the body', async () => {
    const calls: { path: string; method?: string; body: unknown }[] = [];
    const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const path = new URL(String(input)).pathname;
      calls.push({ path, method: init.method, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const answer =
        path === '/api/printer/speed'
          ? { speed_level: 'sport', confirmed_at: confirmed }
          : path === '/api/printer/light'
            ? { chamber_light: false, confirmed_at: confirmed }
            : { state: 'paused', confirmed_at: confirmed };
      return new Response(JSON.stringify(answer), { status: 200 });
    }) as typeof globalThis.fetch;
    await bridgeApi.pausePrint(SETTINGS, { fetch });
    await bridgeApi.resumePrint(SETTINGS, { fetch });
    await bridgeApi.stopPrint(SETTINGS, { fetch });
    await expect(bridgeApi.setSpeed(SETTINGS, 'sport', { fetch })).resolves.toMatchObject({
      speed_level: 'sport',
    });
    await expect(bridgeApi.setLight(SETTINGS, false, { fetch })).resolves.toMatchObject({
      chamber_light: false,
    });
    expect(calls).toEqual([
      { path: '/api/printer/pause', method: 'POST', body: undefined },
      { path: '/api/printer/resume', method: 'POST', body: undefined },
      { path: '/api/printer/stop', method: 'POST', body: undefined },
      { path: '/api/printer/speed', method: 'POST', body: { level: 'sport' } },
      { path: '/api/printer/light', method: 'POST', body: { on: false } },
    ]);
  });

  it('keeps the bridge’s message when the printer does not confirm in time (504)', async () => {
    const fetch = (async () =>
      new Response(
        JSON.stringify({ error: { code: 'timeout', message: 'Der Drucker hat die Pause nicht bestätigt.' } }),
        { status: 504 },
      )) as typeof globalThis.fetch;
    const error = await bridgeApi.pausePrint(SETTINGS, { fetch }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BridgeError);
    expect(error).toMatchObject({
      kind: 'http',
      status: 504,
      message: 'Der Drucker hat die Pause nicht bestätigt.',
    });
  });

  it('waits longer than other calls, beyond the 10 s the bridge waits for the printer', async () => {
    expect(BRIDGE_CONTROL_TIMEOUT_MS).toBeGreaterThan(Math.max(BRIDGE_TIMEOUT_MS, 10_000));
    vi.useFakeTimers();
    try {
      const fetch = (async (_input: RequestInfo | URL, init: RequestInit = {}) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        })) as typeof globalThis.fetch;
      let settled = false;
      const result = bridgeApi
        .stopPrint(SETTINGS, { fetch })
        .catch((e: unknown) => e)
        .finally(() => {
          settled = true;
        });
      await vi.advanceTimersByTimeAsync(BRIDGE_CONTROL_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(await result).toMatchObject({ kind: 'timeout' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('names every speed level in both languages', () => {
    for (const level of SPEED_LEVELS) {
      expect(EN.printerControls.speed[level]).toBeTruthy();
      expect(DE.printerControls.speed[level]).toBeTruthy();
    }
    expect(DE.printerControls.stopText('bracket')).toContain('„bracket“');
    expect(EN.printerControls.stopText('bracket')).toContain('“bracket”');
  });
});
