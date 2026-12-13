// Hilfen für @hono/zod-openapi: Router mit einheitlicher Validierungsfehler-Antwort und Response-Bausteine.

import { OpenAPIHono, z } from '@hono/zod-openapi';
import type { ApiMessages, Msg } from '../../shared/i18n/api';
import { ErrorResponseSchema } from '../../shared/schemas';
import type { AppEnv } from '../env';
import { validationError } from './errors';

/** Eigene Meldungen der Schemas sind Schlüssel des Wörterbuchs; die eingebauten von zod bleiben, wie sie sind. */
function issueText(message: string): Msg {
  return (m: ApiMessages) =>
    Object.hasOwn(m.validation, message) ? m.validation[message as keyof ApiMessages['validation']] : message;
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

export const IdParamSchema = z.object({
  id: z.coerce.number().int().positive().meta({ example: 7 }),
});
