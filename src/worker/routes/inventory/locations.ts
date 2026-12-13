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

const tags = ['Inventar: Lagerorte'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/locations',
    tags,
    summary: 'Alle Lagerorte (flach, in Baumreihenfolge)',
    responses: {
      200: jsonContent(LocationListSchema, 'Alle Orte mit Pfad, Tiefe und Anzahl'),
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
    summary: 'Lagerort anlegen',
    request: { body: jsonBody(LocationCreateSchema) },
    responses: {
      201: jsonContent(LocationSchema, 'Angelegter Ort'),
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
    summary: 'Lagerort mit Unterorten und Teilen',
    request: {
      params: IdParamSchema,
      query: z.object({
        recursive: z
          .enum(['1', '0', 'true', 'false'])
          .optional()
          .meta({ description: '`1` = auch Teile aus allen Unterorten' }),
      }),
    },
    responses: {
      200: jsonContent(LocationDetailSchema, 'Ort mit Inhalt'),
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
    summary: 'Lagerort umbenennen oder verschieben',
    description: 'Ein Ort kann nicht in sich selbst oder einen seiner Unterorte verschoben werden (409).',
    request: { params: IdParamSchema, body: jsonBody(LocationPatchSchema) },
    responses: {
      200: jsonContent(LocationSchema, 'Geänderter Ort'),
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
    summary: 'Lagerort löschen',
    description: 'Nur möglich, wenn der Ort weder Unterorte noch Teile enthält (sonst 409).',
    request: { params: IdParamSchema },
    responses: {
      204: { description: 'Gelöscht' },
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
