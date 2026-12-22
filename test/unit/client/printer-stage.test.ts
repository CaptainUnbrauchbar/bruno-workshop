import { describe, expect, it } from 'vitest';
import { isPrinterSnapshot } from '../../../src/client/api/bridge';
import {
  cameraChecks,
  dryingView,
  fanRows,
  filamentView,
  firmwareNote,
  navPrinter,
  phaseView,
  unitClimate,
} from '../../../src/client/lib/printer';
import { PrinterSnapshotSchema, type AmsUnit, type PrinterSnapshot } from '../../../src/shared/bridge';
import { PRINTER_PHASES, PRINTER_STAGES } from '../../../src/shared/printer';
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

const CHECKS = {
  spaghetti_detector: true,
  print_halt: true,
  halt_print_sensitivity: 'medium',
  printing_monitor: true,
  first_layer_inspector: true,
  buildplate_marker_detector: true,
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
    ['the camera checks', at({ camera_checks: CHECKS })],
    ['no camera checks', at({ camera_checks: null })],
    ['a camera check nobody knows', at({ camera_checks: { ...CHECKS, print_halt: null } })],
    ['a camera check as a word', { ...PRINTING, camera_checks: { ...CHECKS, print_halt: 'on' } }],
    ['a fan as a fraction', { ...PRINTING, fans: { ...PRINTING.fans, chamber_percent: 12.5 } }],
    [
      'a firmware status this app does not know',
      at({ firmware: { printer: '1', check: { status: 'beta', tested: '1', tested_on: '2026-12-16' } } }),
    ],
    [
      'a stage with its phase (a newer bridge)',
      at({
        stage: {
          code: 66,
          name: 'purifying_chamber_air',
          label: 'Purifying the chamber air',
          phase: 'finishing',
          phase_label: 'Almost done',
        },
      }),
    ],
    [
      'a phase a newer bridge added',
      at({ stage: { code: 2, name: 'auto_bed_leveling', label: 'x', phase: 'cooling', phase_label: 'x' } }),
    ],
    ['an empty phase', { ...PRINTING, stage: { code: 2, name: 'auto_bed_leveling', label: 'x', phase: '' } }],
    ['the text of print_error', at({ print_error: 50348044, print_error_message: 'Print stopped.' })],
    ['no text for print_error', at({ print_error: 50348044, print_error_message: null })],
    ['a number as the text of print_error', { ...PRINTING, print_error_message: 7 }],
    [
      'a firmware check without its date',
      { ...PRINTING, firmware: { printer: '1', check: { status: 'tested', tested: '1' } } },
    ],
  ];
  it.each(samples)('the snapshot guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isPrinterSnapshot(sample)).toBe(PrinterSnapshotSchema.safeParse(sample).success);
  });
});

