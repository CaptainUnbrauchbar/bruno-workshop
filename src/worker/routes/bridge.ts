// The intake for the printer bridge (`bruno-bridge` on the home server): what happens on the machine reaches the
// requests here. The bridge starts every call; the contract is docs/BRIDGE_APP_CHANNEL.md in the umbrella repo.
// `requireBridge` applies to /api/bridge/* (src/worker/index.ts): a bridge token or an admin's API token.

import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
// Only `version` is bundled (named JSON export), not the rest of package.json.
import { version } from '../../../package.json';
import {
  BridgeBookingResultsSchema,
  BridgeBookingsSchema,
  BridgeEventResultsSchema,
  BridgeEventsSchema,
  BridgeHelloSchema,
  BridgeProgressResultSchema,
  BridgeProgressSchema,
  BridgeRequestFilesSchema,
  CHANNEL_ID_PATTERN,
} from '../../shared/bridgeChannel';
import {
  BRIDGE_CONTRACT,
  BRIDGE_EVENT_TYPES,
  BRIDGE_LIMITS,
  FAILED_JOB_POLICY,
} from '../../shared/bridgeRules';
import { ErrorResponseSchema } from '../../shared/schemas';
import type { AppEnv } from '../env';
import { inBackground, pushContext } from '../lib/background';
import { notFound, validationError } from '../lib/errors';
import { createRouter, errorResponses, jsonBody, jsonContent, zodToAppError } from '../lib/openapi';
import { receiveBookings, repeatedBookings } from '../services/bridge/bookings';
import { BRIDGE_TIME_HEADER, bridgeClockOffset } from '../services/bridge/common';
import { receiveEvents, repeatedEvents } from '../services/bridge/events';
import { findModelFile, listModelFiles } from '../services/bridge/files';
import { storeProgress } from '../services/bridge/progress';
import { nowIso } from '../services/common';
import { contentDisposition } from '../services/files';
import { notifyBridgeEvents } from '../services/machinePush';
import { slicingCleanup } from './slicing';
import { notifySlicingsEnded } from '../services/slicingPush';
import { SLICING_ENDED_EVENT } from '../../shared/userSlicing';

const tags = ['Bridge'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };
const forbiddenResponse = {
  description: 'Neither a bridge token nor the API token of an admin (`forbidden`)',
  content: errorContent,
};
const failedResponse = {
  description:
    'The app failed on an item (`internal`): nothing of that item was stored. Send the same call again; the ' +
    'items before it are then repeats',
  content: errorContent,
};

const BRIDGE_TIME_FIELD = BRIDGE_TIME_HEADER.toLowerCase();

const IdempotencyHeaderSchema = z.object({
  'idempotency-key': z
    .string()
    .optional()
    .meta({
      description:
        'The id of the one item of the call, as the outbox of the bridge sends it. Read only when that item has ' +
        'no `id` of its own',
      example: '0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6e',
    }),
});

/**
 * The bridge's clock, sent with every call. Only the events use it; any text is accepted here, because a header
 * the app cannot read must never make a call fail (`bridgeClockOffset` decides what it is worth).
 */
const EventHeadersSchema = IdempotencyHeaderSchema.extend({
  [BRIDGE_TIME_FIELD]: z
    .string()
    .optional()
    .meta({
      description:
        "The bridge's clock at the moment this attempt is sent (ISO 8601 UTC), made anew for every attempt. The " +
        'app takes the difference to its own clock as the offset of the bridge and adds it to `occurred_at` ' +
        'before it compares an event with a status a person set. Left out or unreadable: the times are compared ' +
        'as they are; more than 24 hours off: ignored',
      example: '2026-12-18T14:03:00Z',
    }),
});

/**
 * Every item needs an id: its own `id`, or – for a call with exactly one item – the header `Idempotency-Key`, which
 * the bridge's outbox sends with every delivery.
 */
