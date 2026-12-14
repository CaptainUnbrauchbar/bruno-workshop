// Evaluation of scanned QR contents. Labels of this app contain `<base URL>/item/:id` or `/location/:id`;
// the host does not matter, so labels with an old address work too.

export interface ScanTarget {
  kind: 'item' | 'location';
  id: number;
}

const TARGET_PATH = /^\/(item|location)\/(\d+)\/?$/;

export function parseScanText(text: string): ScanTarget | null {
  const trimmed = text.trim();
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
