// Labels: formats in mm, page layout and QR content. Purely functional so that it is testable without a DOM.

export type LabelFormatId = 'a4' | 'a4-70x36' | 'roll62' | 'mini';

/** Name and description are in the dictionary (`labels.formats`). */
export interface LabelFormat {
  id: LabelFormatId;
  /** Cell of one label in mm: the distance from one label to the next (a label can be a bit smaller). */
  width: number;
  height: number;
  /** Page in mm (for `@page size`). */
  pageWidth: number;
  pageHeight: number;
  /** Grid on the page: columns × rows, distance from the edge in mm. */
  columns: number;
  rows: number;
  marginTop: number;
  marginLeft: number;
  /** Only QR and number (too small for text). */
  compact: boolean;
  /**
   * Distance from the page edge in mm up to which an ordinary printer prints nothing (about 5 mm). Content of
   * labels at the edge of a sheet keeps this distance; 0 for roll printers, which print to the edge.
   */
  safeInset: number;
}

export const LABEL_FORMATS: readonly LabelFormat[] = [
  {
    id: 'a4',
    width: 70,
    height: 37,
    pageWidth: 210,
    pageHeight: 297,
    columns: 3,
    rows: 8,
    marginTop: 0.5,
    marginLeft: 0,
    compact: false,
    safeInset: 5.5,
  },
  {
    // Avery Zweckform 3475, 3490 (measured): labels of 69 × 36 mm, 1 mm from the left and right edge, 0.5 mm
    // between the columns (pitch 69.5 mm), no gap between the rows; 4 mm above and 5 mm below.
    id: 'a4-70x36',
    width: 69.5,
    height: 36,
    pageWidth: 210,
    pageHeight: 297,
    columns: 3,
    rows: 8,
    marginTop: 4,
    marginLeft: 1,
    compact: false,
    safeInset: 5.5,
  },
  {
    id: 'roll62',
    width: 62,
    height: 29,
    pageWidth: 62,
    pageHeight: 29,
    columns: 1,
    rows: 1,
    marginTop: 0,
    marginLeft: 0,
    compact: false,
    safeInset: 0,
  },
  {
    id: 'mini',
    width: 30,
    height: 15,
    pageWidth: 30,
    pageHeight: 15,
    columns: 1,
    rows: 1,
    marginTop: 0,
    marginLeft: 0,
    compact: true,
    safeInset: 0,
  },
];

export function labelFormat(id: string | null): LabelFormat {
  return LABEL_FORMATS.find((f) => f.id === id) ?? (LABEL_FORMATS[0] as LabelFormat);
}

export function slotsPerPage(format: LabelFormat): number {
  return format.columns * format.rows;
}

/**
 * Distributes labels over pages. `start` (0-based) leaves cells free on the first page so that
 * partly used sheets stay usable. Free cells are `null`; the last page is not filled up.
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

/** Position of a cell on the page in mm (rows top to bottom, columns left to right). */
export function slotPosition(format: LabelFormat, index: number): { top: number; left: number } {
  const column = index % format.columns;
  const row = Math.floor(index / format.columns);
  return { top: format.marginTop + row * format.height, left: format.marginLeft + column * format.width };
}

/**
 * Padding of a cell per side in mm: `padding`, but at the edge of the page at least as much as it takes to keep
 * the content out of the strip the printer leaves blank (`safeInset`). Free cells count, too, so a label sits
 * the same way whether the sheet is new or partly used.
 */
export function cellPadding(
  format: LabelFormat,
  index: number,
  padding: number,
): { top: number; right: number; bottom: number; left: number } {
  const { top, left } = slotPosition(format, index);
  const edge = (distance: number) => Math.max(padding, format.safeInset - distance);
  return {
    top: edge(top),
    left: edge(left),
    right: edge(format.pageWidth - left - format.width),
    bottom: edge(format.pageHeight - top - format.height),
  };
}

/** Content of the QR code: `<base>/item/:id` or `/location/:id`. */
export function labelUrl(base: string, kind: 'item' | 'location', id: number): string {
  return `${base.replace(/\/+$/, '')}/${kind}/${id}`;
}

/** Base URLs a phone cannot reach (QR codes would be useless). */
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

/** `?items=1,2,3` → [1, 2, 3] (invalid values and duplicates are ignored). */
export function parseIdList(value: string | null): number[] {
  if (!value) return [];
  const ids = value
    .split(',')
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isSafeInteger(n) && n > 0);
  return [...new Set(ids)];
}
