// Slicing for users (docs/SLICING_CHANNEL.md in the umbrella repo): a person with `slicing.own` slices their own 3D
// request; the bridge slices over its control channel (the BridgeHub object) and reports the end as `slicing_ended`
// (routes/bridge.ts) with the preview uploaded before it.
//
//   GET  /api/slicing/catalog                    what may be chosen now (the server's presets), and the day's limit
//   GET  /api/slicing/requests/{id}              the slicings of a request
//   POST /api/slicing/requests/{id}              slice a model file of the request
//   GET  /api/slicing/{slicing_id}               one slicing
//   POST /api/slicing/{slicing_id}/cancel        cancel one under way
//   POST /api/slicing/{slicing_id}/discard       the result is not wanted (its job on hold is deleted at the bridge)
//   GET  /api/slicing/{slicing_id}/preview       the layer preview (BLP v1, gzipped)
//   PUT  /api/bridge/slicings/{slicing_id}/preview   the bridge uploads the preview (BRIDGE_APP_CHANNEL.md 13)
//
// /api/slicing/* is behind `requireSession` (src/worker/index.ts): no API token slices. Printing stays the admin's:
// nothing here releases a job.

import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import { API_MESSAGES } from '../../shared/i18n/api';
import { canSliceOwn } from '../../shared/permissions';
import { ErrorResponseSchema } from '../../shared/schemas';
import {
  isOpenSlicing,
  SlicingCatalogSchema,
  StartSlicingBodySchema,
  USER_SLICING_LIMITS,
  UserSlicingListSchema,
  UserSlicingSchema,
} from '../../shared/userSlicing';
import type { AppEnv } from '../env';
import { inBackground } from '../lib/background';
import {
  conflict,
  forbidden,
  notFound,
  payloadTooLarge,
  rateLimited,
  unavailable,
  validationError,
} from '../lib/errors';
import { requestLanguage } from '../lib/language';
import { createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import type { BridgeHub } from '../services/bridgeHub';
import { listModelFiles } from '../services/bridge/files';
import { findSpool } from '../services/inventory/spools';
import { getVisibleJob } from '../services/jobs';
import {
  cancelRequested,
  currentResult,
  discardSlicings,
  failSlicing,
  findSlicing,
  insertSlicing,
  markOutdated,
  openSlicingOf,
  previewKey,
  requestSlicings,
  slicingsToday,
  staleOpenSlicings,
  startMessage,
  toApi,
  type SlicingRow,
} from '../services/userSlicing';

const tags = ['Slicing'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };
const forbiddenSlicing = { description: 'Not allowed (`forbidden`)', content: errorContent };
const offlineResponse = {
  description: 'No bridge that slices for the app is connected (`unavailable`)',
  content: errorContent,
};

export function hubOf(c: Context<AppEnv>): DurableObjectStub<BridgeHub> {
  return c.env.BRIDGE_HUB.get(c.env.BRIDGE_HUB.idFromName('printer'));
}

const IdParamSchema = z.object({ id: z.coerce.number().int().positive().meta({ example: 7 }) });
const SlicingParamSchema = z.object({ slicing_id: z.string().regex(/^[0-9a-f-]{36}$/) });

/** Open slicings that never ended end as `timeout` (looked at whenever slicings are read). */
async function expireStale(c: Context<AppEnv>): Promise<void> {
  const now = new Date();
  for (const row of await staleOpenSlicings(c.env.DB, now)) {
    await failSlicing(
      c.env.DB,
      row.id,
      'timeout',
      { en: API_MESSAGES.en.errors.slicingTimeout, de: API_MESSAGES.de.errors.slicingTimeout },
      now,
    );
  }
}

/** The slicing, if the person may see it: the request's owner or an admin; others get 404. */
async function visibleSlicing(c: Context<AppEnv>, id: string): Promise<SlicingRow> {
  const user = c.get('user');
  const row = await findSlicing(c.env.DB, id);
  if (!row) throw notFound((m) => m.errors.slicingNotFound);
  await getVisibleJob(c.env.DB, user, row.request_id).catch(() => {
    throw notFound((m) => m.errors.slicingNotFound);
  });
  if (user.role !== 'admin' && row.user_id !== user.id) throw notFound((m) => m.errors.slicingNotFound);
  return row;
}

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/slicing/catalog',
    tags,
    summary: 'What may be chosen for a slicing now',
    description:
      'The server presets for the nozzle in the printer, the plate type, the largest model, and how many slicings ' +
      'the person has left today. `connected: false` while no bridge that slices for the app is connected.',
    responses: { 200: jsonContent(SlicingCatalogSchema, 'The catalog'), 403: forbiddenSlicing },
  }),
  async (c) => {
    const user = c.get('user');
    if (!canSliceOwn(user)) throw forbidden((m) => m.errors.slicingNotAllowed);
    const { connected, catalog } = await hubOf(c).slicingState();
    const left =
      user.role === 'admin'
        ? null
        : Math.max(0, USER_SLICING_LIMITS.per_day - (await slicingsToday(c.env.DB, user.id, new Date())));
    return c.json(
      {
        connected,
        available: connected && catalog?.available === true,
        reason: !connected ? 'offline' : (catalog?.reason ?? (catalog ? null : 'offline')),
        nozzle: catalog?.nozzle ?? null,
        plate_type: catalog?.plate_type ?? null,
        max_model_bytes: catalog?.max_model_bytes ?? 0,
        mock: catalog?.mock ?? false,
        profiles: catalog?.profiles ?? [],
        left_today: left,
      },
      200,
    );
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/slicing/requests/{id}',
    tags,
    summary: 'The slicings of a request',
    description: 'The newest first. The request’s owner and admins.',
    request: { params: IdParamSchema },
    responses: { 200: jsonContent(UserSlicingListSchema, 'The slicings'), 404: errorResponses[404] },
  }),
  async (c) => {
    const user = c.get('user');
    const { id } = c.req.valid('param');
    await getVisibleJob(c.env.DB, user, id);
    await expireStale(c);
    const lang = requestLanguage(c);
    const rows = await requestSlicings(c.env.DB, id);
    return c.json({ slicings: rows.map((row) => toApi(row, lang)) }, 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/slicing/requests/{id}',
    tags,
    summary: 'Slice a model of the request',
    description:
      'The owner with `slicing.own` (admins too), while the request waits; an STL model file of it; a server ' +
      'preset of the catalog; a spool of the inventory with filament left, or a material. One under way per ' +
      'person, 20 a day. The result replaces the earlier one of the same file. The bridge slices; the job it ' +
      'becomes waits on hold for an admin.',
    request: { params: IdParamSchema, body: jsonBody(StartSlicingBodySchema) },
    responses: {
      202: jsonContent(UserSlicingSchema, 'Asked for; follow it with GET /api/slicing/{slicing_id}'),
      400: errorResponses[400],
      403: forbiddenSlicing,
      404: errorResponses[404],
      409: { description: 'One of the person’s slicings is under way (`conflict`)', content: errorContent },
      429: { description: 'The day’s slicings are used up (`rate_limited`)', content: errorContent },
      503: offlineResponse,
    },
  }),
  async (c) => {
    const user = c.get('user');
    const { id } = c.req.valid('param');
    const body = c.req.valid('json');
    const job = await getVisibleJob(c.env.DB, user, id);
    if (!canSliceOwn(user) || (user.role !== 'admin' && job.user_id !== user.id))
      throw forbidden((m) => m.errors.slicingNotAllowed);
    if (job.printer !== '3d' || job.status !== 'queued') throw forbidden((m) => m.errors.slicingNotWaiting);
    const file = (await listModelFiles(c.env.DB, id)).find((f) => f.id === body.file_id);
    if (!file || !/\.stl$/i.test(file.filename)) throw validationError((m) => m.errors.slicingNotStl);

    const hub = hubOf(c);
    const { connected, catalog } = await hub.slicingState();
    if (!connected || !catalog) throw unavailable((m) => m.errors.slicingOffline);
    if (!catalog.available) throw unavailable((m) => m.errors.slicingNotAvailable);
    const profile = catalog.profiles.find((p) => p.id === body.profile_id);
    if (!profile) throw validationError((m) => m.errors.slicingProfileUnknown);
    if (catalog.max_model_bytes > 0 && file.size > catalog.max_model_bytes)
      throw validationError((m) => m.errors.slicingNotStl);

    let material: string | null = null;
    let color: string | null = null;
    if (body.filament.kind === 'spool') {
      const spool = await findSpool(c.env.DB, body.filament.spool_id);
      if (!spool) throw validationError((m) => m.errors.slicingSpoolUnknown);
      material = spool.material;
      color = spool.color_hex;
    } else {
      material = body.filament.material;
      color = body.filament.color_hex?.toUpperCase() ?? null;
    }

    await expireStale(c);
    const now = new Date();
    if (await openSlicingOf(c.env.DB, user.id)) throw conflict((m) => m.errors.slicingBusy);
    if (
      user.role !== 'admin' &&
      (await slicingsToday(c.env.DB, user.id, now)) >= USER_SLICING_LIMITS.per_day
    ) {
      throw rateLimited((m) => m.errors.slicingDailyLimit(USER_SLICING_LIMITS.per_day));
    }
    const earlier = await currentResult(c.env.DB, id, body.file_id);
    let row: SlicingRow;
    try {
      row = await insertSlicing(
        c.env.DB,
        {
          id: crypto.randomUUID(),
          requestId: id,
          fileId: body.file_id,
          userId: user.id,
          params: {
            profile_id: profile.id,
            profile_name: profile.name,
            filament: body.filament,
            material,
            color_hex: color,
            rotate: body.orient ? null : (body.rotate ?? null),
            orient: body.orient,
            replaces_job_id: earlier?.job_id ?? null,
          },
        },
        now,
      );
    } catch {
      // The unique index: another start of the same person came in between.
      throw conflict((m) => m.errors.slicingBusy);
    }
    if (!(await hub.sendSlicing(startMessage(row)))) {
      await failSlicing(
        c.env.DB,
        row.id,
        'offline',
        { en: API_MESSAGES.en.errors.slicingOffline, de: API_MESSAGES.de.errors.slicingOffline },
        now,
      );
      throw unavailable((m) => m.errors.slicingOffline);
    }
    return c.json(toApi(row, requestLanguage(c)), 202);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/slicing/{slicing_id}',
    tags,
    summary: 'One slicing',
    request: { params: SlicingParamSchema },
    responses: { 200: jsonContent(UserSlicingSchema, 'The slicing'), 404: errorResponses[404] },
  }),
  async (c) => {
    const { slicing_id } = c.req.valid('param');
    await visibleSlicing(c, slicing_id);
    await expireStale(c);
    const row = (await findSlicing(c.env.DB, slicing_id))!;
    return c.json(toApi(row, requestLanguage(c)), 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/slicing/{slicing_id}/cancel',
    tags,
    summary: 'Cancel a slicing under way',
    description: 'Asked of the bridge; the slicing ends `cancelled` once it says so (not once it imports).',
    request: { params: SlicingParamSchema },
    responses: {
      202: jsonContent(UserSlicingSchema, 'Asked for'),
      404: errorResponses[404],
      409: { description: 'It has ended already (`conflict`)', content: errorContent },
      503: offlineResponse,
    },
  }),
  async (c) => {
    const { slicing_id } = c.req.valid('param');
    const row = await visibleSlicing(c, slicing_id);
    if (!isOpenSlicing(row.status)) throw conflict((m) => m.errors.slicingNotCancellable);
    if (row.status === 'requested') {
      // Never reached the bridge (or the bridge has not answered): the app can end it itself.
      await hubOf(c).sendSlicing({ type: 'slicing.cancel', slicing_id: row.id });
      await cancelRequested(c.env.DB, row.id, new Date());
    } else if (!(await hubOf(c).sendSlicing({ type: 'slicing.cancel', slicing_id: row.id }))) {
      throw unavailable((m) => m.errors.slicingOffline);
    }
    return c.json(toApi((await findSlicing(c.env.DB, row.id))!, requestLanguage(c)), 202);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/slicing/{slicing_id}/discard',
    tags,
    summary: 'Discard a result',
    description:
      'Admins, and the owner while the request waits. The bridge deletes the job of the result while it still ' +
      'waits on hold; a released job stays.',
    request: { params: SlicingParamSchema },
    responses: {
      200: jsonContent(UserSlicingSchema, 'Discarded'),
      403: forbiddenSlicing,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const user = c.get('user');
    const { slicing_id } = c.req.valid('param');
    const row = await visibleSlicing(c, slicing_id);
    const job = await getVisibleJob(c.env.DB, user, row.request_id);
    if (user.role !== 'admin' && job.status !== 'queued') throw forbidden((m) => m.errors.slicingNotWaiting);
    await discard(c, [row]);
    return c.json(toApi((await findSlicing(c.env.DB, row.id))!, requestLanguage(c)), 200);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/slicing/{slicing_id}/preview',
    tags,
    summary: 'The layer preview of a slicing',
    description:
      'The file in the format "bruno layer preview" (BLP v1), sent with `Content-Encoding: gzip`. ' +
      '`Cache-Control: private, max-age=31536000, immutable`: a preview never changes.',
    request: { params: SlicingParamSchema },
    responses: {
      200: { description: 'The preview', content: { 'application/octet-stream': { schema: z.string() } } },
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { slicing_id } = c.req.valid('param');
    const row = await visibleSlicing(c, slicing_id);
    const object = row.preview_key ? await c.env.FILES.get(row.preview_key) : null;
    if (!object) throw notFound((m) => m.errors.slicingNoPreview);
    return new Response(object.body, {
      status: 200,
      // Stored gzipped: passed on as it is, never compressed again.
      encodeBody: 'manual',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'gzip',
        'Content-Length': String(object.size),
        'Cache-Control': 'private, max-age=31536000, immutable',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  },
);

app.openapi(
  createRoute({
    method: 'put',
    path: '/api/bridge/slicings/{slicing_id}/preview',
    tags: ['Bridge'],
    summary: 'The bridge uploads the preview of a slicing',
    description:
      'Before it writes the slicing’s `slicing_ended` (docs/BRIDGE_APP_CHANNEL.md in the umbrella repo, section ' +
      '13): BLP v1, gzipped, `application/octet-stream`, with `Content-Length`, at most 8 MiB. A repeat replaces it.',
    request: { params: SlicingParamSchema },
    responses: {
      204: { description: 'Stored' },
      400: errorResponses[400],
      404: errorResponses[404],
      411: { description: 'No `Content-Length`', content: errorContent },
      413: { description: 'Larger than 8 MiB', content: errorContent },
    },
  }),
  async (c) => {
    const { slicing_id } = c.req.valid('param');
    const row = await findSlicing(c.env.DB, slicing_id);
    if (!row) throw notFound((m) => m.errors.slicingNotFound);
    const length = Number(c.req.header('content-length') ?? NaN);
    if (!Number.isInteger(length) || length <= 0) throw validationError((m) => m.errors.slicingNoPreview);
    if (length > USER_SLICING_LIMITS.preview_bytes)
      throw payloadTooLarge((m) => m.errors.slicingPreviewTooLarge);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.length !== length || bytes[0] !== 0x1f || bytes[1] !== 0x8b)
      throw validationError((m) => m.errors.slicingNoPreview);
    await c.env.FILES.put(previewKey(row.id), bytes, {
      httpMetadata: { contentType: 'application/octet-stream', contentEncoding: 'gzip' },
    });
    return c.body(null, 204);
  },
);

/**
 * The results of a request (or of one file) that are under way or done are no longer wanted: the request was
 * deleted or rejected, it moved to another printer, or the file went. Never throws: the change it follows stands.
 */
export async function discardRequest(c: Context<AppEnv>, requestId: number, fileId?: number): Promise<void> {
  try {
    await discard(c, await wantedSlicings(c, requestId, fileId));
  } catch (err) {
    console.error(`Discarding the slicings of request ${requestId} failed`, err);
  }
}

/** The slicings of a request (or file) under way and its current results. */
export async function wantedSlicings(
  c: Context<AppEnv>,
  requestId: number,
  fileId?: number,
): Promise<SlicingRow[]> {
  return (await requestSlicings(c.env.DB, requestId)).filter(
    (row) =>
      (fileId === undefined || row.file_id === fileId) &&
      (isOpenSlicing(row.status) || (row.status === 'done' && row.superseded === 0)),
  );
}

/** After a request changed: another printer discards its results, another filament makes them outdated. */
export async function afterRequestChange(
  c: Context<AppEnv>,
  job: { id: number; printer: string },
  patch: { printer?: string; spool_id?: number | null; material?: string | null; color_hex?: string | null },
): Promise<void> {
  if (patch.printer !== undefined && job.printer !== '3d') return discardRequest(c, job.id);
  if (patch.spool_id !== undefined || patch.material !== undefined || patch.color_hex !== undefined) {
    await markOutdated(c.env.DB, job.id, 'spool_changed').catch((err: unknown) =>
      console.error(`Marking the slicings of request ${job.id} outdated failed`, err),
    );
  }
}

/** Marks results as no longer wanted, tells the bridge (its job on hold goes) and removes their previews. */
export async function discard(c: Context<AppEnv>, rows: SlicingRow[]): Promise<void> {
  // A request deleted from the queue: its rows are gone, the bridge and R2 still have to hear of it.
  const wanted = rows.filter(
    (row) => row.status !== 'discarded' && row.status !== 'failed' && row.status !== 'cancelled',
  );
  if (wanted.length === 0) return;
  await discardSlicings(c.env.DB, wanted, new Date());
  const hub = hubOf(c);
  for (const row of wanted) await hub.sendSlicing({ type: 'slicing.discard', slicing_id: row.id });
  const keys = wanted.map((row) => row.preview_key).filter((key): key is string => key !== null);
  if (keys.length > 0) inBackground(c, c.env.FILES.delete(keys));
}

export default app;
