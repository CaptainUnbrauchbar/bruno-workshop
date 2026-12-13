// Filament-Logik – einzige Stelle für diese Berechnungen (Client und Worker).
//
// quantity        = Netto-Restgewicht in g = max(0, bruttogewicht_g − leergewicht_g)
// Füllstand       = quantity / nenngewicht_g
// Synchronisation = sobald leergewicht_g bekannt ist, gilt immer bruttogewicht_g = leergewicht_g + quantity
// Name            = Material [Zusatz] Farbe, z. B. „PLA Basic Weiß“ (Ausnahmen setzt man von Hand)

import { formatNumber, type Language } from '../i18n/core';
import type { AttributeValue, Attributes } from './schemas';

export const FILAMENT_UNIT = 'g';

/** Felder, aus denen der Name eines Filaments entsteht, in dieser Reihenfolge. */
export const FILAMENT_NAME_KEYS = ['material', 'zusatz', 'farbe_name'] as const;

/**
 * Name eines Filaments aus Material, Zusatz und Farbe: „PLA Basic Weiß“, „PLA Matte Schwarz“.
 * Leere Angaben fallen weg; ohne jede Angabe `''`. Nimmt Attribute oder Formularwerte (Text).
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

/** Rundet auf 2 Nachkommastellen, um Gleitkomma-Reste (0.1 + 0.2) zu vermeiden. */
export function roundWeight(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Netto-Gewicht des Filaments: max(0, brutto − leer). */
export function netWeight(brutto: number, leer: number): number {
  return Math.max(0, roundWeight(brutto - leer));
}

/** Füllstand in Prozent (0–100) oder `null`, wenn das Nenngewicht unbekannt ist. */
export function fillPercent(quantity: number, nenngewicht: number | undefined | null): number | null {
  if (nenngewicht === undefined || nenngewicht === null || !(nenngewicht > 0)) return null;
  return Math.min(100, Math.max(0, (quantity / nenngewicht) * 100));
}

/** Liest ein Zahl-Attribut; akzeptiert auch numerische Strings ("250", "1,75"). */
export function numberAttribute(attributes: Attributes, key: string): number | undefined {
  const value = attributes[key];
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim().replace(',', '.'));
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

/** Netto-Gewicht aus den Attributen, falls Leer- und Bruttogewicht bekannt sind. */
export function quantityFromAttributes(attributes: Attributes): number | undefined {
  const leer = numberAttribute(attributes, 'leergewicht_g');
  const brutto = numberAttribute(attributes, 'bruttogewicht_g');
  if (leer === undefined || brutto === undefined) return undefined;
  return netWeight(brutto, leer);
}

/**
 * Hält `bruttogewicht_g = leergewicht_g + quantity` synchron, sobald `leergewicht_g` bekannt ist.
 * Gibt ein neues Objekt zurück; ohne Leergewicht bleiben die Attribute unverändert.
 */
export function syncFilament(attributes: Attributes, quantity: number): Attributes {
  const leer = numberAttribute(attributes, 'leergewicht_g');
  if (leer === undefined) return attributes;
  return { ...attributes, bruttogewicht_g: roundWeight(leer + quantity) };
}
