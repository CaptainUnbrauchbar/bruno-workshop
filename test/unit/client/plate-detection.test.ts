import { describe, expect, it } from 'vitest';
import {
  canDetectPlate,
  describePrintWarning,
  detectedPlateHint,
  detectResultToast,
} from '../../../src/client/lib/plateDetection';
import type { BridgeJob, PrinterSnapshot } from '../../../src/shared/bridge';
import {
  formatPrintErrorCode,
  PRINT_ERROR_PLATE_MARKER_MISSING,
  PRINT_ERROR_PLATE_MISMATCH,
  PRINTER_STATES,
} from '../../../src/shared/printer';
import { DE, EN } from './messages';

/** An idle, reachable printer of an older bridge (without the fields added after schema_version 1). */
const IDLE: PrinterSnapshot = {
  schema_version: 1,
  generated_at: '2026-12-18T10:00:00.000Z',
  source: 'printer',
  connection: {
    reachable: true,
    since: '2026-12-18T09:00:00.000Z',
    last_report_at: '2026-12-18T10:00:00.000Z',
  },
  state: 'idle',
  job: null,
  temperatures: {
    nozzle: { current: 24, target: 0 },
    bed: { current: 23, target: 0 },
    chamber: null,
  },
  ams: [],
  external_spool: null,
  plate: { state: 'clear', since: '2026-12-18T09:30:00.000Z', type: 'textured_plate' },
  firmware: { printer: '01.02.00.00' },
  usb_stick: true,
  door_open: false,
};

const paused = (print_error: number | null | undefined, detected_plate_type: string | null = null) => ({
  ...IDLE,
  state: 'paused' as const,
  print_error,
  detected_plate_type,
});

const CLEAR = { state: 'clear' } as const;
const ACTIVE_JOB = { id: 7, status: 'STARTING' } as BridgeJob;

describe('formatPrintErrorCode', () => {
  it('writes the code as the printer shows it', () => {
    expect(formatPrintErrorCode(PRINT_ERROR_PLATE_MISMATCH)).toBe('0500-8051');
    expect(formatPrintErrorCode(PRINT_ERROR_PLATE_MARKER_MISSING)).toBe('0500-8062');
    expect(formatPrintErrorCode(50_348_044)).toBe('0300-400C');
    expect(formatPrintErrorCode(1)).toBe('0000-0001');
  });
});

describe('describePrintWarning', () => {
  it('names the detected plate on a plate mismatch and lets it be ignored', () => {
    const warning = describePrintWarning(paused(PRINT_ERROR_PLATE_MISMATCH, 'textured_plate'), EN);
    expect(warning).toEqual({
      codeText: '0500-8051',
      kind: 'plate_mismatch',
      text: EN.printer.warning.plateMismatch('Textured PEI Plate'),
      ignorable: true,
    });
    expect(warning?.text).toContain('Textured PEI Plate');
    expect(describePrintWarning(paused(PRINT_ERROR_PLATE_MISMATCH, 'textured_plate'), DE)?.text).toContain(
      'Textured PEI Plate',
    );
  });

  it('says a mismatch without a plate when the camera did not recognise one', () => {
    expect(describePrintWarning(paused(PRINT_ERROR_PLATE_MISMATCH), EN)).toMatchObject({
      kind: 'plate_mismatch',
      text: EN.printer.warning.plateMismatch(null),
      ignorable: true,
    });
  });

  it('lets a missing plate marker be ignored', () => {
    expect(describePrintWarning(paused(PRINT_ERROR_PLATE_MARKER_MISSING), DE)).toEqual({
      codeText: '0500-8062',
      kind: 'plate_marker_missing',
      text: DE.printer.warning.plateMarkerMissing,
      ignorable: true,
    });
  });

  it('shows any other code without the ignore', () => {
    expect(describePrintWarning(paused(50_348_044), EN)).toEqual({
      codeText: '0300-400C',
      kind: 'other',
      text: EN.printer.warning.other,
      ignorable: false,
    });
  });

  it('says what the bridge says another code means, the code beside it; the generic line only without a text', () => {
    const stopped = { ...paused(50_348_044), print_error_message: 'Der Druck wurde angehalten.' };
    expect(describePrintWarning(stopped, DE)).toEqual({
      codeText: '0300-400C',
      kind: 'other',
      text: 'Der Druck wurde angehalten.',
      ignorable: false,
    });
    expect(describePrintWarning({ ...stopped, print_error_message: null }, EN)?.text).toBe(
      EN.printer.warning.other,
    );
    expect(describePrintWarning({ ...stopped, print_error_message: '  ' }, EN)?.text).toBe(
      EN.printer.warning.other,
    );
    // The plate warnings keep this app's words: they name the plate the camera saw and offer the ignore.
    const mismatch = { ...paused(PRINT_ERROR_PLATE_MISMATCH), print_error_message: 'Plate mismatch.' };
    expect(describePrintWarning(mismatch, EN)?.text).not.toBe('Plate mismatch.');
  });

  it('names spaghetti in short words of its own, as the printer reported it on 2026-12-23', () => {
    const spaghetti = { ...paused(50_364_419), print_error_message: 'A long text of the printer.' };
    expect(describePrintWarning(spaghetti, EN)).toEqual({
      codeText: '0300-8003',
      kind: 'spaghetti',
      title: 'Spaghetti detected',
      text: EN.printer.warning.spaghettiHint,
      ignorable: false,
    });
    expect(describePrintWarning(spaghetti, DE)?.title).toBe('Spaghetti erkannt');
    for (const code of [0x0c00_8042, 0x0c00_c004]) {
      expect(describePrintWarning(paused(code), EN)?.kind).toBe('spaghetti');
    }
  });

  it('says nothing unless the printer is paused with a code', () => {
    for (const code of [null, undefined, 0]) {
      expect(describePrintWarning(paused(code), EN)).toBeNull();
    }
    for (const state of PRINTER_STATES.filter((s) => s !== 'paused')) {
      expect(describePrintWarning({ ...paused(PRINT_ERROR_PLATE_MISMATCH), state }, EN)).toBeNull();
    }
  });
});

