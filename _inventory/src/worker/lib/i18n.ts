// Sprache im Worker: Standard der Instanz (app.config.ts, beim Build als __APP_CONFIG__ eingesetzt) und die Sprache
// einer Anfrage. Der Client schickt seine aktive Sprache als Accept-Language; Skripte ohne Header bekommen den Standard.

import { z } from 'zod';
import de from 'zod/v4/locales/de.js';
import en from 'zod/v4/locales/en.js';
import { API_MESSAGES, type ApiMessages } from '../../shared/i18n/api';
import { pickLanguage, type Language } from '../../shared/i18n/core';

declare const __APP_CONFIG__: { language: Language };

export const DEFAULT_LANGUAGE: Language = __APP_CONFIG__.language;

// zods eigene Meldungen (ohne eigenen Schlüssel in schemas.ts) in der Standardsprache: global, weil sich Anfragen ein
// Isolate teilen. Die UI zeigt sie kaum; eigene Meldungen übersetzt zodToAppError je Anfrage.
z.config((DEFAULT_LANGUAGE === 'de' ? de : en)());

export function requestLanguage(acceptLanguage: string | undefined): Language {
  return pickLanguage(acceptLanguage, DEFAULT_LANGUAGE);
}

export function requestMessages(acceptLanguage: string | undefined): ApiMessages {
  return API_MESSAGES[requestLanguage(acceptLanguage)];
}