function withIds<T extends { id?: string }>(
  items: T[],
  list: 'events' | 'bookings',
  header: string | undefined,
): (T & { id: string })[] {
  const key = header?.trim();
  const fallback = items.length === 1 && key && CHANNEL_ID_PATTERN.test(key) ? key : undefined;
  return items.map((item, index) => {
    const id = item.id ?? fallback;
    if (id === undefined) {
      throw validationError(
        (m) => m.errors.bridgeIdMissing,
        [{ path: `${list}.${index}.id`, message: (m) => m.errors.bridgeIdMissing }],
      );
    }
    return { ...item, id };
  });
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * The ids of a body that did not pass the check, when every item of it has one; otherwise `null`. A body that does
 * not fit is refused (400) – unless every item of it is a repeat: an id the app has acted on is always answered
 * with its first result and 200, whatever comes with it. The bridge parks an entry on a 4xx for good, and a repeat
 * must never end there.
 */
async function idsOfBody(c: Context<AppEnv>, list: 'events' | 'bookings'): Promise<string[] | null> {
  const body: unknown = await c.req.json().catch(() => null);
  const items: unknown[] = isRecord(body) && Array.isArray(body[list]) ? body[list] : [];
  const key = c.req.header('Idempotency-Key')?.trim();
  const ids = items.flatMap((item) => {
    const id = isRecord(item) && typeof item.id === 'string' ? item.id : items.length === 1 ? key : undefined;
    return id !== undefined && CHANNEL_ID_PATTERN.test(id) ? [id.toLowerCase()] : [];
  });
  const limit = list === 'events' ? BRIDGE_LIMITS.events_per_call : BRIDGE_LIMITS.bookings_per_call;
  return ids.length > 0 && ids.length === items.length && ids.length <= limit ? ids : null;
}

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/bridge/hello',
    tags,
    summary: 'Contract, limits and the kind of the token',
    description:
      'The bridge calls it before it sends anything else: after a start, after a change of its settings and after ' +
      'a 401, 403 or 404. Changes nothing.',
    responses: { 200: jsonContent(BridgeHelloSchema, 'What this app speaks'), 403: forbiddenResponse },
  }),
  (c) =>
    c.json(
      {
        contract: BRIDGE_CONTRACT,
        contracts: [BRIDGE_CONTRACT],
        app_version: version,
        now: nowIso(),
        token: c.get('tokenKind') ?? 'personal',
        limits: { ...BRIDGE_LIMITS },
        event_types: [...BRIDGE_EVENT_TYPES, SLICING_ENDED_EVENT],
      },
      200,
    ),
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/bridge/events',
    tags,
    summary: 'Events of the machine',
    description:
      `What happened to a job that points to a request, and notices (at most ${BRIDGE_LIMITS.events_per_call} a ` +
      'call, applied in their order). A request follows its jobs: `job_started` → `printing`; `job_completed` → ' +
      '`done` when the bridge holds no other queued or running job for it (`open_jobs` = 0), otherwise ' +
      '`printing`; `job_failed`, `job_cancelled` and `job_outcome` `bad` → back to `queued` with a line in the ' +
      'history; `job_removed` completes or re-queues a request whose last open job is gone. Requests that are ' +
      'picked up or rejected never change. Every event has exactly one effect: a repeat with the same `id` is ' +
      'answered with the first result and `duplicate: true`. A changed status sends the status push to the ' +
      'owner, at most once per request and call – not for an event that arrives more than an hour after it ' +
      'happened (it is applied all the same, and its history line says it came late). The status of the ' +
      'answer says it all: 200 – every event is ' +
      'done with; 400 – an event does not fit and never will; 5xx – send the call again.',
    request: { headers: EventHeadersSchema, body: jsonBody(BridgeEventsSchema) },
    responses: {
      200: jsonContent(BridgeEventResultsSchema, 'One result per event; each of them is final'),
      400: errorResponses[400],
      403: forbiddenResponse,
      500: failedResponse,
    },
  }),
  async (c) => {
    const events = withIds(c.req.valid('json').events, 'events', c.req.valid('header')['idempotency-key']);
    const now = new Date();
    // How far the bridge's clock is behind the app's (the header `X-Bridge-Time`): for judging how late an event
    // arrived, for every comparison with a person's change and for the time a notice counts.
    const offset = bridgeClockOffset(c.req.header(BRIDGE_TIME_HEADER), now);
    const { results, pushes, slicings, slicingsLeft, failure } = await receiveEvents(
      c.env.DB,
      events,
      now,
      FAILED_JOB_POLICY,
      offset,
    );
    // The status pushes and the printer's notices (AP-40); nobody acted, the machine did.
    inBackground(c, notifyBridgeEvents(pushContext(c), events, { results, pushes }, now, offset));
    // Slicing for users: the end of a slicing to its person, a requester's result to the admins.
    // A result nobody wants, or one replaced: its job and its preview go.
    if (slicingsLeft) slicingCleanup(c);
    if (slicings.length > 0) inBackground(c, notifySlicingsEnded(pushContext(c), slicings));
    // The events before the failed one are applied and stay so; the answer still has to make the bridge repeat.
    if (failure !== null) throw failure;
    return c.json({ results }, 200);
  },
  async (result, c) => {
    if (result.success) return;
    const ids = await idsOfBody(c, 'events');
    const results = ids ? await repeatedEvents(c.env.DB, ids) : null;
    if (!results) throw zodToAppError(result.error);
    return c.json({ results }, 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/bridge/bookings',
    tags,
    summary: 'Filament used, per spool',
    description:
      `Only the bridge deducts filament: one booking per spool and print (at most ` +
      `${BRIDGE_LIMITS.bookings_per_call} a call) – per filament of the file, and one more for every further ` +
      'spool that was in its slot during the print (a spool swapped in after a run-out), each with its own `id`. ' +
      'Each is stored and taken off the spool in one transaction, ' +
      'never below 0, the gross weight of the spool follows; the sums go into the request (`filament_used_g`, ' +
      '`filament_cost_eur`, `filament_deducted`). A booking without a spool (`spool_id: null`) and one for a ' +
      'spool that no longer exists are stored without a deduction. A repeat with the same `id` books nothing. ' +
      'The status of the answer says it all: 200 – every booking is done with; 400 – a booking does not fit and ' +
      'never will; 5xx – send the call again.',
    request: { headers: IdempotencyHeaderSchema, body: jsonBody(BridgeBookingsSchema) },
    responses: {
      200: jsonContent(BridgeBookingResultsSchema, 'One result per booking; each of them is final'),
      400: errorResponses[400],
      403: forbiddenResponse,
      500: failedResponse,
    },
  }),
  async (c) => {
    const bookings = withIds(
      c.req.valid('json').bookings,
      'bookings',
      c.req.valid('header')['idempotency-key'],
    );
    return c.json({ results: await receiveBookings(c.env.DB, bookings) }, 200);
  },
  async (result, c) => {
    if (result.success) return;
    const ids = await idsOfBody(c, 'bookings');
    const results = ids ? await repeatedBookings(c.env.DB, ids) : null;
    if (!results) throw zodToAppError(result.error);
    return c.json({ results }, 200);
  },
);

