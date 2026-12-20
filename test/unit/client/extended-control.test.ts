// The rules of the extended control (AP-42, to-do `extended-control-ui`): which command the printer view offers in
// which state, read from the snapshot as the bridge's rules decide; the auto-off time of the heat hold (also on a
// bridge that does not send it); the presets and the change temperature from the slots; and the calls to the bridge.
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  bridgeApi,
  isFanControlResult,
  isFilamentChangeResult,
  isPrinterSnapshot,
  isTemperatureControlResult,
} from '../../../src/client/api/bridge';
import {
  extendedControlState,
  heatOffAt,
  initialTarget,
  slotChangeTemperature,
  slotFeed,
  stepTarget,
  temperaturePresets,
} from '../../../src/client/lib/extendedControl';
import {
  FanControlResultSchema,
  FilamentChangeResultSchema,
  PrinterSnapshotSchema,
  TemperatureControlResultSchema,
  type BridgeSlot,
  type PrinterSnapshot,
} from '../../../src/shared/bridge';
import { DE, EN } from './messages';

const SETTINGS = { url: 'https://bridge.example.net', token: 'test-token-'.padEnd(43, 'x') };
const ready = { bridgeAnswers: true, busy: false };

/** Idle, in sight (last report 1 s before the snapshot), plate clear, A1 loaded. */
const IDLE: PrinterSnapshot = {
  schema_version: 1,
  generated_at: '2026-12-20T14:00:01.000Z',
  source: 'printer',
  connection: {
    reachable: true,
    since: '2026-12-20T13:00:00.000Z',
    last_report_at: '2026-12-20T14:00:00.000Z',
  },
  state: 'idle',
  job: null,
  temperatures: { nozzle: { current: 24, target: 0 }, bed: { current: 23, target: 0 }, chamber: null },
  ams: [
    {
      id: 0,
      humidity_percent: 20,
      temperature: 24,
      firmware: null,
      trays: [0, 1, 2, 3].map((slot) => ({
        slot,
        present: slot < 3,
        material: slot === 1 ? 'PETG' : 'PLA',
        name: null,
        color_hex: null,
        remain_percent: null,
        bambu_spool: null,
        in_use: slot === 0,
      })),
    },
  ],
  external_spool: null,
  plate: { state: 'clear', since: '2026-12-20T13:30:00.000Z', type: 'textured_plate' },
  firmware: { printer: null },
  usb_stick: true,
  door_open: false,
  fans: { part_cooling_percent: 0, chamber_percent: 0, heatbreak_percent: 0 },
};

