// Price logic – the only place for these calculations (client and Worker). The currency is always euro.
//
// Part:     `price` = price per unit (`unit`).  Value = price × quantity (counted only).
// Filament: `price` = price of the whole spool with `nenngewicht_g` of filament.
//           Price per kg = price / nenngewicht_g × 1000, value of the rest = price × quantity / nenngewicht_g.

import { numberAttribute } from './filament';
import { LOCALES, type Language } from '../i18n/core';
import type { Attributes, ItemType, StockLevel } from './schemas';

export const PRICE_MAX = 1_000_000;
/** Decimal places that are stored: small parts from bulk packs often cost less than a cent. */
export const PRICE_DECIMALS = 4;

/** Usual amounts of filament per spool in g (quick choice in the form). */
export const SPOOL_SIZES_G = [250, 500, 750, 800, 1000] as const;

/** Rounds to 4 decimal places (floating-point residue, inputs such as 0,123456). */
export function roundPrice(value: number): number {
  const factor = 10 ** PRICE_DECIMALS;
  return Math.round(value * factor) / factor;
}

const priceFormats = new Map<Language, Intl.NumberFormat>();

/** 24.99 → "24,99 €" (de) or "€24.99" (en); 0.012 → "0,012 €"; 25 → "25,00 €". */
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

/** Price per kg of filament (to the cent), or `null` when the price or the nominal weight is missing. */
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
 * Value of the current stock in euros (rounded to the cent), or `null` when it cannot be determined:
 * no price, estimated stock, filament without a nominal weight.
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
