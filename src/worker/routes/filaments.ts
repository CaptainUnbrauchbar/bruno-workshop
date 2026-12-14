// Filament: the spools of the inventory for the choice in the request form, and their photos. The narrow part of
// the inventory that everyone signed in may see (services/inventory/spools.ts).

import { createRoute, z } from '@hono/zod-openapi';
import { FilamentOverviewSchema } from '../../shared/schemas';
import { notFound } from '../lib/errors';
import { requestMessages } from '../lib/language';
import { createRouter, errorResponses, jsonContent } from '../lib/openapi';
import { filamentOverview, spoolImage } from '../services/inventory/spools';

const tags = ['Filament'];
const app = createRouter();
const binary = z.string().meta({ format: 'binary' });

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/filaments',
    tags,
    summary: 'Filamentspulen',
    description:
      'Spulen mit Rest aus dem Inventar (Material, Farbe, Rest in g, Preis je kg, Foto). Ohne Filament im ' +
      'Inventar `connected: false`; dann bietet das Formular die Grundauswahl an. Die Materialbeschreibungen ' +
      'kennt die App selbst.',
    responses: { 200: jsonContent(FilamentOverviewSchema, 'Spulen') },
  }),
  async (c) => c.json(await filamentOverview(c.env.DB, requestMessages(c)), 200),
);

// Photo of a spool from the bucket IMAGES: friends cannot call the inventory's own image route. Only described in
// OpenAPI (a binary answer).
app.openAPIRegistry.registerPath({
  method: 'get',
  path: '/api/filaments/{id}/image/{name}',
  tags,
  summary: 'Foto einer Spule',
  description:
    'Die URL steht als `image_url` an der Spule; `name` wechselt mit jedem neuen Foto. Veraltete Namen, Spulen ' +
    'ohne Foto → 404. `Cache-Control: private, max-age=31536000, immutable`.',
  request: {
    params: z.object({
      id: z.coerce.number().int().positive().meta({ example: 7 }),
      name: z.string().meta({ example: '0b8f6c1e-6d1a-4c55-9a7e-2f1d3b4c5a6e.webp' }),
    }),
  },
  responses: {
    200: {
      description: 'Das Foto',
      content: { 'image/webp': { schema: binary }, 'image/jpeg': { schema: binary } },
    },
    404: errorResponses[404],
  },
});

app.get('/api/filaments/:id/image/:name', async (c) => {
  const id = Number(c.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) throw notFound((m) => m.errors.photoNotFound);
  const image = await spoolImage(c.env.DB, c.env.IMAGES, id, c.req.param('name'));
  return new Response(image.body, {
    headers: {
      'Content-Type': image.contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  });
});

export default app;
