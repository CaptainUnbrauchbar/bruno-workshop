// Display of attributes: label, unit, formatted value and chips for the card.

import { templateForItem, type CategoryIndex } from '../../../shared/inventory/categories';
import { displayRange } from '../../../shared/inventory/range';
import { parseNumber } from '../../../shared/inventory/format';
import { FILAMENT_ID_KEY, FILAMENT_SPOOL_KEYS } from '../../../shared/inventory/spoolFields';
import type { AttributeValue, FieldDef, Item } from '../../../shared/inventory/schemas';
import { getT } from '../../i18n';
import { formatNumber } from '../format';

const UNIT_SUFFIXES: [suffix: string, unit: string][] = [
  ['_mm', 'mm'],
  ['_cm', 'cm'],
  ['_m', 'm'],
  ['_kg', 'kg'],
  ['_g', 'g'],
  ['_ml', 'ml'],
  ['_l', 'l'],
  ['_v', 'V'],
  ['_a', 'A'],
  ['_w', 'W'],
  ['_nm', 'Nm'],
];

/** Field definition from the category, otherwise from any category (for free attributes). */
export function fieldFor(index: CategoryIndex, key: string, category?: string): FieldDef | undefined {
  const template = category ? index.find(category) : undefined;
  return template?.fields.find((f) => f.key === key) ?? index.knownField(key);
}

/** Unit from the field definition, otherwise from the key suffix (`laenge_mm` → mm, `temp_*` → °C). */
export function attributeUnit(key: string, field?: FieldDef): string | undefined {
  if (field?.unit) return field.unit;
  if (key.startsWith('temp_')) return '°C';
  return UNIT_SUFFIXES.find(([suffix]) => key.endsWith(suffix))?.[1];
}

/** Label from the field definition, otherwise derived from the key (`kabel_laenge_m` → “Kabel laenge”). */
export function attributeLabel(key: string, field?: FieldDef): string {
  if (field) return field.label;
  let base = key;
  const suffix = UNIT_SUFFIXES.find(([s]) => key.endsWith(s))?.[0];
  if (suffix) base = key.slice(0, -suffix.length);
  const words = base.split('_').filter(Boolean).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Value with unit in the format of the language: 1.75 → “1.75 mm” or “1,75 mm”, true → “yes” or “ja”. */
export function formatAttributeValue(key: string, value: AttributeValue, field?: FieldDef): string {
  if (typeof value === 'boolean') return value ? getT().common.yes : getT().common.no;
  if (field?.kind === 'range' && value !== '') {
    return displayRange(value, attributeUnit(key, field), formatNumber);
  }
  if (typeof value === 'number') {
    const unit = attributeUnit(key, field);
    return unit ? `${formatNumber(value)} ${unit}` : formatNumber(value);
  }
  return value;
}

// Keys that never appear as a chip (technical filament values are shown in the fill level, spool IDs in the detail).
const HIDDEN_IN_SUMMARY = new Set([
  'farbe_hex',
  'nenngewicht_g',
  'leergewicht_g',
  'bruttogewicht_g',
  ...FILAMENT_SPOOL_KEYS,
]);

/**
 * Chips for the card, e.g. ["M3", "10 mm", "Cylinder head", "Stainless A2"]. Order as in the category's `summary`;
 * without a category or without `summary` the first attributes.
 */
export function summaryChips(index: CategoryIndex, item: Item, max = 4): string[] {
  const template = templateForItem(index, item.item_type, item.category);
  const keys =
    template && template.summary.length > 0
      ? template.summary
      : Object.keys(item.attributes).filter((k) => !HIDDEN_IN_SUMMARY.has(k));
  const chips: string[] = [];
  for (const key of keys) {
    const value = item.attributes[key];
    if (value === undefined || value === '') continue;
    chips.push(formatAttributeValue(key, value, fieldFor(index, key, item.category)));
    if (chips.length >= max) break;
  }
  return chips;
}

/**
 * All attributes for the detail view: first the fields of the category in their order, then the rest. The spool
 * fields of a filament have their own section (`spoolRows`).
 */
export function attributeRows(
  index: CategoryIndex,
  item: Item,
): { key: string; label: string; value: string; raw: AttributeValue }[] {
  const template = templateForItem(index, item.item_type, item.category);
  const order = new Map(template?.fields.map((f, i) => [f.key, i]) ?? []);
  return Object.entries(item.attributes)
    .filter(([key]) => item.item_type !== 'filament' || !FILAMENT_SPOOL_KEYS.includes(key))
    .sort(([a], [b]) => (order.get(a) ?? 999) - (order.get(b) ?? 999))
    .map(([key, raw]) => {
      const field = fieldFor(index, key, item.category);
      return { key, label: attributeLabel(key, field), value: formatAttributeValue(key, raw, field), raw };
    });
}

export interface SpoolRow {
  key: string;
  label: string;
  value: string;
  /** The filament ID comes from the material, nobody set it. */
  derived: boolean;
}

/** Spool fields of a filament for the detail view; the filament ID also when it is only derived from the material. */
export function spoolRows(index: CategoryIndex, item: Item): SpoolRow[] {
  if (item.item_type !== 'filament') return [];
  const rows: SpoolRow[] = [];
  for (const key of FILAMENT_SPOOL_KEYS) {
    const stored = item.attributes[key];
    const label = attributeLabel(key, index.knownField(key));
    if (typeof stored === 'string' && stored !== '') rows.push({ key, label, value: stored, derived: false });
    else if (key === FILAMENT_ID_KEY && item.filament_id) {
      rows.push({ key, label, value: item.filament_id, derived: true });
    }
  }
  return rows;
}

/**
 * Turns free input into a valid attribute key: “Länge (mm)” → “laenge_mm”.
 * Returns `null` if nothing usable is left.
 */
export function normalizeAttributeKey(input: string): string | null {
  const key = input
    .trim()
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[0-9_]+/, '');
  return key === '' ? null : key.slice(0, 64);
}

/** Free attribute value: plain numbers ("10", "1,75") become numbers, everything else stays text. */
export function coerceAttributeValue(input: string): AttributeValue {
  const trimmed = input.trim();
  if (/^[-+]?\d+([.,]\d+)?$/.test(trimmed)) {
    const n = parseNumber(trimmed);
    if (n !== null) return n;
  }
  return trimmed;
}

/** Is the hex colour light? For borders around light colour swatches and readable text on them. */
export function isLightColor(hex: string): boolean {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) return false;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 186;
}

export function isValidHex(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value.trim());
}