describe('the state on the job card: the phase, and the stage beside it', () => {
  const stage = (name: string, phase?: string, code = 2) => ({ code, name, label: 'x', phase });

  it('names the phase in the brackets and the stage beside it, in this app’s words', () => {
    expect(
      phaseView(at({ state: 'preparing', stage: stage('auto_bed_leveling', 'preparing') }), EN, 'en'),
    ).toEqual({ phase: 'preparing', word: 'Preparing', detail: 'Levelling the bed', figures: false });
    expect(phaseView(at({ state: 'preparing' }), DE, 'de')).toMatchObject({
      word: 'Bereitet vor',
      detail: 'Bettnivellierung',
    });
    expect(phaseView(at({ stage: stage('heating_hotend', 'preparing', 7) }), EN, 'en').detail).toBe(
      'Heating the nozzle',
    );
  });

  it('says "almost done" after the last layer, while the state still says printing (owner’s variant C)', () => {
    const finishing = at({ stage: stage('purifying_chamber_air', 'finishing', 66) });
    expect(phaseView(finishing, EN, 'en')).toEqual({
      phase: 'finishing',
      word: 'Almost done',
      detail: 'Purifying the chamber air',
      figures: false,
    });
    expect(phaseView(finishing, DE, 'de')).toMatchObject({
      word: 'Fast fertig',
      detail: 'Kammerluft wird gereinigt',
    });
  });

  it('has words for every phase it names and every stage the bridge names, in both languages', () => {
    for (const name of PRINTER_STAGES) {
      expect(EN.printer.stage[name]).toBeTruthy();
      expect(DE.printer.stage[name]).toBeTruthy();
    }
    for (const phase of PRINTER_PHASES) {
      if (phase === 'idle' || phase === 'unknown') continue;
      expect(EN.printer.phase[phase]).toBeTruthy();
      expect(DE.printer.phase[phase]).toBeTruthy();
    }
  });

  it('shows figures only while they mean something: not while it prepares or finishes', () => {
    expect(phaseView(at({ stage: stage('printing', 'printing', 0) }), EN, 'en')).toEqual({
      phase: 'printing',
      word: 'Printing',
      detail: null,
      figures: true,
    });
    expect(phaseView(at({ stage: stage('changing_filament', 'changing_filament', 4) }), EN, 'en')).toEqual({
      phase: 'changing_filament',
      word: 'Changing filament',
      // "Changing filament · Changing filament" says it twice.
      detail: null,
      figures: true,
    });
    expect(
      phaseView(at({ stage: stage('changing_filament', 'changing_filament', 4) }), DE, 'de'),
    ).toMatchObject({ word: 'Wechselt Filament', detail: 'Filamentwechsel' });
  });

  it('says "Unknown stage (n)" for an unknown one, and the bridge’s label for a name it added', () => {
    expect(phaseView(at({ stage: { code: 99, name: 'unknown', label: 'x' } }), EN, 'en').detail).toBe(
      'Unknown stage (99)',
    );
    expect(phaseView(at({ stage: { code: 99, name: 'unknown', label: 'x' } }), DE, 'de').detail).toBe(
      'Unbekannte Phase (99)',
    );
    expect(
      phaseView(at({ stage: { code: 21, name: 'drying_filament', label: 'Trocknet' } }), DE, 'de').detail,
    ).toBe('Trocknet');
    expect(phaseView(at({ stage: { code: 21, name: 'drying_filament', label: ' ' } }), EN, 'en').detail).toBe(
      'Unknown stage (21)',
    );
  });

  it('paused is paused whatever stage it keeps; without a phase, or one it does not know, the state', () => {
    expect(
      phaseView(at({ state: 'paused', stage: stage('changing_filament', 'finishing', 4) }), EN, 'en'),
    ).toEqual({ phase: 'paused', word: 'Paused', detail: 'Changing filament', figures: true });
    expect(phaseView(at({ state: 'printing', stage: stage('printing', 'paused', 0) }), EN, 'en').phase).toBe(
      'printing',
    );
    expect(phaseView(at({ stage: stage('auto_bed_leveling', 'cooling') }), EN, 'en')).toMatchObject({
      phase: 'printing',
      word: 'Printing',
    });
    expect(phaseView(at({ state: 'preparing', stage: stage('none', 'idle', -1) }), EN, 'en')).toMatchObject({
      phase: 'preparing',
      detail: null,
      figures: false,
    });
    expect(phaseView(at({ stage: undefined }), EN, 'en')).toMatchObject({ word: 'Printing', detail: null });
    expect(phaseView(at({ stage: null }), EN, 'en')).toMatchObject({ word: 'Printing', detail: null });
  });

  it('no phase while the printer works on no print: the state alone', () => {
    const done = at({ state: 'finished', stage: stage('purifying_chamber_air', 'finishing', 66) });
    expect(phaseView(done, EN, 'en')).toEqual({ phase: null, word: 'Finished', detail: null, figures: true });
    expect(phaseView(at({ state: 'idle', stage: stage('none', 'idle', -1) }), DE, 'de').word).toBe('Bereit');
  });

  it('the navigation shows the phase, and no percentage while it finishes', () => {
    const finishing = at({
      job: {
        name: 'bracket',
        plate: 1,
        progress_percent: 64,
        layer_current: 120,
        layer_total: 120,
        remaining_minutes: 0,
        started_at: null,
      },
      stage: stage('purifying_chamber_air', 'finishing', 66),
    });
    expect(navPrinter('connected', finishing, EN, 'en')).toMatchObject({
      progress: null,
      label: 'Printer: Almost done',
    });
    expect(
      navPrinter('connected', { ...finishing, stage: stage('printing', 'printing', 0) }, EN, 'en'),
    ).toMatchObject({ progress: '64%', label: 'Printer: Printing, 64%' });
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

describe('the camera checks of the printer', () => {
  const facts = (checks: PrinterSnapshot['camera_checks'], t = EN) =>
    cameraChecks(checks, t)?.facts.map((fact) => fact.text);

  it('says each switch in a word, the sensitivity with the pause, and warns of nothing while all are on', () => {
    expect(facts(CHECKS)).toEqual([
      'Spaghetti on',
      'Pause on (medium)',
      'Monitoring on',
      'First layer on',
      'Plate on',
    ]);
    expect(facts(CHECKS, DE)).toEqual([
      'Spaghetti an',
      'Pause an (mittel)',
      'Überwachung an',
      'Erste Schicht an',
      'Platte an',
    ]);
    expect(cameraChecks(CHECKS, EN)?.warning).toBeNull();
  });

  it('warns when the spaghetti detection is off, or only its pause', () => {
    const off = cameraChecks({ ...CHECKS, spaghetti_detector: false, print_halt: false }, DE);
    expect(off?.warning).toBe('Spaghetti-Erkennung aus: am Druckerbildschirm einschalten.');
    expect(off?.facts.filter((fact) => fact.warn).map((fact) => fact.text)).toEqual([
      'Spaghetti aus',
      'Pause aus',
    ]);
    expect(cameraChecks({ ...CHECKS, print_halt: false }, DE)?.warning).toBe(
      'Der Drucker pausiert bei Spaghetti nicht von selbst: am Druckerbildschirm einschalten.',
    );
    // Another check that is off is said, not warned of.
    const plate = cameraChecks({ ...CHECKS, buildplate_marker_detector: false }, EN);
    expect(plate?.warning).toBeNull();
    expect(plate?.facts.at(-1)).toEqual({ text: 'Plate off', warn: false });
  });

  it('leaves out what the printer does not say, keeps an unknown sensitivity, and shows nothing without checks', () => {
    expect(
      facts({
        ...CHECKS,
        spaghetti_detector: null,
        first_layer_inspector: null,
        halt_print_sensitivity: 'x9',
      }),
    ).toEqual(['Pause on (x9)', 'Monitoring on', 'Plate on']);
    expect(cameraChecks({ ...CHECKS, spaghetti_detector: null }, EN)?.warning).toBeNull();
    const none = {
      spaghetti_detector: null,
      print_halt: null,
      halt_print_sensitivity: null,
      printing_monitor: null,
      first_layer_inspector: null,
      buildplate_marker_detector: null,
    };
    for (const checks of [undefined, null, none]) expect(cameraChecks(checks, EN)).toBeNull();
  });
});

const DRYING = {
  active: true,
  filament: 'PETG',
  temperature_c: 65,
  duration_hours: 12,
  remaining_minutes: 685,
  reason_codes: [6],
};
const UNIT: AmsUnit = {
  id: 0,
  humidity_percent: 18,
  temperature: 59.2,
  firmware: null,
  drying: DRYING,
  trays: [
    {
      slot: 0,
      present: true,
      material: 'PLA',
      name: 'PLA Basic',
      color_hex: '#FFFFFF',
      remain_percent: 80,
      bambu_spool: true,
      in_use: false,
      reading: true,
    },
  ],
};

describe('the AMS: drying and a slot being read (AP-46)', () => {
  const samples: [string, unknown][] = [
    ['a drying unit and a slot being read', at({ ams: [UNIT] })],
    [
      'an idle unit',
      at({
        ams: [
          {
            ...UNIT,
            drying: {
              ...DRYING,
              active: false,
              filament: null,
              temperature_c: null,
              duration_hours: null,
              remaining_minutes: 0,
              reason_codes: [],
            },
          },
        ],
      }),
    ],
    ['a unit that says nothing about drying', at({ ams: [{ ...UNIT, drying: null }] })],
    [
      'an older bridge: no drying, no reading',
      at({ ams: [{ ...UNIT, drying: undefined, trays: [{ ...UNIT.trays[0]!, reading: undefined }] }] }),
    ],
    ['reading false', { ...PRINTING, ams: [{ ...UNIT, trays: [{ ...UNIT.trays[0]!, reading: false }] }] }],
    [
      'minutes as a fraction',
      { ...PRINTING, ams: [{ ...UNIT, drying: { ...DRYING, remaining_minutes: 1.5 } }] },
    ],
    ['no reason codes', { ...PRINTING, ams: [{ ...UNIT, drying: { ...DRYING, reason_codes: undefined } }] }],
  ];
  it.each(samples)('the snapshot guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isPrinterSnapshot(sample)).toBe(PrinterSnapshotSchema.safeParse(sample).success);
  });

  it('says the run: the filament, the set temperature and the time left, in both languages', () => {
    expect(dryingView(UNIT, EN, 'en')).toEqual({ setting: 'PETG 65 °C', left: '11 h 25 min left' });
    expect(dryingView(UNIT, DE, 'de')).toEqual({ setting: 'PETG 65 °C', left: 'noch 11 h 25 min' });
    expect(
      dryingView(
        { ...UNIT, drying: { ...DRYING, filament: ' ', temperature_c: null, remaining_minutes: null } },
        EN,
        'en',
      ),
    ).toEqual({ setting: null, left: null });
  });

  it('says nothing of a unit that does not dry, and keeps its temperature in the head then', () => {
    expect(dryingView({ ...UNIT, drying: { ...DRYING, active: false } }, EN, 'en')).toBeNull();
    expect(dryingView({ ...UNIT, drying: null }, EN, 'en')).toBeNull();
    expect(dryingView({ ...UNIT, drying: undefined }, EN, 'en')).toBeNull();
    expect(unitClimate({ ...UNIT, drying: null }, EN, 'en')).toBe('Humidity 18% · 59 °C');
    // While it dries the head says the run's temperature instead of the unit's.
    expect(unitClimate(UNIT, EN, 'en')).toBe('Humidity 18%');
  });

  it('a slot being read says so, and nothing of the filament it reported before', () => {
    expect(filamentView(UNIT.trays[0]!, EN, 'en')).toMatchObject({
      kind: 'reading',
      title: 'AMS reads the spool',
      material: null,
      color: null,
      remain: null,
    });
    expect(filamentView(UNIT.trays[0]!, DE, 'de').title).toBe('AMS liest die Spule');
    expect(filamentView({ ...UNIT.trays[0]!, reading: undefined }, EN, 'en').kind).toBe('filament');
  });
});
