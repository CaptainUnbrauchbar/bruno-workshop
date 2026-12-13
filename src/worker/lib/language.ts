// Sprache einer Anfrage: `Accept-Language` (der Client schickt seine aktive Sprache), ohne Header (Skripte,
// Agenten) die Standardsprache der Instanz aus app.config.ts.

import type { Context } from 'hono';
import { API_MESSAGES, type ApiMessages } from '../../shared/i18n/api';
import { pickLanguage, type Language } from '../../shared/i18n/core';
import { DEFAULT_LANGUAGE } from '../../shared/i18n/instance';

export function requestLanguage(c: Context): Language {
  return pickLanguage(c.req.header('Accept-Language'), DEFAULT_LANGUAGE);
}

/** API-Texte in der Sprache der Anfrage. */
export function requestMessages(c: Context): ApiMessages {
  return API_MESSAGES[requestLanguage(c)];
}
