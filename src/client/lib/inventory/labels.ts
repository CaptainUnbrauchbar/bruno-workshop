// Labels: formats in mm, page layout and QR content. Purely functional so that it is testable without a DOM.

import { shortCode } from './scan';

export type LabelFormatId = 'a4' | 'a4-70x36' | 'a4-25x10' | 'roll62' | 'mini';

/** Name and description are in the dictionary (`labels.formats`). */
export interface LabelFormat {
  id: LabelFormatId;
  /** Label in mm. */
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
  /**
   * Distance from one column (row) to the next in mm, if the sheet has gaps between its labels; without it the
   * labels touch (pitch = width or height).
   */
  pitchX?: number;
  pitchY?: number;
  /**
   * The QR code carries the short code for the app's own scanner (`shortCode` in `scan.ts`) instead of the link:
   * 21 × 21 modules instead of 33 × 33, for labels too small for a link. A phone's camera app does not open it.
   */
  shortCode?: boolean;
  /** Inset of the content inside each label in mm; `paddingLeft` (if set) only on the left. */
  padding: number;
  paddingLeft?: number;
  /** Only QR and number (too small for text). */
  compact: boolean;
  /** Cut off the outer edge of the left and right column (mm): the label does not reach the edge of the sheet. */
  sideTrim: number;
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
    padding: 2.5,
    compact: false,
    sideTrim: 0,
  },
  {
    // Avery Zweckform 3475, 3490 (measured): 70 × 36 mm cells without gaps, 4 mm above and 5 mm below; the outer
    // 1 mm of the left and right column is the sheet's margin and carries no label.
    id: 'a4-70x36',
    width: 70,
    height: 36,
    pageWidth: 210,
    pageHeight: 297,
    columns: 3,
    rows: 8,
    marginTop: 4,
    marginLeft: 0,
    padding: 2.5,
    compact: false,
    sideTrim: 1,
  },
  {
    // Avery Zweckform L4731REV (removable) and its 25.4 × 10 mm siblings with 189 per sheet: 7 × 27 labels with
    // gaps between the columns, none between the rows. Pitches from the published template of the equivalent
    // sheet LP189/25 (labelplanet.co.uk, "Label Templates For LP189/25": horizontal 27.9 mm, vertical 10 mm); the
    // first label measured on a real L4731REV sheet (2026-12-19): 13.2 mm from the top, 8.65 mm from the left.
    // The content keeps 1.5 mm from the label's left edge (the printed QR code sat on it with 0.8 mm).
    id: 'a4-25x10',
    width: 25.4,
    height: 10,
    pageWidth: 210,
    pageHeight: 297,
    columns: 7,
    rows: 27,
    marginTop: 13.2,
    marginLeft: 8.65,
    pitchX: 27.9,
    pitchY: 10,
    padding: 0.8,
    paddingLeft: 1.5,
    shortCode: true,
    compact: true,
    sideTrim: 0,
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
    padding: 1.8,
    compact: false,
    sideTrim: 0,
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
    padding: 1,
    compact: true,
    sideTrim: 0,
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
  return {
    top: round(format.marginTop + row * (format.pitchY ?? format.height)),
    left: round(format.marginLeft + column * (format.pitchX ?? format.width)),
  };
}

/** Rounds away binary noise (8.6 + 6 × 27.9 = 175.99999…): positions are exact to a thousandth of a mm. */
function round(mm: number): number {
  return Math.round(mm * 1000) / 1000;
}

/**
 * Calibration of a sheet, measured at the sheet: where the first label starts, the pitches and the content's
 * inset (all in mm). Kept per format on the device; the defaults are the format's own values.
 */
export interface LabelCalibration {
  marginTop: number;
  marginLeft: number;
  pitchX: number;
  pitchY: number;
  padding: number;
  paddingLeft: number;
}

export type CalibrationKey = keyof LabelCalibration;

/** Only sheets with several labels are calibrated; a roll or mini label is one page of its own size. */
export function isCalibratable(format: LabelFormat): boolean {
  return slotsPerPage(format) > 1;
}

export function defaultCalibration(format: LabelFormat): LabelCalibration {
  return {
    marginTop: format.marginTop,
    marginLeft: format.marginLeft,
    pitchX: format.pitchX ?? format.width,
    pitchY: format.pitchY ?? format.height,
    padding: format.padding,
    paddingLeft: format.paddingLeft ?? format.padding,
  };
}

/** Allowed range of each value: nothing negative, pitches not below the label, insets up to a quarter label. */
export function calibrationBounds(format: LabelFormat, key: CalibrationKey): { min: number; max: number } {
  const inset = Math.floor((Math.min(format.width, format.height) / 4) * 20) / 20;
  switch (key) {
    case 'marginTop':
      return { min: 0, max: format.pageHeight - format.height };
    case 'marginLeft':
      return { min: 0, max: format.pageWidth - format.width };
    case 'pitchX':
      return { min: format.width, max: format.pageWidth };
    case 'pitchY':
      return { min: format.height, max: format.pageHeight };
    default:
      return { min: 0, max: inset };
  }
}

/** A value within its bounds in steps of 0.05 mm; not a number → the format's default. */
export function clampCalibrationValue(format: LabelFormat, key: CalibrationKey, value: number): number {
  if (!Number.isFinite(value)) return defaultCalibration(format)[key];
  const { min, max } = calibrationBounds(format, key);
  return Math.min(max, Math.max(min, Math.round(value * 20) / 20));
}

/** Stored values (perhaps partial or invalid) completed with the defaults and clamped. */
export function normalizeCalibration(format: LabelFormat, stored: unknown): LabelCalibration {
  const defaults = defaultCalibration(format);
  const record = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  const result = { ...defaults };
  for (const key of Object.keys(defaults) as CalibrationKey[]) {
    const value = record[key];
    if (typeof value === 'number') result[key] = clampCalibrationValue(format, key, value);
  }
  return result;
}

