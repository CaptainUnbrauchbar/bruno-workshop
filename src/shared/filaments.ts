// Filament catalogue for the choice in the job form: density, typical price. The texts (name, description,
// pros and cons) are in the UI catalog of each language under `materials`.
// Prices of the spools in the inventory take precedence; the typical prices are only the fallback.
// ES standard library only.

import { LOCALES, type Language } from './i18n/core';

/** Keys of the catalogue materials; name, description, pros and cons are in the UI catalog. */
export type MaterialKey =
  | 'PLA'
  | 'PLA-CF'
  | 'PETG'
  | 'PETG-CF'
  | 'PCTG'
  | 'TPU'
  | 'ASA'
  | 'ASA-CF'
  | 'ABS'
  | 'PC'
  | 'PC-ABS'
  | 'PA'
  | 'PA-CF'
  | 'PPA-CF';

export interface MaterialInfo {
  /** As in the inventory (`attributes.material`). */
  key: MaterialKey;
  /** Other spellings of the same material, e.g. “PAHT-CF” for PA-CF. */
  aliases?: string[];
  /** Part of the basic choice the form shows when the inventory has no filament. */
  basic: boolean;
  /** g/cm³ */
  density: number;
  /** Fallback price in €/kg when the inventory knows no price. */
  typicalEurPerKg: number;
}

// Order = order of the buttons in the form; fibre-reinforced materials and blends right behind their base.
export const MATERIALS: MaterialInfo[] = [
  {
    key: 'PLA',
    basic: true,
    density: 1.24,
    typicalEurPerKg: 20,
  },
  {
    key: 'PLA-CF',
    basic: false,
    density: 1.22,
    typicalEurPerKg: 35,
  },
  {
    key: 'PETG',
    basic: true,
    density: 1.27,
    typicalEurPerKg: 22,
  },
  {
    key: 'PETG-CF',
    basic: false,
    density: 1.25,
    typicalEurPerKg: 38,
  },
  {
    key: 'PCTG',
    basic: false,
    density: 1.23,
    typicalEurPerKg: 30,
  },
  {
    key: 'TPU',
    basic: true,
    density: 1.21,
    typicalEurPerKg: 30,
  },
  {
    key: 'ASA',
    basic: true,
    density: 1.07,
    typicalEurPerKg: 28,
  },
  {
    key: 'ASA-CF',
    basic: false,
    density: 1.12,
    typicalEurPerKg: 45,
  },
  {
    key: 'ABS',
    basic: true,
    density: 1.04,
    typicalEurPerKg: 22,
  },
  {
    key: 'PC',
    basic: true,
    density: 1.2,
    typicalEurPerKg: 40,
  },
  {
    key: 'PC-ABS',
    basic: false,
    density: 1.12,
    typicalEurPerKg: 35,
  },
  {
    key: 'PA',
    basic: true,
    density: 1.14,
    typicalEurPerKg: 50,
  },
  {
    key: 'PA-CF',
    aliases: ['PAHT-CF', 'PA6-CF', 'PA12-CF'],
    basic: false,
    density: 1.15,
    typicalEurPerKg: 70,
  },
  {
    key: 'PPA-CF',
    basic: false,
    density: 1.25,
    typicalEurPerKg: 90,
  },
];

/** Comparison form of a material name: lower case, spaces/underscores/hyphens as “-” (“PC ABS” = “pc-abs”). */
export function materialKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '-');
}

// All names (keys and aliases), longest first: “pc-abs” is checked before “pc”.
const NAMES = MATERIALS.flatMap((info) =>
  [info.key, ...(info.aliases ?? [])].map((name) => ({ name: materialKey(name), info })),
).sort((a, b) => b.name.length - a.name.length);

/**
 * Catalogue entry for a material name, otherwise `undefined`. Exactly a catalogue name or a variant of it: the
 * name starts with the catalogue name, and no letter follows (“PLA+”, “PETG-HF”, “PETG Matte” → base).
 * So “PCTG” does not become PC; materials of their own such as “PC-ABS” or “ASA-CF” are in the catalogue themselves.
 */
export function findMaterial(name: string | null | undefined): MaterialInfo | undefined {
  if (!name) return undefined;
  const key = materialKey(name);
  if (!key) return undefined;
  return NAMES.find(
    (n) => key === n.name || (key.startsWith(n.name) && !/\p{L}/u.test(key.charAt(n.name.length))),
  )?.info;
}

