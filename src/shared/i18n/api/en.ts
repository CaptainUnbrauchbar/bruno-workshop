// Meldungen der API (Englisch, Quelle für alle Sprachen). Der Worker wählt die Sprache je Anfrage (Accept-Language,
// sonst Standard der Instanz); der Client nutzt die Kategorie-Prüfungen mit. Ohne zod (siehe limits.ts).

import type { CategoryIssue } from '../../categories';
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

const minutes = (seconds: number) => {
  const m = Math.ceil(seconds / 60);
  return m === 1 ? '1 minute' : `${m} minutes`;
};

export const en = {
  // Rahmen
  unknownPath: (method: string, path: string) => `Unknown API path: ${method} ${path}`,
  invalidJson: 'The request body is not valid JSON.',
  unsupportedContentType: 'Unsupported Content-Type. Expected application/json.',
  csrf: 'Request from a foreign origin rejected (CSRF protection).',
  requestFailed: 'The request failed.',
  internal: 'Internal error. Details are in the worker log.',
  invalidInput: (summary: string) => `Invalid input – ${summary}`,

  // Anmeldung
  secretsMissing: (names: string[]) =>
    `${names.join(' and ')} ${names.length === 1 ? 'is' : 'are'} not set. The API stays locked until this is ` +
    'set up (see docs/DEPLOY.md).',
  secretTooShort: (min: number) =>
    `SESSION_SECRET is too short (at least ${min} characters). The API stays locked until this is set up ` +
    '(see docs/DEPLOY.md).',
  authNotConfigured: 'Sign-in is not set up.',
  signInRequired: 'Please sign in.',
  tokenInvalid: 'The API token is invalid or has been revoked.',
  sessionOnly: 'This only works signed in to the app, not with an API token.',
  wrongPassword: 'Wrong password.',
  wrongCurrentPassword: 'The current password is wrong.',
  attemptsLeft: (n: number) => (n === 1 ? '1 attempt left.' : `${n} attempts left.`),
  tooManyAttempts: (retryAfterSeconds: number) =>
    `Too many failed attempts. Try again in ${minutes(retryAfterSeconds)}.`,
  authDisabledNoPassword: 'Sign-in is turned off (AUTH_DISABLED), there is no password to change.',
  samePassword: 'The new password is the same as the current one.',

  // Bilder
  imageTypeExpected: 'Expected an image as image/webp or image/jpeg.',
  imageTooLarge: `The image is larger than ${Math.round(IMAGE_MAX_BYTES / 1024)} KB.`,
  imageBodyEmpty: 'The body is empty – expected the image.',
  imageInvalid: (type: string) => `The file is not a valid ${type} image.`,
  imageNotFound: 'Image not found.',

  // Tokens und Backups
  tooManyTokens: `At most ${MAX_API_TOKENS} tokens. Delete an old one first.`,
  tokenNotFound: (id: number) => `Token #${id} not found.`,
  backupNotFound: (name: string) => `Backup “${name}” not found.`,

  // Kategorien
  categoryNotFound: (id: number) => `Category #${id} not found.`,
  categoryExists: (name: string) => `The category “${name}” already exists.`,
  categoryBuiltinRename: (name: string) => `“${name}” is a built-in category and cannot be renamed.`,
  categoryBuiltinDelete: (name: string) => `“${name}” is a built-in category and cannot be deleted.`,
  categoryIssue: (issue: CategoryIssue): string => {
    switch (issue.code) {
      case 'duplicate_field':
        return `The field “${issue.key}” already exists`;
      case 'builtin_weight_field':
        return `“${issue.key}” is built into filament categories`;
      case 'default_not_number':
        return 'The default must be a number';
      case 'default_not_color':
        return 'The default must be a colour like #1A1A1A';
      case 'default_not_text':
        return 'The default must be text';
      case 'summary_not_field':
        return `“${issue.key}” is not a field of this category`;
      case 'summary_duplicate':
        return `“${issue.key}” is listed twice`;
    }
  },

  // Teile
  itemNotFound: (id: number) => `Item #${id} not found.`,
  locationMissing: (id: number) => `Location #${id} does not exist.`,
  unknownLocation: 'Unknown location',
  nameMissingFilament: 'Name missing: give `name` or `material`/`farbe_name`',
  estimatedStock: (name: string) =>
    `“${name}” has an estimated stock (low/medium/high) instead of a count. Set the level via PATCH ` +
    '{ "stock_level": "low" | "medium" | "high" } or switch back to counting with ' +
    '{ "stock_level": null, "quantity": … }.',
  weighOnlyFilament: 'Only filaments can be weighed. For parts, adjust the quantity.',
  tareMissing: 'No empty spool weight (leergewicht_g) is stored for this filament. Please add it first.',
  tareMissingShort: 'Empty spool weight missing',

  // Lagerorte
  locationNotFound: (id: number) => `Location #${id} not found.`,
  parentMissing: (id: number) => `Parent location #${id} does not exist.`,
  locationCycle: 'A location cannot be moved into itself or one of its sub-locations.',
  locationNotEmpty: (name: string, children: number, items: number) => {
    const parts: string[] = [];
    if (children > 0) parts.push(children === 1 ? '1 sub-location' : `${children} sub-locations`);
    if (items > 0) parts.push(items === 1 ? '1 item' : `${items} items`);
    return `“${name}” still contains ${parts.join(' and ')}. Move or delete them first.`;
  },
  locationNotEmptyShort: (name: string) => `“${name}” is not empty and cannot be deleted.`,

  /** Eigene zod-Meldungen: In schemas.ts stehen nur diese Schlüssel, übersetzt wird je Anfrage. */
  validation: {
    attribute_value: 'Attribute values must be text, a number or true/false',
    attribute_key: 'Invalid attribute key: only a–z, 0–9 and _, starting with a letter',
    too_many_attributes: `At most ${MAX_ATTRIBUTES} attributes per item`,
    name_empty: 'Name must not be empty',
    name_too_long: `Name is too long (max. ${NAME_MAX_LENGTH} characters)`,
    not_negative: 'Must not be negative',
    price_too_high: 'Price is too high',
    category_empty: 'Category must not be empty',
    weight_not_negative: 'Weight must not be negative',
    field_key_pattern: 'Key: only a–z, 0–9 and _, starting with a letter',
    label_empty: 'Label must not be empty',
    category_name_too_long: `Name is too long (max. ${CATEGORY_NAME_MAX_LENGTH} characters)`,
    too_many_fields: `At most ${MAX_CATEGORY_FIELDS} fields per category`,
    too_many_summary: `At most ${MAX_SUMMARY_KEYS} fields on the card`,
    password_required: 'Please enter the password',
    current_password_required: 'Please enter the current password',
    new_password_too_short: `The new password needs at least ${PASSWORD_MIN_LENGTH} characters`,
    new_password_too_long: `The new password is too long (max. ${PASSWORD_MAX_LENGTH} characters)`,
    token_name_required: 'Please enter a name',
    token_name_too_long: `Name is too long (max. ${TOKEN_NAME_MAX_LENGTH} characters)`,
  },
};

export type ApiMessages = typeof en;
export type ValidationKey = keyof ApiMessages['validation'];
