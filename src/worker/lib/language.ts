// Language of a request: `Accept-Language` (the client sends its active language); without the header (scripts,
// agents) the default language of the instance from app.config.ts.

import type { Context } from 'hono';
import { API_MESSAGES, type ApiMessages } from '../../shared/i18n/api';
import { pickLanguage, type Language } from '../../shared/i18n/core';
import { DEFAULT_LANGUAGE } from '../../shared/i18n/instance';

export function requestLanguage(c: Context): Language {
  return pickLanguage(c.req.header('Accept-Language'), DEFAULT_LANGUAGE);
}

/** API texts in the language of the request. */
export function requestMessages(c: Context): ApiMessages {
  return API_MESSAGES[requestLanguage(c)];
}
