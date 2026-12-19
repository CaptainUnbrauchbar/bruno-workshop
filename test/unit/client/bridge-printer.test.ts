import { describe, expect, it, vi } from 'vitest';
import {
  BRIDGE_DETECT_TIMEOUT_MS,
  BRIDGE_IGNORE_TIMEOUT_MS,
  BRIDGE_TIMEOUT_MS,
  BridgeError,
  bridgeApi,
  describeBridgeError,
  isDetectPlateResult,
  isPrinterControlResult,
  isPrinterSnapshot,
  parsePrinterSnapshot,
} from '../../../src/client/api/bridge';
import {
  filamentView,
  finishTime,
  layerText,
  navPrinter,
  percentText,
  PRINTER_POLL_MS,
  printerPollInterval,
  remainingText,
  slotName,
  statusFromPrinter,
  temperatureText,
  unitClimate,
  unitName,
} from '../../../src/client/lib/printer';
import {
  DetectPlateResultSchema,
  PrinterControlResultSchema,
  PrinterSnapshotSchema,
  type AmsTray,
  type PrinterSnapshot,
} from '../../../src/shared/bridge';
import { formatClock, formatMinutes } from '../../../src/shared/format';
import { DE, EN } from './messages';

const SETTINGS = { url: 'https://bridge.example.net', token: 'test-token-'.padEnd(43, 'x') };
const APP = 'https://queue.example.org';

/** What the bridge's simulation sends while it prints (bruno-bridge, src/adapters/printer/simulation.ts). */
const PRINTING: PrinterSnapshot = {
  schema_version: 1,
  generated_at: '2026-12-16T14:03:00.000Z',
  source: 'simulation',
  connection: {
    reachable: true,
    since: '2026-12-16T14:00:00.000Z',
    last_report_at: '2026-12-16T14:03:00.000Z',
  },
  state: 'printing',
  job: {
    name: 'bracket',
    plate: 1,
    progress_percent: 64,
    layer_current: 76,
    layer_total: 120,
    remaining_minutes: 80,
    started_at: '2026-12-16T14:01:00.000Z',
  },
  temperatures: {
    nozzle: { current: 219.6, target: 220 },
    bed: { current: 55.2, target: 55 },
    chamber: { current: 30, target: null },
  },
  ams: [
    {
      id: 0,
      humidity_percent: 18,
      temperature: 24,
      firmware: '00.00.07.00',
      trays: [
        {
          slot: 0,
          present: true,
          material: 'PLA',
          name: 'PLA Basic',
          color_hex: '#FFFFFF',
          remain_percent: 77,
          bambu_spool: true,
          in_use: true,
        },
        {
          slot: 1,
          present: true,
          material: 'PETG',
          name: 'PETG',
          color_hex: '#1A1A1A',
          remain_percent: null,
          bambu_spool: false,
          in_use: false,
        },
        {
          slot: 2,
          present: true,
          material: 'PLA',
          name: 'PLA Matte',
          color_hex: '#FFAA00',
          remain_percent: 35,
          bambu_spool: true,
          in_use: false,
        },
        {
          slot: 3,
          present: false,
          material: null,
          name: null,
          color_hex: null,
          remain_percent: null,
          bambu_spool: null,
          in_use: false,
        },
      ],
    },
  ],
  external_spool: {
    present: false,
    material: null,
    name: null,
    color_hex: null,
    remain_percent: null,
    bambu_spool: null,
    in_use: false,
  },
  plate: { state: 'occupied', since: '2026-12-16T14:01:00.000Z', type: null },
  firmware: { printer: '01.02.00.00' },
  usb_stick: true,
  door_open: false,
};

/** Everything the bridge may not know, as `null`. */
const UNKNOWN: PrinterSnapshot = {
  ...PRINTING,
  source: 'printer',
  connection: { reachable: false, since: null, last_report_at: null },
  state: 'unknown',
  job: {
    name: null,
    plate: null,
    progress_percent: null,
    layer_current: null,
    layer_total: null,
    remaining_minutes: null,
    started_at: null,
  },
  temperatures: {
    nozzle: { current: null, target: null },
    bed: { current: null, target: null },
    chamber: null,
  },
  ams: [
    {
      id: 0,
      humidity_percent: null,
      temperature: null,
      firmware: null,
      trays: [
        {
          slot: 0,
          present: null,
          material: null,
          name: null,
          color_hex: null,
          remain_percent: null,
          bambu_spool: null,
          in_use: false,
        },
      ],
    },
  ],
  external_spool: null,
  plate: { state: 'unknown', since: '2026-12-16T13:00:00.000Z', type: null },
  firmware: { printer: null },
  usb_stick: null,
  door_open: null,
};

