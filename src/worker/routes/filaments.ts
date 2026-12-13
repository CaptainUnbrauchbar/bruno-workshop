// Filament: Spulen aus der Inventar-App für die Auswahl im Auftragsformular, dazu ihre Fotos.

import { createRoute, z } from '@hono/zod-openapi';
import { FilamentOverviewSchema } from '../../shared/schemas';
import { notFound } from '../lib/errors';
import { requestMessages } from '../lib/language';
import { createRouter, errorResponses, jsonContent } from '../lib/openapi';
import { fetchSpoolImage, filamentOverview, inventoryConfig } from '../services/inventory';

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
      'Spulen mit Rest aus der Inventar-App (Material, Farbe, Rest in g, Preis je kg, Foto). Ohne eingerichtete ' +
      'oder erreichbare Inventar-App `connected: false`; die Materialbeschreibungen kennt die App selbst.',
    responses: { 200: jsonContent(FilamentOverviewSchema, 'Spulen') },
  }),
  async (c) => c.json(await filamentOverview(inventoryConfig(c.env), requestMessages(c)), 200),
);

// Foto: aus der Inventar-App durchgereicht, die es nur mit Token herausgibt. In OpenAPI nur beschrieben.
app.openAPIRegistry.registerPath({
  method: 'get',
  path: '/api/filaments/{id}/image/{name}',
  tags,
  summary: 'Foto einer Spule',
  description:
    'Die URL steht als `image_url` an der Spule; `name` wechselt mit jedem neuen Foto. Veraltete Namen, Spulen ' +
    'ohne Foto oder ohne eingerichtete Inventar-App → 404. `Cache-Control: private, max-age=31536000, immutable`.',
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
    502: errorResponses[502],
  },
});

app.get('/api/filaments/:id/image/:name', async (c) => {
  const id = Number(c.req.param('id'));
  const config = inventoryConfig(c.env);
  if (!config || !Number.isInteger(id) || id <= 0) throw notFound((m) => m.errors.photoNotFound);
  const image = await fetchSpoolImage(config, id, c.req.param('name'));
  return new Response(image.body, {
    headers: {
      'Content-Type': image.contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=31536000, immutable',
    },
  });
});

export default app;
