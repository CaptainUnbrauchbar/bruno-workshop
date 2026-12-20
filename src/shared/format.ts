// Formatting of numbers, dates and text for UI, Worker and search. Date and time are the same in all languages
// (DD-MM-YYYY, 24 h); numbers, weekdays and relative times follow the language (core: ./i18n/core.ts).

import {
  dayMonthYear,
  formatDateTime,
  formatNumber,
  LOCALES,
  weekdayDayMonthYear,
  type Language,
} from './i18n/core';

export { formatDateTime, formatNumber, formatRelative, plural } from './i18n/core';

/** File size: "820 B", "48 KB", "12.4 MB" or "12,4 MB". */
export function formatBytes(bytes: number, lang: Language): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${formatNumber(Math.round((bytes / (1024 * 1024)) * 10) / 10, lang)} MB`;
}

const fixedFormats = new Map<string, Intl.NumberFormat>();

/** A number with exactly `digits` decimals: 48 → "48.00" (en) or "48,00" (de), e.g. a layer's height. */
export function formatFixed(value: number, digits: number, lang: Language): string {
  const key = `${lang}:${digits}`;
  let format = fixedFormats.get(key);
  if (!format) {
    format = new Intl.NumberFormat(LOCALES[lang], {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
      useGrouping: false,
    });
    fixedFormats.set(key, format);
  }
  return format.format(value);
}

/** Calendar date "2026-12-20" → Date at 00:00 local time (not UTC, otherwise the day shifts). */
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

/** "2026-12-20" → "Sun, 20-12-2026" or "So., 20-12-2026" (with the weekday, for the wanted-by date on the cards). */
export function formatShortDate(value: string, lang: Language): string {
  const date = parseDateOnly(value);
  return date ? weekdayDayMonthYear(date, lang) : value;
}

/** Whole days from today to the date (negative = overdue). */
export function daysUntil(value: string, now = new Date()): number | null {
  const date = parseDateOnly(value);
  if (!date) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((date.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
}

/** Normalises text for the search: lower case, runs of whitespace collapsed. */
export function normalizeSearch(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Splits a search query into words; every word must occur in a match. */
export function tokenizeSearch(query: string): string[] {
  const normalized = normalizeSearch(query);
  return normalized === '' ? [] : normalized.split(' ');
}

/** Host name for showing a link ("www.printables.com" → "printables.com"). */
export function linkHost(url: string): string {
  const match = /^https?:\/\/([^/?#:]+)/i.exec(url);
  return (match?.[1] ?? url).replace(/^www\./i, '');
}

/** ISO timestamp → "15:03" (local time) on the same day as `now`, otherwise "11-12-2026, 15:03". */
export function formatClock(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (!sameDay) return formatDateTime(iso);
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

/** Whole minutes → "45 min", "1 h 20 min", "2 h" (the unit symbols are the same in English and German). */
export function formatMinutes(minutes: number, lang: Language): string {
  const total = Math.max(0, Math.round(minutes));
  const hours = Math.floor(total / 60);
  const rest = total % 60;
  if (hours === 0) return `${formatNumber(rest, lang)} min`;
  if (rest === 0) return `${formatNumber(hours, lang)} h`;
  return `${formatNumber(hours, lang)} h ${String(rest).padStart(2, '0')} min`;
}