/** Paused with the plate mismatch `0500-8051`; the camera saw a Textured PEI Plate at the start. */
const PLATE_WARNING: PrinterSnapshot = {
  ...PRINTING,
  source: 'printer',
  state: 'paused',
  print_error: 83_918_929,
  detected_plate_id: 'P0101',
  detected_plate_type: 'textured_plate',
};

const tray = (changes: Partial<AmsTray>): AmsTray => ({ ...PRINTING.ams[0]!.trays[0]!, ...changes });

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

describe('printer snapshot: schema and guard', () => {
  it('accepts what the bridge sends, with values and with every value unknown', () => {
    for (const snapshot of [PRINTING, UNKNOWN, { ...PRINTING, job: null, ams: [] }, PLATE_WARNING]) {
      expect(PrinterSnapshotSchema.safeParse(snapshot).success).toBe(true);
      expect(isPrinterSnapshot(snapshot)).toBe(true);
    }
  });

  const firstTray = PRINTING.ams[0]!.trays[0]!;
  const withTray = (changes: Record<string, unknown>) => ({
    ...PRINTING,
    ams: [{ ...PRINTING.ams[0]!, trays: [{ ...firstTray, ...changes }] }],
  });
  const { door_open: _door, ...withoutDoor } = PRINTING;
  const samples: [string, unknown][] = [
    ['the simulation while printing', PRINTING],
    ['everything unknown', UNKNOWN],
    ['an unknown field (new fields come without a new version)', { ...PRINTING, energy_wh: 12 }],
    ['a newer version', { ...PRINTING, schema_version: 2 }],
    ['an unknown state', { ...PRINTING, state: 'sleeping' }],
    ['an unknown source', { ...PRINTING, source: 'cloud' }],
    ['an unknown plate state', { ...PRINTING, plate: { ...PRINTING.plate, state: 'dirty' } }],
    ['a missing field instead of null', withoutDoor],
    ['progress above 100', { ...PRINTING, job: { ...PRINTING.job, progress_percent: 101 } }],
    ['a fraction of a layer', { ...PRINTING, job: { ...PRINTING.job, layer_current: 1.5 } }],
    ['plate 0', { ...PRINTING, job: { ...PRINTING.job, plate: 0 } }],
    ['a colour in lower case', withTray({ color_hex: '#ffaa00' })],
    ['a colour with alpha', withTray({ color_hex: '#FFAA00CC' })],
    ['a colour without #', withTray({ color_hex: 'FFAA00' })],
    ['remaining as text', withTray({ remain_percent: '80' })],
    ['in_use null (never unknown)', withTray({ in_use: null })],
    ['humidity above 100', { ...PRINTING, ams: [{ ...PRINTING.ams[0]!, humidity_percent: 120 }] }],
    ['a temperature as text', { ...PRINTING, temperatures: { ...PRINTING.temperatures, bed: '55' } }],
    ['an empty time', { ...PRINTING, generated_at: '' }],
    ['an array', [PRINTING]],
    ['null', null],
    // Fields added after schema_version 1: optional, nullable.
    ['a plate warning with the detected plate', PLATE_WARNING],
    [
      'the added fields as null',
      { ...PRINTING, print_error: null, detected_plate_id: null, detected_plate_type: null },
    ],
    ['an unread plate marker', { ...PRINTING, detected_plate_id: '00000', detected_plate_type: null }],
    ['a plate type this app does not know', { ...PLATE_WARNING, detected_plate_type: 'future_plate' }],
    ['print_error 0', { ...PRINTING, print_error: 0 }],
    ['a negative print_error', { ...PRINTING, print_error: -1 }],
    ['a fraction as print_error', { ...PRINTING, print_error: 1.5 }],
    ['print_error as text', { ...PRINTING, print_error: '0500-8051' }],
    ['detected_plate_id as a number', { ...PRINTING, detected_plate_id: 101 }],
    ['detected_plate_type as a number', { ...PRINTING, detected_plate_type: 1 }],
  ];

  it.each(samples)('the guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isPrinterSnapshot(sample)).toBe(PrinterSnapshotSchema.safeParse(sample).success);
  });

  it('refuses a snapshot of another version as unsupported, with the version', () => {
    let error: unknown;
    try {
      parsePrinterSnapshot({ ...PRINTING, schema_version: 2, state: 'something new' });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(BridgeError);
    expect((error as BridgeError).kind).toBe('unsupported_version');
    expect((error as BridgeError).message).toBe('2');
  });

  it('calls anything else that does not fit an invalid response', () => {
    for (const sample of [{ ...PRINTING, state: 'sleeping' }, { status: 'ok' }, 'text', null]) {
      expect(() => parsePrinterSnapshot(sample)).toThrow(BridgeError);
      try {
        parsePrinterSnapshot(sample);
      } catch (e) {
        expect((e as BridgeError).kind).toBe('invalid_response');
      }
    }
  });
});

