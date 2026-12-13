// Sprache des Clients: verdrahtet den gemeinsamen Store (./store.ts) mit den Wörterbüchern dieser App.
// Geladen wird nur die aktive Sprache (ui + api), jeweils als eigener Chunk; der Service Worker hält beide vor.

import type { ApiMessages } from '../../shared/i18n/api/en';
import type { Language } from '../../shared/i18n/core';
import { DEFAULT_LANGUAGE } from '../../shared/i18n/instance';
import type { UiMessages } from './en';
import { createI18n } from './store';

/** Wörterbuch im Client: UI-Texte plus die API-Texte (Status, Drucker …) unter `api`. */
export type Messages = UiMessages & { api: ApiMessages };

async function load(lang: Language): Promise<Messages> {
  if (lang === 'de') {
    const [ui, api] = await Promise.all([import('./de'), import('../../shared/i18n/api/de')]);
    return { ...ui.de, api: api.de };
  }
  const [ui, api] = await Promise.all([import('./en'), import('../../shared/i18n/api/en')]);
  return { ...ui.en, api: api.en };
}

export const i18n = createI18n<Messages>({ defaultLanguage: DEFAULT_LANGUAGE, load });

export const useT = i18n.useT;
export const getT = i18n.getT;
export const useLanguage = i18n.useLanguage;
export const getLanguage = i18n.getLanguage;
