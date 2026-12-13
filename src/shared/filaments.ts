// Filament-Katalog für die Auswahl im Auftragsformular: Dichte, typischer Preis. Die Texte (Name, Beschreibung,
// Vor- und Nachteile) stehen je Sprache im UI-Wörterbuch unter `materials`.
// Preise aus der Inventar-App haben Vorrang; die typischen Preise sind nur der Ersatz.
// Nur ES-Standardbibliothek.

import { LOCALES, type Language } from './i18n/core';

/** Schlüssel der Katalogmaterialien; Name, Beschreibung, Vor- und Nachteile stehen im UI-Wörterbuch. */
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
  /** Wie in der Inventar-App (`attributes.material`). */
  key: MaterialKey;
  /** Weitere Schreibweisen desselben Materials, z. B. „PAHT-CF“ für PA-CF. */
  aliases?: string[];
  /** Gehört zur Grundauswahl, die das Formular ohne Inventar-App zeigt. */
  basic: boolean;
  /** g/cm³ */
  density: number;
  /** Ersatzpreis in €/kg, wenn das Inventar keinen Preis kennt. */
  typicalEurPerKg: number;
}

// Reihenfolge = Reihenfolge der Buttons im Formular; Faserverstärkte und Mischungen direkt hinter ihrer Basis.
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

/** Vergleichsform eines Materialnamens: klein, Leerzeichen/Unterstriche/Bindestriche als „-“ („PC ABS“ = „pc-abs“). */
export function materialKey(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '-');
}

// Alle Namen (Schlüssel und Aliasse), längste zuerst: „pc-abs“ wird vor „pc“ geprüft.
const NAMES = MATERIALS.flatMap((info) =>
  [info.key, ...(info.aliases ?? [])].map((name) => ({ name: materialKey(name), info })),
).sort((a, b) => b.name.length - a.name.length);

/**
 * Katalogeintrag zu einem Materialnamen, sonst `undefined`. Genau ein Katalogname oder eine Variante davon: Der
 * Name beginnt mit dem Katalognamen, und danach folgt kein Buchstabe („PLA+“, „PETG-HF“, „PETG Matte“ → Basis).
 * So wird „PCTG“ nicht zu PC; eigenständige Materialien wie „PC-ABS“ oder „ASA-CF“ stehen selbst im Katalog.
 */
export function findMaterial(name: string | null | undefined): MaterialInfo | undefined {
  if (!name) return undefined;
  const key = materialKey(name);
  if (!key) return undefined;
  return NAMES.find(
    (n) => key === n.name || (key.startsWith(n.name) && !/\p{L}/u.test(key.charAt(n.name.length))),
  )?.info;
}

/** Ist der Name genau dieses Material (Schlüssel oder Alias) und keine Variante wie „PETG Matte“? */
export function isBaseName(name: string, info: MaterialInfo): boolean {
  const key = materialKey(name);
  return [info.key, ...(info.aliases ?? [])].some((n) => materialKey(n) === key);
}

export type VariantKey = 'matte' | 'silk' | 'highFlow';

// Zusätzliche Vorteile einer Variante, erkannt am Namenszusatz hinter dem Grundmaterial (Text im Wörterbuch).
const VARIANT_PROS: { pattern: RegExp; key: VariantKey }[] = [
  { pattern: /\bmatte?\b/i, key: 'matte' },
  { pattern: /\bsilk\b/i, key: 'silk' },
  { pattern: /\bhf\b|high[\s-]?flow/i, key: 'highFlow' },
];

/** Vorteile, die eine Variante zusätzlich zum Grundmaterial hat: „PETG Matte“ → `matte`. */
export function variantPros(name: string, info: MaterialInfo): VariantKey[] {
  if (isBaseName(name, info)) return [];
  const suffix = name.trim().slice(info.key.length);
  return VARIANT_PROS.filter((v) => v.pattern.test(suffix)).map((v) => v.key);
}

/** Dichte für Materialien außerhalb des Katalogs (z. B. PEEK); die meisten Filamente liegen bei 1,0–1,3 g/cm³. */
export const DEFAULT_DENSITY = 1.25;

/** Dichte in g/cm³ zu einem Materialnamen, sonst `DEFAULT_DENSITY`. */
export function densityOf(name: string | null | undefined): number {
  return findMaterial(name)?.density ?? DEFAULT_DENSITY;
}

/**
 * Gedruckt wird nicht massiv: Wände plus 15–20 % Füllung ergeben grob 30–60 % des massiven Gewichts.
 * Bewusst als Spanne, weil Füllung, Wandstärke und Form stark streuen.
 */
export const FILL_FACTOR_RANGE: readonly [number, number] = [0.3, 0.6];

export interface Range {
  min: number;
  max: number;
}

/** Geschätztes Druckgewicht in g für ein Volumen (massiv, cm³). */
export function estimateGrams(volumeCm3: number, density: number): Range {
  const solid = volumeCm3 * density;
  return { min: solid * FILL_FACTOR_RANGE[0], max: solid * FILL_FACTOR_RANGE[1] };
}

export function estimateCost(grams: Range, eurPerKg: number): Range {
  return { min: (grams.min * eurPerKg) / 1000, max: (grams.max * eurPerKg) / 1000 };
}

/** Kosten in € für verbrauchte Gramm (auf Cent). */
export function filamentCost(grams: number, eurPerKg: number): number {
  return Math.round(((grams * eurPerKg) / 1000) * 100) / 100;
}

/** Preis je kg aus Spulenpreis und Nenngewicht (wie `pricePerKg` in der Inventar-App), auf Cent. */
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

/** 2.3 → "2,30 €" (de) bzw. "€2.30" (en). */
export function formatEuro(value: number, lang: Language): string {
  return euro(lang).format(value);
}

/** Betrag ohne Währungszeichen: 0.28 → "0,28". */
function amount(format: Intl.NumberFormat, value: number): string {
  return format
    .formatToParts(value)
    .filter((part) => part.type !== 'currency' && part.type !== 'literal')
    .map((part) => part.value)
    .join('');
}

/** Spanne in €: "0,28–0,55 €" (de) bzw. "€0.28–0.55" (en), ein Betrag, wenn beide gleich gerundet sind. */
export function formatEuroRange(range: Range, lang: Language): string {
  const format = euro(lang);
  const min = format.format(range.min);
  const max = format.format(range.max);
  if (min === max) return min;
  const currencyFirst = format.formatToParts(0)[0]?.type === 'currency';
  return currencyFirst ? `${min}–${amount(format, range.max)}` : `${amount(format, range.min)}–${max}`;
}

/** Spanne in g: "12–24 g". */
export function formatGramRange(range: Range): string {
  const min = Math.max(1, Math.round(range.min));
  const max = Math.max(1, Math.round(range.max));
  return min === max ? `${min} g` : `${min}–${max} g`;
}
