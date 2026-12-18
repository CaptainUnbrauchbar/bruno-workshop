import { describe, expect, it } from 'vitest';
import { isPrinterSnapshot } from '../../../src/client/api/bridge';
import { fanRows, firmwareNote, printerStateText } from '../../../src/client/lib/printer';
import { PrinterSnapshotSchema, type PrinterSnapshot } from '../../../src/shared/bridge';
import { PRINTER_STAGES } from '../../../src/shared/printer';
import { DE, EN } from './messages';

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
  job: null,
  temperatures: {
    nozzle: { current: 219.6, target: 220 },
    bed: { current: 55.2, target: 55 },
    chamber: null,
  },
  ams: [],
  external_spool: null,
  plate: { state: 'occupied', since: '2026-12-18T14:01:00.000Z', type: 'textured_plate' },
  firmware: {
    printer: '01.04.00.00',
    check: { status: 'newer', tested: '01.03.00.00', tested_on: '2026-12-16' },
  },
  usb_stick: true,
  door_open: false,
  stage: { code: 2, name: 'auto_bed_leveling', label: 'Levelling the bed (bridge)' },
  fans: { part_cooling_percent: 40, chamber_percent: 0, heatbreak_percent: null },
};

const at = (changes: Partial<PrinterSnapshot>): PrinterSnapshot => ({ ...PRINTING, ...changes });

describe('the contract of stage, fans and the firmware check', () => {
  const samples: [string, unknown][] = [
    ['all three', PRINTING],
    [
      'an older bridge: none of them',
      { ...PRINTING, stage: undefined, fans: undefined, firmware: { printer: null } },
    ],
    ['all unknown', { ...PRINTING, stage: null, fans: null }],
    [
      'a stage the bridge has not named',
      at({ stage: { code: 99, name: 'unknown', label: 'Unknown stage (99)' } }),
    ],
    [
      'a stage name a newer bridge added',
      at({ stage: { code: 21, name: 'drying_filament', label: 'Drying' } }),
    ],
    ['no stage between prints (-1)', at({ stage: { code: -1, name: 'none', label: 'No stage' } })],
    ['an empty stage name', { ...PRINTING, stage: { code: 2, name: '', label: '' } }],
    ['a stage without a label', { ...PRINTING, stage: { code: 2, name: 'auto_bed_leveling' } }],
    ['a fan over 100 %', { ...PRINTING, fans: { ...PRINTING.fans, chamber_percent: 120 } }],
    ['a fan as a fraction', { ...PRINTING, fans: { ...PRINTING.fans, chamber_percent: 12.5 } }],
    [
      'a firmware status this app does not know',
      at({ firmware: { printer: '1', check: { status: 'beta', tested: '1', tested_on: '2026-12-16' } } }),
    ],
    [
      'a firmware check without its date',
      { ...PRINTING, firmware: { printer: '1', check: { status: 'tested', tested: '1' } } },
    ],
  ];
  it.each(samples)('the snapshot guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isPrinterSnapshot(sample)).toBe(PrinterSnapshotSchema.safeParse(sample).success);
  });
});

describe('the state on the job card: the stage the printer is in', () => {
  it('names the stage while it prepares or prints, in this app’s words', () => {
    expect(printerStateText(at({ state: 'preparing' }), EN, 'en')).toBe('Levelling the bed');
    expect(printerStateText(at({ state: 'preparing' }), DE, 'de')).toBe('Bettnivellierung');
    expect(printerStateText(at({ stage: { code: 7, name: 'heating_hotend', label: 'x' } }), EN, 'en')).toBe(
      'Heating the nozzle',
    );
  });

  it('has words for every stage the bridge names, in both languages', () => {
    for (const name of PRINTER_STAGES) {
      expect(EN.printer.stage[name]).toBeTruthy();
      expect(DE.printer.stage[name]).toBeTruthy();
    }
  });

  it('says "Unknown stage (n)" for an unknown one, and the bridge’s label for a name it added', () => {
    expect(printerStateText(at({ stage: { code: 99, name: 'unknown', label: 'x' } }), EN, 'en')).toBe(
      'Unknown stage (99)',
    );
    expect(printerStateText(at({ stage: { code: 99, name: 'unknown', label: 'x' } }), DE, 'de')).toBe(
      'Unbekannte Phase (99)',
    );
    expect(
      printerStateText(at({ stage: { code: 21, name: 'drying_filament', label: 'Trocknet' } }), DE, 'de'),
    ).toBe('Trocknet');
    expect(printerStateText(at({ stage: { code: 21, name: 'drying_filament', label: ' ' } }), EN, 'en')).toBe(
      'Unknown stage (21)',
    );
  });

  it('keeps the state when the stage says no more, while paused or done, and without a stage', () => {
    expect(printerStateText(at({ stage: { code: 0, name: 'printing', label: 'x' } }), EN, 'en')).toBe(
      'Printing',
    );
    expect(
      printerStateText(at({ state: 'preparing', stage: { code: -1, name: 'none', label: 'x' } }), EN, 'en'),
    ).toBe('Preparing');
    // Paused keeps the stage it paused in: the card says "Paused".
    expect(printerStateText(at({ state: 'paused' }), EN, 'en')).toBe('Paused');
    expect(
      printerStateText(
        at({ state: 'finished', stage: { code: 13, name: 'purifying_chamber_air', label: 'x' } }),
        EN,
        'en',
      ),
    ).toBe('Finished');
    expect(printerStateText(at({ stage: undefined }), EN, 'en')).toBe('Printing');
    expect(printerStateText(at({ stage: null }), EN, 'en')).toBe('Printing');
  });
});

describe('fans and the firmware note in the details', () => {
  it('lists the three fans, an unknown one as unknown, none without the field', () => {
    expect(fanRows(PRINTING.fans, EN, 'en')).toEqual([
      { label: 'Part cooling fan', value: '40%' },
      { label: 'Chamber fan', value: '0%' },
      { label: 'Heat break fan', value: null },
    ]);
    expect(fanRows(undefined, EN, 'en')).toEqual([]);
    expect(fanRows(null, EN, 'en')).toEqual([]);
  });

  it('notes another firmware than the tested one, quietly, and nothing otherwise', () => {
    const newer = firmwareNote(PRINTING.firmware.check, EN, 'en');
    expect(newer).toContain('Newer than the firmware the bridge was tested with (01.03.00.00');
    expect(
      firmwareNote({ status: 'older', tested: '01.03.00.00', tested_on: '2026-12-16' }, DE, 'de'),
    ).toMatch(/^Älter als die Firmware/);
    for (const status of ['tested', 'unknown', 'beta']) {
      expect(firmwareNote({ status, tested: '01.03.00.00', tested_on: '2026-12-16' }, EN, 'en')).toBeNull();
    }
    expect(firmwareNote(undefined, EN, 'en')).toBeNull();
  });
});
