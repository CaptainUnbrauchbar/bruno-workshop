// Admin: all jobs (status, message, consumption, order), user management, storage and backups.
// `requireAdmin` applies to /api/admin/* (src/worker/index.ts).

import { afterUserChange, discardRequest, slicingCleanup } from './slicing';
import { createRoute, z } from '@hono/zod-openapi';
import { BridgeRecordsImportResultSchema, BridgeRecordsImportSchema } from '../../shared/bridgeRecords';
import { ADMIN_PIN_MIN } from '../../shared/jobs';
import { BridgeReportListSchema } from '../../shared/requestProgress';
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
import {
  IdParamSchema,
  createRouter,
  errorResponses,
  jsonBody,
  jsonContent,
  zodToAppError,
} from '../lib/openapi';
import { listBridgeReports } from '../services/bridge/live';
import { restoreBridgeRecords } from '../services/bridge/records';
import { deleteObjects } from '../services/files';
import { resolveFilamentUsage } from '../services/inventory/spools';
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
const forbiddenResponse = { description: 'Not an admin (`forbidden`)', content: errorContent };

// --- Jobs ------------------------------------------------------------------------------------------------

const jobTags = ['Admin: Jobs'];

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/jobs',
    tags: jobTags,
    summary: 'All jobs',
    description: 'Jobs of all people, newest first, optionally filtered.',
    request: { query: AdminJobQuerySchema },
    responses: { 200: jsonContent(JobListSchema, 'Jobs and queues'), 403: forbiddenResponse },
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
    summary: 'Set status, message or usage',
    description:
      'The server sets the timestamps. Back to `queued`: from printing to the front of the queue, otherwise to ' +
      'the end. Status change and message go into the history; the owner gets a push notification. ' +
      '`filament` records spool, grams and cost of a 3D job; it never changes the stock: the printer bridge ' +
      'deducts what a print used (a booking), and a spool is corrected by weighing it in the inventory. ' +
      '`filament.deduct` is deprecated and ignored.',
    request: { params: IdParamSchema, body: jsonBody(AdminJobPatchSchema) },
    responses: {
      200: jsonContent(JobSchema, 'Changed job'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => {
    const actor = c.get('user');
    const { id } = c.req.valid('param');
    const patch = c.req.valid('json');
    let filament;
    if (patch.filament) {
      const job = await getJob(c.env.DB, actor.id, id);
      assertFilamentUsable(job);
      // A person never deducts a print by hand (the bridge does): an old client that still asks is ignored.
      if (patch.filament.deduct) {
        console.warn(`Job ${id}: filament.deduct ignored, the printer bridge deducts what a print used`);
      }
      // What the bridge booked stays: the rest of the call (status, message) still applies.
      if (!job.filament_deducted)
        filament = await resolveFilamentUsage(c.env.DB, job.material, patch.filament);
    }
    const { job, statusChanged } = await adminUpdateJob(c.env.DB, actor, id, {
      status: patch.status,
      comment: patch.comment,
      filament,
    });
    const comment = patch.comment?.trim() || null;
    // Slicing for users: a rejected request needs no result any more.
    if (statusChanged && job.status === 'rejected') await discardRequest(c, job.id);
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
    summary: 'Move in the queue',
    description: '`top`/`bottom` to the very front or back, `up`/`down` by one place. Waiting jobs only.',
    request: { params: IdParamSchema, body: jsonBody(MoveSchema) },
    responses: {
      200: jsonContent(JobSchema, 'The job with its new `queue_position`'),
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
    summary: 'Delete files now',
    description:
      'Deletes all files of a finished job at once (otherwise automatically after the retention period). ' +
      'The job stays in the archive with its history; the files show up there as deleted.',
    request: { params: IdParamSchema },
    responses: {
      200: jsonContent(PurgeResultSchema, 'Deleted files'),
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

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/jobs/{id}/bridge-events',
    tags: jobTags,
    summary: 'What the printer bridge reported for a job',
    description:
      'The reports of the printer bridge about the machine jobs of this job, oldest first, each with what it ' +
      'did: `applied` with the status before and after (equal when nothing changed), or `ignored` with the ' +
      'reason – `superseded` when a person had set the status since, `request_closed` for a job that is picked ' +
      'up or rejected. It answers why a job is back in the queue, or why it did not follow the printer.',
    request: { params: IdParamSchema },
    responses: {
      200: jsonContent(BridgeReportListSchema, 'Reports'),
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => c.json({ events: await listBridgeReports(c.env.DB, c.req.valid('param').id) }, 200),
);

// --- Storage, export and backups ---------------------------------------------------------------------------

const systemTags = ['Admin: Storage & backups'];
/** How many problems a refused restore file names before it says how many more there are. */
const IMPORT_ISSUES_LISTED = 20;

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/storage',
    tags: systemTags,
    summary: 'Storage use',
    description: 'Files in R2 and how many of them are past the retention period.',
    responses: { 200: jsonContent(StorageSchema, 'Storage'), 403: forbiddenResponse },
  }),
  async (c) => c.json(await storageSummary(c.env.DB), 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/storage/purge',
    tags: systemTags,
    summary: 'Delete expired files now',
    description: 'Does at once what the daily cron run otherwise does at 3:30 UTC.',
    responses: { 200: jsonContent(PurgeResultSchema, 'Deleted files'), 403: forbiddenResponse },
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
      'Users without PINs, all jobs, the history, the inventory (locations, categories, items, ID counters) and ' +
      'under `bridge` what the printer bridge reported (its events, machine jobs and filament bookings; not the ' +
      'live progress). Files, photos and API tokens are not included.',
    responses: { 200: jsonContent(ExportSchema, 'All data'), 403: forbiddenResponse },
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
      'Stored backups in R2 (the content of the export). The cron run creates one on Sundays; the newest 5 ' +
      'are kept.',
    responses: { 200: jsonContent(BackupListSchema, 'Backups'), 403: forbiddenResponse },
  }),
  async (c) => c.json({ backups: await listBackups(c.env.FILES) }, 200),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/backups',
    tags: systemTags,
    summary: 'Create a backup now',
    responses: { 201: jsonContent(BackupSchema, 'New backup'), 403: forbiddenResponse },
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
  summary: 'Download a backup',
  request: { params: BackupParamSchema },
  responses: {
    200: {
      description: 'The backup (JSON as from `GET /api/admin/export`)',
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

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/bridge-records/import',
    tags: systemTags,
    summary: 'Restore what the printer bridge reported',
    description:
      'Body: an export of this app (`GET /api/admin/export`) or a stored backup. Takes its part `bridge` – the ' +
      'events, machine jobs and filament bookings of the printer bridge – and adds every row this database does ' +
      'not have; a row with a known id stays exactly as it is, nothing is deleted, and a second import of the ' +
      'same file changes nothing. Nothing is deducted: a booking comes back as a record, the stock of its spool ' +
      'is in the inventory of the same file (`POST /api/admin/inventory/import`, first). A row is linked to its ' +
      'job only if this database has that very job (the same `id` and `created_at` as in the file): otherwise an ' +
      'event or a booking is restored without the link and a machine job is left out. A file from before these ' +
      'records existed has no `bridge`: the answer is `found: false` and nothing changes.',
    request: { body: jsonBody(BridgeRecordsImportSchema) },
    responses: {
      200: jsonContent(BridgeRecordsImportResultSchema, 'What was restored'),
      400: errorResponses[400],
      403: forbiddenResponse,
    },
  }),
  async (c) => c.json(await restoreBridgeRecords(c.env.DB, c.req.valid('json')), 200),
  // A refused file names its first problems and how many more there are, not every bad row of a large backup.
  (result) => {
    if (!result.success) throw zodToAppError(result.error, { limit: IMPORT_ISSUES_LISTED });
  },
);

// --- Users -----------------------------------------------------------------------------------------------

const userTags = ['Admin: Users'];

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/users',
    tags: userTags,
    summary: 'All users',
    responses: {
      200: jsonContent(UserListSchema, 'Active first, then alphabetical'),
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
    summary: 'Create a user',
    description:
      'Name (unique, case-insensitive) and PIN. Only a hash of the PIN is stored. Admins need a PIN or ' +
      `password of at least ${ADMIN_PIN_MIN} characters.`,
    request: { body: jsonBody(UserCreateSchema) },
    responses: {
      201: jsonContent(UserSchema, 'New user'),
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
    summary: 'Change a user',
    description:
      'Rename, new PIN, role, (de)activate. A new PIN, deactivating or a change of role signs out all devices of ' +
      'the person. Nobody can take away their own admin rights; one active admin always remains. ' +
      `Whoever becomes an admin needs a new PIN of at least ${ADMIN_PIN_MIN} characters in the same call; every ` +
      'new PIN of an admin must be that long, too.',
    request: { params: IdParamSchema, body: jsonBody(UserPatchSchema) },
    responses: {
      200: jsonContent(UserSchema, 'Changed user'),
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
    // Slicing for users: taking the right or the account away cancels what waits or runs.
    await afterUserChange(c, user.id);
    return c.json(user, 200);
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/admin/users/{id}',
    tags: userTags,
    summary: 'Delete a user',
    description:
      'Deletes the person with all their jobs and files. To lock someone out, `active: false` is better.',
    request: { params: IdParamSchema },
    responses: {
      204: { description: 'Deleted' },
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const keys = await deleteUser(c.env.DB, c.get('user'), id);
    await deleteObjects(c.env.FILES, keys);
    // Slicing for users: what they had under way on other requests, then what their own left behind.
    await afterUserChange(c, id);
    slicingCleanup(c);
    return c.body(null, 204);
  },
);

export default app;
