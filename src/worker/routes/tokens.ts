// API tokens: personal ones for scripts and AI agents, and (admins) the token of the printer bridge. Managed only
// when signed in to the app (requireSession).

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
      'The token is visible only in this response (`Authorization: Bearer pq_…`). `kind: personal` (the default) ' +
      'acts with your rights. `kind: bridge` (admins only, otherwise `forbidden`) is the token of the printer ' +
      'bridge: it reaches /api/bridge/* and the inventory calls the bridge makes for its spools, nothing else.',
    request: { body: jsonBody(ApiTokenCreateSchema) },
    responses: {
      201: jsonContent(ApiTokenCreatedSchema, 'New token'),
      400: errorResponses[400],
      403: sessionOnly,
    },
  }),
  async (c) => {
    const { name, kind } = c.req.valid('json');
    return c.json(await createApiToken(c.env.DB, c.get('user'), name, kind), 201);
  },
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