/** The format with the calibration applied: every layout function then uses the measured values. */
export function calibrate(format: LabelFormat, calibration: LabelCalibration): LabelFormat {
  if (!isCalibratable(format)) return format;
  return { ...format, ...calibration };
}

/** Whether the last column or row runs off the page (then labels are cut off in print). */
export function calibrationOverflow(format: LabelFormat): { right: boolean; bottom: boolean } {
  const last = slotPosition(format, slotsPerPage(format) - 1);
  return {
    right: last.left + format.width > format.pageWidth + 1e-9,
    bottom: last.top + format.height > format.pageHeight + 1e-9,
  };
}

/** Inset of the content on each side of a label (`padding`, on the left `paddingLeft`). */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function contentInsets(format: LabelFormat): Insets {
  const p = format.padding;
  return { top: p, right: p, bottom: p, left: format.paddingLeft ?? p };
}

/** Default of the setting “printer margin”: the strip at the page edge an ordinary printer leaves blank. */
export const DEFAULT_EDGE_OFFSET = 5.5;
export const MAX_EDGE_OFFSET = 15;

/** A valid setting: from 0 to `MAX_EDGE_OFFSET`, in steps of 0.5 mm. */
export function clampEdgeOffset(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_EDGE_OFFSET;
  return Math.min(MAX_EDGE_OFFSET, Math.max(0, Math.round(value * 2) / 2));
}

export interface ContentPlacement {
  /** Scale of the content of every label (≤ 1): the same for all, so that the labels look alike. */
  scale: number;
  /** Size of the content's box before scaling in mm: the label minus the insets. */
  boxWidth: number;
  boxHeight: number;
  /** Position of the scaled content in the cell in mm, for the cell with this index. */
  at: (index: number) => { left: number; top: number };
}

/**
 * Where the content of a label goes. The content is laid out in a box of the cell minus `padding` on each side
 * and then scaled, so that it stays inside the printable area (`offset` mm from every edge of the page) in
 * **every** cell – the scale is the smallest one any cell needs, which keeps all labels the same size.
 *
 * - `centered`: the box sits in the middle of its label (the part of the cell that is really a label:
 *   `sideTrim`) in every cell. Labels at the edge of the sheet then cost the scale of all labels.
 * - Otherwise each box is shifted inward only as far as the printable area demands, which allows a larger scale
 *   but moves the content of the edge labels.
 *
 * Single-label formats have no margin to keep.
 */
export function placeContent(
  format: LabelFormat,
  padding: number | Insets,
  offset: number,
  centered = false,
): ContentPlacement {
  const pad: Insets =
    typeof padding === 'number' ? { top: padding, right: padding, bottom: padding, left: padding } : padding;
  const inset = slotsPerPage(format) > 1 ? Math.max(0, offset) : 0;
  const boxWidth = format.width - pad.left - pad.right;
  const boxHeight = format.height - pad.top - pad.bottom;
  const area = (index: number) => {
    const { top, left } = slotPosition(format, index);
    const column = index % format.columns;
    const labelLeft = left + (column === 0 ? format.sideTrim : 0);
    const labelRight = left + format.width - (column === format.columns - 1 ? format.sideTrim : 0);
    const labelTop = top;
    const labelBottom = top + format.height;
    const x0 = Math.max(labelLeft + pad.left, inset);
    const x1 = Math.min(labelRight - pad.right, format.pageWidth - inset);
    const y0 = Math.max(labelTop + pad.top, inset);
    const y1 = Math.min(labelBottom - pad.bottom, format.pageHeight - inset);
    // The middle of the area inside the insets (the middle of the label when they are equal).
    const centerX = (labelLeft + pad.left + labelRight - pad.right) / 2;
    const centerY = (labelTop + pad.top + labelBottom - pad.bottom) / 2;
    // Centred: the room is what fits symmetrically around the middle of the label.
    const room = (center: number, min: number, max: number) => 2 * Math.min(center - min, max - center);
    return {
      top,
      left,
      x0,
      x1,
      y0,
      y1,
      centerX,
      centerY,
      width: centered ? room(centerX, x0, x1) : x1 - x0,
      height: centered ? room(centerY, y0, y1) : y1 - y0,
    };
  };
  let scale = 1;
  for (let i = 0; i < slotsPerPage(format); i++) {
    const a = area(i);
    scale = Math.min(scale, a.width / boxWidth, a.height / boxHeight);
  }
  scale = Math.max(0.1, scale);
  const clamp = (value: number, min: number, max: number) =>
    Math.min(Math.max(value, min), Math.max(min, max));
  return {
    scale,
    boxWidth,
    boxHeight,
    at: (index) => {
      const a = area(index);
      const centeredX = a.centerX - (scale * boxWidth) / 2;
      const centeredY = a.centerY - (scale * boxHeight) / 2;
      const x = centered ? centeredX : clamp(centeredX, a.x0, a.x1 - scale * boxWidth);
      const y = centered ? centeredY : clamp(centeredY, a.y0, a.y1 - scale * boxHeight);
      return { left: x - a.left, top: y - a.top };
    },
  };
}

/** Content of the QR code: `<base>/item/:id` or `/location/:id`. */
export function labelUrl(base: string, kind: 'item' | 'location', id: number): string {
  return `${base.replace(/\/+$/, '')}/${kind}/${id}`;
}

/** What the QR code of a label carries: the link, or on formats with `shortCode` the short code. */
export function qrContent(format: LabelFormat, base: string, kind: 'item' | 'location', id: number): string {
  return format.shortCode ? shortCode(kind, id) : labelUrl(base, kind, id);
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
