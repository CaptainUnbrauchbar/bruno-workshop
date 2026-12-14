// API texts of all languages. Only the Worker imports this file (it needs all languages); the client loads
// en.ts or de.ts on its own through src/client/i18n/index.ts.

import type { Language } from '../core';
import { de } from './de';
import { en, type ApiMessages } from './en';

export type { ApiMessages };

export const API_MESSAGES: Record<Language, ApiMessages> = { en, de };

/** Text from the catalog; evaluated only later, with the language of the request or of the recipients. */
export type Msg = (m: ApiMessages) => string;

/** Keys of the own zod messages (schemas.ts writes them as `error`, the Worker translates them). */
export type ValidationKey = keyof ApiMessages['validation'];

/**
 * Keys of the inventory's own zod messages (section `inventory.validation`). In an issue they carry the prefix
 * INVENTORY_VALIDATION_PREFIX (src/shared/inventory/limits.ts), so that they cannot be mistaken for the queue's
 * keys of the same name (`name_too_long` exists in both).
 */
export type InventoryValidationKey = keyof ApiMessages['inventory']['validation'];
