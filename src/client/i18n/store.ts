// Sprach-Store des Clients. In Inventar und Druckwarteschlange identisch halten (docs/PLAN.md, Phase 4); jede App
// reicht ihre Wörterbücher über `load` herein (siehe ./index.ts). Geladen wird nur die aktive Sprache.

import { useSyncExternalStore } from 'react';
import { isLanguage, type Language } from '../../shared/i18n/core';

const STORAGE_KEY = 'language';

export interface I18nOptions<M> {
  /** Standard der Instanz aus app.config.ts. */
  defaultLanguage: Language;
  /** Lädt das Wörterbuch einer Sprache (dynamischer Import, damit nur die aktive im Bundle landet). */
  load: (lang: Language) => Promise<M>;
}

export interface I18n<M> {
  /** Vor dem ersten Rendern: zuletzt aktive Sprache dieses Geräts bzw. den Standard der Instanz laden. */
  init(): Promise<void>;
  /** Sprache wechseln (Kontoeinstellung) und auf dem Gerät merken, damit Login und Offline-Start sie kennen. */
  setLanguage(lang: Language): Promise<void>;
  getLanguage(): Language;
  /** Wörterbuch der aktiven Sprache, auch außerhalb von React (Toasts, lib/). */
  getT(): M;
  /** Wörterbuch in Komponenten; rendert bei einem Sprachwechsel neu. */
  useT(): M;
  useLanguage(): Language;
  /** Für Tests: Sprache und Wörterbuch synchron setzen. */
  use(lang: Language, messages: M): void;
}

// Browser-Objekte über globalThis: Der Store läuft auch in Unit-Tests unter Node (ohne DOM-Typen und -Objekte).
interface BrowserGlobals {
  localStorage?: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  document?: { documentElement: { lang: string } };
}
const browser = globalThis as BrowserGlobals;

function storedLanguage(): Language | null {
  try {
    const value = browser.localStorage?.getItem(STORAGE_KEY);
    return isLanguage(value) ? value : null;
  } catch {
    return null;
  }
}

export function createI18n<M>({ defaultLanguage, load }: I18nOptions<M>): I18n<M> {
  let language: Language = defaultLanguage;
  let messages: M | undefined;
  const listeners = new Set<() => void>();

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };

  function apply(lang: Language, dict: M) {
    language = lang;
    messages = dict;
    if (browser.document) browser.document.documentElement.lang = lang;
    for (const listener of listeners) listener();
  }

  function getT(): M {
    if (messages === undefined) throw new Error('i18n: init() wurde nicht aufgerufen');
    return messages;
  }

  return {
    async init() {
      const lang = storedLanguage() ?? defaultLanguage;
      apply(lang, await load(lang));
    },
    async setLanguage(lang) {
      if (lang !== language || messages === undefined) apply(lang, await load(lang));
      try {
        browser.localStorage?.setItem(STORAGE_KEY, lang);
      } catch {
        // Privater Modus o. Ä.: gilt dann nur bis zum Neuladen.
      }
    },
    getLanguage: () => language,
    getT,
    useT() {
      useSyncExternalStore(subscribe, () => messages);
      return getT();
    },
    useLanguage: () => useSyncExternalStore(subscribe, () => language),
    use: apply,
  };
}
