// API-Texte aller Sprachen. Nur der Worker importiert diese Datei (er braucht alle Sprachen); der Client lädt
// en.ts bzw. de.ts einzeln über src/client/i18n/index.ts.

import type { Language } from '../core';
import { de } from './de';
import { en, type ApiMessages } from './en';

export type { ApiMessages };

export const API_MESSAGES: Record<Language, ApiMessages> = { en, de };

/** Text aus dem Wörterbuch; wird erst mit der Sprache der Anfrage bzw. der Empfänger ausgewertet. */
export type Msg = (m: ApiMessages) => string;

/** Schlüssel der eigenen zod-Meldungen (schemas.ts schreibt sie als `error`, der Worker übersetzt sie). */
export type ValidationKey = keyof ApiMessages['validation'];
