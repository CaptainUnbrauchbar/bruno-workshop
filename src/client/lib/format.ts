// Formatting in the active language (wrappers around src/shared/format.ts for components).

import * as shared from '../../shared/format';
import { LOCALES, type Language } from '../../shared/i18n/core';
import * as inventory from '../../shared/inventory/format';
import * as price from '../../shared/inventory/price';
import { getLanguage } from '../i18n';
import * as filaments from '../../shared/filaments';
import * as model from './model';

export { daysUntil, formatDate, formatDateTime, linkHost } from '../../shared/format';

export const formatBytes = (bytes: number) => shared.formatBytes(bytes, getLanguage());
export const formatNumber = (value: number) => shared.formatNumber(value, getLanguage());
/** Exactly `digits` decimals: "48.00" or "48,00". */
export const formatFixed = (value: number, digits: number) =>
  shared.formatFixed(value, digits, getLanguage());
export const formatShortDate = (value: string) => shared.formatShortDate(value, getLanguage());
export const formatRelative = (iso: string) => shared.formatRelative(iso, getLanguage());
/** "15:03" today, otherwise date and time. */
export const formatClock = (iso: string) => shared.formatClock(iso);
/** "45 min", "1 h 20 min". */
export const formatMinutes = (minutes: number) => shared.formatMinutes(minutes, getLanguage());
export const formatSize = (size: readonly [number, number, number]) => model.formatSize(size, getLanguage());
export const formatVolume = (volumeCm3: number) => model.formatVolume(volumeCm3, getLanguage());
export const formatEuro = (value: number) => filaments.formatEuro(value, getLanguage());
export const plural = (count: number, one: string, other: string) =>
  shared.plural(getLanguage(), count, one, other);

// --- What the inventory screens add ---

/** With a sign, for example "+10", "−5". */
export const formatSigned = (value: number) => inventory.formatSigned(value, getLanguage());
/** "180 pcs", "930 g", "1.5 m". */
export const formatQuantity = (item: { quantity: number; unit: string }) =>
  inventory.formatQuantity(item, getLanguage());
/** A number for an input field, without thousands separators ("1.75" or "1,75"). */
export const toInputString = (value: number) => inventory.toInputString(value, getLanguage());
/** "€12.34" or "12,34 €", up to four decimals for prices below a cent. */
export const formatPrice = (value: number) => price.formatPrice(value, getLanguage());

const collators = new Map<Language, Intl.Collator>();

/** Compares names for sorting in the active language (numbers numerically: "M3" before "M10"). */
export function compareText(a: string, b: string): number {
  const lang = getLanguage();
  let collator = collators.get(lang);
  if (!collator) {
    collator = new Intl.Collator(LOCALES[lang], { numeric: true, sensitivity: 'base' });
    collators.set(lang, collator);
  }
  return collator.compare(a, b);
}
