// Alle API-Wörterbücher für den Worker (der Client lädt nur das der aktiven Sprache, siehe client/i18n).

import type { Language } from '../core';
import { de } from './de';
import { en, type ApiMessages } from './en';

export type { ApiMessages, ValidationKey } from './en';

export const API_MESSAGES: Record<Language, ApiMessages> = { en, de };

export function isValidationKey(value: string): value is keyof ApiMessages['validation'] {
  return Object.hasOwn(en.validation, value);
}
