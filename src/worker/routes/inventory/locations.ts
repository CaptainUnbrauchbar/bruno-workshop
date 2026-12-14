// HTTP-Routen für Lagerorte. Nur für Admins (/api/admin/*).

import { createRoute, z } from '@hono/zod-openapi';
import {
  LocationCreateSchema,
  LocationDetailSchema,
  LocationListSchema,
  LocationPatchSchema,
  LocationSchema,
} from '../../../shared/inventory/schemas';
import {
  IdParamSchema,
  createRouter,
  errorResponses,
  forbiddenResponse,
  jsonBody,
  jsonContent,
} from '../../lib/openapi';
import {
  createLocation,
  deleteLocation,
  getLocationDetail,
  listLocations,
  updateLocation,
} from '../../services/inventory/locations';

const tags = ['Inventory: Locations'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/locations',
    tags,
    summary: 'All locations (flat, in tree order)',
    responses: {
      200: jsonContent(LocationListSchema, 'All locations with path, depth and counts'),
      403: forbiddenResponse,
    },
  }),
  async (c) => c.json({ locations: await listLocations(c.env.DB) }, 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/inventory/locations',
    tags,
    summary: 'Create a location',
    request: { body: jsonBody(LocationCreateSchema) },
    responses: {
      201: jsonContent(LocationSchema, 'Created location'),
      400: errorResponses[400],
      403: forbiddenResponse,
    },
  }),
  async (c) => c.json(await createLocation(c.env.DB, c.req.valid('json')), 201),
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/locations/{id}',
    tags,
    summary: 'A location with its sub-locations and items',
    request: {
      params: IdParamSchema,
      query: z.object({
        recursive: z
          .enum(['1', '0', 'true', 'false'])
          .optional()
          .meta({ description: '`1` = also the items of all sub-locations' }),
      }),
    },
    responses: {
      200: jsonContent(LocationDetailSchema, 'The location with its contents'),
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { recursive } = c.req.valid('query');
    const detail = await getLocationDetail(
      c.env.DB,
      c.req.valid('param').id,
      recursive === '1' || recursive === 'true',
    );
    return c.json(detail, 200);
  },
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/admin/inventory/locations/{id}',
    tags,
    summary: 'Rename or move a location',
    description: 'A location cannot be moved into itself or into one of its sub-locations (409).',
    request: { params: IdParamSchema, body: jsonBody(LocationPatchSchema) },
    responses: {
      200: jsonContent(LocationSchema, 'Changed location'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => c.json(await updateLocation(c.env.DB, c.req.valid('param').id, c.req.valid('json')), 200),
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/admin/inventory/locations/{id}',
    tags,
    summary: 'Delete a location',
    description: 'Only possible when the location holds neither sub-locations nor items (otherwise 409).',
    request: { params: IdParamSchema },
    responses: {
      204: { description: 'Deleted' },
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => {
    await deleteLocation(c.env.DB, c.req.valid('param').id);
    return c.body(null, 204);
  },
);

export default app;
