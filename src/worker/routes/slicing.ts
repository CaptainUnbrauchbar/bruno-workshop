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
import { ErrorResponseSchema, type Job } from '../../shared/schemas';
import { piecesOf, sliceableFormat, SLICING_OLD_BRIDGE } from '../../shared/slicing';
import {
  isOpenSlicing,
  SlicingCatalogSchema,
  StartSlicingBodySchema,
  USER_SLICING_LIMITS,
  UserSlicingListSchema,
  UserSlicingSchema,
  type SlicingFilamentChoice,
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
  cancelNotBegun,
  cancelUnlessAllowed,
  currentResult,
  endedByApp,
  failSlicing,
  findSlicing,
  giveUp,
  hasSlicingUnderWay,
  insertSlicing,
  markOutdated,
  printsFile,
  previewKey,
  requestSlicings,
  slicingsToday,
  staleOpenSlicings,
  startMessage,
  toApi,
  wantsPreview,
  type SlicingParams,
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

/**
 * Has the hub work off what is left of slicings nobody wants (`slicing_cleanup`), after the answer. Never fails the
 * change it follows: what is left stays in the table, and the bridge hears of it after its next `hello`.
 */
export function slicingCleanup(c: Context<AppEnv>): void {
  inBackground(c, hubOf(c).slicingCleanup());
}

/**
 * Slicings that never ended end as `timeout` (looked at whenever slicings are read), and the bridge is told to stop
 * them. Should one bring its result all the same, that is taken.
 */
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
    await hubOf(c).sendSlicing({ type: 'slicing.cancel', slicing_id: row.id });
  }
}

/** The slicing, if the person may see it: the request's owner, whoever started it, or an admin; others get 404. */
async function visibleSlicing(c: Context<AppEnv>, id: string): Promise<SlicingRow> {
  const user = c.get('user');
  const row = await findSlicing(c.env.DB, id);
  if (!row) throw notFound((m) => m.errors.slicingNotFound);
  await getVisibleJob(c.env.DB, user, row.request_id).catch(() => {
    throw notFound((m) => m.errors.slicingNotFound);
  });
  return row;
}

