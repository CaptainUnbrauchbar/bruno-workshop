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

const tags = ['Inventar: Kategorien'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/categories',
    tags,
    summary: 'Alle Kategorien mit Feldern und Anzahl Teile',
    responses: {
      200: jsonContent(CategoryListSchema, 'Alle Kategorien, alphabetisch'),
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
    summary: 'Kategorie anlegen',
    description: 'Name ohne Beachtung der Groß-/Kleinschreibung eindeutig (sonst 409).',
    request: { body: jsonBody(CategoryCreateSchema) },
    responses: {
      201: jsonContent(CategorySchema, 'Angelegte Kategorie'),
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
    summary: 'Kategorie ändern oder umbenennen',
    description:
      'Umbenennen ändert die Kategorie aller betroffenen Teile. „Filament“ und „Sonstiges“ lassen sich nicht ' +
      'umbenennen (409).',
    request: { params: IdParamSchema, body: jsonBody(CategoryPatchSchema) },
    responses: {
      200: jsonContent(CategorySchema, 'Geänderte Kategorie'),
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
    summary: 'Kategorie löschen',
    description:
      'Ihre Teile kommen nach „Sonstiges“ (Filament nach „Filament“), die Werte bleiben als Attribute erhalten. ' +
      '„Filament“ und „Sonstiges“ lassen sich nicht löschen (409).',
    request: { params: IdParamSchema },
    responses: {
      204: { description: 'Gelöscht' },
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
