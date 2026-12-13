// Admin: alle Aufträge (Status, Nachricht, Verbrauch, Reihenfolge), Nutzerverwaltung, Speicher und Backups.
// `requireAdmin` greift für /api/admin/* (src/worker/index.ts).

import { createRoute, z } from '@hono/zod-openapi';
import { ADMIN_PIN_MIN } from '../../shared/jobs';
import {
  AdminJobPatchSchema,
  AdminJobQuerySchema,
  BackupListSchema,
  BackupSchema,
  ErrorResponseSchema,
  ExportSchema,
  JobListSchema,
  JobSchema,
  MoveSchema,
  PurgeResultSchema,
  StorageSchema,
  UserCreateSchema,
  UserListSchema,
  UserPatchSchema,
  UserSchema,
} from '../../shared/schemas';
import { inBackground, pushContext } from '../lib/background';
import { IdParamSchema, createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import { deleteObjects } from '../services/files';
import { resolveFilamentUsage } from '../services/inventory/spools';
import { spoolSource } from '../services/inventory/switchover';
import {
  adminUpdateJob,
  assertFilamentUsable,
  getJob,
  listJobs,
  moveJob,
  queueSummary,
} from '../services/jobs';
import {
  buildExport,
  createBackup,
  getBackup,
  listBackups,
  purgeExpiredFiles,
  purgeJobFiles,
  storageSummary,
} from '../services/maintenance';
import { notifyComment, notifyStatus } from '../services/push';
import { createUser, deleteUser, listUsers, updateUser } from '../services/users';

const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };
const forbiddenResponse = { description: 'Kein Admin (`forbidden`)', content: errorContent };

// --- Aufträge --------------------------------------------------------------------------------------------

const jobTags = ['Admin: Aufträge'];

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/jobs',
    tags: jobTags,
    summary: 'Alle Aufträge',
    description: 'Aufträge aller Personen, neueste zuerst, optional gefiltert.',
    request: { query: AdminJobQuerySchema },
    responses: { 200: jsonContent(JobListSchema, 'Aufträge und Warteschlangen'), 403: forbiddenResponse },
  }),
  async (c) => {
    const query = c.req.valid('query');
    const [jobs, queues] = await Promise.all([
      listJobs(c.env.DB, c.get('user').id, {
        status: query.status,
        printer: query.printer,
        userId: query.user_id,
      }),
      queueSummary(c.env.DB),
    ]);
    return c.json({ jobs, queues }, 200);
  },
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/admin/jobs/{id}',
    tags: jobTags,
    summary: 'Status, Nachricht oder Verbrauch setzen',
    description:
      'Zeitstempel setzt der Server. Zurück auf `queued`: aus dem Druck an die Spitze der Warteschlange, sonst ans ' +
      'Ende. Statuswechsel und Nachricht landen im Verlauf; der Besitzer bekommt eine Push-Benachrichtigung. ' +
      '`filament.deduct` zieht den Verbrauch im Inventar von der Spule ab (einmal je Auftrag).',
    request: { params: IdParamSchema, body: jsonBody(AdminJobPatchSchema) },
    responses: {
      200: jsonContent(JobSchema, 'Geänderter Auftrag'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
      502: errorResponses[502],
    },
  }),
  async (c) => {
    const actor = c.get('user');
    const { id } = c.req.valid('param');
    const patch = c.req.valid('json');
    let filament;
    if (patch.filament) {
      // Vor dem Abziehen prüfen, damit nichts doppelt vom Inventar abgeht.
      const job = await getJob(c.env.DB, actor.id, id);
      assertFilamentUsable(job, patch.filament);
      filament = await resolveFilamentUsage(await spoolSource(c.env), job.material, patch.filament);
    }
    const { job, statusChanged } = await adminUpdateJob(c.env.DB, actor, id, {
      status: patch.status,
      comment: patch.comment,
      filament,
    });
    const comment = patch.comment?.trim() || null;
    if (statusChanged) inBackground(c, notifyStatus(pushContext(c), job, actor, comment));
    else if (comment) inBackground(c, notifyComment(pushContext(c), job, actor, comment));
    return c.json(job, 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/jobs/{id}/move',
    tags: jobTags,
    summary: 'In der Warteschlange verschieben',
    description:
      '`top`/`bottom` ganz nach vorn bzw. hinten, `up`/`down` um einen Platz. Nur wartende Aufträge.',
    request: { params: IdParamSchema, body: jsonBody(MoveSchema) },
    responses: {
      200: jsonContent(JobSchema, 'Auftrag mit neuer `queue_position`'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    return c.json(await moveJob(c.env.DB, c.get('user'), id, c.req.valid('json').direction), 200);
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/admin/jobs/{id}/files',
    tags: jobTags,
    summary: 'Dateien jetzt löschen',
    description:
      'Löscht alle Dateien eines erledigten Auftrags sofort (sonst automatisch nach der Aufbewahrungsfrist). ' +
      'Der Auftrag bleibt mit Verlauf im Archiv; die Dateien erscheinen dort als gelöscht.',
    request: { params: IdParamSchema },
    responses: {
      200: jsonContent(PurgeResultSchema, 'Gelöschte Dateien'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const result = await purgeJobFiles(c.env.DB, c.env.FILES, c.get('user'), c.req.valid('param').id);
    return c.json(result, 200);
  },
);

// --- Speicher, Export und Backups --------------------------------------------------------------------------

const systemTags = ['Admin: Speicher & Backups'];

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/storage',
    tags: systemTags,
    summary: 'Speicherbelegung',
    description: 'Dateien in R2 und wie viele davon die Aufbewahrungsfrist überschritten haben.',
    responses: { 200: jsonContent(StorageSchema, 'Speicher'), 403: forbiddenResponse },
  }),
  async (c) => c.json(await storageSummary(c.env.DB), 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/storage/purge',
    tags: systemTags,
    summary: 'Abgelaufene Dateien jetzt löschen',
    description: 'Macht sofort, was der tägliche Cron-Lauf sonst um 3:30 UTC erledigt.',
    responses: { 200: jsonContent(PurgeResultSchema, 'Gelöschte Dateien'), 403: forbiddenResponse },
  }),
  async (c) => c.json(await purgeExpiredFiles(c.env.DB, c.env.FILES), 200),
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/export',
    tags: systemTags,
    summary: 'Export (JSON)',
    description:
      'Nutzer ohne PINs, alle Aufträge, der Verlauf und das Inventar (Lagerorte, Kategorien, Teile, Zähler der ' +
      'IDs). Dateien und Fotos sind nicht enthalten.',
    responses: { 200: jsonContent(ExportSchema, 'Alle Daten'), 403: forbiddenResponse },
  }),
  async (c) => {
    const data = await buildExport(c.env.DB);
    const name = `druckwarteschlange-${data.exported_at.slice(0, 10)}.json`;
    c.header('Content-Disposition', `attachment; filename="${name}"`);
    return c.json(data, 200);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/backups',
    tags: systemTags,
    summary: 'Backups',
    description:
      'Gespeicherte Backups in R2 (Aufträge und Inventar). Der Cron legt sonntags eins an; die neuesten 5 bleiben.',
    responses: { 200: jsonContent(BackupListSchema, 'Backups'), 403: forbiddenResponse },
  }),
  async (c) => c.json({ backups: await listBackups(c.env.FILES) }, 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/backups',
    tags: systemTags,
    summary: 'Backup jetzt anlegen',
    responses: { 201: jsonContent(BackupSchema, 'Neues Backup'), 403: forbiddenResponse },
  }),
  async (c) => c.json((await createBackup(c.env.DB, c.env.FILES)).backup, 201),
);

