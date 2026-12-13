// Zahlen-, Datums- und Textformatierung für UI, Worker und Suche. Datum und Uhrzeit sind in allen Sprachen gleich
// (TT-MM-JJJJ, 24 h); Zahlen, Wochentage und relative Angaben folgen der Sprache (Kern: ./i18n/core.ts).

import { dayMonthYear, formatNumber, weekdayDayMonthYear, type Language } from './i18n/core';

export { formatDateTime, formatNumber, formatRelative, plural } from './i18n/core';

/** Dateigröße: "820 B", "48 KB", "12.4 MB" bzw. "12,4 MB". */
export function formatBytes(bytes: number, lang: Language): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${formatNumber(Math.round((bytes / (1024 * 1024)) * 10) / 10, lang)} MB`;
}

/** Kalenderdatum "2026-12-20" → Date um 00:00 lokaler Zeit (nicht UTC, sonst verrutscht der Tag). */
export function parseDateOnly(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? null : date;
}

/** "2026-12-20" → "20-12-2026". */
export function formatDate(value: string): string {
  const date = parseDateOnly(value);
  return date ? dayMonthYear(date) : value;
}

/** "2026-12-20" → "Sun, 20-12-2026" bzw. "So., 20-12-2026" (mit Wochentag, für den Wunschtermin auf den Karten). */
export function formatShortDate(value: string, lang: Language): string {
  const date = parseDateOnly(value);
  return date ? weekdayDayMonthYear(date, lang) : value;
}

/** Ganze Tage von heute bis zum Datum (negativ = überfällig). */
export function daysUntil(value: string, now = new Date()): number | null {
  const date = parseDateOnly(value);
  if (!date) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((date.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
}

/** Vereinheitlicht Text für die Suche: Kleinbuchstaben, Leerzeichen zusammengefasst. */
export function normalizeSearch(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Zerlegt eine Suchanfrage in Wörter; jedes Wort muss im Treffer vorkommen. */
export function tokenizeSearch(query: string): string[] {
  const normalized = normalizeSearch(query);
  return normalized === '' ? [] : normalized.split(' ');
}

/** Hostname für die Anzeige eines Links ("www.printables.com" → "printables.com"). */
export function linkHost(url: string): string {
  const match = /^https?:\/\/([^/?#:]+)/i.exec(url);
  return (match?.[1] ?? url).replace(/^www\./i, '');
}
