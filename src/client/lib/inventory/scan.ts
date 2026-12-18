// Evaluation of scanned QR contents. Labels of this app contain `<base URL>/item/:id` or `/location/:id`;
// the host does not matter, so labels with an old address work too. Labels too small for a link carry a short
// code instead (`shortCode`), which only this app's scanner understands.

export interface ScanTarget {
  kind: 'item' | 'location';
  id: number;
}

const TARGET_PATH = /^\/(item|location)\/(\d+)\/?$/;

/**
 * Prefix of the short code. Only characters of the QR code's alphanumeric mode (0–9, A–Z, space, `$%*+-./:`), so
 * that `BW:I123456` (10 characters) still fits QR version 1 (21 × 21 modules) at error correction M.
 */
const SHORT_PREFIX = 'BW:';
const SHORT_CODE = /^BW:([IL])([1-9]\d*)$/;

/** Short code of a label: `BW:I123` for item 123, `BW:L45` for location 45. */
export function shortCode(kind: ScanTarget['kind'], id: number): string {
  return `${SHORT_PREFIX}${kind === 'location' ? 'L' : 'I'}${id}`;
}

export function parseScanText(text: string): ScanTarget | null {
  const trimmed = text.trim();
  const short = SHORT_CODE.exec(trimmed.toUpperCase());
  if (short) {
    const id = Number(short[2]);
    return Number.isSafeInteger(id) ? { kind: short[1] === 'L' ? 'location' : 'item', id } : null;
  }
  let path = trimmed;
  try {
    path = new URL(trimmed).pathname;
  } catch {
    // Not an absolute URL: check as a path (e.g. "/item/12").
  }
  const match = TARGET_PATH.exec(path);
  if (!match) return null;
  const id = Number(match[2]);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  return { kind: match[1] === 'location' ? 'location' : 'item', id };
}

export function scanTargetPath(target: ScanTarget): string {
  return `/${target.kind}/${target.id}`;
}
