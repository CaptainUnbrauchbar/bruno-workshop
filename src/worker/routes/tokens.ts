// Persönliche API-Tokens für Skripte und KI-Agenten. Verwalten nur angemeldet in der App (requireSession).

import { createRoute } from '@hono/zod-openapi';
import {
  ApiTokenCreateSchema,
  ApiTokenCreatedSchema,
  ApiTokenListSchema,
  ErrorResponseSchema,
} from '../../shared/schemas';
import { IdParamSchema, createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import { createApiToken, deleteApiToken, listApiTokens } from '../services/apiTokens';

const tags = ['API tokens'];
const app = createRouter();
const sessionOnly = {
  description: 'Called with an API token (`forbidden`) – tokens are managed in the app',
  content: { 'application/json': { schema: ErrorResponseSchema } },
};

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/tokens',
    tags,
    summary: 'Own API tokens',
    responses: {
      200: jsonContent(ApiTokenListSchema, 'Newest first (without the tokens themselves)'),
      403: sessionOnly,
    },
  }),
  async (c) => c.json({ tokens: await listApiTokens(c.env.DB, c.get('user').id) }, 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/tokens',
    tags,
    summary: 'Create an API token',
    description:
      'The token acts with your rights (`Authorization: Bearer pq_…`) and is visible only in this response.',
    request: { body: jsonBody(ApiTokenCreateSchema) },
    responses: {
      201: jsonContent(ApiTokenCreatedSchema, 'New token'),
      400: errorResponses[400],
      403: sessionOnly,
    },
  }),
  async (c) => c.json(await createApiToken(c.env.DB, c.get('user'), c.req.valid('json').name), 201),
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/tokens/{id}',
    tags,
    summary: 'Revoke an API token',
    request: { params: IdParamSchema },
    responses: { 204: { description: 'Revoked' }, 403: sessionOnly, 404: errorResponses[404] },
  }),
  async (c) => {
    await deleteApiToken(c.env.DB, c.get('user'), c.req.valid('param').id);
    return c.body(null, 204);
  },
);

export default app;
