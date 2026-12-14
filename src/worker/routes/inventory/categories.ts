// HTTP-Routen für Kategorien (Felder im Formular, Standard-Einheit, Chips auf der Card). Nur für Admins
// (/api/admin/*).

import { createRoute } from '@hono/zod-openapi';
import {
  CategoryCreateSchema,
  CategoryListSchema,
  CategoryPatchSchema,
  CategorySchema,
} from '../../../shared/inventory/schemas';
import { requestLanguage } from '../../lib/language';
import {
  IdParamSchema,
  createRouter,
  errorResponses,
  forbiddenResponse,
  jsonBody,
  jsonContent,
} from '../../lib/openapi';
import {
  createCategory,
  deleteCategory,
  listCategories,
  updateCategory,
} from '../../services/inventory/categories';

const tags = ['Inventory: Categories'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/categories',
    tags,
    summary: 'All categories with their fields and item counts',
    responses: {
      200: jsonContent(CategoryListSchema, 'All categories, alphabetical'),
      403: forbiddenResponse,
    },
  }),
  async (c) => c.json({ categories: await listCategories(c.env.DB) }, 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/inventory/categories',
    tags,
    summary: 'Create a category',
    description: 'The name is unique regardless of case (otherwise 409).',
    request: { body: jsonBody(CategoryCreateSchema) },
    responses: {
      201: jsonContent(CategorySchema, 'Created category'),
      400: errorResponses[400],
      403: forbiddenResponse,
      409: errorResponses[409],
    },
  }),
  async (c) => c.json(await createCategory(c.env.DB, c.req.valid('json'), requestLanguage(c)), 201),
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/admin/inventory/categories/{id}',
    tags,
    summary: 'Change or rename a category',
    description:
      'Renaming changes the category of all items concerned. The built-in “Filament” and “Sonstiges” cannot be ' +
      'renamed (409).',
    request: { params: IdParamSchema, body: jsonBody(CategoryPatchSchema) },
    responses: {
      200: jsonContent(CategorySchema, 'Changed category'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => c.json(await updateCategory(c.env.DB, c.req.valid('param').id, c.req.valid('json')), 200),
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/admin/inventory/categories/{id}',
    tags,
    summary: 'Delete a category',
    description:
      'Its items move to “Sonstiges” (filament to “Filament”); their values stay as attributes. The built-in ' +
      '“Filament” and “Sonstiges” cannot be deleted (409).',
    request: { params: IdParamSchema },
    responses: {
      204: { description: 'Deleted' },
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => {
    await deleteCategory(c.env.DB, c.req.valid('param').id);
    return c.body(null, 204);
  },
);

export default app;