/** The slicing, if the person may end it: theirs, or an admin. The request's owner sees an admin's, no more. */
async function ownSlicing(c: Context<AppEnv>, id: string): Promise<SlicingRow> {
  const user = c.get('user');
  const row = await visibleSlicing(c, id);
  if (user.role !== 'admin' && row.user_id !== user.id) throw forbidden((m) => m.errors.slicingNotYours);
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
        model_formats: [...(catalog?.model_formats ?? SLICING_OLD_BRIDGE.model_formats)],
        max_filaments: catalog?.max_filaments ?? SLICING_OLD_BRIDGE.max_filaments,
        max_copies: catalog?.max_copies ?? SLICING_OLD_BRIDGE.max_copies,
        max_models: catalog?.max_models ?? SLICING_OLD_BRIDGE.max_models,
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
      'The owner with `slicing.own` (admins too), while the request waits; an STL of it, or a plate of an ' +
      'unsliced 3MF project (`model_formats` of the catalog); a server preset of the catalog; a spool of the ' +
      'inventory with filament left, or a material – one for everything, or one per colour of the project. The ' +
      'bridge reads the project itself and decides. Further STLs of the request (`others`) can share the plate of an ' +
      'STL. One under way per person, 20 a day. The result replaces the ' +
      'earlier one of the same file and plate, but never an admin’s: then it ends `failed` with ' +
      '`sliced_by_admin`. The bridge slices; the job it becomes waits on hold for an admin.',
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
    const files = await listModelFiles(c.env.DB, id);
    const file = files.find((f) => f.id === body.file_id);
    const format = file ? sliceableFormat(file.filename) : null;
    if (!file || !format) throw validationError((m) => m.errors.slicingNotAModel);

    const hub = hubOf(c);
    const { connected, catalog } = await hub.slicingState();
    if (!connected || !catalog) throw unavailable((m) => m.errors.slicingOffline);
    if (!catalog.available) throw unavailable((m) => m.errors.slicingNotAvailable);
    const profile = catalog.profiles.find((p) => p.id === body.profile_id);
    if (!profile) throw validationError((m) => m.errors.slicingProfileUnknown);
    if (!(catalog.model_formats ?? SLICING_OLD_BRIDGE.model_formats).some((known) => known === format))
      throw validationError((m) => m.errors.slicingNoProjects);
    if (catalog.max_model_bytes > 0 && file.size > catalog.max_model_bytes)
      throw validationError((m) => m.errors.slicingModelTooLarge);
    // An STL has neither plates nor colours.
    if (format === 'stl' && (body.filaments || body.plate != null))
      throw validationError((m) => m.errors.slicingNotAProject);
    const mostCopies = catalog.max_copies ?? SLICING_OLD_BRIDGE.max_copies;
    const wanted = body.others ?? [];
    const pieces = piecesOf(body.copies, wanted);
    if (pieces > mostCopies) throw validationError((m) => m.errors.slicingTooManyCopies(mostCopies));
    const mostModels = catalog.max_models ?? SLICING_OLD_BRIDGE.max_models;
    if (wanted.length + 1 > mostModels)
      throw validationError((m) => m.errors.slicingTooManyModels(mostModels));
    const others = wanted.map(({ file_id, copies }) => {
      const other = files.find((f) => f.id === file_id);
      if (format !== 'stl' || !other || sliceableFormat(other.filename) !== 'stl')
        throw validationError((m) => m.errors.slicingOthersNotStl);
      return { file_id, filename: other.filename, copies, size: other.size };
    });
    if (
      others.length > 0 &&
      catalog.max_model_bytes > 0 &&
      others.reduce((all, other) => all + other.size, file.size) > catalog.max_model_bytes
    )
      throw validationError((m) => m.errors.slicingModelsTooLarge);
    const plate = body.plate ?? null;

    const lookOf = async (choice: SlicingFilamentChoice) => {
      if (choice.kind === 'material')
        return { material: choice.material, color_hex: choice.color_hex?.toUpperCase() ?? null };
      const spool = await findSpool(c.env.DB, choice.spool_id);
      if (!spool) throw validationError((m) => m.errors.slicingSpoolUnknown);
      return { material: spool.material, color_hex: spool.color_hex };
    };
    const filaments: NonNullable<SlicingParams['filaments']> = [];
    for (const { colour, filament } of body.filaments ?? [])
      filaments.push({ colour, filament, ...(await lookOf(filament)) });
    // The bridge counts them the same way, and refuses mixed materials by the presets it finds.
    const different = new Set(
      filaments.map(({ filament, material, color_hex }) =>
        filament.kind === 'spool' ? `spool ${filament.spool_id}` : `${material} ${color_hex}`,
      ),
    ).size;
    const most = catalog.max_filaments ?? SLICING_OLD_BRIDGE.max_filaments;
    if (different > most) throw validationError((m) => m.errors.slicingTooManyFilaments(most));
    const first = body.filament ?? filaments[0]!.filament;
    const look = await lookOf(first);

    await expireStale(c);
    const now = new Date();
    if (await hasSlicingUnderWay(c.env.DB, user.id, now)) throw conflict((m) => m.errors.slicingBusy);
    if (
      user.role !== 'admin' &&
      (await slicingsToday(c.env.DB, user.id, now)) >= USER_SLICING_LIMITS.per_day
    ) {
      throw rateLimited((m) => m.errors.slicingDailyLimit(USER_SLICING_LIMITS.per_day));
    }
    const earlier = await currentResult(c.env.DB, id, body.file_id, plate);
    let row: SlicingRow;
    try {
      row = await insertSlicing(
        c.env.DB,
        {
          id: crypto.randomUUID(),
          requestId: id,
          fileId: body.file_id,
          plate,
          userId: user.id,
          params: {
            profile_id: profile.id,
            profile_name: profile.name,
            filament: first,
            ...look,
            ...(body.filaments ? { filaments } : {}),
            rotate: body.orient ? null : (body.rotate ?? null),
            orient: body.orient,
            copies: body.copies,
            ...(others.length > 0
              ? { others: others.map(({ file_id, filename, copies }) => ({ file_id, filename, copies })) }
              : {}),
            replaces_job_id: earlier?.job_id ?? null,
            by_admin: user.role === 'admin',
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
    description:
      'Whoever started it, and admins. Asked of the bridge; the slicing ends `cancelled` once it says so (not once ' +
      'it imports).',
    request: { params: SlicingParamSchema },
    responses: {
      202: jsonContent(UserSlicingSchema, 'Asked for'),
      403: forbiddenSlicing,
      404: errorResponses[404],
      409: { description: 'It has ended already (`conflict`)', content: errorContent },
      503: offlineResponse,
    },
  }),
  async (c) => {
    const { slicing_id } = c.req.valid('param');
    const row = await ownSlicing(c, slicing_id);
    if (!isOpenSlicing(row.status)) throw conflict((m) => m.errors.slicingNotCancellable);
    const sent = await hubOf(c).sendSlicing({ type: 'slicing.cancel', slicing_id: row.id });
    // The bridge has not answered, or it is away and its line with it: the app can end it itself.
    if (row.status === 'requested' || (row.status === 'waiting' && !sent)) {
      await cancelNotBegun(c.env.DB, row.id, new Date());
    } else if (!sent) {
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
      'Admins, and whoever started it while the request waits. The bridge stops it if it runs, and deletes the job of the ' +
      'result while it still waits on hold; a released job stays. One that ran counts as under way until the ' +
      'bridge has ended it.',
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
    const row = await ownSlicing(c, slicing_id);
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
      'The file in the format "bruno layer preview" (BLP v1), gzipped as the bridge uploaded it ' +
      '(`application/gzip`; the client unpacks it, so that no proxy and no runtime has to keep an encoding). ' +
      '`Cache-Control: private, max-age=31536000, immutable`: a preview never changes.',
    request: { params: SlicingParamSchema },
    responses: {
      200: { description: 'The preview, gzipped', content: { 'application/gzip': { schema: z.string() } } },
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
      headers: {
        'Content-Type': 'application/gzip',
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
      '13): BLP v1, gzipped, `application/octet-stream`, with `Content-Length`, at most 8 MiB. A repeat replaces ' +
      'it. 404 also for one nobody wants any more (cancelled, discarded, replaced).',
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
    if (!row || !wantsPreview(row)) throw notFound((m) => m.errors.slicingNotFound);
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
    // Given up while the bytes were on their way: its cleanup may have run before the file was there.
    const after = await findSlicing(c.env.DB, slicing_id);
    if (!after || !wantsPreview(after)) {
      await c.env.FILES.delete(previewKey(row.id));
      throw notFound((m) => m.errors.slicingNotFound);
    }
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

/** The slicings of a request (or file) whose result is still to come or counts. */
async function wantedSlicings(c: Context<AppEnv>, requestId: number, fileId?: number): Promise<SlicingRow[]> {
  return (await requestSlicings(c.env.DB, requestId)).filter(
    (row) => (fileId === undefined || printsFile(row, fileId)) && wantsPreview(row),
  );
}

/** What a result was sliced for: the request's printer and filament. */
export type SlicedFor = Pick<Job, 'id' | 'printer' | 'spool_id' | 'material' | 'color_hex'>;

/**
 * After a request changed: another printer discards its results, another filament makes them outdated, also what is
 * being sliced. Compared by value: the form sends every field with every edit.
 */
export async function afterRequestChange(
  c: Context<AppEnv>,
  before: SlicedFor,
  after: SlicedFor,
): Promise<void> {
  if (before.printer !== after.printer && after.printer !== '3d') return discardRequest(c, after.id);
  const color = (job: SlicedFor) => job.color_hex?.toUpperCase() ?? null;
  if (
    before.spool_id !== after.spool_id ||
    before.material !== after.material ||
    color(before) !== color(after)
  ) {
    await markOutdated(c.env.DB, after.id, 'spool_changed').catch((err: unknown) =>
      console.error(`Marking the slicings of request ${after.id} outdated failed`, err),
    );
  }
}

/** After a person changed: without the right to slice, or without their account, nothing of theirs goes on. */
export async function afterUserChange(c: Context<AppEnv>, userId: number): Promise<void> {
  try {
    if (await cancelUnlessAllowed(c.env.DB, userId, new Date())) slicingCleanup(c);
  } catch (err) {
    console.error(`Cancelling the slicings of user ${userId} failed`, err);
  }
}

/** Marks results as no longer wanted; the bridge ends or deletes its side, and their previews go. */
async function discard(c: Context<AppEnv>, rows: SlicingRow[]): Promise<void> {
  const wanted = rows.filter((row) => isOpenSlicing(row.status) || endedByApp(row) || row.status === 'done');
  if (wanted.length === 0) return;
  await giveUp(c.env.DB, wanted, 'discarded', new Date());
  slicingCleanup(c);
}

export default app;
