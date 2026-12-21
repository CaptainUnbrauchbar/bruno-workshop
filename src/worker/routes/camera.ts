// The camera for viewers outside the VPN, through Cloudflare Realtime (camera contract 1, docs/CAMERA_CHANNEL.md in
// the umbrella repo). The bridge's control channel itself is in routes/bridge.ts.
//
//   PUT    /api/bridge/camera/publication          the bridge's publisher offers its tracks; the SFU's answer
//   DELETE /api/bridge/camera/publication          the publisher ended
//   POST   /api/camera/viewers                     a viewer: a lease, and the SFU's offer once something is published
//   PUT    /api/camera/viewers/{viewer_id}/answer  the viewer's answer
//   POST   /api/camera/viewers/{viewer_id}/heartbeat   every 15 s; checks the permission again
//   DELETE /api/camera/viewers/{viewer_id}         the viewer leaves
//   GET    /api/camera/status                      the printer's status for viewers
//
// /api/bridge/* is behind `requireBridge`, /api/camera/* behind `requireSession` (src/worker/index.ts): no API token
// ever watches. The Realtime secret stays here; neither the bridge nor a browser sees it.

import { createRoute, z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import {
  CAMERA_TIMING,
  CameraStatusSchema,
  type CameraScope,
  PublicationAnswerSchema,
  PublicationInputSchema,
  ViewerAnswerSchema,
  ViewerHeartbeatSchema,
  ViewerInputSchema,
  ViewerOfferSchema,
} from '../../shared/realtimeCamera';
import { ErrorResponseSchema } from '../../shared/schemas';
import type { AppEnv } from '../env';
import { forbidden, notFound, rateLimited, unavailable } from '../lib/errors';
import { createRouter, errorResponses, jsonBody, jsonContent } from '../lib/openapi';
import { cameraStatusFor, isLive, mayReadStatus, mayWatch } from '../services/camera/access';
import type { BridgeHub, HubSnapshot, Lease } from '../services/bridgeHub';
import {
  createRealtimeClient,
  forRoute,
  isTrackNotYetThere,
  type RealtimeClient,
  realtimeConfig,
  TRACK_NOT_YET_THERE,
} from '../services/camera/realtime';

const tags = ['Camera'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };
const unavailableResponse = {
  description: 'The app has no Realtime secrets (`unavailable`, 503)',
  content: errorContent,
};
const failedResponse = {
  description: 'Realtime refused or failed (`unavailable`, 502)',
  content: errorContent,
};
const deniedResponse = {
  description: 'The person may not watch the camera here (`forbidden`); a viewer then stops for good',
  content: errorContent,
};

function hubOf(c: Context<AppEnv>): DurableObjectStub<BridgeHub> {
  return c.env.BRIDGE_HUB.get(c.env.BRIDGE_HUB.idFromName('printer'));
}

function sfuOf(c: Context<AppEnv>): RealtimeClient {
  const cfg = realtimeConfig(c.env);
  if (!cfg) throw unavailable((m) => m.errors.cameraUnavailable);
  return createRealtimeClient(cfg);
}

const denied = () => forbidden((m) => m.errors.cameraNotAllowed);
const viewerGone = () => notFound((m) => m.errors.cameraViewerNotFound);

// ---------------------------------------------------------------------------------------------------------------
// The bridge

app.openapi(
  createRoute({
    method: 'put',
    path: '/api/bridge/camera/publication',
    tags,
    summary: "The bridge's camera publication",
    description:
      "The bridge's publisher offers its tracks (`1080p`, `720p`); the app makes a Realtime session with them and " +
      'answers with the SFU’s answer. The publication replaces an older one.',
    request: { body: jsonBody(PublicationInputSchema) },
    responses: {
      200: jsonContent(PublicationAnswerSchema, 'The SFU’s answer'),
      400: errorResponses[400],
      502: failedResponse,
      503: unavailableResponse,
    },
  }),
  async (c) => {
    const sfu = sfuOf(c);
    const { sdp, tracks } = c.req.valid('json');
    const answer = await forRoute(() => sfu.publish(sdp, tracks));
    const id = crypto.randomUUID();
    await hubOf(c).setPublication({
      id,
      sessionId: answer.sessionId,
      tracks: tracks.map((t) => t.name),
      since: Date.now(),
    });
    return c.json({ publication_id: id, sdp: answer.sdp }, 200);
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/bridge/camera/publication',
    tags,
    summary: 'The camera publication ended',
    request: { query: z.object({ publication_id: z.string().max(64) }) },
    responses: { 204: { description: 'Forgotten (also when it was not the current one)' } },
  }),
  async (c) => {
    await hubOf(c).clearPublication(c.req.valid('query').publication_id);
    return c.body(null, 204);
  },
);