describe('bridgeApi.printer', () => {
  it('asks GET /api/printer with the token and returns the snapshot', async () => {
    const calls: string[] = [];
    const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      calls.push(`${init.method} ${String(input)} ${new Headers(init.headers).get('Authorization')}`);
      return json(200, PRINTING);
    }) as typeof globalThis.fetch;
    await expect(bridgeApi.printer(SETTINGS, { fetch })).resolves.toEqual(PRINTING);
    expect(calls).toEqual([`GET https://bridge.example.net/api/printer Bearer ${SETTINGS.token}`]);
  });

  it('turns a newer version into `unsupported_version` and an error answer into the usual kinds', async () => {
    const answer = (status: number, body: unknown) => (async () => json(status, body)) as typeof fetch;
    const newer = await failure(
      bridgeApi.printer(SETTINGS, { fetch: answer(200, { ...PRINTING, schema_version: 3 }) }),
    );
    expect(newer.kind).toBe('unsupported_version');
    const forbidden = await failure(
      bridgeApi.printer(SETTINGS, {
        fetch: answer(403, { error: { code: 'forbidden', message: 'Not for this token.' } }),
      }),
    );
    expect(forbidden.kind).toBe('forbidden');
  });

  it('has texts for a newer version in both languages', () => {
    const error = new BridgeError('unsupported_version', '2', 200, 'printer_snapshot');
    expect(describeBridgeError(error, EN, APP)).toEqual({
      title: EN.bridge.errors.unsupportedVersion('2'),
      hints: [EN.bridge.hints.updateApp],
    });
    expect(describeBridgeError(error, DE, APP).title).toContain('Version 2');
    expect(describeBridgeError(error, DE, APP).title).toContain('Version 1');
  });
});

