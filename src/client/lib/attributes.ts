// Anzeige von Attributen: Beschriftung, Einheit, formatierter Wert und Chips für die Card.

import { CATEGORY_TEMPLATES, findTemplate, templateForItem } from '../../shared/categories';
import { formatNumber, parseNumber } from '../../shared/format';
import type { AttributeValue, FieldDef, Item } from '../../shared/schemas';

// Alle Felddefinitionen aus den Vorlagen, nach Key (erste gewinnt), für Teile mit eigener Kategorie.
const KNOWN_FIELDS = new Map<string, FieldDef>();
for (const template of CATEGORY_TEMPLATES) {
  for (const field of template.fields) if (!KNOWN_FIELDS.has(field.key)) KNOWN_FIELDS.set(field.key, field);
}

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

/** Felddefinition aus der Vorlage der Kategorie, sonst aus irgendeiner Vorlage. */
export function fieldFor(key: string, category?: string): FieldDef | undefined {
  const template = category ? findTemplate(category) : undefined;
  return template?.fields.find((f) => f.key === key) ?? KNOWN_FIELDS.get(key);
}

/** Einheit aus der Felddefinition, sonst aus dem Key-Suffix (`laenge_mm` → mm, `temp_*` → °C). */
export function attributeUnit(key: string, field?: FieldDef): string | undefined {
  if (field?.unit) return field.unit;
  if (key.startsWith('temp_')) return '°C';
  return UNIT_SUFFIXES.find(([suffix]) => key.endsWith(suffix))?.[1];
}

/** Beschriftung aus der Vorlage, sonst aus dem Key abgeleitet (`kabel_laenge_m` → „Kabel laenge“). */
export function attributeLabel(key: string, field?: FieldDef): string {
  if (field) return field.label;
  let base = key;
  const suffix = UNIT_SUFFIXES.find(([s]) => key.endsWith(s))?.[0];
  if (suffix) base = key.slice(0, -suffix.length);
  const words = base.split('_').filter(Boolean).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Wert mit Einheit im deutschen Format: 1.75 → „1,75 mm“, true → „ja“. */
export function formatAttributeValue(key: string, value: AttributeValue, field?: FieldDef): string {
  if (typeof value === 'boolean') return value ? 'ja' : 'nein';
  if (typeof value === 'number') {
    const unit = attributeUnit(key, field);
    return unit ? `${formatNumber(value)} ${unit}` : formatNumber(value);
  }
  return value;
}

// Keys, die nie als Chip erscheinen (technische Filament-Werte stehen im Füllstand).
const HIDDEN_IN_SUMMARY = new Set(['farbe_hex', 'nenngewicht_g', 'leergewicht_g', 'bruttogewicht_g']);

/**
 * Chips für die Card, z. B. ["M3", "10 mm", "Zylinderkopf", "Edelstahl A2"]. Reihenfolge laut `summary`
 * der Vorlage; ohne Vorlage die ersten Attribute.
 */
export function summaryChips(item: Item, max = 4): string[] {
  const template = templateForItem(item.item_type, item.category);
  const keys =
    template && template.summary.length > 0
      ? template.summary
      : Object.keys(item.attributes).filter((k) => !HIDDEN_IN_SUMMARY.has(k));
  const chips: string[] = [];
  for (const key of keys) {
    const value = item.attributes[key];
    if (value === undefined || value === '') continue;
    chips.push(formatAttributeValue(key, value, fieldFor(key, item.category)));
    if (chips.length >= max) break;
  }
  return chips;
}

/** Alle Attribute für die Detailansicht: erst Vorlagenfelder in Vorlagenreihenfolge, dann der Rest. */
export function attributeRows(
  item: Item,
): { key: string; label: string; value: string; raw: AttributeValue }[] {
  const template = templateForItem(item.item_type, item.category);
  const order = new Map(template?.fields.map((f, i) => [f.key, i]) ?? []);
  return Object.entries(item.attributes)
    .sort(([a], [b]) => (order.get(a) ?? 999) - (order.get(b) ?? 999))
    .map(([key, raw]) => {
      const field = fieldFor(key, item.category);
      return { key, label: attributeLabel(key, field), value: formatAttributeValue(key, raw, field), raw };
    });
}

/**
 * Macht aus einer freien Eingabe einen gültigen Attribut-Key: „Länge (mm)“ → „laenge_mm“.
 * Liefert `null`, wenn nichts Brauchbares übrig bleibt.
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

/** Freier Attributwert: reine Zahlen ("10", "1,75") werden zu Zahlen, alles andere bleibt Text. */
export function coerceAttributeValue(input: string): AttributeValue {
  const trimmed = input.trim();
  if (/^[-+]?\d+([.,]\d+)?$/.test(trimmed)) {
    const n = parseNumber(trimmed);
    if (n !== null) return n;
  }
  return trimmed;
}

/** Ist der Hex-Farbwert hell? Für Rahmen um helle Farbfelder und lesbaren Text darauf. */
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