// ---------------------------------------------------------------------------------------------------------------
// The viewers

const ViewerParamSchema = z.object({ viewer_id: z.string().regex(/^[0-9a-f-]{36}$/) });

/** Closes a viewer's tracks; a failure is logged only (the SFU ends an idle session by itself). */
async function closeQuietly(sfu: RealtimeClient, session: Lease['session']): Promise<void> {
  if (!session) return;
  await sfu.close(session.sessionId, session.mids).catch((err: unknown) => {
    console.warn('Camera: closing a viewer failed:', err instanceof Error ? err.message : 'error');
  });
}

/** Checks the permission; when it no longer holds, ends the lease (and its tracks) and refuses. */
async function checkOrEnd(
  c: Context<AppEnv>,
  scope: CameraScope,
  snapshot: Pick<HubSnapshot, 'status'>,
  viewerId?: string,
): Promise<void> {
  const user = c.get('user');
  if (await mayWatch(c.env.DB, user, scope, snapshot)) return;
  if (viewerId) await hubOf(c).closeLease(viewerId, user.id);
  throw denied();
}

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/camera/viewers',
    tags,
    summary: 'Watch the camera',
    description:
      'Makes a viewer (a lease that keeps the bridge publishing) or renews one’s own `viewer_id`, and answers ' +
      'with the SFU’s offer for the track of the quality, or with `waiting` while nothing is published yet (ask ' +
      'again after `retry_ms` with the `viewer_id`). Session only.',
    request: { body: jsonBody(ViewerInputSchema) },
    responses: {
      200: jsonContent(ViewerOfferSchema, 'The offer, or wait'),
      400: errorResponses[400],
      403: deniedResponse,
      429: { description: 'Too many viewers (`rate_limited`)', content: errorContent },
      502: failedResponse,
      503: unavailableResponse,
    },
  }),
  async (c) => {
    const sfu = sfuOf(c);
    const user = c.get('user');
    const { scope, quality, viewer_id } = c.req.valid('json');
    const hub = hubOf(c);
    await checkOrEnd(c, scope, await hub.snapshot(), viewer_id);
    const opened = await hub.openLease({ viewerId: viewer_id, userId: user.id, quality, scope });
    if (!opened.ok) throw rateLimited((m) => m.errors.cameraTooManyViewers);
    const { lease, previous, snapshot } = opened;
    await closeQuietly(sfu, previous);
    const publication = snapshot.publication;
    const wait = () =>
      c.json({ state: 'waiting' as const, viewer_id: lease.id, retry_ms: CAMERA_TIMING.retry_ms }, 200);
    // Only a feed the bridge reports flowing can be subscribed to: the SFU knows a track once packets arrived on it.
    if (
      !publication ||
      !isLive(snapshot) ||
      !publication.tracks.includes(quality) ||
      !(snapshot.camera?.feeds ?? []).includes(quality)
    )
      return wait();
    let offer: Awaited<ReturnType<RealtimeClient['subscribe']>>;
    try {
      offer = await forRoute(() => sfu.subscribe(publication.sessionId, quality), isTrackNotYetThere);
    } catch (err) {
      if (err === TRACK_NOT_YET_THERE) return wait();
      throw err;
    }
    const kept = await hub.attachSession(lease.id, user.id, {
      sessionId: offer.sessionId,
      mids: offer.mids,
      publicationId: publication.id,
    });
    if (!kept) {
      await closeQuietly(sfu, {
        sessionId: offer.sessionId,
        mids: offer.mids,
        publicationId: publication.id,
      });
      throw viewerGone();
    }
    return c.json(
      {
        state: 'offer' as const,
        viewer_id: lease.id,
        publication_id: publication.id,
        session_id: offer.sessionId,
        sdp: offer.sdp,
      },
      200,
    );
  },
);

