// Zahlen- und Textformatierung für UI und Suche (deutsches Format).

const numberFormat = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 2 });

/** 1234.5 → "1.234,5" (höchstens 2 Nachkommastellen). */
export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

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
 * Zahl für ein Eingabefeld: Dezimalkomma, aber ohne Tausenderpunkte ("1000", "1,75"), damit
 * `parseNumber` den Wert unverändert zurückliest.
 */
export function toInputString(value: number): string {
  return String(value).replace('.', ',');
}

/** Mit Vorzeichen, z. B. "+10", "−5" (typografisches Minus). */
export function formatSigned(value: number): string {
  if (value > 0) return `+${formatNumber(value)}`;
  if (value < 0) return `−${formatNumber(Math.abs(value))}`;
  return formatNumber(0);
}

/** "180 Stk", "930 g", "1,5 m". */
export function formatQuantity(item: { quantity: number; unit: string }): string {
  return `${formatNumber(item.quantity)} ${item.unit}`;
}

const dateTimeFormat = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

/** ISO-Zeitstempel → "11.12.2026, 15:03" in lokaler Zeit. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateTimeFormat.format(date);
}

const relativeFormat = new Intl.RelativeTimeFormat('de-DE', { numeric: 'auto' });

/** "gerade eben", "vor 5 Minuten", "gestern", ab 30 Tagen das Datum. */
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