const BackupParamSchema = z.object({
  name: z.string().meta({ example: 'druckwarteschlange-2026-12-13T03-30-00Z.json' }),
});

app.openAPIRegistry.registerPath({
  method: 'get',
  path: '/api/admin/backups/{name}',
  tags: systemTags,
  summary: 'Backup herunterladen',
  request: { params: BackupParamSchema },
  responses: {
    200: {
      description: 'Backup (JSON wie `GET /api/admin/export`)',
      content: { 'application/json': { schema: ExportSchema } },
    },
    404: errorResponses[404],
  },
});

app.get('/api/admin/backups/:name', async (c) => {
  const name = c.req.param('name');
  const object = await getBackup(c.env.FILES, name);
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/json',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Content-Length': String(object.size),
    },
  });
});

// --- Nutzer ----------------------------------------------------------------------------------------------

const userTags = ['Admin: Nutzer'];

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/users',
    tags: userTags,
    summary: 'Alle Nutzer',
    responses: {
      200: jsonContent(UserListSchema, 'Aktive zuerst, dann alphabetisch'),
      403: forbiddenResponse,
    },
  }),
  async (c) => c.json({ users: await listUsers(c.env.DB) }, 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/users',
    tags: userTags,
    summary: 'Nutzer anlegen',
    description:
      'Name (eindeutig, ohne Groß-/Kleinschreibung) und PIN. Die PIN wird nur gehasht gespeichert. Admins ' +
      `brauchen eine PIN bzw. ein Passwort mit mindestens ${ADMIN_PIN_MIN} Zeichen.`,
    request: { body: jsonBody(UserCreateSchema) },
    responses: {
      201: jsonContent(UserSchema, 'Neuer Nutzer'),
      400: errorResponses[400],
      403: forbiddenResponse,
      409: errorResponses[409],
    },
  }),
  async (c) => c.json(await createUser(c.env.DB, c.req.valid('json')), 201),
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/admin/users/{id}',
    tags: userTags,
    summary: 'Nutzer ändern',
    description:
      'Umbenennen, neue PIN, Rolle, (de)aktivieren. Neue PIN, Deaktivieren oder Rollenwechsel meldet alle Geräte ' +
      'der Person ab. Niemand kann sich selbst die Admin-Rechte entziehen; ein aktiver Admin bleibt immer. ' +
      `Wer Admin wird, braucht im selben Aufruf eine neue PIN mit mindestens ${ADMIN_PIN_MIN} Zeichen; auch jede ` +
      'neue PIN eines Admins muss so lang sein.',
    request: { params: IdParamSchema, body: jsonBody(UserPatchSchema) },
    responses: {
      200: jsonContent(UserSchema, 'Geänderter Nutzer'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => {
    const user = await updateUser(
      c.env.DB,
      c.get('user'),
      c.req.valid('param').id,
      c.req.valid('json'),
      c.get('sessionTokenHash'),
    );
    return c.json(user, 200);
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/admin/users/{id}',
    tags: userTags,
    summary: 'Nutzer löschen',
    description: 'Löscht die Person mit allen Aufträgen und Dateien. Zum Sperren besser `active: false`.',
    request: { params: IdParamSchema },
    responses: {
      204: { description: 'Gelöscht' },
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const keys = await deleteUser(c.env.DB, c.get('user'), c.req.valid('param').id);
    await deleteObjects(c.env.FILES, keys);
    return c.body(null, 204);
  },
);

export default app;
