// The extended control in the printer view (AP-42, to-do `extended-control-ui`): the temperature tiles open their
// sheets, heating asks first and names the auto-off time, switching off and the fan do not ask, the state table
// (disabled with the reason, never hidden), loading and unloading from the slot sheet, in English and German. The
// bridge's calls are replaced; controls are found by their roles and names.
import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BridgeError, bridgeApi } from '../../src/client/api/bridge';
import { PrinterTemperatures } from '../../src/client/components/printer/PrinterTemperatures';
import { SlotFeedSection } from '../../src/client/components/printer/SlotFeedSection';
import { dismissToast, getToasts } from '../../src/client/lib/toast';
import type {
  BridgeSlot,
  FanControlResult,
  FilamentChangeResult,
  PrinterSnapshot,
  TemperatureControlResult,
} from '../../src/shared/bridge';
import { formatClock } from '../../src/shared/format';
import { IDLE as BASE, PRINTING, renderApp, REVISION, SETTINGS, settle, useLanguage } from './harness';

/** Idle and in sight, plate clear, the fans reported, A1 (PLA) loaded. */
const IDLE: PrinterSnapshot = {
  ...BASE,
  temperatures: {
    nozzle: { current: 24, target: 0 },
    bed: { current: 23, target: 0 },
    chamber: { current: 22, target: null },
  },
  plate: { ...BASE.plate, state: 'clear' },
  fans: { part_cooling_percent: 0, chamber_percent: 0, heatbreak_percent: 0 },
  ams: [
    {
      id: 0,
      humidity_percent: 20,
      temperature: 24,
      firmware: null,
      trays: [0, 1].map((slot) => ({
        slot,
        present: true,
        material: slot === 0 ? 'PLA' : 'PETG',
        name: slot === 0 ? 'PLA Basic' : 'PETG HF',
        color_hex: null,
        remain_percent: null,
        bambu_spool: null,
        in_use: slot === 0,
      })),
    },
  ],
};

/**
 * A filament change outside a print as the P2S reports it (recording `filament-change`): the state of the last
 * print, no stage (`stg_cur` -1), the nozzle at the change temperature; only the bridge's `filament_changing` says it.
 */
const CHANGING: PrinterSnapshot = {
  ...IDLE,
  state: 'failed',
  stage: { code: -1, name: 'none', label: 'None' },
  temperatures: { ...IDLE.temperatures, nozzle: { current: 105, target: 255 } },
  filament_changing: true,
};

const HEATING: PrinterSnapshot = {
  ...IDLE,
  temperatures: { ...IDLE.temperatures, nozzle: { current: 168, target: 220 } },
  heat_off_at: { nozzle: '2026-12-18T14:33:00.000Z', bed: null },
};

function slot(
  tray: number,
  type: string,
  range: [number, number],
  extra: Partial<BridgeSlot> = {},
): BridgeSlot {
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
  };
}

const SLOTS = [slot(0, 'PLA', [190, 230]), slot(1, 'PETG', [230, 260])];

const temperatures = (snapshot: PrinterSnapshot, slots: BridgeSlot[] | undefined = SLOTS) =>
  renderApp(
    <PrinterTemperatures snapshot={snapshot} settings={SETTINGS} revision={REVISION} slots={slots} />,
  );

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const toasts = () => getToasts().map((toast) => [toast.tone, toast.message]);

function bridgeTakesCommands() {
  vi.spyOn(bridgeApi, 'slots').mockResolvedValue({ slots: SLOTS });
  return {
    temperature: vi
      .spyOn(bridgeApi, 'setTemperature')
      .mockImplementation(async (_settings, heater, target): Promise<TemperatureControlResult> => ({
        heater,
        target,
        reported_target: target,
        confirmed_at: '2026-12-18T14:03:02.000Z',
        off_at: target > 0 ? '2026-12-18T14:33:02.000Z' : null,
      })),
    fan: vi
      .spyOn(bridgeApi, 'setFan')
      .mockImplementation(async (_settings, percent): Promise<FanControlResult> => ({
        fan: 'part',
        percent,
        reported_percent: percent,
        confirmed_at: '2026-12-18T14:03:02.000Z',
      })),
    load: vi
      .spyOn(bridgeApi, 'loadFilament')
      .mockImplementation(async (_settings, address): Promise<FilamentChangeResult> => ({
        status: 'started',
        action: 'load',
        ...address,
        started_at: '2026-12-18T14:03:05.000Z',
      })),
    unload: vi.spyOn(bridgeApi, 'unloadFilament').mockResolvedValue({
      status: 'started',
      action: 'unload',
      ams_id: 0,
      tray_id: 0,
      started_at: '2026-12-18T14:03:05.000Z',
    }),
  };
}

