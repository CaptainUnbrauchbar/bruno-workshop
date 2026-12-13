// Formatierung in der aktiven Sprache: dünne Hüllen um src/shared (dort mit Sprache als Parameter). Die App rendert
// bei einem Sprachwechsel komplett neu (main.tsx), deshalb genügt es, die Sprache beim Aufruf zu lesen.

import * as shared from '../../shared/format';
import * as core from '../../shared/i18n/core';
import * as price from '../../shared/price';
import { getLanguage } from '../i18n';

/** 1234.5 → "1,234.5" bzw. "1.234,5" (höchstens 2 Nachkommastellen). */
export const formatNumber = (value: number) => core.formatNumber(value, getLanguage());
/** Mit Vorzeichen, z. B. "+10", "−5". */
export const formatSigned = (value: number) => shared.formatSigned(value, getLanguage());
/** "180 Stk", "930 g", "1.5 m". */
export const formatQuantity = (item: { quantity: number; unit: string }) =>
  shared.formatQuantity(item, getLanguage());
/** Zahl für ein Eingabefeld ohne Tausendertrenner ("1.75" bzw. "1,75"). */
export const toInputString = (value: number) => shared.toInputString(value, getLanguage());
/** "€12.34" bzw. "12,34 €". */
export const formatPrice = (value: number) => price.formatPrice(value, getLanguage());
/** "11-12-2026, 15:03" (in beiden Sprachen gleich). */
export const formatDateTime = core.formatDateTime;
/** "5 minutes ago" bzw. "vor 5 Minuten", ab 30 Tagen das Datum. */
export const formatRelative = (iso: string, now?: Date) => core.formatRelative(iso, getLanguage(), now);
const collators = new Map<core.Language, Intl.Collator>();

/** Vergleich für Sortierungen nach Namen in der aktiven Sprache (Zahlen numerisch: „M3“ vor „M10“). */
export function compareText(a: string, b: string): number {
  const lang = getLanguage();
  let collator = collators.get(lang);
  if (!collator) {
    collator = new Intl.Collator(core.LOCALES[lang], { numeric: true, sensitivity: 'base' });
    collators.set(lang, collator);
  }
  return collator.compare(a, b);
}

/** "1 item" / "3 items": Zahl und Form nach Intl.PluralRules der aktiven Sprache. */
export const plural = (count: number, one: string, other: string) =>
  core.plural(getLanguage(), count, one, other);
