import { describe, expect, it } from 'vitest';
import { createI18n } from '../../src/client/i18n/store';
import {
  formatDateTime,
  formatNumber,
  formatRelative,
  isLanguage,
  pickLanguage,
  plural,
  weekdayDayMonthYear,
} from '../../src/shared/i18n/core';

describe('Sprache wählen', () => {
  it('erkennt unterstützte Sprachen', () => {
    expect(isLanguage('de')).toBe(true);
    expect(isLanguage('en')).toBe(true);
    expect(isLanguage('fr')).toBe(false);
    expect(isLanguage(null)).toBe(false);
  });

  it('nimmt die erste unterstützte Sprache aus Accept-Language', () => {
    expect(pickLanguage('de-DE,de;q=0.9,en;q=0.8', 'en')).toBe('de');
    expect(pickLanguage('fr-FR, en-US;q=0.5', 'de')).toBe('en');
    expect(pickLanguage('en;q=0.4, de;q=0.9', 'en')).toBe('de');
    expect(pickLanguage('de;q=0, en', 'de')).toBe('en');
    expect(pickLanguage('DE-at', 'en')).toBe('de');
  });

  it('fällt ohne passenden Header auf den Standard zurück', () => {
    expect(pickLanguage(undefined, 'de')).toBe('de');
    expect(pickLanguage('', 'en')).toBe('en');
    expect(pickLanguage('fr, es;q=0.8', 'de')).toBe('de');
    expect(pickLanguage('*', 'en')).toBe('en');
  });
});

describe('Formatierung je Sprache', () => {
  it('formatiert Zahlen', () => {
    expect(formatNumber(1234.5, 'en')).toBe('1,234.5');
    expect(formatNumber(1234.5, 'de')).toBe('1.234,5');
    expect(formatNumber(1.755, 'de')).toBe('1,76');
  });

  it('wählt die Pluralform', () => {
    expect(plural('en', 1, 'item', 'items')).toBe('1 item');
    expect(plural('en', 0, 'item', 'items')).toBe('0 items');
    expect(plural('de', 1, 'Teil', 'Teile')).toBe('1 Teil');
    expect(plural('de', 1200, 'Teil', 'Teile')).toBe('1.200 Teile');
  });

  it('zeigt Datum und Uhrzeit in jeder Sprache als TT-MM-JJJJ', () => {
    const iso = new Date(2026, 11, 11, 15, 3).toISOString();
    expect(formatDateTime(iso)).toBe('11-12-2026, 15:03');
    expect(formatDateTime('kein Datum')).toBe('kein Datum');
  });

  it('stellt dem Datum den Wochentag der Sprache voran', () => {
    const sunday = new Date(2026, 11, 20);
    expect(weekdayDayMonthYear(sunday, 'en')).toBe('Sun, 20-12-2026');
    expect(weekdayDayMonthYear(sunday, 'de')).toBe('So., 20-12-2026');
    expect(weekdayDayMonthYear(new Date(2026, 11, 14), 'de')).toBe('Mo., 14-12-2026');
  });

  it('formatiert relative Zeiten', () => {
    const now = new Date(2026, 11, 13, 12, 0);
    const ago = (seconds: number) => new Date(now.getTime() - seconds * 1000).toISOString();
    expect(formatRelative(ago(10), 'en', now)).toBe('just now');
    expect(formatRelative(ago(10), 'de', now)).toBe('gerade eben');
    expect(formatRelative(ago(5 * 60), 'en', now)).toBe('5 minutes ago');
    expect(formatRelative(ago(5 * 60), 'de', now)).toBe('vor 5 Minuten');
    expect(formatRelative(ago(86400), 'en', now)).toBe('yesterday');
    expect(formatRelative(ago(86400), 'de', now)).toBe('gestern');
    expect(formatRelative(ago(40 * 86400), 'en', now)).toBe(formatDateTime(ago(40 * 86400)));
  });
});

describe('Sprach-Store', () => {
  const dictionaries = { en: { hello: 'Hello' }, de: { hello: 'Hallo' } };

  it('lädt beim Start den Standard und wechselt auf Wunsch', async () => {
    const loaded: string[] = [];
    const i18n = createI18n({
      defaultLanguage: 'en',
      load: async (lang) => {
        loaded.push(lang);
        return dictionaries[lang];
      },
    });
    expect(() => i18n.getT()).toThrow('init()');
    await i18n.init();
    expect(i18n.getLanguage()).toBe('en');
    expect(i18n.getT().hello).toBe('Hello');
    await i18n.setLanguage('de');
    expect(i18n.getT().hello).toBe('Hallo');
    await i18n.setLanguage('de');
    expect(loaded).toEqual(['en', 'de']);
  });

  it('lässt sich in Tests synchron setzen', () => {
    const i18n = createI18n({ defaultLanguage: 'en', load: async (lang) => dictionaries[lang] });
    i18n.use('de', dictionaries.de);
    expect(i18n.getLanguage()).toBe('de');
    expect(i18n.getT().hello).toBe('Hallo');
  });
});