const ProgressParamsSchema = z.object({
  request_id: z.coerce
    .number()
    .int()
    .positive()
    .meta({ description: 'The request (the id of the job in this app)', example: 7 }),
});

app.openapi(
  createRoute({
    method: 'put',
    path: '/api/bridge/requests/{request_id}/progress',
    tags,
    summary: 'Latest progress of a request',
    description:
      'The snapshot of the running job of a request, for its owner and admins (`machine.progress` in ' +
      `\`GET /api/jobs/{id}\`). At most one every ${BRIDGE_LIMITS.progress_interval_seconds} s per request, and ` +
      'one at once when `state` changes. Only the latest is kept; an older one is not stored. Never repeated by ' +
      'the bridge.',
    request: { params: ProgressParamsSchema, body: jsonBody(BridgeProgressSchema) },
    responses: {
      200: jsonContent(BridgeProgressResultSchema, 'Stored, or why not'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { request_id: requestId } = c.req.valid('param');
    return c.json(await storeProgress(c.env.DB, requestId, c.req.valid('json')), 200);
  },
);

// The model files of a request, for slicing (AP-60). Read only; the bridge fetches a copy.

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/bridge/requests/{request_id}/files',
    tags,
    summary: 'The model files of a request',
    description:
      'The model files of a 3D request that are not deleted, for the bridge to slice; photos and documents are ' +
      'not listed. An empty list is an answer. 404 when the request does not exist or is a paper request.',
    request: { params: ProgressParamsSchema },
    responses: {
      200: jsonContent(BridgeRequestFilesSchema, 'The model files'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { request_id: requestId } = c.req.valid('param');
    return c.json({ files: await listModelFiles(c.env.DB, requestId) }, 200);
  },
);

const FileParamsSchema = ProgressParamsSchema.extend({
  file_id: z.coerce
    .number()
    .int()
    .positive()
    .meta({ description: 'A model file of that request (`id` in the list)', example: 12 }),
});

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/bridge/requests/{request_id}/files/{file_id}',
    tags,
    summary: 'The bytes of a model file',
    description:
      'The file as it was uploaded, streamed from storage; never a redirect. `Content-Length` is its size, there ' +
      'is no `Content-Encoding`, and `Cache-Control: private, no-store, no-transform`. 404 when the request does ' +
      'not exist or is a paper request, and when the file does not exist, belongs to another request, is ' +
      'deleted or is no model.',
    request: { params: FileParamsSchema },
    responses: {
      200: {
        description: 'The file',
        content: { 'application/octet-stream': { schema: z.string().meta({ format: 'binary' }) } },
      },
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { request_id: requestId, file_id: fileId } = c.req.valid('param');
    const file = await findModelFile(c.env.DB, requestId, fileId);
    const object = await c.env.FILES.get(file.r2_key);
    if (!object) throw notFound((m) => m.errors.fileNotFound);
    // The body is R2's stream of known length: the Worker passes it on without reading it, and the runtime sends
    // it with this length. `no-transform` keeps the edge from compressing it, which would drop the length (the
    // bridge refuses a file that is too large by its `Content-Length`, before it reads a byte).
    return new Response(object.body, {
      headers: {
        'Content-Type': file.content_type || 'application/octet-stream',
        'Content-Length': String(object.size),
        'Content-Disposition': contentDisposition('attachment', file.filename),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store, no-transform',
      },
    });
  },
);

// The bridge's control channel (camera contract 1, docs/CAMERA_CHANNEL.md in the umbrella repo): a WebSocket the
// bridge opens and the BridgeHub object accepts. General: its first area is the camera (routes/camera.ts). No OpenAPI
// route, as it has no JSON answer; listed in docs/API.md.
app.get('/api/bridge/channel', async (c) => {
  if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket')
    return c.json({ error: { code: 'validation_error', message: 'Expected a WebSocket upgrade.' } }, 426);
  return c.env.BRIDGE_HUB.get(c.env.BRIDGE_HUB.idFromName('printer')).fetch(c.req.raw);
});

export default app;
