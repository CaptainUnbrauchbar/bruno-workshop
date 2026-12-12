// Gemeinsame Hilfsfunktionen der Services.

/** ISO-8601 UTC ohne Millisekunden, z. B. 2026-12-12T14:03:00Z. */
export function nowIso(date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Sekunden auf einen Zeitpunkt addieren und als ISO-String liefern. */
export function isoPlusSeconds(date: Date, seconds: number): string {
  return nowIso(new Date(date.getTime() + seconds * 1000));
}

/** Liest JSON aus der DB; Unbrauchbares ergibt den Ersatzwert, statt die ganze Liste zu brechen. */
export function parseJson(text: string | null | undefined): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
