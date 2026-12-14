// Preis-Logik – einzige Stelle für diese Berechnungen (Client und Worker). Währung immer Euro.
//
// Bauteil:  `price` = Preis je Einheit (`unit`).  Wert = price × quantity (nur gezählt).
// Filament: `price` = Preis der ganzen Spule mit `nenngewicht_g` Filament.
//           Preis je kg = price / nenngewicht_g × 1000, Wert des Rests = price × quantity / nenngewicht_g.

import { numberAttribute } from './filament';
import { LOCALES, type Language } from '../i18n/core';
import type { Attributes, ItemType, StockLevel } from './schemas';

export const PRICE_MAX = 1_000_000;
/** Nachkommastellen, die gespeichert werden: Kleinteile aus Großpackungen kosten oft unter einem Cent. */
export const PRICE_DECIMALS = 4;

/** Übliche Filamentmengen je Spule in g (Schnellwahl im Formular). */
export const SPOOL_SIZES_G = [250, 500, 750, 800, 1000] as const;

/** Rundet auf 4 Nachkommastellen (Gleitkomma-Reste, Eingaben wie 0,123456). */
export function roundPrice(value: number): number {
  const factor = 10 ** PRICE_DECIMALS;
  return Math.round(value * factor) / factor;
}

const priceFormats = new Map<Language, Intl.NumberFormat>();

/** 24.99 → "24,99 €" (de) bzw. "€24.99" (en); 0.012 → "0,012 €"; 25 → "25,00 €". */
export function formatPrice(value: number, lang: Language): string {
  let format = priceFormats.get(lang);
  if (!format) {
    format = new Intl.NumberFormat(LOCALES[lang], {
      style: 'currency',
      currency: 'EUR',
      minimumFractionDigits: 2,
      maximumFractionDigits: PRICE_DECIMALS,
    });
    priceFormats.set(lang, format);
  }
  return format.format(value);
}

const roundCents = (value: number) => Math.round(value * 100) / 100;

/** Preis je kg Filament (auf Cent) oder `null`, wenn Preis oder Nenngewicht fehlen. */
export function pricePerKg(price: number | null, nenngewicht: number | undefined | null): number | null {
  if (price === null || nenngewicht === undefined || nenngewicht === null || !(nenngewicht > 0)) return null;
  return roundCents((price / nenngewicht) * 1000);
}

export interface PricedItem {
  item_type: ItemType;
  price: number | null;
  quantity: number;
  stock_level: StockLevel | null;
  attributes: Attributes;
}

/**
 * Wert des aktuellen Bestands in Euro (auf Cent gerundet) oder `null`, wenn er sich nicht bestimmen lässt:
 * kein Preis, geschätzter Bestand, Filament ohne Nenngewicht.
 */
export function stockValue(item: PricedItem): number | null {
  if (item.price === null) return null;
  if (item.item_type === 'filament') {
    const nenn = numberAttribute(item.attributes, 'nenngewicht_g');
    if (nenn === undefined || !(nenn > 0)) return null;
    return roundCents((item.price * item.quantity) / nenn);
  }
  if (item.stock_level !== null) return null;
  return roundCents(item.price * item.quantity);
}