app.openapi(
  createRoute({
    method: 'put',
    path: '/api/camera/viewers/{viewer_id}/answer',
    tags,
    summary: 'The viewer’s answer',
    request: { params: ViewerParamSchema, body: jsonBody(ViewerAnswerSchema) },
    responses: {
      204: { description: 'Passed on to the SFU' },
      400: errorResponses[400],
      403: deniedResponse,
      404: { description: 'No such viewer of this person (`not_found`)', content: errorContent },
      502: failedResponse,
      503: unavailableResponse,
    },
  }),
  async (c) => {
    const sfu = sfuOf(c);
    const { viewer_id } = c.req.valid('param');
    const lease = await hubOf(c).lease(viewer_id, c.get('user').id);
    if (!lease?.session) throw viewerGone();
    const session = lease.session;
    await forRoute(() => sfu.answer(session.sessionId, c.req.valid('json').sdp));
    return c.body(null, 204);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/camera/viewers/{viewer_id}/heartbeat',
    tags,
    summary: 'Keep watching',
    description:
      'Every 15 s. Checks the permission again: when it no longer holds, the viewer’s tracks are closed and the ' +
      'answer is 403. A new `publication_id` means the publisher restarted: subscribe again.',
    request: { params: ViewerParamSchema },
    responses: {
      200: jsonContent(ViewerHeartbeatSchema, 'Still watching'),
      403: deniedResponse,
      404: { description: 'No such viewer of this person (`not_found`)', content: errorContent },
      503: unavailableResponse,
    },
  }),
  async (c) => {
    sfuOf(c);
    const user = c.get('user');
    const { viewer_id } = c.req.valid('param');
    const hub = hubOf(c);
    const lease = await hub.lease(viewer_id, user.id);
    if (!lease) throw viewerGone();
    await checkOrEnd(c, lease.scope, await hub.snapshot(), viewer_id);
    const beat = await hub.heartbeat(viewer_id, user.id);
    if (!beat) throw viewerGone();
    const { snapshot } = beat;
    const fed = isLive(snapshot) && (snapshot.camera?.feeds ?? []).includes(lease.quality);
    return c.json(
      {
        state: fed ? ('live' as const) : ('waiting' as const),
        publication_id: isLive(snapshot) ? (snapshot.publication?.id ?? null) : null,
      },
      200,
    );
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/camera/viewers/{viewer_id}',
    tags,
    summary: 'Stop watching',
    request: { params: ViewerParamSchema },
    responses: {
      204: { description: 'Ended; its tracks at the SFU are closed' },
      404: { description: 'No such viewer of this person (`not_found`)', content: errorContent },
    },
  }),
  async (c) => {
    const { viewer_id } = c.req.valid('param');
    if (!(await hubOf(c).closeLease(viewer_id, c.get('user').id))) throw viewerGone();
    return c.body(null, 204);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/camera/status',
    tags,
    summary: 'The printer’s status for camera viewers',
    description:
      'For admins, `camera.always` and `camera.own`. A person with `camera.own` only gets the figures just for a ' +
      'running request of their own; `own_request_id` names it. Never anything of somebody else’s request.',
    responses: {
      200: jsonContent(CameraStatusSchema, 'The status'),
      403: { description: 'No camera permission (`forbidden`)', content: errorContent },
    },
  }),
  async (c) => {
    const user = c.get('user');
    if (!mayReadStatus(user)) throw denied();
    return c.json(await cameraStatusFor(c.env.DB, user, await hubOf(c).snapshot()), 200);
  },
);

export default app;
