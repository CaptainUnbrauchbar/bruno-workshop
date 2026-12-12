// Zahlen-, Datums- und Textformatierung für UI und Suche (deutsches Format).

const numberFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 1 });

/** 1234.5 → "1.234,5". */
export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

/** Dateigröße: "820 B", "48 KB", "12,4 MB". */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${formatNumber(Math.round((bytes / (1024 * 1024)) * 10) / 10)} MB`;
}

// Datumsformat der App: TT-MM-JJJJ („20-12-2026“). Intl kennt das für Deutsch nicht und kürzt Wochentage je nach
// Laufzeit verschieden („So“/„So.“), daher alles von Hand und überall gleich.
const WEEKDAYS = ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'];
const pad2 = (n: number) => String(n).padStart(2, '0');

/** Date → "20-12-2026" (lokale Zeit). */
function dayMonthYear(date: Date): string {
  return `${pad2(date.getDate())}-${pad2(date.getMonth() + 1)}-${date.getFullYear()}`;
}

/** ISO-Zeitstempel → "11-12-2026, 15:03" in lokaler Zeit. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${dayMonthYear(date)}, ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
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

/** "2026-12-20" → "So., 20-12-2026" (mit Wochentag, für den Wunschtermin auf den Karten). */
export function formatShortDate(value: string): string {
  const date = parseDateOnly(value);
  return date ? `${WEEKDAYS[date.getDay()]}, ${dayMonthYear(date)}` : value;
}

/** Ganze Tage von heute bis zum Datum (negativ = überfällig). */
export function daysUntil(value: string, now = new Date()): number | null {
  const date = parseDateOnly(value);
  if (!date) return null;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((date.getTime() - today.getTime()) / (24 * 60 * 60 * 1000));
}

/** Text zum Wunschtermin: "heute", "morgen", "in 5 Tagen", "seit 2 Tagen überfällig". */
export function describeDue(value: string, now = new Date()): string {
  const days = daysUntil(value, now);
  if (days === null) return value;
  if (days === 0) return 'heute';
  if (days === 1) return 'morgen';
  if (days > 1) return `in ${days} Tagen`;
  if (days === -1) return 'seit gestern überfällig';
  return `seit ${-days} Tagen überfällig`;
}

const relativeFormat = new Intl.RelativeTimeFormat('de-DE', { numeric: 'auto' });

/** ISO-Zeitstempel → "vor 5 Minuten", "gestern", "vor 3 Tagen". */
export function formatRelative(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return 'gerade eben';
  if (abs < 3600) return relativeFormat.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return relativeFormat.format(Math.round(seconds / 3600), 'hour');
  if (abs < 30 * 86400) return relativeFormat.format(Math.round(seconds / 86400), 'day');
  return formatDateTime(iso);
}

/** "1 Auftrag", "3 Aufträge". */
export function plural(count: number, one: string, many: string): string {
  return `${formatNumber(count)} ${count === 1 ? one : many}`;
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
