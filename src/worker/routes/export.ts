// Komplettes JSON-Backup aller Orte, Kategorien und Teile als Download.

import { createRoute } from '@hono/zod-openapi';
import { ExportSchema } from '../../shared/schemas';
import { createRouter, jsonContent } from '../lib/openapi';
import { buildExport } from '../services/backups';

const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/export',
    tags: ['Backup'],
    summary: 'Komplettes JSON-Backup',
    responses: { 200: jsonContent(ExportSchema, 'Alle Orte, Kategorien und Teile') },
  }),
  async (c) => {
    const data = await buildExport(c.env.DB);
    const filename = `inventar-${data.exported_at.slice(0, 10)}.json`;
    return c.json(data, 200, { 'Content-Disposition': `attachment; filename="${filename}"` });
  },
);

export default app;