beforeEach(() => {
  for (const toast of getToasts()) dismissToast(toast.id);
  vi.restoreAllMocks();
  useLanguage('en');
});

describe('the temperature tiles', () => {
  it('shows nozzle, bed, chamber and fan; nozzle, bed and fan open their sheets', () => {
    temperatures(IDLE);
    expect(button('Set Nozzle temperature')).toBeTruthy();
    expect(button('Set Bed temperature')).toBeTruthy();
    expect(button('Set part cooling fan')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Chamber/ })).toBeNull();
    expect(screen.getByText('Chamber')).toBeTruthy();
  });

  it('names the target and, from the bridge, when it switches the heater off', () => {
    temperatures(HEATING);
    const nozzle = button('Set Nozzle temperature');
    expect(nozzle.textContent).toContain('target 220 °C');
    expect(nozzle.textContent).toContain(`off at ${formatClock('2026-12-18T14:33:00.000Z')}`);
    expect(button('Set Bed temperature').textContent).toContain('off');
  });

  it('shows no auto-off time with a bridge that does not send it', () => {
    const { heat_off_at: _gone, ...older } = HEATING;
    temperatures(older);
    expect(button('Set Nozzle temperature').textContent).not.toContain('off at');
  });

  it('shows no auto-off time during a print, which took the heaters', () => {
    temperatures({ ...PRINTING, fans: IDLE.fans, heat_off_at: HEATING.heat_off_at });
    expect(button('Set Nozzle temperature').textContent).not.toContain('off at');
  });

  it('keeps three tiles without a fan on a bridge that does not report the fans', () => {
    const { fans: _gone, ...older } = IDLE;
    temperatures(older);
    expect(screen.queryByRole('button', { name: 'Set part cooling fan' })).toBeNull();
  });
});

describe('heating', () => {
  it('offers the presets of the spools in the AMS and starts from the first', async () => {
    temperatures(IDLE);
    fireEvent.click(button('Set Nozzle temperature'));
    const presets = within(screen.getByRole('group', { name: 'Presets' }));
    expect(presets.getAllByRole('button').map((b) => b.textContent)).toEqual(['PLA 210 °C', 'PETG 245 °C']);
    expect(button('Heat to 210 °C').disabled).toBe(false);
    fireEvent.click(presets.getByRole('button', { name: /PETG/ }));
    expect(button('Heat to 245 °C')).toBeTruthy();
    fireEvent.click(button('Raise by 5 °C'));
    expect(button('Heat to 250 °C')).toBeTruthy();
  });

  it('asks first, naming the auto-off time, and heats only after the confirmation', async () => {
    const bridge = bridgeTakesCommands();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-18T14:03:00.000Z'));
    temperatures(IDLE);
    fireEvent.click(button('Set Nozzle temperature'));
    fireEvent.click(button('Heat to 210 °C'));
    const dialog = screen.getByRole('dialog', { name: 'Heat the nozzle?' });
    expect(dialog.textContent).toContain(
      `Nozzle to 210 °C. It switches itself off at ${formatClock('2026-12-18T14:33:00.000Z')} (30 min)`,
    );
    expect(bridge.temperature).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Heat' }));
    vi.useRealTimers();
    await settle();
    expect(bridge.temperature).toHaveBeenCalledWith(SETTINGS, 'nozzle', 210);
    expect(toasts()).toEqual([
      ['success', `Nozzle heats to 210 °C, off at ${formatClock('2026-12-18T14:33:02.000Z')}.`],
    ]);
  });

  it('sends nothing when the confirmation is cancelled', async () => {
    const bridge = bridgeTakesCommands();
    temperatures(IDLE);
    fireEvent.click(button('Set Bed temperature'));
    fireEvent.click(button('Heat to 55 °C'));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Heat the bed?' })).getByRole('button', { name: 'Cancel' }),
    );
    await settle();
    expect(bridge.temperature).not.toHaveBeenCalled();
  });

  it('switches off without asking', async () => {
    const bridge = bridgeTakesCommands();
    temperatures(HEATING);
    fireEvent.click(button('Set Nozzle temperature'));
    fireEvent.click(button('Switch off'));
    await settle();
    expect(bridge.temperature).toHaveBeenCalledWith(SETTINGS, 'nozzle', 0);
    expect(toasts()).toEqual([['success', 'Nozzle off.']]);
  });

  it('shows the bridge’s own words when it refuses', async () => {
    const bridge = bridgeTakesCommands();
    bridge.temperature.mockRejectedValue(
      new BridgeError('http', 'A job of the queue is being started.', 409, 'conflict'),
    );
    temperatures(IDLE);
    fireEvent.click(button('Set Nozzle temperature'));
    fireEvent.click(button('Heat to 210 °C'));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Heat the nozzle?' })).getByRole('button', { name: 'Heat' }),
    );
    await settle();
    expect(toasts()).toEqual([['error', 'A job of the queue is being started.']]);
  });
});

