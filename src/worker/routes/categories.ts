// Kategorie-Vorlagen plus tatsächlich verwendete Kategorien.

import { createRoute } from '@hono/zod-openapi';
import { CATEGORY_TEMPLATES } from '../../shared/categories';
import { CategoriesResponseSchema } from '../../shared/schemas';
import { createRouter, jsonContent } from '../lib/openapi';
import { listUsedCategories } from '../services/items';

const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/categories',
    tags: ['Kategorien'],
    summary: 'Kategorie-Vorlagen und verwendete Kategorien',
    responses: { 200: jsonContent(CategoriesResponseSchema, 'Vorlagen und Kategorien mit Anzahl') },
  }),
  async (c) =>
    c.json({ templates: [...CATEGORY_TEMPLATES], categories: await listUsedCategories(c.env.DB) }, 200),
);

export default app;