describe('printer actions: ignore a warning, detect the plate', () => {
  const IGNORED = { state: 'printing', confirmed_at: '2026-12-18T10:00:00.000Z' };
  const DETECTED = {
    detected_plate_id: 'P0101',
    detected_plate_type: 'textured_plate',
    plate_type: 'textured_plate',
    confirmed_at: '2026-12-18T10:01:30.000Z',
  };

  const controlSamples: [string, unknown][] = [
    ['printing again', IGNORED],
    ['a state this app does not know', { ...IGNORED, state: 'resuming' }],
    ['an empty state', { ...IGNORED, state: '' }],
    ['without the time', { state: 'printing' }],
    ['an empty time', { ...IGNORED, confirmed_at: '' }],
    ['null', null],
  ];
  it.each(controlSamples)('the ignore guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isPrinterControlResult(sample)).toBe(PrinterControlResultSchema.safeParse(sample).success);
  });

  const detectSamples: [string, unknown][] = [
    ['a recognised plate', DETECTED],
    [
      'an unread marker, the plate type kept',
      { ...DETECTED, detected_plate_id: '00000', detected_plate_type: null, plate_type: 'supertack_plate' },
    ],
    ['nothing known', { ...DETECTED, detected_plate_id: null, detected_plate_type: null, plate_type: null }],
    ['a plate type this app does not know', { ...DETECTED, detected_plate_type: 'future_plate' }],
    ['without plate_type (an incomplete answer)', { ...DETECTED, plate_type: undefined }],
    ['the id as a number', { ...DETECTED, detected_plate_id: 101 }],
    ['without the time', { ...DETECTED, confirmed_at: undefined }],
    ['an array', [DETECTED]],
  ];
  it.each(detectSamples)('the detect guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isDetectPlateResult(sample)).toBe(DetectPlateResultSchema.safeParse(sample).success);
  });

  it('posts to /api/printer/ignore and /api/plate/detect without a body and returns the answers', async () => {
    const calls: { method?: string; path: string; body: unknown }[] = [];
    const fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const url = new URL(String(input));
      calls.push({ method: init.method, path: url.pathname, body: init.body });
      return json(200, url.pathname === '/api/printer/ignore' ? IGNORED : DETECTED);
    }) as typeof globalThis.fetch;
    await expect(bridgeApi.ignorePrinterWarning(SETTINGS, { fetch })).resolves.toEqual(IGNORED);
    await expect(bridgeApi.detectPlate(SETTINGS, { fetch })).resolves.toEqual(DETECTED);
    expect(calls).toEqual([
      { method: 'POST', path: '/api/printer/ignore', body: undefined },
      { method: 'POST', path: '/api/plate/detect', body: undefined },
    ]);
  });

  it('keeps the message of a refusal (409)', async () => {
    const fetch = (async () =>
      json(409, {
        error: { code: 'conflict', message: 'Another command is running.' },
      })) as typeof globalThis.fetch;
    const error = await failure(bridgeApi.detectPlate(SETTINGS, { fetch }));
    expect(error).toMatchObject({ kind: 'http', status: 409, message: 'Another command is running.' });
  });

  it.each([
    ['ignore', BRIDGE_IGNORE_TIMEOUT_MS, bridgeApi.ignorePrinterWarning],
    ['detect', BRIDGE_DETECT_TIMEOUT_MS, bridgeApi.detectPlate],
  ] as const)('waits longer than other calls for the printer: %s', async (_name, limit, call) => {
    expect(limit).toBeGreaterThan(BRIDGE_TIMEOUT_MS);
    vi.useFakeTimers();
    try {
      // Answers only when aborted, like a bridge that waits for the printer.
      const fetch = (async (_input: RequestInfo | URL, init: RequestInit = {}) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        })) as typeof globalThis.fetch;
      let settled = false;
      const result = failure(call(SETTINGS, { fetch })).finally(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(limit - 1);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect((await result).kind).toBe('timeout');
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('polling the snapshot', () => {
  const page = { every: PRINTER_POLL_MS.page, inBackground: true };
  const nav = { every: PRINTER_POLL_MS.nav, inBackground: false };
  const ok = { snapshot: PRINTING, error: null };

  it('asks every 5 s while the printer view is visible, every minute in a hidden tab', () => {
    expect(printerPollInterval({ visible: true, ...ok }, page)).toBe(5_000);
    expect(printerPollInterval({ visible: false, ...ok }, page)).toBe(60_000);
    expect(printerPollInterval({ visible: true, snapshot: undefined, error: null }, page)).toBe(5_000);
  });

  it('asks every 30 s for the navigation, and not at all from a hidden tab', () => {
    expect(printerPollInterval({ visible: true, ...ok }, nav)).toBe(30_000);
    expect(printerPollInterval({ visible: false, ...ok }, nav)).toBe(false);
    expect(
      printerPollInterval(
        { visible: false, snapshot: undefined, error: new BridgeError('network', 'n') },
        nav,
      ),
    ).toBe(false);
  });

  it('slows down while the bridge does not answer, and keeps asking', () => {
    for (const kind of ['network', 'timeout', 'http'] as const) {
      const error = new BridgeError(kind, kind);
      expect(printerPollInterval({ visible: true, snapshot: PRINTING, error }, page)).toBe(15_000);
      expect(printerPollInterval({ visible: false, snapshot: undefined, error }, page)).toBe(60_000);
    }
    expect(printerPollInterval({ visible: true, snapshot: undefined, error: new Error('x') }, page)).toBe(
      15_000,
    );
  });

  it('stops for a refused token: only new settings (a new query) try again', () => {
    for (const kind of ['unauthorized', 'forbidden'] as const) {
      const error = new BridgeError(kind, kind, kind === 'unauthorized' ? 401 : 403);
      expect(printerPollInterval({ visible: true, snapshot: PRINTING, error }, page)).toBe(false);
    }
  });

  it('asks rarely for an answer it cannot read', () => {
    for (const kind of ['unsupported_version', 'invalid_response'] as const) {
      const error = new BridgeError(kind, '2');
      expect(printerPollInterval({ visible: true, snapshot: undefined, error }, page)).toBe(60_000);
    }
  });

  it('slows down while the bridge cannot reach the printer', () => {
    const away = { ...PRINTING, connection: { ...PRINTING.connection, reachable: false } };
    expect(printerPollInterval({ visible: true, snapshot: away, error: null }, page)).toBe(15_000);
    expect(printerPollInterval({ visible: true, snapshot: away, error: null }, nav)).toBe(30_000);
  });
});

describe('status of the bridge from the snapshot', () => {
  it('names connected, checking, token refused and unreachable', () => {
    expect(statusFromPrinter(false, undefined, null)).toBe('unconfigured');
    expect(statusFromPrinter(true, undefined, null)).toBe('checking');
    expect(statusFromPrinter(true, PRINTING, null)).toBe('connected');
    expect(statusFromPrinter(true, PRINTING, new BridgeError('forbidden', 'f', 403))).toBe('token');
    expect(statusFromPrinter(true, PRINTING, new BridgeError('network', 'n'))).toBe('unreachable');
    expect(statusFromPrinter(true, undefined, new BridgeError('unsupported_version', '2'))).toBe('connected');
  });
});

describe('values as the printer view shows them', () => {
  it('shows unknown values as unknown, never as 0', () => {
    for (const [t, lang] of [
      [EN, 'en'],
      [DE, 'de'],
    ] as const) {
      expect(percentText(null, t, lang)).toBeNull();
      expect(remainingText(UNKNOWN.job, lang)).toBeNull();
      expect(remainingText(null, lang)).toBeNull();
      expect(layerText(UNKNOWN.job, t, lang)).toBeNull();
      expect(finishTime(UNKNOWN)).toBeNull();
      const nozzle = temperatureText(UNKNOWN.temperatures.nozzle, t, lang);
      expect(nozzle).toEqual({ main: t.printer.unknown, known: false, sub: '' });
      expect(temperatureText(null, t, lang).main).toBe(t.printer.unknown);
      expect(unitClimate(UNKNOWN.ams[0]!, t, lang)).toBe(t.printer.humidityUnknown);
      const slot = filamentView(UNKNOWN.ams[0]!.trays[0]!, t, lang);
      expect(slot).toMatchObject({ kind: 'unknown', title: t.printer.slotUnknown, remain: null });
      expect(slot.colorText).toBe(t.printer.colorUnknown);
    }
  });

  it('shows real zeros as zeros', () => {
    expect(percentText(0, EN, 'en')).toBe('0%');
    expect(percentText(0, DE, 'de')).toBe('0 %');
    expect(remainingText({ ...PRINTING.job!, remaining_minutes: 0 }, 'en')).toBe('0 min');
    expect(filamentView(tray({ remain_percent: 0 }), EN, 'en')).toMatchObject({
      remain: '0% left',
      low: true,
    });
    expect(temperatureText({ current: 0, target: 0 }, EN, 'en')).toEqual({
      main: '0',
      known: true,
      sub: '°C · off',
    });
  });

  it('formats temperatures, progress, time left and layers', () => {
    expect(temperatureText(PRINTING.temperatures.nozzle, EN, 'en')).toEqual({
      main: '220',
      known: true,
      sub: '/ 220 °C',
    });
    expect(temperatureText(PRINTING.temperatures.chamber, DE, 'de')).toEqual({
      main: '30',
      known: true,
      sub: '°C',
    });
    expect(temperatureText({ current: null, target: 220 }, EN, 'en')).toEqual({
      main: 'unknown',
      known: false,
      sub: '/ 220 °C',
    });
    expect(percentText(64, DE, 'de')).toBe('64 %');
    expect(remainingText(PRINTING.job, 'de')).toBe('1 h 20 min');
    expect(layerText(PRINTING.job, EN, 'en')).toBe('76 / 120');
    expect(layerText({ ...PRINTING.job!, layer_current: null }, EN, 'en')).toBe('– / 120');
  });

  it('works out the finish time only while the print runs', () => {
    const now = new Date('2026-12-16T14:03:00.000Z');
    expect(finishTime(PRINTING, now)).toBe(formatClock('2026-12-16T15:23:00.000Z', now));
    expect(finishTime({ ...PRINTING, state: 'finished' }, now)).toBeNull();
    expect(finishTime({ ...PRINTING, state: 'paused' }, now)).toBeNull();
  });

  it('names the AMS slots as the printer does and describes each spool', () => {
    expect(slotName(0, 0)).toBe('A1');
    expect(slotName(1, 3)).toBe('B4');
    const unit = PRINTING.ams[0]!;
    expect(unitName(unit, 1, EN)).toBe('AMS');
    expect(unitName({ ...unit, id: 1 }, 2, EN)).toBe('AMS B');
    expect(unitClimate(unit, DE, 'de')).toBe('Feuchte 18 % · 24 °C');

    const [white, petg, orange, empty] = unit.trays.map((t) => filamentView(t, EN, 'en'));
    expect(white).toMatchObject({
      kind: 'filament',
      title: 'PLA Basic',
      material: null,
      color: '#FFFFFF',
      colorText: 'Colour #FFFFFF',
      remain: '77% left',
      active: true,
      low: false,
    });
    // A third-party spool (no Bambu RFID tag): the printer never knows what is left, so no line at all.
    expect(petg).toMatchObject({ title: 'PETG', remain: null });
    expect(orange).toMatchObject({ title: 'PLA Matte', remain: '35% left' });
    expect(empty).toMatchObject({ kind: 'empty', title: EN.printer.slotEmpty, color: null });
    expect(filamentView(tray({ remain_percent: null, bambu_spool: null }), DE, 'de').remain).toBe(
      DE.printer.remainUnknown,
    );
    expect(filamentView(tray({ name: 'Galaxy Black', material: 'PETG' }), EN, 'en').material).toBe('PETG');
    expect(filamentView(tray({ name: null, material: null }), EN, 'en').title).toBe(
      EN.printer.filamentUnknown,
    );
    expect(filamentView(tray({ color_hex: null }), EN, 'en')).toMatchObject({
      color: null,
      colorText: EN.printer.colorUnknown,
    });
  });
});

describe('the printer navigation entry', () => {
  it('shows the bridge status until the bridge answers', () => {
    expect(navPrinter('unreachable', undefined, EN, 'en')).toMatchObject({
      light: { tone: 'bad' },
      progress: null,
      notable: true,
    });
    expect(navPrinter('token', PRINTING, EN, 'en').light.tone).toBe('bad');
    expect(navPrinter('unconfigured', undefined, EN, 'en')).toMatchObject({
      light: { tone: 'muted' },
      notable: false,
    });
  });

  it('carries a live light and the progress while printing, nothing loud while idle', () => {
    expect(navPrinter('connected', PRINTING, DE, 'de')).toMatchObject({
      light: { tone: 'accent', live: true },
      progress: '64 %',
      notable: true,
      label: 'Drucker: Druckt, 64 %',
    });
    expect(navPrinter('connected', { ...PRINTING, state: 'paused' }, EN, 'en')).toMatchObject({
      light: { tone: 'warn' },
      progress: '64%',
    });
    expect(navPrinter('connected', { ...PRINTING, state: 'idle', job: null }, EN, 'en')).toMatchObject({
      light: { tone: 'ok' },
      progress: null,
      notable: false,
    });
  });

  it('says when the bridge cannot reach the printer', () => {
    const away = {
      ...PRINTING,
      state: 'unknown' as const,
      connection: { ...PRINTING.connection, reachable: false },
    };
    expect(navPrinter('connected', away, EN, 'en')).toMatchObject({
      light: { tone: 'bad' },
      progress: null,
      label: EN.printer.printerAwayShort,
    });
  });
});

describe('format helpers of the printer view', () => {
  it('writes minutes as hours and minutes', () => {
    expect(formatMinutes(45, 'en')).toBe('45 min');
    expect(formatMinutes(80, 'de')).toBe('1 h 20 min');
    expect(formatMinutes(125, 'en')).toBe('2 h 05 min');
    expect(formatMinutes(120, 'en')).toBe('2 h');
    expect(formatMinutes(-3, 'en')).toBe('0 min');
  });

  it('writes a time of today as the clock time, another day with the date', () => {
    const now = new Date(2026, 11, 16, 14, 0);
    expect(formatClock(new Date(2026, 11, 16, 8, 5).toISOString(), now)).toBe('08:05');
    expect(formatClock(new Date(2026, 11, 15, 8, 5).toISOString(), now)).toBe('15-12-2026, 08:05');
    expect(formatClock('not a time', now)).toBe('not a time');
  });
});
