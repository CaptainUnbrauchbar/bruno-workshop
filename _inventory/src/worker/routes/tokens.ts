// API-Tokens für Skripte und KI-Agenten. Verwalten nur angemeldet in der App (`requireSession` in index.ts).

import { createRoute } from '@hono/zod-openapi';
import {
  ApiTokenCreateSchema,
  ApiTokenCreatedSchema,
  ApiTokenListSchema,
  ErrorResponseSchema,
} from '../../shared/schemas';
import { IdParamSchema, createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import { createApiToken, deleteApiToken, listApiTokens } from '../services/apiTokens';

const tags = ['API-Tokens'];
const app = createRouter();
const sessionOnly = {
  description: 'Mit API-Token aufgerufen (`forbidden`). Tokens verwaltet man in der App.',
  content: { 'application/json': { schema: ErrorResponseSchema } },
};

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/tokens',
    tags,
    summary: 'API-Tokens auflisten',
    responses: {
      200: jsonContent(ApiTokenListSchema, 'Neueste zuerst (ohne die Tokens selbst)'),
      403: sessionOnly,
    },
  }),
  async (c) => c.json({ tokens: await listApiTokens(c.env.DB) }, 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/tokens',
    tags,
    summary: 'API-Token anlegen',
    description:
      'Das Token (`Authorization: Bearer inv_…`) darf alles außer Tokens verwalten und das Passwort ändern. ' +
      'Es ist nur in dieser Antwort sichtbar. Höchstens 10 Tokens.',
    request: { body: jsonBody(ApiTokenCreateSchema) },
    responses: {
      201: jsonContent(ApiTokenCreatedSchema, 'Neues Token'),
      400: errorResponses[400],
      403: sessionOnly,
    },
  }),
  async (c) => c.json(await createApiToken(c.env.DB, c.req.valid('json').name), 201),
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/tokens/{id}',
    tags,
    summary: 'API-Token widerrufen',
    request: { params: IdParamSchema },
    responses: { 204: { description: 'Widerrufen' }, 403: sessionOnly, 404: errorResponses[404] },
  }),
  async (c) => {
    await deleteApiToken(c.env.DB, c.req.valid('param').id);
    return c.body(null, 204);
  },
);

export default app;
