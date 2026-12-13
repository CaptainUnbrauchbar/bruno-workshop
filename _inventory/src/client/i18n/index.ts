// Sprache und Wörterbücher des Clients. Jede Sprache ist ein eigener Chunk; geladen wird nur die aktive.

import { DEFAULT_CATEGORY, sameCategory } from '../../shared/categories';
import { APP_TEXTS } from '../../shared/i18n/appTexts';
import { APP_CONFIG, DEFAULT_LANGUAGE } from '../lib/appConfig';
import type { Messages } from './en';
import { createI18n } from './store';

export type { Messages };

export const i18n = createI18n<Messages>({
  defaultLanguage: DEFAULT_LANGUAGE,
  load: async (lang) => (lang === 'de' ? (await import('./de')).de : (await import('./en')).en),
});

export const { getLanguage, getT, useLanguage, useT } = i18n;

/** Name der App, z. B. für Seitentitel: eigener aus app.config.ts, sonst der Standard der aktiven Sprache. */
export const appName = (): string => APP_CONFIG.appName ?? APP_TEXTS[getLanguage()].appName;
/**
 * Anzeigename einer Kategorie. Die eingebaute „Sonstiges“ bleibt in Daten und API so (Agenten schicken den Wert),
 * angezeigt wird sie in der aktiven Sprache. Alle anderen Namen sind Daten und bleiben, wie sie sind.
 */
export const categoryName = (name: string): string =>
  sameCategory(name, DEFAULT_CATEGORY) ? getT().categories.other : name;

/** Umkehrung für Eingaben: Wer den Anzeigenamen der eingebauten Kategorie tippt, meint „Sonstiges“. */
export const categoryValue = (input: string): string =>
  sameCategory(input, getT().categories.other) ? DEFAULT_CATEGORY : input;

/** Überschrift der Inventarliste. */
export const inventoryTitle = (): string =>
  APP_CONFIG.inventoryTitle ?? APP_TEXTS[getLanguage()].inventoryTitle;