describe('canDetectPlate', () => {
  it('offers the scan while the printer is idle and the plate is confirmed clear', () => {
    for (const state of ['idle', 'finished', 'failed'] as const) {
      expect(canDetectPlate({ ...IDLE, state }, CLEAR, null, EN)).toEqual({
        visible: true,
        enabled: true,
        reason: null,
      });
    }
  });

  it('shows the button disabled with the reason while the plate is not confirmed clear', () => {
    for (const state of ['occupied', 'unknown'] as const) {
      expect(canDetectPlate(IDLE, { state }, null, EN)).toEqual({
        visible: true,
        enabled: false,
        reason: EN.bridgeQueue.detectNeedsClear,
      });
    }
    expect(canDetectPlate(IDLE, { state: 'occupied' }, null, DE).reason).toBe(
      DE.bridgeQueue.detectNeedsClear,
    );
  });

  it('refuses while a job of the queue is active', () => {
    expect(canDetectPlate(IDLE, CLEAR, ACTIVE_JOB, EN)).toEqual({
      visible: true,
      enabled: false,
      reason: EN.bridgeQueue.detectBlockedJobActive,
    });
  });

  it('hides the button while the printer works, is unknown or unreachable, or without a snapshot', () => {
    const hidden = { visible: false, enabled: false, reason: null };
    for (const state of ['preparing', 'printing', 'paused', 'unknown'] as const) {
      expect(canDetectPlate({ ...IDLE, state }, CLEAR, null, EN)).toEqual(hidden);
    }
    const away = { ...IDLE, connection: { ...IDLE.connection, reachable: false } };
    expect(canDetectPlate(away, CLEAR, null, EN)).toEqual(hidden);
    expect(canDetectPlate(undefined, CLEAR, null, EN)).toEqual(hidden);
  });
});

describe('detectedPlateHint', () => {
  it('names the recognised plate with its marker', () => {
    const snapshot = { ...IDLE, detected_plate_id: 'P0101', detected_plate_type: 'textured_plate' };
    expect(detectedPlateHint(snapshot, EN)).toBe('Camera last saw: Textured PEI Plate (P0101)');
    expect(detectedPlateHint(snapshot, DE)).toBe(DE.bridgeQueue.detectedPlate('Textured PEI Plate', 'P0101'));
  });

  it('says when the camera could not read the marker, and names a marker the bridge does not know', () => {
    expect(detectedPlateHint({ ...IDLE, detected_plate_id: '00000', detected_plate_type: null }, EN)).toBe(
      'Camera could not read the plate marker (00000)',
    );
    expect(detectedPlateHint({ ...IDLE, detected_plate_id: 'P0301', detected_plate_type: null }, EN)).toBe(
      EN.bridgeQueue.detectedUnknown('P0301'),
    );
  });

  it('shows a plate type this app does not know as the bridge sends it', () => {
    expect(
      detectedPlateHint({ ...IDLE, detected_plate_id: 'P0901', detected_plate_type: 'future_plate' }, EN),
    ).toBe(EN.bridgeQueue.detectedPlate('future_plate', 'P0901'));
  });

  it('says nothing without a marker (also an older bridge or no snapshot)', () => {
    expect(detectedPlateHint(IDLE, EN)).toBeNull();
    expect(detectedPlateHint({ ...IDLE, detected_plate_id: null, detected_plate_type: null }, EN)).toBeNull();
    expect(detectedPlateHint(undefined, EN)).toBeNull();
  });
});

describe('detectResultToast', () => {
  it('names the recognised plate: the bridge set the plate type', () => {
    expect(detectResultToast({ detected_plate_id: 'P0501', detected_plate_type: 'eng_plate' }, EN)).toEqual({
      recognised: true,
      text: 'Detected Engineering Plate – plate type set.',
    });
  });

  it('says the plate type stayed when the marker was unread or unknown', () => {
    expect(detectResultToast({ detected_plate_id: '00000', detected_plate_type: null }, DE)).toEqual({
      recognised: false,
      text: DE.bridgeQueue.detectUnread,
    });
    expect(detectResultToast({ detected_plate_id: null, detected_plate_type: null }, EN)).toEqual({
      recognised: false,
      text: EN.bridgeQueue.detectUnread,
    });
    expect(detectResultToast({ detected_plate_id: 'P0301', detected_plate_type: null }, EN)).toEqual({
      recognised: false,
      text: EN.bridgeQueue.detectUnknown('P0301'),
    });
  });
});
