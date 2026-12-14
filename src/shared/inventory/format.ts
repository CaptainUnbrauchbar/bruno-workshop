// Formatting of numbers and text for UI and search. What depends on the language gets it as a parameter (the client
// fills it in in client/lib/format.ts); numbers, dates and relative time are in the shared core i18n/core.

import { formatNumber, type Language } from '../i18n/core';

/**
 * Reads a number from user input. Accepts comma and point as the decimal separator, and thousands points in the
 * German format ("1.234,5"). Returns `null` when there is no valid number.
 */
export function parseNumber(input: string): number | null {
  let s = input.trim().replace(/\s/g, '');
  if (s === '') return null;
  if (s.includes(',')) {
    // German format: points separate thousands, the comma separates decimals.
    s = s.replace(/\./g, '').replace(',', '.');
  }
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Number for an input field, without thousands separators, so that `parseNumber` reads it back unchanged: German
 * with a decimal comma ("1,75"), English with a point ("1.75").
 */
export function toInputString(value: number, lang: Language): string {
  return lang === 'de' ? String(value).replace('.', ',') : String(value);
}

/** With a sign, e.g. "+10", "−5" (typographic minus). */
export function formatSigned(value: number, lang: Language): string {
  if (value > 0) return `+${formatNumber(value, lang)}`;
  if (value < 0) return `−${formatNumber(Math.abs(value), lang)}`;
  return formatNumber(0, lang);
}

/** "180 Stk", "930 g", "1,5 m" (the unit is text from the data). */
export function formatQuantity(item: { quantity: number; unit: string }, lang: Language): string {
  return `${formatNumber(item.quantity, lang)} ${item.unit}`;
}

/**
 * Normalises text for the search: lower case, "×" → "x", a decimal comma between digits → point
 * (so that "1,75" finds the attribute value 1.75), runs of whitespace collapsed.
 */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/×/g, 'x')
    .replace(/(\d),(\d)/g, '$1.$2')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Splits a search query into words; every word must occur in a match. */
export function tokenizeSearch(query: string): string[] {
  const normalized = normalizeSearch(query);
  return normalized === '' ? [] : normalized.split(' ');
}
