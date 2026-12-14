// Filament logic – the only place for these calculations (client and Worker).
//
// quantity        = net weight left in g = max(0, bruttogewicht_g − leergewicht_g)
// fill level      = quantity / nenngewicht_g
// synchronisation = as soon as leergewicht_g is known, bruttogewicht_g = leergewicht_g + quantity always holds
// name            = Material [variant] Colour, e.g. “PLA Basic Weiß” (exceptions are set by hand)

import { formatNumber, type Language } from '../i18n/core';
import type { AttributeValue, Attributes } from './schemas';

export const FILAMENT_UNIT = 'g';

/** Fields the name of a filament is built from, in this order. */
export const FILAMENT_NAME_KEYS = ['material', 'zusatz', 'farbe_name'] as const;

/**
 * Name of a filament from material, variant and colour: “PLA Basic Weiß”, “PLA Matte Schwarz”.
 * Empty values are left out; without any value `''`. Takes attributes or form values (text).
 */
export function filamentName(
  values: Readonly<Record<string, AttributeValue | undefined>>,
  lang: Language,
): string {
  const parts = FILAMENT_NAME_KEYS.map((key) => {
    const value = values[key];
    if (typeof value === 'number') return formatNumber(value, lang);
    return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
  });
  return parts.filter((part) => part !== '').join(' ');
}

/** Rounds to 2 decimal places to avoid floating-point residue (0.1 + 0.2). */
export function roundWeight(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Net weight of the filament: max(0, gross − empty). */
export function netWeight(brutto: number, leer: number): number {
  return Math.max(0, roundWeight(brutto - leer));
}

/** Fill level in percent (0–100), or `null` when the nominal weight is unknown. */
export function fillPercent(quantity: number, nenngewicht: number | undefined | null): number | null {
  if (nenngewicht === undefined || nenngewicht === null || !(nenngewicht > 0)) return null;
  return Math.min(100, Math.max(0, (quantity / nenngewicht) * 100));
}

/** Reads a number attribute; also accepts numeric strings ("250", "1,75"). */
export function numberAttribute(attributes: Attributes, key: string): number | undefined {
  const value = attributes[key];
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim().replace(',', '.'));
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/** Net weight from the attributes, if the empty and the gross weight are known. */
export function quantityFromAttributes(attributes: Attributes): number | undefined {
  const leer = numberAttribute(attributes, 'leergewicht_g');
  const brutto = numberAttribute(attributes, 'bruttogewicht_g');
  if (leer === undefined || brutto === undefined) return undefined;
  return netWeight(brutto, leer);
}

/**
 * Keeps `bruttogewicht_g = leergewicht_g + quantity` in sync as soon as `leergewicht_g` is known.
 * Returns a new object; without an empty weight the attributes stay unchanged.
 */
export function syncFilament(attributes: Attributes, quantity: number): Attributes {
  const leer = numberAttribute(attributes, 'leergewicht_g');
  if (leer === undefined) return attributes;
  return { ...attributes, bruttogewicht_g: roundWeight(leer + quantity) };
}