describe('the state table: disabled with the reason, never hidden', () => {
  it('keeps heating until the plate is cleared, links there, and still switches off', () => {
    temperatures({ ...HEATING, plate: { ...HEATING.plate, state: 'occupied' } });
    fireEvent.click(button('Set Nozzle temperature'));
    expect(button(/^Heat to/).disabled).toBe(true);
    expect(button('Switch off').disabled).toBe(false);
    expect(screen.getByText('plate not cleared')).toBeTruthy();
    expect(
      screen.getByText('Heating only once the plate is cleared. Switching off always works.'),
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: /To plate clearance/ }).getAttribute('href')).toContain(
      'tab=queue',
    );
  });

  it('locks the heaters during a print and says why; the fan stays free', async () => {
    const bridge = bridgeTakesCommands();
    const printing = {
      ...PRINTING,
      fans: { part_cooling_percent: 100, chamber_percent: 30, heatbreak_percent: 100 },
    };
    temperatures(printing);
    fireEvent.click(button('Set Nozzle temperature'));
    expect(button(/^Heat to/).disabled).toBe(true);
    expect(button('Switch off').disabled).toBe(true);
    expect(screen.getByText('locked')).toBeTruthy();
    expect(screen.getByText('The print sets the temperatures. Only the fan can be set.')).toBeTruthy();
    fireEvent.click(button('Close'));
    fireEvent.click(button('Set part cooling fan'));
    const fan = within(screen.getByRole('group', { name: 'Part cooling fan' }));
    expect(fan.getByRole('button', { name: '100 %' }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(fan.getByRole('button', { name: '60 %' }));
    await settle();
    expect(bridge.fan).toHaveBeenCalledWith(SETTINGS, 60);
    expect(toasts()).toEqual([['success', 'Fan at 60 %.']]);
  });

  it('offers nothing while the printer is out of sight', () => {
    temperatures({ ...IDLE, connection: { ...IDLE.connection, reachable: false } });
    fireEvent.click(button('Set Nozzle temperature'));
    expect(button(/^Heat to/).disabled).toBe(true);
    expect(screen.getByText('The printer is not reachable right now.')).toBeTruthy();
  });

  it('waits while a filament change runs, as the P2S reports one outside a print', () => {
    const { unmount } = temperatures(CHANGING);
    fireEvent.click(button('Set Bed temperature'));
    expect(button(/^Heat to/).disabled).toBe(true);
    expect(screen.getByText('changing')).toBeTruthy();
    expect(screen.getByText('A filament change is running.')).toBeTruthy();
    unmount();
    renderApp(
      <SlotFeedSection slot={SLOTS[0]!} snapshot={CHANGING} settings={SETTINGS} revision={REVISION} />,
    );
    expect(button('Unload A1').disabled).toBe(true);
    expect(screen.getByText('A filament change is running.')).toBeTruthy();
  });

  it('offers no air duct while its mode names are unconfirmed', () => {
    temperatures(IDLE);
    fireEvent.click(button('Set part cooling fan'));
    expect(screen.queryByRole('group', { name: 'Air duct' })).toBeNull();
  });
});