/** Is the name exactly this material (key or alias) and not a variant such as “PETG Matte”? */
export function isBaseName(name: string, info: MaterialInfo): boolean {
  const key = materialKey(name);
  return [info.key, ...(info.aliases ?? [])].some((n) => materialKey(n) === key);
}

export type VariantKey = 'matte' | 'silk' | 'highFlow';

// Additional pros of a variant, recognised by the suffix after the base material (text in the catalog).
const VARIANT_PROS: { pattern: RegExp; key: VariantKey }[] = [
  { pattern: /\bmatte?\b/i, key: 'matte' },
  { pattern: /\bsilk\b/i, key: 'silk' },
  { pattern: /\bhf\b|high[\s-]?flow/i, key: 'highFlow' },
];

/** Pros a variant has in addition to the base material: “PETG Matte” → `matte`. */
export function variantPros(name: string, info: MaterialInfo): VariantKey[] {
  if (isBaseName(name, info)) return [];
  const suffix = name.trim().slice(info.key.length);
  return VARIANT_PROS.filter((v) => v.pattern.test(suffix)).map((v) => v.key);
}

/** Density for materials outside the catalogue (e.g. PEEK); most filaments are at 1.0–1.3 g/cm³. */
export const DEFAULT_DENSITY = 1.25;

/** Density in g/cm³ for a material name, otherwise `DEFAULT_DENSITY`. */
export function densityOf(name: string | null | undefined): number {
  return findMaterial(name)?.density ?? DEFAULT_DENSITY;
}

/**
 * Prints are not solid: walls plus 15–20 % infill come to roughly 30–60 % of the solid weight.
 * Deliberately a range, because infill, wall thickness and shape vary widely.
 */
export const FILL_FACTOR_RANGE: readonly [number, number] = [0.3, 0.6];

export interface Range {
  min: number;
  max: number;
}

/** Estimated print weight in g for a volume (solid, cm³). */
export function estimateGrams(volumeCm3: number, density: number): Range {
  const solid = volumeCm3 * density;
  return { min: solid * FILL_FACTOR_RANGE[0], max: solid * FILL_FACTOR_RANGE[1] };
}

export function estimateCost(grams: Range, eurPerKg: number): Range {
  return { min: (grams.min * eurPerKg) / 1000, max: (grams.max * eurPerKg) / 1000 };
}

/** Cost in € for the grams used (to the cent). */
export function filamentCost(grams: number, eurPerKg: number): number {
  return Math.round(((grams * eurPerKg) / 1000) * 100) / 100;
}

/** Price per kg from the spool price and the nominal weight (as `pricePerKg` in inventory/price.ts), in cents. */
export function spoolPricePerKg(price: number | null, nenngewichtG: number | null): number | null {
  if (price === null || nenngewichtG === null || !(nenngewichtG > 0) || !(price >= 0)) return null;
  return Math.round((price / nenngewichtG) * 1000 * 100) / 100;
}

const euroFormats = new Map<Language, Intl.NumberFormat>();
function euro(lang: Language): Intl.NumberFormat {
  let format = euroFormats.get(lang);
  if (!format) {
    format = new Intl.NumberFormat(LOCALES[lang], { style: 'currency', currency: 'EUR' });
    euroFormats.set(lang, format);
  }
  return format;
}

/** 2.3 → "2,30 €" (de) or "€2.30" (en). */
export function formatEuro(value: number, lang: Language): string {
  return euro(lang).format(value);
}

/** Amount without the currency sign: 0.28 → "0,28". */
function amount(format: Intl.NumberFormat, value: number): string {
  return format
    .formatToParts(value)
    .filter((part) => part.type !== 'currency' && part.type !== 'literal')
    .map((part) => part.value)
    .join('');
}

/** Range in €: "0,28–0,55 €" (de) or "€0.28–0.55" (en), one amount when both round to the same. */
export function formatEuroRange(range: Range, lang: Language): string {
  const format = euro(lang);
  const min = format.format(range.min);
  const max = format.format(range.max);
  if (min === max) return min;
  const currencyFirst = format.formatToParts(0)[0]?.type === 'currency';
  return currencyFirst ? `${min}–${amount(format, range.max)}` : `${amount(format, range.min)}–${max}`;
}

/** Range in g: "12–24 g". */
export function formatGramRange(range: Range): string {
  const min = Math.max(1, Math.round(range.min));
  const max = Math.max(1, Math.round(range.max));
  return min === max ? `${min} g` : `${min}–${max} g`;
}
