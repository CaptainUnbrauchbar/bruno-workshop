// Etiketten: Formate in mm, Seitenaufteilung und QR-Inhalt. Rein funktional, damit es ohne DOM testbar ist.

export type LabelFormatId = 'a4' | 'roll62' | 'mini';

export interface LabelFormat {
  id: LabelFormatId;
  name: string;
  description: string;
  /** Etikett in mm. */
  width: number;
  height: number;
  /** Seite in mm (für `@page size`). */
  pageWidth: number;
  pageHeight: number;
  /** Raster auf der Seite: Spalten × Zeilen, Abstand zum Rand in mm. */
  columns: number;
  rows: number;
  marginTop: number;
  marginLeft: number;
  /** Nur QR und Nummer (zu klein für Text). */
  compact: boolean;
}

export const LABEL_FORMATS: readonly LabelFormat[] = [
  {
    id: 'a4',
    name: 'A4-Bogen 70 × 37 mm',
    description: '24 Etiketten (3 × 8), z. B. Avery Zweckform 3475',
    width: 70,
    height: 37,
    pageWidth: 210,
    pageHeight: 297,
    columns: 3,
    rows: 8,
    marginTop: 0.5,
    marginLeft: 0,
    compact: false,
  },
  {
    id: 'roll62',
    name: 'Etikettendrucker 62 × 29 mm',
    description: 'Ein Etikett pro Seite, z. B. Brother DK-11209',
    width: 62,
    height: 29,
    pageWidth: 62,
    pageHeight: 29,
    columns: 1,
    rows: 1,
    marginTop: 0,
    marginLeft: 0,
    compact: false,
  },
  {
    id: 'mini',
    name: 'Mini 30 × 15 mm',
    description: 'Nur QR-Code und Nummer, ein Etikett pro Seite',
    width: 30,
    height: 15,
    pageWidth: 30,
    pageHeight: 15,
    columns: 1,
    rows: 1,
    marginTop: 0,
    marginLeft: 0,
    compact: true,
  },
];

export function labelFormat(id: string | null): LabelFormat {
  return LABEL_FORMATS.find((f) => f.id === id) ?? (LABEL_FORMATS[0] as LabelFormat);
}

export function slotsPerPage(format: LabelFormat): number {
  return format.columns * format.rows;
}

/**
 * Verteilt Etiketten auf Seiten. `start` (0-basiert) lässt auf der ersten Seite Felder frei, damit
 * angebrochene Bögen weiter nutzbar sind. Freie Felder sind `null`; die letzte Seite wird nicht aufgefüllt.
 */
export function paginate<T>(labels: readonly T[], format: LabelFormat, start = 0): (T | null)[][] {
  const perPage = slotsPerPage(format);
  const offset = perPage > 1 ? Math.min(Math.max(0, Math.floor(start)), perPage - 1) : 0;
  const slots: (T | null)[] = [...Array<null>(offset).fill(null), ...labels];
  if (labels.length === 0) return [];
  const pages: (T | null)[][] = [];
  for (let i = 0; i < slots.length; i += perPage) pages.push(slots.slice(i, i + perPage));
  return pages;
}

/** Position eines Felds auf der Seite in mm (Zeilen von oben nach unten, Spalten von links nach rechts). */
export function slotPosition(format: LabelFormat, index: number): { top: number; left: number } {
  const column = index % format.columns;
  const row = Math.floor(index / format.columns);
  return { top: format.marginTop + row * format.height, left: format.marginLeft + column * format.width };
}

/** Inhalt des QR-Codes: `<Basis>/item/:id` bzw. `/location/:id`. */
export function labelUrl(base: string, kind: 'item' | 'location', id: number): string {
  return `${base.replace(/\/+$/, '')}/${kind}/${id}`;
}

/** Basis-URLs, die ein Handy nicht erreicht (QR-Codes wären nutzlos). */
export function isLocalBase(base: string): boolean {
  try {
    const host = new URL(base).hostname;
    return (
      host === 'localhost' ||
      host.endsWith('.localhost') ||
      host === '[::1]' ||
      /^127\./.test(host) ||
      /^(10|192\.168)\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    );
  } catch {
    return true;
  }
}

/** `?items=1,2,3` → [1, 2, 3] (ungültige Werte und Doppelte werden ignoriert). */
export function parseIdList(value: string | null): number[] {
  if (!value) return [];
  const ids = value
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  return [...new Set(ids)];
}
