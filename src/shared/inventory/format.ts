// Zahlen- und Textformatierung für UI und Suche. Was von der Sprache abhängt, bekommt sie als Parameter (der Client
// setzt sie in client/lib/format.ts ein); Zahlen, Datum und relative Zeit liegen im gemeinsamen Kern i18n/core.

import { formatNumber, type Language } from '../i18n/core';

/**
 * Liest eine Zahl aus Benutzereingaben. Akzeptiert Komma und Punkt als Dezimaltrennzeichen sowie
 * Tausenderpunkte im deutschen Format ("1.234,5"). Liefert `null`, wenn keine gültige Zahl vorliegt.
 */
export function parseNumber(input: string): number | null {
  let s = input.trim().replace(/\s/g, '');
  if (s === '') return null;
  if (s.includes(',')) {
    // Deutsches Format: Punkte sind Tausendertrenner, Komma ist Dezimaltrenner.
    s = s.replace(/\./g, '').replace(',', '.');
  }
  if (!/^[-+]?(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Zahl für ein Eingabefeld, ohne Tausendertrenner, damit `parseNumber` sie unverändert zurückliest: Deutsch mit
 * Dezimalkomma ("1,75"), Englisch mit Punkt ("1.75").
 */
export function toInputString(value: number, lang: Language): string {
  return lang === 'de' ? String(value).replace('.', ',') : String(value);
}

/** Mit Vorzeichen, z. B. "+10", "−5" (typografisches Minus). */
export function formatSigned(value: number, lang: Language): string {
  if (value > 0) return `+${formatNumber(value, lang)}`;
  if (value < 0) return `−${formatNumber(Math.abs(value), lang)}`;
  return formatNumber(0, lang);
}

/** "180 Stk", "930 g", "1,5 m" (Einheit ist Text aus den Daten). */
export function formatQuantity(item: { quantity: number; unit: string }, lang: Language): string {
  return `${formatNumber(item.quantity, lang)} ${item.unit}`;
}

/**
 * Vereinheitlicht Text für die Suche: Kleinbuchstaben, "×" → "x", Dezimalkomma zwischen Ziffern → Punkt
 * (damit "1,75" den Attributwert 1.75 findet), Leerzeichen zusammengefasst.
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

/** Zerlegt eine Suchanfrage in Wörter; jedes Wort muss im Treffer vorkommen. */
export function tokenizeSearch(query: string): string[] {
  const normalized = normalizeSearch(query);
  return normalized === '' ? [] : normalized.split(' ');
}
