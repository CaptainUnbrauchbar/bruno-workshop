// Gespeicherte Backups in R2: auflisten, sofort sichern, herunterladen. Automatisch sichert der Cron-Trigger.

import { createRoute, z } from '@hono/zod-openapi';
import { BackupListSchema, BackupSchema, ExportSchema } from '../../shared/schemas';
import { createRouter, errorResponses, jsonContent } from '../lib/openapi';
import { BACKUP_KEEP, createBackup, getBackup, listBackups } from '../services/backups';

const tags = ['Backup'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/backups',
    tags,
    summary: 'Gespeicherte Backups',
    description: `Wöchentlich automatisch (sonntags 03:00 UTC), die neuesten ${BACKUP_KEEP} bleiben.`,
    responses: { 200: jsonContent(BackupListSchema, 'Backups, neueste zuerst') },
  }),
  async (c) => c.json({ backups: await listBackups(c.env.IMAGES) }, 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/backups',
    tags,
    summary: 'Jetzt sichern',
    description: `Legt sofort ein Backup an. Danach bleiben die neuesten ${BACKUP_KEEP}.`,
    responses: { 201: jsonContent(BackupSchema, 'Das neue Backup') },
  }),
  async (c) => c.json((await createBackup(c.env.DB, c.env.IMAGES)).backup, 201),
);

// Download als Datei: Hono-Route mit Rohdaten aus R2, in OpenAPI nur beschrieben.
app.openAPIRegistry.registerPath({
  method: 'get',
  path: '/api/backups/{name}',
  tags,
  summary: 'Backup herunterladen',
  request: {
    params: z.object({ name: z.string().meta({ example: 'inventar-2026-12-13T03-00-00Z.json' }) }),
  },
  responses: {
    200: jsonContent(ExportSchema, 'Inhalt wie `GET /api/export`, als Download'),
    404: errorResponses[404],
  },
});

app.get('/api/backups/:name', async (c) => {
  const name = c.req.param('name');
  const object = await getBackup(c.env.IMAGES, name);
  return c.body(object.body, 200, {
    'Content-Type': 'application/json',
    'Content-Disposition': `attachment; filename="${name}"`,
    'Content-Length': String(object.size),
    'Cache-Control': 'private, no-store',
  });
});

export default app;
