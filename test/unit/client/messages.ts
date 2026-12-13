// Vollständige Wörterbücher (UI + API) für Tests der DOM-freien Client-Logik.
import { de } from '../../../src/client/i18n/de';
import { en } from '../../../src/client/i18n/en';
import type { Messages } from '../../../src/client/i18n';
import { API_MESSAGES } from '../../../src/shared/i18n/api';

export const DE: Messages = { ...de, api: API_MESSAGES.de };
export const EN: Messages = { ...en, api: API_MESSAGES.en };
