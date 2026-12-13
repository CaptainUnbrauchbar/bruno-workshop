// Hilfen für @hono/zod-openapi: Router mit einheitlicher Validierungsfehler-Antwort und Response-Bausteine.

import { OpenAPIHono, z } from '@hono/zod-openapi';
import { isValidationKey, type ApiMessages } from '../../shared/i18n/api';
import { ErrorResponseSchema } from '../../shared/schemas';
import type { AppEnv } from '../env';
import { validationError, type ErrorDetail } from './errors';

/** Meldung eines zod-Problems: eigener Schlüssel aus schemas.ts übersetzt, sonst zods Text (Standardsprache). */
function issueMessage(message: string) {
  return (m: ApiMessages) => (isValidationKey(message) ? m.validation[message] : message);
}

/** Wandelt zod-Fehler in einen `validation_error` mit Meldung in der Anfragesprache und Feldliste um. */
export function zodToAppError(error: z.ZodError) {
  const details: ErrorDetail[] = error.issues.map((issue) => ({
    path: issue.path.map(String).join('.') || '(body)',
    message: issueMessage(issue.message),
  }));
  return validationError(
    (m) => m.invalidInput(details.map((d) => `${d.path}: ${d.message(m)}`).join('; ')),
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
} as const;

export const IdParamSchema = z.object({
  id: z.coerce.number().int().positive().meta({ example: 7 }),
});
