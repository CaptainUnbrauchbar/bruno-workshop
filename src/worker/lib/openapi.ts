// Hilfen für @hono/zod-openapi: Router mit einheitlicher Validierungsfehler-Antwort und Response-Bausteine.

import { OpenAPIHono, z } from '@hono/zod-openapi';
import type { ApiMessages, InventoryValidationKey, Msg } from '../../shared/i18n/api';
import { INVENTORY_VALIDATION_PREFIX } from '../../shared/inventory/limits';
import { ErrorResponseSchema } from '../../shared/schemas';
import type { AppEnv } from '../env';
import { validationError } from './errors';

/**
 * Own messages of the schemas are keys of the catalog: `validation` for the queue, `inventory.validation` (with
 * the prefix `inventory.`) for the inventory. zod's built-in messages stay as they are.
 */
function issueText(message: string): Msg {
  return (m: ApiMessages) => {
    if (message.startsWith(INVENTORY_VALIDATION_PREFIX)) {
      const key = message.slice(INVENTORY_VALIDATION_PREFIX.length);
      if (Object.hasOwn(m.inventory.validation, key)) {
        return m.inventory.validation[key as InventoryValidationKey];
      }
    }
    return Object.hasOwn(m.validation, message)
      ? m.validation[message as keyof ApiMessages['validation']]
      : message;
  };
}

/** Wandelt zod-Fehler in einen `validation_error` mit Meldung und Feldliste in der Sprache der Anfrage um. */
export function zodToAppError(error: z.ZodError) {
  const details = error.issues.map((issue) => ({
    path: issue.path.map(String).join('.') || '(body)',
    message: issueText(issue.message),
  }));
  return validationError(
    (m) => m.errors.invalidInput(details.map((d) => `${d.path}: ${d.message(m)}`).join('; ')),
    details,
  );
}

export function createRouter() {
  return new OpenAPIHono<AppEnv>({
    defaultHook: (result) => {
      if (!result.success) throw zodToAppError(result.error);
    },
  });
}

export function jsonContent<T extends z.ZodType>(schema: T, description: string) {
  return { description, content: { 'application/json': { schema } } };
}

export function jsonBody<T extends z.ZodType>(schema: T) {
  return { required: true, content: { 'application/json': { schema } } } as const;
}

const errorContent = { 'application/json': { schema: ErrorResponseSchema } };

export const errorResponses = {
  400: { description: 'Ungültige Eingabe (`validation_error`)', content: errorContent },
  404: { description: 'Nicht gefunden (`not_found`)', content: errorContent },
  409: { description: 'Konflikt (`conflict`)', content: errorContent },
  502: { description: 'Inventar-App nicht erreichbar (`inventory_unavailable`)', content: errorContent },
} as const;

/** Every route under /api/admin/* answers a signed-in non-admin like this (`requireAdmin`). */
export const forbiddenResponse = { description: 'Kein Admin (`forbidden`)', content: errorContent };

export const IdParamSchema = z.object({
  id: z.coerce.number().int().positive().meta({ example: 7 }),
});
