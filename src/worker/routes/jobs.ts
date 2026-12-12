// Eigene Druckaufträge: auflisten (mit Platz in der Warteschlange), anlegen, ansehen, ändern, zurückziehen.
// Admins dürfen über dieselben Routen jeden Auftrag ansehen, ändern und löschen.

import { createRoute, z } from '@hono/zod-openapi';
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
import { addComment, deleteComment, listEvents, markRead } from '../services/events';
import { deleteObjects } from '../services/files';
import { createJob, deleteJob, getVisibleJob, listJobs, queueSummary, updateJob } from '../services/jobs';
import { notifyComment, notifyNewJob } from '../services/push';

const tags = ['Aufträge'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };
const forbiddenResponse = {
  description: 'Auftrag wartet nicht mehr und darf nicht mehr geändert werden (`forbidden`)',
  content: errorContent,
};

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/jobs',
    tags,
    summary: 'Eigene Aufträge',
    description:
      'Alle Aufträge der angemeldeten Person (neueste zuerst) mit `queue_position` und der Länge beider ' +
      'Warteschlangen. Alle Aufträge aller Personen: `GET /api/admin/jobs`.',
    responses: { 200: jsonContent(JobListSchema, 'Aufträge und Warteschlangen') },
  }),
  async (c) => {
    const user = c.get('user');
    const [jobs, queues] = await Promise.all([
      listJobs(c.env.DB, user.id, { userId: user.id }),
      queueSummary(c.env.DB),
    ]);
    return c.json({ jobs, queues }, 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/jobs',
    tags,
    summary: 'Auftrag einreichen',
    description:
      'Mit API-Token eingereichte Aufträge (`via_api: true`) sind nachrangig: Sie kommen ans Ende der ' +
      'Warteschlange des gewählten Druckers, und neue Aufträge aus der App reihen sich vor ihnen ein (hinter den ' +
      'letzten wartenden App-Auftrag). Dateien danach per `PUT …/files`. Admins bekommen eine Push-Benachrichtigung.',
    request: { body: jsonBody(JobCreateSchema) },
    responses: { 201: jsonContent(JobSchema, 'Neuer Auftrag'), 400: errorResponses[400] },
  }),
  async (c) => {
    const viaApi = c.get('authMethod') === 'token';
    const job = await createJob(c.env.DB, c.get('user'), c.req.valid('json'), viaApi);
    inBackground(c, notifyNewJob(pushContext(c), job));
    return c.json(job, 201);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/jobs/{id}',
    tags,
    summary: 'Auftrag ansehen',
    description: 'Eigene Aufträge; Admins alle. Fremde Aufträge → 404.',
    request: { params: IdParamSchema },
    responses: { 200: jsonContent(JobSchema, 'Der Auftrag'), 404: errorResponses[404] },
  }),
  async (c) => c.json(await getVisibleJob(c.env.DB, c.get('user'), c.req.valid('param').id), 200),
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/jobs/{id}',
    tags,
    summary: 'Auftrag ändern',
    description: 'Besitzer nur, solange der Auftrag wartet; Admins immer. `links` wird komplett ersetzt.',
    request: { params: IdParamSchema, body: jsonBody(JobPatchSchema) },
    responses: {
      200: jsonContent(JobSchema, 'Geänderter Auftrag'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const job = await updateJob(c.env.DB, c.get('user'), c.req.valid('param').id, c.req.valid('json'));
    return c.json(job, 200);
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/jobs/{id}',
    tags,
    summary: 'Auftrag zurückziehen oder löschen',
    description:
      'Besitzer: nur solange er wartet (zurückziehen). Danach bleibt er dauerhaft im Archiv; nur Admins können ' +
      'ihn noch löschen. Löscht auch alle Dateien und den Verlauf.',
    request: { params: IdParamSchema },
    responses: {
      204: { description: 'Gelöscht' },
      403: {
        description: 'Wartet nicht mehr (`forbidden`)',
        content: errorContent,
      },
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const keys = await deleteJob(c.env.DB, c.get('user'), c.req.valid('param').id);
    await deleteObjects(c.env.FILES, keys);
    return c.body(null, 204);
  },
);

// --- Verlauf ---------------------------------------------------------------------------------------------

const eventTags = ['Verlauf'];
const EventParamsSchema = z.object({
  id: z.coerce.number().int().positive().meta({ example: 7 }),
  eventId: z.coerce.number().int().positive().meta({ example: 12 }),
});

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/jobs/{id}/events',
    tags: eventTags,
    summary: 'Verlauf eines Auftrags',
    description: 'Nachrichten und Statuswechsel, älteste zuerst. Als gelesen markieren: `POST …/read`.',
    request: { params: IdParamSchema },
    responses: { 200: jsonContent(JobEventListSchema, 'Verlauf'), 404: errorResponses[404] },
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
    summary: 'Nachricht schreiben',
    description:
      'Besitzer und Admins, in jedem Status. Die anderen Beteiligten bekommen eine Push-Benachrichtigung.',
    request: { params: IdParamSchema, body: jsonBody(CommentCreateSchema) },
    responses: {
      201: jsonContent(JobEventSchema, 'Neue Nachricht'),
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
    summary: 'Nachricht löschen',
    description: 'Eigene Nachrichten; Admins alle. Statuswechsel bleiben.',
    request: { params: EventParamsSchema },
    responses: {
      204: { description: 'Gelöscht' },
      403: { description: 'Fremde Nachricht (`forbidden`)', content: errorContent },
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
    summary: 'Als gelesen markieren',
    description: 'Setzt den Lesestand der angemeldeten Person (`unread_count`). Geht nie zurück.',
    request: { params: IdParamSchema, body: jsonBody(ReadMarkSchema) },
    responses: { 204: { description: 'Gespeichert' }, 404: errorResponses[404] },
  }),
  async (c) => {
    const user = c.get('user');
    const job = await getVisibleJob(c.env.DB, user, c.req.valid('param').id);
    await markRead(c.env.DB, job.id, user.id, c.req.valid('json').last_event_id);
    return c.body(null, 204);
  },
);

export default app;
