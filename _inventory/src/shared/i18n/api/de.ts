// Meldungen der API auf Deutsch. Form und Schlüssel kommen aus en.ts (fehlt etwas, meldet es der Typcheck).

import { MAX_CATEGORY_FIELDS, MAX_SUMMARY_KEYS } from '../../categories';
import { IMAGE_MAX_BYTES } from '../../images';
import {
  CATEGORY_NAME_MAX_LENGTH,
  MAX_API_TOKENS,
  MAX_ATTRIBUTES,
  NAME_MAX_LENGTH,
  TOKEN_NAME_MAX_LENGTH,
} from '../../limits';
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from '../../password';
import type { ApiMessages } from './en';

const minutes = (seconds: number) => {
  const m = Math.ceil(seconds / 60);
  return m === 1 ? '1 Minute' : `${m} Minuten`;
};

export const de: ApiMessages = {
  unknownPath: (method, path) => `Unbekannter API-Pfad: ${method} ${path}`,
  invalidJson: 'Der Request-Body ist kein gültiges JSON.',
  unsupportedContentType: 'Nicht unterstützter Content-Type. Erwartet wird application/json.',
  csrf: 'Anfrage von fremder Herkunft abgelehnt (CSRF-Schutz).',
  requestFailed: 'Fehler bei der Anfrage.',
  internal: 'Interner Fehler. Details stehen im Worker-Log.',
  invalidInput: (summary) => `Ungültige Eingabe – ${summary}`,

  secretsMissing: (names) =>
    `${names.join(' und ')} ${names.length === 1 ? 'ist' : 'sind'} nicht gesetzt. Die API ist gesperrt, bis das ` +
    'eingerichtet ist (siehe docs/DEPLOY.md).',
  secretTooShort: (min) =>
    `SESSION_SECRET ist zu kurz (mindestens ${min} Zeichen). Die API ist gesperrt, bis das eingerichtet ist ` +
    '(siehe docs/DEPLOY.md).',
  authNotConfigured: 'Die Anmeldung ist nicht eingerichtet.',
  signInRequired: 'Bitte anmelden.',
  tokenInvalid: 'API-Token ist ungültig oder widerrufen.',
  sessionOnly: 'Das geht nur angemeldet in der App, nicht mit einem API-Token.',
  wrongPassword: 'Falsches Passwort.',
  wrongCurrentPassword: 'Das aktuelle Passwort ist falsch.',
  attemptsLeft: (n) => (n === 1 ? 'Noch 1 Versuch.' : `Noch ${n} Versuche.`),
  tooManyAttempts: (retryAfterSeconds) =>
    `Zu viele Fehlversuche. Versuche es in ${minutes(retryAfterSeconds)} wieder.`,
  authDisabledNoPassword: 'Die Anmeldung ist abgeschaltet (AUTH_DISABLED), es gibt kein Passwort zu ändern.',
  samePassword: 'Das neue Passwort ist dasselbe wie das aktuelle.',

  imageTypeExpected: 'Erwartet wird ein Bild als image/webp oder image/jpeg.',
  imageTooLarge: `Das Bild ist größer als ${Math.round(IMAGE_MAX_BYTES / 1024)} KB.`,
  imageBodyEmpty: 'Der Body ist leer – erwartet wird das Bild.',
  imageInvalid: (type) => `Die Datei ist kein gültiges ${type}-Bild.`,
  imageNotFound: 'Bild wurde nicht gefunden.',

  tooManyTokens: `Höchstens ${MAX_API_TOKENS} Tokens. Lösch erst ein altes.`,
  tokenNotFound: (id) => `Token #${id} wurde nicht gefunden.`,
  backupNotFound: (name) => `Backup „${name}“ wurde nicht gefunden.`,

  categoryNotFound: (id) => `Kategorie #${id} wurde nicht gefunden.`,
  categoryExists: (name) => `Die Kategorie „${name}“ gibt es schon.`,
  categoryBuiltinRename: (name) => `„${name}“ ist eine Standardkategorie und kann nicht umbenannt werden.`,
  categoryBuiltinDelete: (name) => `„${name}“ ist eine Standardkategorie und kann nicht gelöscht werden.`,
  categoryIssue: (issue) => {
    switch (issue.code) {
      case 'duplicate_field':
        return `Das Feld „${issue.key}“ gibt es schon`;
      case 'builtin_weight_field':
        return `„${issue.key}“ ist bei Filament fest eingebaut`;
      case 'default_not_number':
        return 'Vorbelegung muss eine Zahl sein';
      case 'default_not_color':
        return 'Vorbelegung als Farbwert wie #1A1A1A';
      case 'default_not_text':
        return 'Vorbelegung muss Text sein';
      case 'summary_not_field':
        return `„${issue.key}“ ist kein Feld dieser Kategorie`;
      case 'summary_duplicate':
        return `„${issue.key}“ steht doppelt in der Liste`;
    }
  },

  itemNotFound: (id) => `Teil #${id} wurde nicht gefunden.`,
  locationMissing: (id) => `Lagerort #${id} existiert nicht.`,
  unknownLocation: 'Unbekannter Lagerort',
  nameMissingFilament: 'Name fehlt: `name` oder `material`/`farbe_name` angeben',
  estimatedStock: (name) =>
    `„${name}“ hat einen geschätzten Bestand (Wenig/Mittel/Viel) statt einer Anzahl. Füllstand per PATCH ` +
    '{ "stock_level": "low" | "medium" | "high" } setzen oder mit { "stock_level": null, "quantity": … } aufs ' +
    'Zählen umstellen.',
  weighOnlyFilament: 'Nur Filamente können gewogen werden. Für Bauteile die Menge anpassen.',
  tareMissing:
    'Für dieses Filament ist kein Leergewicht der Spule (leergewicht_g) hinterlegt. Bitte zuerst eintragen.',
  tareMissingShort: 'Leergewicht fehlt',

  locationNotFound: (id) => `Lagerort #${id} wurde nicht gefunden.`,
  parentMissing: (id) => `Übergeordneter Ort #${id} existiert nicht.`,
  locationCycle: 'Ein Ort kann nicht in sich selbst oder in einen seiner Unterorte verschoben werden.',
  locationNotEmpty: (name, children, items) => {
    const parts: string[] = [];
    if (children > 0) parts.push(children === 1 ? '1 Unterort' : `${children} Unterorte`);
    if (items > 0) parts.push(items === 1 ? '1 Teil' : `${items} Teile`);
    return `„${name}“ enthält noch ${parts.join(' und ')}. Verschiebe oder lösche sie zuerst.`;
  },
  locationNotEmptyShort: (name) => `„${name}“ ist nicht leer und kann nicht gelöscht werden.`,

  validation: {
    attribute_value: 'Attributwerte müssen Text, Zahl oder true/false sein',
    attribute_key: 'Ungültiger Attribut-Schlüssel: nur a–z, 0–9 und _, Beginn mit Buchstabe',
    too_many_attributes: `Höchstens ${MAX_ATTRIBUTES} Attribute pro Teil`,
    name_empty: 'Name darf nicht leer sein',
    name_too_long: `Name ist zu lang (max. ${NAME_MAX_LENGTH} Zeichen)`,
    not_negative: 'Darf nicht negativ sein',
    price_too_high: 'Preis ist zu hoch',
    category_empty: 'Kategorie darf nicht leer sein',
    weight_not_negative: 'Gewicht darf nicht negativ sein',
    field_key_pattern: 'Schlüssel: nur a–z, 0–9 und _, Beginn mit Buchstabe',
    label_empty: 'Bezeichnung darf nicht leer sein',
    category_name_too_long: `Name ist zu lang (max. ${CATEGORY_NAME_MAX_LENGTH} Zeichen)`,
    too_many_fields: `Höchstens ${MAX_CATEGORY_FIELDS} Felder pro Kategorie`,
    too_many_summary: `Höchstens ${MAX_SUMMARY_KEYS} Felder auf der Karte`,
    password_required: 'Bitte Passwort oder PIN eingeben',
    current_password_required: 'Bitte das aktuelle Passwort eingeben',
    new_password_too_short: `Das neue Passwort braucht mindestens ${PASSWORD_MIN_LENGTH} Zeichen`,
    new_password_too_long: `Das neue Passwort ist zu lang (max. ${PASSWORD_MAX_LENGTH} Zeichen)`,
    token_name_required: 'Bitte einen Namen eingeben',
    token_name_too_long: `Name ist zu lang (max. ${TOKEN_NAME_MAX_LENGTH} Zeichen)`,
  },
};
