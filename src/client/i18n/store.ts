// Language store of the client, part of the app's own i18n core (with src/shared/i18n/core.ts). The catalogs come
// in through `load` (see ./index.ts); only the active language is loaded.

import { useSyncExternalStore } from 'react';
import { isLanguage, type Language } from '../../shared/i18n/core';

const STORAGE_KEY = 'language';

export interface I18nOptions<M> {
  /** Default of the instance from app.config.ts. */
  defaultLanguage: Language;
  /** Loads the dictionary of a language (dynamic import so that only the active one ends up in the bundle). */
  load: (lang: Language) => Promise<M>;
}

export interface I18n<M> {
  /** Before the first render: load the language last active on this device or the default of the instance. */
  init(): Promise<void>;
  /** Switch language (account setting) and remember it on the device so that sign-in and offline start know it. */
  setLanguage(lang: Language): Promise<void>;
  getLanguage(): Language;
  /** Dictionary of the active language, also outside React (toasts, lib/). */
  getT(): M;
  /** Dictionary in components; re-renders on a language change. */
  useT(): M;
  useLanguage(): Language;
  /** For tests: set language and dictionary synchronously. */
  use(lang: Language, messages: M): void;
}

// Browser objects via globalThis: the store also runs in unit tests under Node (without DOM types and objects).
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

  const currentMessages = () => messages;
  const currentLanguage = () => language;

  function getT(): M {
    if (messages === undefined) throw new Error('i18n: init() was not called');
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
        // Private mode or similar: then it only applies until reload.
      }
    },
    getLanguage: () => language,
    getT,
    // The same snapshot for a server render too (`getServerSnapshot`): the unit tests render components to markup.
    useT() {
      useSyncExternalStore(subscribe, currentMessages, currentMessages);
      return getT();
    },
    useLanguage: () => useSyncExternalStore(subscribe, currentLanguage, currentLanguage),
    use: apply,
  };
}
