// The app's own i18n core (no library); the catalogs are in ./api/ and src/client/i18n/. Without DOM and Workers
// APIs: it runs in the client, in the Worker and in tests.

export const LANGUAGES = ['en', 'de'] as const;
export type Language = (typeof LANGUAGES)[number];

/** Name of each language in itself, for the choice in the account. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: 'English', de: 'Deutsch' };

/** Locale for Intl (numbers, plural, sorting, relative time). */
export const LOCALES: Record<Language, string> = { en: 'en-GB', de: 'de-DE' };

export function isLanguage(value: unknown): value is Language {
  return typeof value === 'string' && (LANGUAGES as readonly string[]).includes(value);
}

/**
 * First supported language from an `Accept-Language` header (weights `q` respected, `de-AT` → `de`), otherwise
 * `fallback`. The client sends its active language; scripts without the header get the default of the instance.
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

/** 1234.5 → "1,234.5" (en) or "1.234,5" (de), at most 2 decimal places. */
export function formatNumber(value: number, lang: Language): string {
  let format = numberFormats.get(lang);
  if (!format) {
    format = new Intl.NumberFormat(LOCALES[lang], { maximumFractionDigits: 2 });
    numberFormats.set(lang, format);
  }
  return format.format(value);
}

const pluralRules = new Map<Language, Intl.PluralRules>();

/** "1 item" / "3 items" or "1 Teil" / "3 Teile" – number in the format of the language, form by Intl.PluralRules. */
export function plural(lang: Language, count: number, one: string, other: string): string {
  let rules = pluralRules.get(lang);
  if (!rules) {
    rules = new Intl.PluralRules(LOCALES[lang]);
    pluralRules.set(lang, rules);
  }
  return `${formatNumber(count, lang)} ${rules.select(count) === 'one' ? one : other}`;
}

// Date format in all languages: DD-MM-YYYY with 24 h (the maintainer's choice). Intl has no such format, hence by
// hand.
const pad2 = (n: number) => String(n).padStart(2, '0');

/** Date → "20-12-2026" (local time). */
export function dayMonthYear(date: Date): string {
  return `${pad2(date.getDate())}-${pad2(date.getMonth() + 1)}-${date.getFullYear()}`;
}

// Weekday abbreviations fixed by hand: Intl returns them differently depending on the runtime (“So”/“So.”).
const WEEKDAYS: Record<Language, readonly string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  de: ['So.', 'Mo.', 'Di.', 'Mi.', 'Do.', 'Fr.', 'Sa.'],
};

/** Date → "Sun, 20-12-2026" or "So., 20-12-2026". */
export function weekdayDayMonthYear(date: Date, lang: Language): string {
  return `${WEEKDAYS[lang][date.getDay()]}, ${dayMonthYear(date)}`;
}

/** ISO timestamp → "11-12-2026, 15:03" in local time, the same in every language. */
export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${dayMonthYear(date)}, ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

const JUST_NOW: Record<Language, string> = { en: 'just now', de: 'gerade eben' };
const relativeFormats = new Map<Language, Intl.RelativeTimeFormat>();

/** "just now", "5 minutes ago", "yesterday" or "gerade eben", "vor 5 Minuten", "gestern"; the date after 30 days. */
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
