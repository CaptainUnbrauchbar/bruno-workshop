// Own print jobs: list (with position in the queue), create, view, change, withdraw.
// Admins may view, change and delete any job through the same routes.

import { createRoute, z } from '@hono/zod-openapi';
import { JobDetailSchema } from '../../shared/bridgeChannel';
import { BRIDGE_LIMITS } from '../../shared/bridgeRules';
import { RequestProgressSchema } from '../../shared/requestProgress';
import {
  CommentCreateSchema,
  ErrorResponseSchema,
  JobCreateSchema,
  JobEventListSchema,
  JobEventSchema,
  JobListSchema,
  JobPatchSchema,
  JobSchema,
  ReadMarkSchema,
} from '../../shared/schemas';
import { inBackground, pushContext } from '../lib/background';
import { IdParamSchema, createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import { getRequestProgress } from '../services/bridge/live';
import { EMPTY_MACHINE, getMachine } from '../services/bridge/machine';
import { addComment, deleteComment, listEvents, markRead } from '../services/events';
import { deleteObjects } from '../services/files';
import { afterRequestChange, slicingCleanup } from './slicing';
import {
  createJob,
  deleteJob,
  forViewer,
  getVisibleJob,
  listJobs,
  queueSummary,
  updateJob,
} from '../services/jobs';
import { notifyComment, notifyNewJob } from '../services/push';

const tags = ['Jobs'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/jobs',
    tags,
    summary: 'Own jobs',
    description:
      'All jobs of the signed-in person (newest first) with `queue_position` and the length of both queues. ' +
      '`queue_position` (the requests ahead are this minus 1) only with the permission `queue.position`. ' +
      'All jobs of all people: `GET /api/admin/jobs`.',
    responses: { 200: jsonContent(JobListSchema, 'Jobs and queues') },
  }),
  async (c) => {
    const user = c.get('user');
    const [jobs, queues] = await Promise.all([
      listJobs(c.env.DB, user.id, { userId: user.id }),
      queueSummary(c.env.DB),
    ]);
    return c.json({ jobs: jobs.map((job) => forViewer(user, job)), queues }, 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/jobs',
    tags,
    summary: 'Submit a job',
    description:
      'Jobs submitted with an API token (`via_api: true`) have lower priority: they go to the end of the queue ' +
      'of the chosen printer, and new jobs from the app line up in front of them (behind the last waiting job ' +
      'from the app). Files afterwards through `PUT …/files`. Admins get a push notification. Needs the ' +
      'permission of the printer (`jobs.3d` / `jobs.paper`; admins always).',
    request: { body: jsonBody(JobCreateSchema) },
    responses: {
      201: jsonContent(JobSchema, 'New job'),
      400: errorResponses[400],
      403: { description: 'No permission to request on this printer (`forbidden`)', content: errorContent },
    },
  }),
  async (c) => {
    const viaApi = c.get('authMethod') === 'token';
    const user = c.get('user');
    const job = await createJob(c.env.DB, user, c.req.valid('json'), viaApi);
    inBackground(c, notifyNewJob(pushContext(c), job));
    return c.json(forViewer(user, job), 201);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/jobs/{id}',
    tags,
    summary: 'Get a job',
    description:
      'Own jobs; admins all of them. Jobs of others → 404. With `machine`: what the printer bridge reported ' +
      'for this job – the live progress of its print (`stale` when there are no fresh values), its machine jobs ' +
      'and the filament used per spool. Only this call carries it, so only the owner and admins read it; what is ' +
      "left on a spool, its code and who answered a run-out's question are for admins.",
    request: { params: IdParamSchema },
    responses: { 200: jsonContent(JobDetailSchema, 'The job'), 404: errorResponses[404] },
  }),
  async (c) => {
    const user = c.get('user');
    const job = await getVisibleJob(c.env.DB, user, c.req.valid('param').id);
    // The bridge only knows the 3D printer.
    const machine =
      job.printer === '3d' ? await getMachine(c.env.DB, job.id, user.role === 'admin') : EMPTY_MACHINE;
    return c.json({ ...forViewer(user, job), machine }, 200);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/jobs/{id}/progress',
    tags,
    summary: 'The live state of a job',
    description:
      'For a page that stays open while the job prints: the status, the latest progress snapshot of the printer ' +
      'bridge and `revision`, which changes when the status, a machine job or a filament booking of the job ' +
      `did. Ask at most every ${BRIDGE_LIMITS.progress_interval_seconds} s (the bridge sends no more often) and ` +
      'read `GET /api/jobs/{id}` again only when `revision` changed. A snapshot is fresh for ' +
      `${BRIDGE_LIMITS.progress_stale_seconds} s after the app received it (\`age_seconds\`); after that it is ` +
      '`stale` and its figures must not be shown as current. Own jobs; admins all of them. Jobs of others → ' +
      '404. A paper job has no progress.',
    request: { params: IdParamSchema },
    responses: { 200: jsonContent(RequestProgressSchema, 'The live state'), 404: errorResponses[404] },
  }),
  async (c) => c.json(await getRequestProgress(c.env.DB, c.get('user'), c.req.valid('param').id), 200),
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/jobs/{id}',
    tags,
    summary: 'Change a job',
    description:
      'Owners only while the job is waiting; admins always. `links` is replaced as a whole. Another `printer` ' +
      'needs the permission of that printer (`jobs.3d` / `jobs.paper`).',
    request: { params: IdParamSchema, body: jsonBody(JobPatchSchema) },
    responses: {
      200: jsonContent(JobSchema, 'Changed job'),
      400: errorResponses[400],
      403: {
        description: 'No longer waiting, or no permission for the new printer (`forbidden`)',
        content: errorContent,
      },
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const user = c.get('user');
    const patch = c.req.valid('json');
    const { id } = c.req.valid('param');
    const before = await getVisibleJob(c.env.DB, user, id);
    const job = await updateJob(c.env.DB, user, id, patch);
    // Slicing for users: another printer drops the results; another filament makes them outdated.
    await afterRequestChange(c, before, job);
    return c.json(forViewer(user, job), 200);
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/jobs/{id}',
    tags,
    summary: 'Withdraw or delete a job',
    description:
      'Owners: only while it is waiting (withdraw). After that it stays in the archive for good; only admins can ' +
      'still delete it. Also deletes all its files and its history.',
    request: { params: IdParamSchema },
    responses: {
      204: { description: 'Deleted' },
      403: {
        description: 'No longer waiting (`forbidden`)',
        content: errorContent,
      },
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const keys = await deleteJob(c.env.DB, c.get('user'), id);
    await deleteObjects(c.env.FILES, keys);
    // Slicing for users: the rows went with the request and left what is to do at the bridge and in R2 (a trigger).
    slicingCleanup(c);
    return c.body(null, 204);
  },
);

