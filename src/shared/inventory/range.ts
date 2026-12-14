// Numeric ranges for category fields of the kind `range` (nozzle and bed temperature of a filament: 230–250 °C).
//
// Stored value: a canonical string – `"230–250"` (en dash between min and max) or `"240"` when min = max or only
// one value was given. Pure functions, shared by the Worker (validation), the import, the client form and the
// display. `parseRange` accepts what people type and what manufacturers print; `formatRange` writes the canonical
// form, so min and max stay machine-readable (the printer bridge splits the string again with `parseRange`).

import type { AttributeValue, FieldDef } from './schemas';

export interface Range {
  min: number;
  max: number;
}

/** Separator of the canonical string: an en dash. */
export const RANGE_SEPARATOR = '–';
/** Upper limit of a single value (temperatures in °C stay far below it). */
export const RANGE_MAX_VALUE = 10_000;

/**
 * The two fields of the Filament category that were plain numbers before ranges existed (keys are data, kept in
 * German). The migration `0006` and the import of older files turn them into ranges.
 */
export const LEGACY_RANGE_KEYS: readonly string[] = ['temp_duese', 'temp_bett'];

// Separators between the two values: hyphen, en dash, em dash, minus sign, “to”, “bis”.
const SEPARATOR = /\s*(?:[-‐-―−]|\bto\b|\bbis\b)\s*/i;
const NUMBER = /^\d+(?:[.,]\d+)?$/;
// A trailing unit after a value: °C, °, ℃ or a bare C.
const TEMPERATURE_UNIT = /\s*(?:°\s*c?|℃|c)$/i;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** One value: digits with a point or comma, one decimal place at most (more are rounded), 0 … RANGE_MAX_VALUE. */
function parseValue(part: string, unit: string | undefined): number | null {
  let text = part.trim();
  if (unit) text = text.replace(new RegExp(`\\s*${escapeRegExp(unit.trim())}$`, 'i'), '');
  text = text.replace(TEMPERATURE_UNIT, '').trim();
  if (!NUMBER.test(text)) return null;
  const n = Math.round(Number(text.replace(',', '.')) * 10) / 10;
  return Number.isFinite(n) && n <= RANGE_MAX_VALUE ? n : null;
}

/**
 * Reads a range. Accepts a number, `"240"`, `"230-250"`, `"230 – 250"`, `"230—250"`, `"230 to 250"`,
 * `"230 bis 250"`, a trailing `°C` (or the field's own `unit`) and comma decimals. A reversed pair (`"250-230"`)
 * is swapped: the intent is obvious and nothing is lost. Returns `null` for anything else (empty, negative,
 * letters, more than two values, a missing side such as `"230-"`).
 */
export function parseRange(input: string | number, unit?: string): Range | null {
  if (typeof input === 'number') {
    const n = parseValue(String(input), undefined);
    return n === null ? null : { min: n, max: n };
  }
  const text = input.trim();
  if (text === '') return null;
  const parts = text.split(SEPARATOR);
  if (parts.length === 1) {
    const n = parseValue(text, unit);
    return n === null ? null : { min: n, max: n };
  }
  if (parts.length !== 2) return null;
  const a = parseValue(parts[0] ?? '', unit);
  const b = parseValue(parts[1] ?? '', unit);
  if (a === null || b === null) return null;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

/** Canonical string: `"230–250"`, or `"240"` when both values are the same. */
export function formatRange(range: Range): string {
  return range.min === range.max ? String(range.min) : `${range.min}${RANGE_SEPARATOR}${range.max}`;
}

/** Parses and writes the canonical form in one step; `null` if the input is not a range. */
export function canonicalRange(input: string | number, unit?: string): string | null {
  const range = parseRange(input, unit);
  return range ? formatRange(range) : null;
}

/**
 * Text for display: `"230–250 °C"`, `"240 °C"`; without a unit just the numbers. `formatNumber` lets the client
 * write the numbers in the format of the language (decimal comma). A value that is not a range comes back as it is.
 */
export function displayRange(
  value: string | number,
  unit?: string,
  formatNumber: (n: number) => string = String,
): string {
  const range = parseRange(value, unit);
  if (!range) return String(value);
  const text =
    range.min === range.max
      ? formatNumber(range.min)
      : `${formatNumber(range.min)}${RANGE_SEPARATOR}${formatNumber(range.max)}`;
  return unit ? `${text} ${unit}` : text;
}

/** The two inputs of the form: `"230–250"` → `["230", "250"]`, `"240"` → `["240", ""]`. */
export function splitRangeInput(value: string): [from: string, to: string] {
  const i = value.indexOf(RANGE_SEPARATOR);
  if (i < 0) return [value.trim(), ''];
  return [value.slice(0, i).trim(), value.slice(i + 1).trim()];
}

/** Back from the two inputs to the one text the form keeps (nothing typed → `''`). */
export function joinRangeInput(from: string, to: string): string {
  if (from === '' && to === '') return '';
  return to === '' ? from : `${from}${RANGE_SEPARATOR}${to}`;
}

/**
 * Reads the two inputs of the form. An empty “to” stores a single value, and so does an empty “from”.
 * Returns `null` when what was typed is no range; `undefined` when both are empty.
 */
export function parseRangeInput(value: string, unit?: string): Range | null | undefined {
  const [from, to] = splitRangeInput(value);
  if (from === '' && to === '') return undefined;
  return parseRange(from === '' ? to : to === '' ? from : `${from}${RANGE_SEPARATOR}${to}`, unit);
}

/** Does the key belong to a field that was a plain number before ranges existed? */
export const isLegacyRangeKey = (key: string): boolean => LEGACY_RANGE_KEYS.includes(key);

/** A field definition from before ranges: the temperature as kind `number` → kind `range` (same key, label, unit). */
export function upgradeFieldDef(field: FieldDef): FieldDef {
  return field.kind === 'number' && isLegacyRangeKey(field.key) ? { ...field, kind: 'range' } : field;
}

/** Attributes from before ranges: a numeric temperature → its canonical string (`240` → `"240"`). */
export function upgradeAttributes<T extends Record<string, AttributeValue>>(attributes: T): T {
  let result: Record<string, AttributeValue> | undefined;
  for (const key of LEGACY_RANGE_KEYS) {
    const value = attributes[key];
    if (typeof value === 'number') {
      result ??= { ...attributes };
      result[key] = String(value);
    }
  }
  return (result as T | undefined) ?? attributes;
}

/**
 * Checks the values of the `range` fields among `attributes` and replaces them with the canonical string. Returns
 * the keys of the invalid values (the caller reports them); other attributes pass through unchanged.
 */
export function normalizeRangeAttributes<T extends Record<string, AttributeValue>>(
  fields: readonly FieldDef[],
  attributes: T,
): { attributes: T; invalid: FieldDef[] } {
  let result: Record<string, AttributeValue> | undefined;
  const invalid: FieldDef[] = [];
  for (const field of fields) {
    if (field.kind !== 'range') continue;
    const value = attributes[field.key];
    if (value === undefined || value === '') continue;
    const canonical = typeof value === 'boolean' ? null : canonicalRange(value, field.unit);
    if (canonical === null) {
      invalid.push(field);
    } else if (canonical !== value) {
      result ??= { ...attributes };
      result[field.key] = canonical;
    }
  }
  return { attributes: (result as T | undefined) ?? attributes, invalid };
}