describe('loading and unloading from the slot sheet', () => {
  const feed = (snapshot: PrinterSnapshot, s: BridgeSlot) =>
    renderApp(<SlotFeedSection slot={s} snapshot={snapshot} settings={SETTINGS} revision={REVISION} />);

  it('unloads the loaded slot after the confirmation, naming temperature and time', async () => {
    const bridge = bridgeTakesCommands();
    feed(IDLE, { ...SLOTS[0]!, spool: null });
    expect(screen.getByText('Heats the nozzle to 210 °C · about 1 min')).toBeTruthy();
    fireEvent.click(button('Unload A1'));
    const dialog = screen.getByRole('dialog', { name: 'Unload A1?' });
    expect(dialog.textContent).toContain(
      'Heats the nozzle to 210 °C and pulls PLA back into the AMS. About 1 min.',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unload A1' }));
    await settle();
    expect(bridge.unload).toHaveBeenCalledWith(SETTINGS);
    expect(toasts()).toEqual([['success', 'Unloading A1 has begun.']]);
  });

  it('loads a ready slot into an empty extruder', async () => {
    const bridge = bridgeTakesCommands();
    const empty: PrinterSnapshot = {
      ...IDLE,
      ams: IDLE.ams.map((unit) => ({
        ...unit,
        trays: unit.trays.map((tray) => ({ ...tray, in_use: false })),
      })),
    };
    feed(empty, { ...SLOTS[1]!, in_use: false });
    fireEvent.click(button('Load A2'));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Load A2?' })).getByRole('button', { name: 'Load A2' }),
    );
    await settle();
    expect(bridge.load).toHaveBeenCalledWith(SETTINGS, { ams_id: 0, tray_id: 1 });
  });

  it('shows the bridge’s own words when it refuses a load or an unload', async () => {
    const bridge = bridgeTakesCommands();
    bridge.unload.mockRejectedValue(
      new BridgeError('http', 'The AMS is still reading a spool.', 409, 'conflict'),
    );
    feed(IDLE, SLOTS[0]!);
    fireEvent.click(button('Unload A1'));
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Unload A1?' })).getByRole('button', { name: 'Unload A1' }),
    );
    await settle();
    expect(toasts()).toEqual([['error', 'The AMS is still reading a spool.']]);
  });

  it('unloads nothing when the slot reports no nozzle temperatures', () => {
    const bridge = bridgeTakesCommands();
    feed(IDLE, { ...SLOTS[0]!, reported: null });
    expect(button('Unload A1').disabled).toBe(true);
    expect(screen.getByText('The slot reports no nozzle temperatures.')).toBeTruthy();
    fireEvent.click(button('Unload A1'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(bridge.unload).not.toHaveBeenCalled();
  });

  it('unloads nothing while the AMS reads a spool in another slot', () => {
    const reading: PrinterSnapshot = {
      ...IDLE,
      ams: IDLE.ams.map((unit) => ({
        ...unit,
        trays: unit.trays.map((tray) => (tray.slot === 1 ? { ...tray, reading: true as const } : tray)),
      })),
    };
    feed(reading, SLOTS[0]!);
    expect(button('Unload A1').disabled).toBe(true);
    expect(screen.getByText('The AMS is reading a spool. Wait until it is done.')).toBeTruthy();
  });

  it('says why a slot cannot be loaded, and locks loading during a print', () => {
    const { unmount } = feed(IDLE, { ...SLOTS[1]!, in_use: false });
    expect(button('Load A2').disabled).toBe(true);
    expect(screen.getByText('Unload first: other filament is loaded.')).toBeTruthy();
    unmount();
    feed({ ...IDLE, state: 'printing' }, SLOTS[0]!);
    expect(button('Unload A1').disabled).toBe(true);
    expect(screen.getByText('No slot is loaded or unloaded during a print.')).toBeTruthy();
  });

  it('offers nothing for the external holder', () => {
    feed(IDLE, { ...SLOTS[0]!, ams_id: 255, tray_id: 254, external: true });
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('in German', () => {
  it('speaks German in the tiles, the sheet, the confirmation and the slot sheet', () => {
    useLanguage('de');
    const { unmount } = temperatures(HEATING);
    expect(button('Temperatur Düse einstellen').textContent).toContain('Ziel 220 °C');
    expect(button('Temperatur Düse einstellen').textContent).toContain(
      `aus um ${formatClock('2026-12-18T14:33:00.000Z')}`,
    );
    fireEvent.click(button('Temperatur Bett einstellen'));
    expect(screen.getByText('Schaltet sich nach 30 min von selbst aus.')).toBeTruthy();
    fireEvent.click(button('Auf 55 °C heizen'));
    expect(screen.getByRole('dialog', { name: 'Bett heizen?' }).textContent).toContain(
      'außer ein Druck beginnt',
    );
    unmount();
    renderApp(<SlotFeedSection slot={SLOTS[0]!} snapshot={IDLE} settings={SETTINGS} revision={REVISION} />);
    expect(button('A1 entladen')).toBeTruthy();
    expect(screen.getByText('Heizt die Düse auf 210 °C · etwa 1 min')).toBeTruthy();
  });

  it('says the plate rule and the print lock in German', () => {
    useLanguage('de');
    const { unmount } = temperatures({ ...IDLE, plate: { ...IDLE.plate, state: 'unknown' } });
    fireEvent.click(button('Temperatur Düse einstellen'));
    expect(screen.getByText('Heizen erst nach der Plattenfreigabe. Ausschalten geht immer.')).toBeTruthy();
    unmount();
    temperatures({ ...PRINTING, fans: IDLE.fans });
    fireEvent.click(button('Temperatur Düse einstellen'));
    expect(screen.getByText('gesperrt')).toBeTruthy();
  });
});