// --- History ---------------------------------------------------------------------------------------------

const eventTags = ['History'];
const EventParamsSchema = z.object({
  id: z.coerce.number().int().positive().meta({ example: 7 }),
  eventId: z.coerce.number().int().positive().meta({ example: 12 }),
});

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/jobs/{id}/events',
    tags: eventTags,
    summary: 'History of a job',
    description: 'Messages and status changes, oldest first. Mark as read: `POST …/read`.',
    request: { params: IdParamSchema },
    responses: { 200: jsonContent(JobEventListSchema, 'History'), 404: errorResponses[404] },
  }),
  async (c) => {
    const job = await getVisibleJob(c.env.DB, c.get('user'), c.req.valid('param').id);
    return c.json({ events: await listEvents(c.env.DB, job.id) }, 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/jobs/{id}/comments',
    tags: eventTags,
    summary: 'Write a message',
    description: 'Owners and admins, in every status. The other participants get a push notification.',
    request: { params: IdParamSchema, body: jsonBody(CommentCreateSchema) },
    responses: {
      201: jsonContent(JobEventSchema, 'New message'),
      400: errorResponses[400],
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const user = c.get('user');
    const job = await getVisibleJob(c.env.DB, user, c.req.valid('param').id);
    const { body } = c.req.valid('json');
    const event = await addComment(c.env.DB, user, job.id, body);
    inBackground(c, notifyComment(pushContext(c), job, user, body));
    return c.json(event, 201);
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/jobs/{id}/comments/{eventId}',
    tags: eventTags,
    summary: 'Delete a message',
    description: 'Own messages; admins all of them. Status changes stay.',
    request: { params: EventParamsSchema },
    responses: {
      204: { description: 'Deleted' },
      403: { description: "Someone else's message (`forbidden`)", content: errorContent },
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const user = c.get('user');
    const { id, eventId } = c.req.valid('param');
    await getVisibleJob(c.env.DB, user, id);
    await deleteComment(c.env.DB, user, id, eventId);
    return c.body(null, 204);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/jobs/{id}/read',
    tags: eventTags,
    summary: 'Mark as read',
    description: 'Sets how far the signed-in person has read (`unread_count`). Never goes back.',
    request: { params: IdParamSchema, body: jsonBody(ReadMarkSchema) },
    responses: { 204: { description: 'Saved' }, 404: errorResponses[404] },
  }),
  async (c) => {
    const user = c.get('user');
    const job = await getVisibleJob(c.env.DB, user, c.req.valid('param').id);
    await markRead(c.env.DB, job.id, user.id, c.req.valid('json').last_event_id);
    return c.body(null, 204);
  },
);

export default app;
