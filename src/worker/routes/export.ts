// Komplettes JSON-Backup aller Orte und Teile.

import { createRoute } from '@hono/zod-openapi';
import { ExportSchema } from '../../shared/schemas';
import { createRouter, jsonContent } from '../lib/openapi';
import { nowIso } from '../services/common';
import { listItems } from '../services/items';
import { listLocations } from '../services/locations';

const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/export',
    tags: ['Backup'],
    summary: 'Komplettes JSON-Backup',
    responses: { 200: jsonContent(ExportSchema, 'Alle Orte und Teile') },
  }),
  async (c) => {
    const [locations, items] = await Promise.all([listLocations(c.env.DB), listItems(c.env.DB)]);
    const exportedAt = nowIso();
    const filename = `inventar-${exportedAt.slice(0, 10)}.json`;
    return c.json({ exported_at: exportedAt, locations, items }, 200, {
      'Content-Disposition': `attachment; filename="${filename}"`,
    });
  },
);

export default app;