function slot(
  tray: number,
  extra: Partial<BridgeSlot> = {},
  type = 'PLA',
  range: [number, number] = [190, 230],
) {
  return {
    ams_id: 0,
    tray_id: tray,
    external: false,
    present: true,
    state: 11,
    in_use: tray === 0,
    reported: {
      tray_type: type,
      tray_info_idx: null,
      color_hex: null,
      nozzle_temp_min: range[0],
      nozzle_temp_max: range[1],
      cali_idx: null,
      bambu: null,
      tray_uuid: null,
    },
    assignment: null,
    spool: null,
    unknown_bambu_spool: false,
    ...extra,
  } satisfies BridgeSlot;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('which command the view offers', () => {
  it('offers everything while idle, in sight, with the plate clear', () => {
    expect(extendedControlState(IDLE, ready)).toEqual({
      gate: null,
      plateGate: false,
      heat: true,
      switchOff: true,
      fan: true,
      feed: true,
    });
  });

  it('keeps heating for a plate that is not confirmed clear, and says so; switching off still works', () => {
    for (const state of ['occupied', 'unknown'] as const) {
      const result = extendedControlState({ ...IDLE, plate: { ...IDLE.plate, state } }, ready);
      expect(result).toMatchObject({ gate: null, plateGate: true, heat: false, switchOff: true, feed: true });
    }
  });

  it('offers only the fan during a print, preparing and paused alike', () => {
    for (const state of ['preparing', 'printing', 'paused'] as const) {
      expect(extendedControlState({ ...IDLE, state }, ready)).toEqual({
        gate: 'printing',
        plateGate: false,
        heat: false,
        switchOff: false,
        fan: true,
        feed: false,
      });
    }
  });

  it('heats and feeds nothing while a filament change runs, but switches off and sets the fan', () => {
    // As the P2S reports a change outside a print (recording filament-change): the state of the last print, no
    // stage (stg_cur -1), ams_status high byte 1 – the bridge's filament_changing.
    const changing: PrinterSnapshot = {
      ...IDLE,
      state: 'failed',
      stage: { code: -1, name: 'none', label: 'None' },
      temperatures: { ...IDLE.temperatures, nozzle: { current: 105, target: 255 } },
      filament_changing: true,
    };
    expect(extendedControlState(changing, ready)).toMatchObject({
      gate: 'changing',
      heat: false,
      feed: false,
      switchOff: true,
      fan: true,
    });
    expect(extendedControlState({ ...changing, filament_changing: false }, ready).gate).toBeNull();
  });

  it('reads the stage for a change on a bridge without filament_changing', () => {
    const { filament_changing: _gone, ...older } = IDLE;
    const changing = { ...older, stage: { code: 4, name: 'changing_filament', label: 'Changing filament' } };
    expect(extendedControlState(changing, ready).gate).toBe('changing');
  });

  it('waits while another command is on its way: one at a time', () => {
    expect(extendedControlState(IDLE, { bridgeAnswers: true, busy: true })).toEqual({
      gate: 'busy',
      plateGate: false,
      heat: false,
      switchOff: false,
      fan: false,
      feed: false,
    });
  });

  it('offers nothing when the bridge does not answer or does not see the printer', () => {
    const off = { plateGate: false, heat: false, switchOff: false, fan: false, feed: false };
    expect(extendedControlState(IDLE, { bridgeAnswers: false, busy: false })).toEqual({
      gate: 'bridge',
      ...off,
    });
    const unreachable = { ...IDLE, connection: { ...IDLE.connection, reachable: false } };
    expect(extendedControlState(unreachable, ready)).toEqual({ gate: 'offline', ...off });
    const stale = { ...IDLE, generated_at: '2026-12-20T14:01:00.000Z' };
    expect(extendedControlState(stale, ready)).toEqual({ gate: 'offline', ...off });
  });
});

describe('the auto-off time of the heat hold', () => {
  const heated: PrinterSnapshot = {
    ...IDLE,
    temperatures: { ...IDLE.temperatures, nozzle: { current: 180, target: 220 } },
    heat_off_at: { nozzle: '2026-12-20T14:30:00.000Z', bed: null },
  };

  it('is the bridge’s time while the heater is on and the time ahead', () => {
    expect(heatOffAt(heated, 'nozzle')).toBe('2026-12-20T14:30:00.000Z');
    expect(heatOffAt(heated, 'bed')).toBeNull();
  });

  it('is none once due (by the bridge’s clock), for a heater that is off, and without the field', () => {
    expect(heatOffAt({ ...heated, generated_at: '2026-12-20T14:30:00.000Z' }, 'nozzle')).toBeNull();
    const off = { ...heated, temperatures: { ...heated.temperatures, nozzle: { current: 60, target: 0 } } };
    expect(heatOffAt(off, 'nozzle')).toBeNull();
    const { heat_off_at: _gone, ...older } = heated;
    expect(heatOffAt(older, 'nozzle')).toBeNull();
    // A print took the heater: no time, even from an older bridge that still sends one.
    expect(heatOffAt({ ...heated, state: 'printing' }, 'nozzle')).toBeNull();
  });

  it('is part of the snapshot contract, optional', () => {
    expect(isPrinterSnapshot(heated)).toBe(true);
    expect(PrinterSnapshotSchema.safeParse(heated).success).toBe(true);
    expect(isPrinterSnapshot(IDLE)).toBe(true);
    expect(isPrinterSnapshot({ ...heated, heat_off_at: { nozzle: 5, bed: null } })).toBe(false);
  });
});

describe('the temperatures the sheet offers', () => {
  const slots = [
    slot(0),
    slot(1, {}, 'PETG', [230, 260]),
    slot(2),
    slot(3, { present: false }, 'ABS', [240, 270]),
  ];

  it('takes the middle of each material’s nozzle range, each material once, empty slots left out', () => {
    expect(temperaturePresets(slots, 'nozzle')).toEqual([
      { material: 'PLA', target: 210 },
      { material: 'PETG', target: 245 },
    ]);
  });

  it('gives the bed the usual value of a known material only', () => {
    expect(temperaturePresets(slots, 'bed')).toEqual([
      { material: 'PLA', target: 55 },
      { material: 'PETG', target: 70 },
    ]);
    expect(temperaturePresets([slot(0, {}, 'PA-CF')], 'bed')).toEqual([]);
    expect(temperaturePresets(undefined, 'nozzle')).toEqual([]);
  });

  it('starts from the target while heating, else the first preset, else a default', () => {
    const presets = temperaturePresets(slots, 'nozzle');
    const heating = {
      ...IDLE,
      temperatures: { ...IDLE.temperatures, nozzle: { current: 200, target: 230 } },
    };
    expect(initialTarget(heating, 'nozzle', presets)).toBe(230);
    expect(initialTarget(IDLE, 'nozzle', presets)).toBe(210);
    expect(initialTarget(IDLE, 'nozzle', [])).toBe(220);
    expect(initialTarget(IDLE, 'bed', [])).toBe(60);
  });

  it('steps by 5 °C within 0 and the heater’s limit', () => {
    expect(stepTarget(220, 1, 'nozzle')).toBe(225);
    expect(stepTarget(300, 1, 'nozzle')).toBe(300);
    expect(stepTarget(110, 1, 'bed')).toBe(110);
    expect(stepTarget(3, -1, 'bed')).toBe(0);
  });
});

describe('loading and unloading a slot', () => {
  const state = extendedControlState(IDLE, ready);
  const empty = {
    ...IDLE,
    ams: IDLE.ams.map((unit) => ({ ...unit, trays: unit.trays.map((tray) => ({ ...tray, in_use: false })) })),
  };

  it('unloads the slot the printer feeds from, at the middle of its range', () => {
    expect(slotFeed(IDLE, slot(0), state)).toEqual({
      action: 'unload',
      enabled: true,
      temperature: 210,
      block: null,
    });
  });

  it('unloads nothing without the slot’s nozzle range: the bridge refuses it', () => {
    expect(slotFeed(IDLE, slot(0, { reported: null }), state)).toEqual({
      action: 'unload',
      enabled: false,
      temperature: null,
      block: 'noTemperatures',
    });
  });

  it('starts no change while the AMS reads a tag, as the bridge refuses one (requireAmsStill)', () => {
    const readingIn = (snapshot: PrinterSnapshot, tray: number): PrinterSnapshot => ({
      ...snapshot,
      ams: snapshot.ams.map((unit) => ({
        ...unit,
        trays: unit.trays.map((t) => (t.slot === tray ? { ...t, reading: true as const } : t)),
      })),
    });
    // The slot itself reads its tag: not ready yet.
    expect(slotFeed(readingIn(empty, 1), slot(1, { in_use: false }), state)).toMatchObject({
      block: 'notReady',
      enabled: false,
    });
    // Another slot reads: neither load nor unload.
    expect(slotFeed(readingIn(empty, 2), slot(1, { in_use: false }), state)).toMatchObject({
      block: 'amsReading',
      enabled: false,
    });
    expect(slotFeed(readingIn(IDLE, 2), slot(0), state)).toMatchObject({
      action: 'unload',
      block: 'amsReading',
      enabled: false,
    });
  });

  it('loads a ready slot into an empty extruder', () => {
    expect(slotFeed(empty, slot(1, { in_use: false }, 'PETG', [230, 260]), state)).toEqual({
      action: 'load',
      enabled: true,
      temperature: 245,
      block: null,
    });
  });

  it('says why a slot cannot be loaded', () => {
    expect(slotFeed(IDLE, slot(1, { in_use: false }), state)?.block).toBe('unloadFirst');
    const external = { ...empty, external_spool: { ...IDLE.ams[0]!.trays[0]!, in_use: true } };
    expect(slotFeed(external, slot(1, { in_use: false }), state)?.block).toBe('externalLoaded');
    expect(slotFeed(empty, slot(3, { in_use: false, present: false }), state)?.block).toBe('empty');
    expect(slotFeed(empty, slot(2, { in_use: false, state: 1 }), state)?.block).toBe('notReady');
    const noRange = slot(2, { in_use: false, reported: null });
    expect(slotFeed(empty, noRange, state)).toMatchObject({ block: 'noTemperatures', enabled: false });
  });

  it('follows the gate, and offers nothing for the external holder', () => {
    const printing = extendedControlState({ ...IDLE, state: 'printing' }, ready);
    expect(slotFeed(IDLE, slot(0), printing)).toMatchObject({ action: 'unload', enabled: false });
    expect(slotFeed(IDLE, slot(0, { ams_id: 255, tray_id: 254, external: true }), state)).toBeNull();
    expect(slotChangeTemperature(undefined)).toBeNull();
  });
});

describe('the calls to the bridge', () => {
  function answer(body: unknown, status = 200) {
    return vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(
        new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }),
      );
  }
  const sent = (fetchMock: ReturnType<typeof answer>) => {
    const [url, init] = fetchMock.mock.calls[0]!;
    return {
      url: String(url),
      method: init?.method,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
  };

  it('sets a temperature and reads the answer with its auto-off time', async () => {
    const result = {
      heater: 'nozzle',
      target: 220,
      reported_target: 220,
      confirmed_at: '2026-12-20T14:00:02Z',
      off_at: '2026-12-20T14:30:02Z',
    };
    const fetchMock = answer(result);
    expect(await bridgeApi.setTemperature(SETTINGS, 'nozzle', 220)).toEqual(result);
    expect(sent(fetchMock)).toEqual({
      url: 'https://bridge.example.net/api/printer/temperature',
      method: 'POST',
      body: { heater: 'nozzle', target: 220 },
    });
    expect(isTemperatureControlResult(result)).toBe(TemperatureControlResultSchema.safeParse(result).success);
    expect(isTemperatureControlResult({ ...result, off_at: 5 })).toBe(false);
  });

  it('sets the part cooling fan', async () => {
    const result = { fan: 'part', percent: 60, reported_percent: 40, confirmed_at: '2026-12-20T14:00:02Z' };
    const fetchMock = answer(result);
    expect(await bridgeApi.setFan(SETTINGS, 60)).toEqual(result);
    expect(sent(fetchMock).body).toEqual({ fan: 'part', percent: 60 });
    expect(isFanControlResult(result)).toBe(FanControlResultSchema.safeParse(result).success);
  });

  it('loads a slot and unloads without a body, both answered 202 started', async () => {
    const started = {
      status: 'started',
      action: 'load',
      ams_id: 0,
      tray_id: 2,
      started_at: '2026-12-20T14:00:05Z',
    };
    let fetchMock = answer(started, 202);
    expect(await bridgeApi.loadFilament(SETTINGS, { ams_id: 0, tray_id: 2 })).toEqual(started);
    expect(sent(fetchMock)).toMatchObject({
      url: 'https://bridge.example.net/api/printer/load',
      body: { ams_id: 0, tray_id: 2 },
    });
    fetchMock.mockRestore();
    fetchMock = answer({ ...started, action: 'unload', tray_id: 0 }, 202);
    await bridgeApi.unloadFilament(SETTINGS);
    expect(sent(fetchMock)).toEqual({
      url: 'https://bridge.example.net/api/printer/unload',
      method: 'POST',
      body: undefined,
    });
    expect(isFilamentChangeResult(started)).toBe(FilamentChangeResultSchema.safeParse(started).success);
    expect(isFilamentChangeResult({ ...started, status: 'done' })).toBe(false);
  });
});

describe('the texts', () => {
  it('has every text of the extended control in both languages, the same keys', () => {
    const keys = (value: object): string[] =>
      Object.entries(value).flatMap(([key, inner]) =>
        inner && typeof inner === 'object' ? keys(inner).map((k) => `${key}.${k}`) : [key],
      );
    expect(keys(DE.extendedControl).sort()).toEqual(keys(EN.extendedControl).sort());
    expect(DE.extendedControl.offAt('14:52')).toBe('aus um 14:52');
    expect(EN.extendedControl.feed.unload('A1')).toBe('Unload A1');
  });
});
