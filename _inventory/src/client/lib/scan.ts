// Auswertung gescannter QR-Inhalte. Etiketten dieser App enthalten `<Basis-URL>/item/:id` bzw. `/location/:id`;
// der Host spielt keine Rolle, damit auch Etiketten mit alter Adresse funktionieren.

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
    // Kein absoluter URL: als Pfad prüfen (z. B. "/item/12").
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
