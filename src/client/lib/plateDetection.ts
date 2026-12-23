// Pure, DOM-free helpers for the build-plate warnings and the camera scan of the plate (to-do `plate-detection-pwa`):
// what the printer view says about a print paused with a warning (`print_error` of the snapshot; the plate warnings
// may be ignored, `POST /api/printer/ignore`), and when the plate card offers "Detect plate" (`POST /api/plate/detect`)
// with the plate the camera saw last. Mirrors the bridge's touch panel (bruno-bridge, `public/panel/logic.js`).

import type { BridgeJob, BridgePlateStatus, DetectPlateResult, PrinterSnapshot } from '../../shared/bridge';
import {
  DETECTED_PLATE_ID_UNREAD,
  formatPrintErrorCode,
  isSpaghettiCode,
  PRINT_ERROR_PLATE_MARKER_MISSING,
  PRINT_ERROR_PLATE_MISMATCH,
} from '../../shared/printer';
import type { Messages } from '../i18n';
import { plateTypeLabel } from './bridgeQueue';
import { isWorking } from './printer';

// --- Paused with a warning -------------------------------------------------------------------------------------

export type PrintWarningKind = 'plate_mismatch' | 'plate_marker_missing' | 'spaghetti' | 'other';

export interface PrintWarning {
  /** The code as the printer shows it: `0500-8051`. */
  codeText: string;
  kind: PrintWarningKind;
  /** The warning in two words, above the text: only for spaghetti. */
  title?: string;
  text: string;
  /** `POST /api/printer/ignore` may let the printer go on: only the two plate warnings. */
  ignorable: boolean;
}

/**
 * The warning a paused print stands still for, or `null` when the printer is not paused or reports no code (also an
 * older bridge without `print_error`). The plate mismatch names the plate the camera saw when it knows it, spaghetti
 * has short words of its own (the printer's text is three sentences long and names it in the middle); any other
 * code says what the bridge says it means (`print_error_message`, in the language the app asked for), the generic
 * line only when the bridge has no text for it. The code stands beside the text as a detail.
 */
export function describePrintWarning(
  snapshot: Pick<PrinterSnapshot, 'state' | 'print_error' | 'print_error_message' | 'detected_plate_type'>,
  t: Messages,
): PrintWarning | null {
  const code = snapshot.print_error;
  if (snapshot.state !== 'paused' || code === null || code === undefined || code <= 0) return null;
  const codeText = formatPrintErrorCode(code);
  const w = t.printer.warning;
  if (code === PRINT_ERROR_PLATE_MISMATCH) {
    const seen = snapshot.detected_plate_type ? plateTypeLabel(snapshot.detected_plate_type, t) : null;
    return { codeText, kind: 'plate_mismatch', text: w.plateMismatch(seen), ignorable: true };
  }
  if (code === PRINT_ERROR_PLATE_MARKER_MISSING) {
    return { codeText, kind: 'plate_marker_missing', text: w.plateMarkerMissing, ignorable: true };
  }
  if (isSpaghettiCode(code)) {
    return { codeText, kind: 'spaghetti', title: w.spaghetti, text: w.spaghettiHint, ignorable: false };
  }
  const message = snapshot.print_error_message?.trim();
  return { codeText, kind: 'other', text: message || w.other, ignorable: false };
}

// --- Camera scan of the plate ----------------------------------------------------------------------------------

export interface DetectAvailability {
  /** The printer is reachable and idle: the plate card shows the button. */
  visible: boolean;
  enabled: boolean;
  /** Why the button is disabled while it is visible. */
  reason: string | null;
}

/**
 * Whether the plate card offers the scan, as the bridge allows it (409 otherwise): the printer reachable and not
 * preparing, printing, paused or unknown; enabled only with the plate confirmed clear (the scan homes the printer
 * and moves the bed) and no job of the queue active.
 */
export function canDetectPlate(
  snapshot: PrinterSnapshot | undefined,
  plate: Pick<BridgePlateStatus, 'state'>,
  activeJob: BridgeJob | null,
  t: Messages,
): DetectAvailability {
  const idle =
    snapshot !== undefined &&
    snapshot.connection.reachable &&
    snapshot.state !== 'unknown' &&
    !isWorking(snapshot.state);
  if (!idle) return { visible: false, enabled: false, reason: null };
  if (plate.state !== 'clear')
    return { visible: true, enabled: false, reason: t.bridgeQueue.detectNeedsClear };
  if (activeJob !== null) {
    return { visible: true, enabled: false, reason: t.bridgeQueue.detectBlockedJobActive };
  }
  return { visible: true, enabled: true, reason: null };
}

/** Whether a plate marker id is the one the printer sends when the camera could not read it. */
const isUnread = (id: string) => id.trim() === DETECTED_PLATE_ID_UNREAD;

/**
 * The plate the camera saw last (a print start or a scan), or `null` when the bridge reports none (also an older
 * bridge): the recognised type with its marker, an unread marker, or a marker the bridge does not know.
 */
export function detectedPlateHint(
  snapshot: Pick<PrinterSnapshot, 'detected_plate_id' | 'detected_plate_type'> | undefined,
  t: Messages,
): string | null {
  const id = snapshot?.detected_plate_id;
  if (!id) return null;
  const type = snapshot.detected_plate_type;
  if (type) return t.bridgeQueue.detectedPlate(plateTypeLabel(type, t), id);
  return isUnread(id) ? t.bridgeQueue.detectedUnread(id) : t.bridgeQueue.detectedUnknown(id);
}

/** The toast after a scan: the recognised plate (the bridge set the plate type), or why the plate type stayed. */
export function detectResultToast(
  result: Pick<DetectPlateResult, 'detected_plate_id' | 'detected_plate_type'>,
  t: Messages,
): { recognised: boolean; text: string } {
  const q = t.bridgeQueue;
  if (result.detected_plate_type) {
    return { recognised: true, text: q.detectSet(plateTypeLabel(result.detected_plate_type, t)) };
  }
  const id = result.detected_plate_id;
  return { recognised: false, text: id && !isUnread(id) ? q.detectUnknown(id) : q.detectUnread };
}
