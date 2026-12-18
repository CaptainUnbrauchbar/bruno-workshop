// Helpers for @hono/zod-openapi: router with a uniform validation-error response, and response building blocks.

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

/**
 * Turns a zod error into a `validation_error` with a message and a field list in the language of the request.
 * `limit`: at most this many issues are listed, then one entry with how many more there are (a large file with a
 * bad field in every row must not come back as an answer of megabytes).
 */
export function zodToAppError(error: z.ZodError, { limit }: { limit?: number } = {}) {
  const issues = limit === undefined ? error.issues : error.issues.slice(0, limit);
  const details: { path: string; message: Msg }[] = issues.map((issue) => ({
    path: issue.path.map(String).join('.') || '(body)',
    message: issueText(issue.message),
  }));
  const more = error.issues.length - issues.length;
  if (more > 0) details.push({ path: '(body)', message: (m) => m.errors.moreIssues(more) });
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
  400: { description: 'Invalid input (`validation_error`)', content: errorContent },
  404: { description: 'Not found (`not_found`)', content: errorContent },
  409: { description: 'Conflict (`conflict`)', content: errorContent },
} as const;

/** Every route under /api/admin/* answers a signed-in non-admin like this (`requireAdmin`). */
export const forbiddenResponse = { description: 'Not an admin (`forbidden`)', content: errorContent };

export const IdParamSchema = z.object({
  id: z.coerce.number().int().positive().meta({ example: 7 }),
});
