// Reading the inventory for everybody allowed to (`requireInventoryRead` for /api/inventory/*, src/worker/index.ts):
// admins see every item, everybody else only the kinds an admin granted them (`inventory.part`,
// `inventory.filament`). Read-only: everything that changes the inventory stays under /api/admin/inventory/.

import { createRoute, z } from '@hono/zod-openapi';
import {
  CategoryListSchema,
  ItemListQuerySchema,
  ItemListSchema,
  ItemSchema,
} from '../../../shared/inventory/schemas';
import { readableItemTypes } from '../../../shared/permissions';
import { ErrorResponseSchema } from '../../../shared/schemas';
import { notFound } from '../../lib/errors';
import { IdParamSchema, createRouter, errorResponses, jsonContent } from '../../lib/openapi';
import { listCategories } from '../../services/inventory/categories';
import { findImageItemType, findItem, listItems } from '../../services/inventory/items';
import { servePhoto } from './images';

const tags = ['Inventory: Reading'];
const app = createRouter();
const notAllowed = {
  description: 'The account may read no kind of item (`forbidden`)',
  content: { 'application/json': { schema: ErrorResponseSchema } },
};
const binary = z.string().meta({ format: 'binary' });

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/inventory/items',
    tags,
    summary: 'List and search the items you may read',
    description:
      'As `GET /api/admin/inventory/items`, limited to the kinds of items your account may read (admins: all).',
    request: { query: ItemListQuerySchema },
    responses: {
      200: jsonContent(ItemListSchema, 'Filtered list'),
      400: errorResponses[400],
      403: notAllowed,
    },
  }),
  async (c) => {
    const query = c.req.valid('query');
    const items = await listItems(c.env.DB, {
      q: query.q,
      type: query.type,
      types: readableItemTypes(c.get('user')),
      category: query.category,
      locationId: query.location_id,
      lowOnly: query.low === '1' || query.low === 'true',
      limit: query.limit,
      offset: query.offset,
    });
    return c.json({ items }, 200);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/inventory/items/{id}',
    tags,
    summary: 'Get an item you may read',
    description: 'An item of a kind your account may not read is `not_found`.',
    request: { params: IdParamSchema },
    responses: { 200: jsonContent(ItemSchema, 'The item'), 403: notAllowed, 404: errorResponses[404] },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const item = await findItem(c.env.DB, id);
    if (!item || !readableItemTypes(c.get('user')).includes(item.item_type)) {
      throw notFound((m) => m.inventory.itemNotFound(id));
    }
    return c.json(item, 200);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/inventory/categories',
    tags,
    summary: 'Categories of the kinds you may read',
    description: 'Fields, units and chips of the categories, for showing the items.',
    responses: {
      200: jsonContent(CategoryListSchema, 'Alphabetical'),
      403: notAllowed,
    },
  }),
  async (c) => c.json({ categories: await listCategories(c.env.DB, readableItemTypes(c.get('user'))) }, 200),
);

// The key contains slashes (items/7/….webp), hence a Hono route with a regex parameter.
app.openAPIRegistry.registerPath({
  method: 'get',
  path: '/api/inventory/images/{key}',
  tags,
  summary: 'Serve the photo of an item you may read',
  description:
    '`key` is the `image_key` of the item. The photo of an item of another kind, or of no item, is `not_found`.',
  request: {
    params: z.object({
      key: z.string().meta({ example: 'items/7/0b8f6c1e-6d1a-4c55-9a7e-2f1d3b4c5a6e.webp' }),
    }),
  },
  responses: {
    200: {
      description: 'The image',
      content: { 'image/webp': { schema: binary }, 'image/jpeg': { schema: binary } },
    },
    403: notAllowed,
    404: errorResponses[404],
  },
});

app.get('/api/inventory/images/:key{.+}', async (c) => {
  const key = c.req.param('key');
  const type = await findImageItemType(c.env.DB, key);
  if (!type || !readableItemTypes(c.get('user')).includes(type)) {
    throw notFound((m) => m.inventory.imageNotFound);
  }
  return servePhoto(c.env.IMAGES, key);
});

export default app;
