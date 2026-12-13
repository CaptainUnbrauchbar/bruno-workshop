// Kern der Mehrsprachigkeit. In Inventar und Druckwarteschlange identisch halten (docs/PLAN.md, Phase 4); die
// Wörterbücher sind je App verschieden. Ohne DOM- und Workers-APIs: läuft im Client, im Worker und in Tests.

export const LANGUAGES = ['en', 'de'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Name jeder Sprache in ihr selbst, für die Auswahl im Konto. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', de: 'Deutsch' };

/** Locale für Intl (Zahlen, Plural, Sortierung, relative Zeit). */
export const LOCALES: Record<Language, string> = { en: 'en-GB', de: 'de-DE' };

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

/**
 * Erste unterstützte Sprache aus einem `Accept-Language`-Header (Gewichte `q` beachtet, `de-AT` → `de`), sonst
 * `fallback`. Der Client schickt seine aktive Sprache; Skripte ohne Header bekommen den Standard der Instanz.
 */
export function pickLanguage(header: string | null | undefined, fallback: Language): Language {
  if (!header) return fallback;
  const ranked = header
    .split(',')
    .map((part, index) => {
      const [tag = '', ...params] = part.trim().split(';');
      const q = params.map((p) => /^\s*q=([\d.]+)\s*$/.exec(p)?.[1]).find((v) => v !== undefined);
      return {
        base: tag.trim().toLowerCase().split('-')[0] ?? '',
        q: q === undefined ? 1 : Number(q),
        index,
      };
    })
    .filter((entry) => entry.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  return ranked.map((entry) => entry.base).find(isLanguage) ?? fallback;
}

const numberFormats = new Map<Language, Intl.NumberFormat>();

/** 1234.5 → "1,234.5" (en) bzw. "1.234,5" (de), höchstens 2 Nachkommastellen. */
export function formatNumber(value: number, lang: Language): string {
  let format = numberFormats.get(lang);
  if (!format) {
    format = new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: 2 });
    numberFormats.set(lang, format);
  }
  return format.format(value);
}

const pluralRules = new Map<Language, Intl.PluralRules>();

/** "1 item" / "3 items" bzw. "1 Teil" / "3 Teile" – Zahl im Format der Sprache, Form nach Intl.PluralRules. */
export function plural(lang: Language, count: number, one: string, other: string): string {
  let rules = pluralRules.get(lang);
  if (!rules) {
    rules = new Intl.PluralRules(LOCALES[lang]);
    pluralRules.set(lang, rules);
  }
  return `${formatNumber(count, lang)} ${rules.select(count) === 'one' ? one : other}`;
}

// Datumsformat beider Apps in allen Sprachen: TT-MM-JJJJ mit 24 h (vom Nutzer festgelegt). Intl kennt das so nicht,
// daher von Hand.
const pad2 = (n: number) => String(n).padStart(2, '0');

/** Date → "20-12-2026" (lokale Zeit). */
export function dayMonthYear(date: Date): string {
  return `${pad2(date.getDate())}-${pad2(date.getMonth() + 1)}-${date.getFullYear()}`;
}

// Wochentagskürzel fest von Hand: Intl liefert sie je nach Laufzeit verschieden („So“/„So.“).
const WEEKDAYS: Record<Language, readonly string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  de: ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'],
};

/** Date → "Sun, 20-12-2026" bzw. "So., 20-12-2026". */
export function weekdayDayMonthYear(date: Date, lang: Language): string {
  return `${WEEKDAYS[lang][date.getDay()]}, ${dayMonthYear(date)}`;
}

/** ISO-Zeitstempel → "11-12-2026, 15:03" in lokaler Zeit, in jeder Sprache gleich. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${dayMonthYear(date)}, ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

const JUST_NOW: Record<Language, string> = { en: 'just now', de: 'gerade eben' };
const relativeFormats = new Map<Language, Intl.RelativeTimeFormat>();

/** "just now", "5 minutes ago", "yesterday" bzw. "gerade eben", "vor 5 Minuten", "gestern"; ab 30 Tagen das Datum. */
export function formatRelative(iso: string, lang: Language, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  let format = relativeFormats.get(lang);
  if (!format) {
    format = new Intl.RelativeTimeFormat(LOCALES[lang], { numeric: 'auto' });
    relativeFormats.set(lang, format);
  }
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 60) return JUST_NOW[lang];
  if (abs < 3600) return format.format(Math.round(seconds / 60), 'minute');
  if (abs < 86400) return format.format(Math.round(seconds / 3600), 'hour');
  if (abs < 30 * 86400) return format.format(Math.round(seconds / 86400), 'day');
  return formatDateTime(iso);
}
