// The bridge hub: one Durable Object of the app (SQLite storage class, so it runs on the Workers Free plan) that
// holds the bridge's control channel (`GET /api/bridge/channel`; camera contract 1, docs/CAMERA_CHANNEL.md in the
// umbrella repo). The channel is general: messages are `<area>.<name>` and a type this object does not know is
// ignored. Its first area is the camera (planned next: `slicing.*`, slicing requests of users), and for it the object
// keeps everything the camera for viewers needs to remember:
//
// - the bridge's WebSocket, accepted with the Hibernation API: an idle channel costs no duration, and Cloudflare
//   answers the bridge's pings without waking the object;
// - the bridge's latest printer status and the state of its publisher;
// - the publication (the publisher's Realtime session, known to the app only);
// - the viewers' leases, from which it tells the bridge which feeds to publish (`camera.start` / `camera.stop`),
//   with 60 s of linger after the last lease of a feed;
// - since when each person watches (ids and times, for a minute after they left), from which it tells the bridge who
//   watches (`camera.viewers`); the names are read from D1 for the message and kept nowhere.
//
// Everything lives in storage, nothing only in memory, so the object may leave memory between any two calls. One
// alarm, set to the next lease expiry or linger end, expires leases (and closes their tracks at the SFU) and stops
// feeds; nothing runs while nobody watches. Who may watch is decided by the routes (routes/camera.ts) before they
// call this object; the object only checks that a lease belongs to the person who asks.

import { DurableObject } from 'cloudflare:workers';
import {
  type AppChannelMessage,
  BridgeChannelMessageSchema,
  CAMERA_FEEDS,
  CAMERA_LIMITS,
  CAMERA_TIMING,
  type CameraFeed,
  type CameraScope,
  type CameraStateMessage,
  CHANNEL_MESSAGE_MAX_BYTES,
  type HeldStatus,
} from '../../shared/realtimeCamera';
import { API_MESSAGES } from '../../shared/i18n/api';
import {
  SLICING_FEATURE,
  SlicingBridgeMessageSchema,
  type SlicingAppMessage,
} from '../../shared/userSlicing';
import type { Bindings } from '../env';
import { createRealtimeClient, realtimeConfig } from './camera/realtime';
import {
  channelViewers,
  followViewing,
  type Person,
  readPeople,
  type Viewing,
  watchingNow,
} from './camera/viewers';
import {
  applyState,
  confirmDiscard,
  deleteGivenUpPreviews,
  failSlicing,
  giveUp,
  maySliceNow,
  openSlicingIds,
  pendingDiscards,
  startMessage,
} from './userSlicing';

const BRIDGE_TAG = 'bridge';
/** Close code for a bridge connection that a newer one replaced. */
export const CLOSE_REPLACED = 4001;

export interface Publication {
  id: string;
  sessionId: string;
  tracks: CameraFeed[];
  since: number;
}

export interface ViewerSession {
  sessionId: string;
  mids: string[];
  publicationId: string;
}

export interface Lease {
  id: string;
  userId: number;
  quality: CameraFeed;
  scope: CameraScope;
  expiresAt: number;
  session: ViewerSession | null;
}

/** The bridge's publisher as it last said, with the app's clock at its arrival. */
export type HeldCameraState = Omit<CameraStateMessage, 'type'> & { received_at: number };

export interface HubSnapshot {
  connected: boolean;
  status: HeldStatus | null;
  camera: HeldCameraState | null;
  publication: Publication | null;
}

interface Demand {
  /** The feeds last told to the bridge. */
  sent: CameraFeed[];
  /** Per feed: wanted until then although no lease of it is left (the linger). */
  linger: Partial<Record<CameraFeed, number>>;
}

export type OpenLeaseResult =
  | { ok: true; lease: Lease; previous: ViewerSession | null; snapshot: HubSnapshot }
  | { ok: false; reason: 'too_many' };

type Leases = Record<string, Lease>;

const K = {
  status: 'status',
  camera: 'camera',
  publication: 'publication',
  leases: 'leases',
  demand: 'demand',
  viewing: 'viewing',
  viewingTold: 'viewingTold',
  features: 'features',
  slicingCatalog: 'slicingCatalog',
} as const;

/** The bridge's latest `slicing.catalog`, with the app's clock at its arrival. */
export type HeldCatalog = {
  available: boolean;
  reason: string | null;
  nozzle: { diameter_mm: number; flow: string } | null;
  plate_type: string | null;
  max_model_bytes: number;
  mock: boolean;
  profiles: {
    id: string;
    name: string;
    layer_height_mm: number | null;
    variant: string | null;
    tree_supports: boolean | null;
    supports: boolean;
  }[];
  /** Missing from an older bridge. */
  model_formats?: string[] | undefined;
  max_filaments?: number | undefined;
  max_copies?: number | undefined;
  max_models?: number | undefined;
  received_at: number;
};

export class BridgeHub extends DurableObject<Bindings> {
  constructor(ctx: DurableObjectState, env: Bindings) {
    super(ctx, env);
    // A text "ping" is answered without waking the object (the bridge uses protocol pings; this is for tools).
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  // ------------------------------------------------------------------------------------------------------------
  // The bridge's channel

  /** The bridge's WebSocket upgrade, handed over by the route after it checked the token. */
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket')
      return new Response('expected a WebSocket upgrade', { status: 426 });
    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];
    for (const old of this.ctx.getWebSockets(BRIDGE_TAG)) {
      try {
        old.close(CLOSE_REPLACED, 'replaced');
      } catch {
        // already closing
      }
    }
    this.ctx.acceptWebSocket(server, [BRIDGE_TAG]);
    // Until the new bridge says how its publisher stands, nothing counts as published, and it speaks no area.
    await this.ctx.storage.delete([K.camera, K.features, K.slicingCatalog]);
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== 'string' || message.length > CHANNEL_MESSAGE_MAX_BYTES) return;
    let raw: unknown;
    try {
      raw = JSON.parse(message);
    } catch {
      return;
    }
    const type = (raw as { type?: unknown } | null)?.type;
    if (typeof type === 'string' && type.startsWith('slicing.')) return this.slicingMessage(ws, raw);
    const parsed = BridgeChannelMessageSchema.safeParse(raw);
    // Unknown types (a newer bridge) and malformed known ones are ignored.
    if (!parsed.success) return;
    const msg = parsed.data;
    const now = Date.now();
    switch (msg.type) {
      case 'hello': {
        await this.ctx.storage.put(K.features, msg.features);
        // Tell the new connection the whole wish at once.
        const demand = await this.demand();
        this.send(ws, demandMessage(demand.sent));
        // Slicing for users: the bridge says what became of the slicings the app holds open.
        if (msg.features.includes(SLICING_FEATURE)) {
          // First what it must not go on with: discards it has not confirmed, however long it was away.
          await this.slicingCleanup();
          this.send(ws, { type: 'slicing.sync', open: await openSlicingIds(this.env.DB) });
        }
        await this.tellViewers(true);
        return;
      }
      case 'printer.status':
        await this.ctx.storage.put<HeldStatus>(K.status, { status: msg.status, received_at: now });
        return;
      case 'camera.state': {
        const { publishing, feeds, error } = msg;
        await this.ctx.storage.put<HeldCameraState>(K.camera, {
          publishing,
          feeds,
          error,
          received_at: now,
        });
        return;
      }
    }
  }

  override async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code === 1005 || code === 1006 ? 1000 : code, 'closed');
    } catch {
      // already closed
    }
    if (!this.connected(ws)) await this.ctx.storage.delete(K.camera);
  }

  override async webSocketError(ws: WebSocket): Promise<void> {
    if (!this.connected(ws)) await this.ctx.storage.delete(K.camera);
  }

  /** Whether a bridge is connected, not counting `except` (the socket that is closing). */
  private connected(except?: WebSocket): boolean {
    return this.ctx.getWebSockets(BRIDGE_TAG).some((ws) => ws !== except && ws.readyState === WebSocket.OPEN);
  }

  // ------------------------------------------------------------------------------------------------------------
  // Slicing for users (docs/SLICING_CHANNEL.md): the catalog is kept here, the states go into D1.

  private async slicingMessage(ws: WebSocket, raw: unknown): Promise<void> {
    const parsed = SlicingBridgeMessageSchema.safeParse(raw);
    if (!parsed.success) return;
    const msg = parsed.data;
    if (msg.type === 'slicing.catalog') {
      const { type: _type, ...catalog } = msg;
      await this.ctx.storage.put<HeldCatalog>(K.slicingCatalog, { ...catalog, received_at: Date.now() });
      return;
    }
    if (msg.type === 'slicing.discarded') {
      const next = await confirmDiscard(this.env.DB, msg.slicing_id);
      if (next) this.send(ws, { type: 'slicing.discard', slicing_id: next });
      return;
    }
    const outcome = await applyState(this.env.DB, msg);
    if (outcome?.action === 'resend') {
      // A start like any other: the person may have lost the right since they asked.
      if (await maySliceNow(this.env.DB, outcome.row.user_id))
        return this.send(ws, startMessage(outcome.row));
      await giveUp(this.env.DB, [outcome.row], 'cancelled', new Date());
      return this.slicingCleanup();
    }
    if (outcome?.action === 'lost') {
      await failSlicing(
        this.env.DB,
        outcome.row.id,
        'bridge_lost',
        { en: API_MESSAGES.en.errors.slicingLost, de: API_MESSAGES.de.errors.slicingLost },
        new Date(),
      );
    }
  }

  /** Whether a bridge that slices for the app is connected, and its latest catalog. */
  async slicingState(): Promise<{ connected: boolean; catalog: HeldCatalog | null }> {
    const [features, catalog] = await Promise.all([
      this.ctx.storage.get<string[]>(K.features),
      this.ctx.storage.get<HeldCatalog>(K.slicingCatalog),
    ]);
    const connected = this.connected() && (features ?? []).includes(SLICING_FEATURE);
    return { connected, catalog: connected ? (catalog ?? null) : null };
  }

  /** Sends a slicing message to the bridge; `false` when none that slices is connected. */
  async sendSlicing(msg: SlicingAppMessage): Promise<boolean> {
    const { connected } = await this.slicingState();
    if (!connected) return false;
    this.broadcastAny(msg);
    return true;
  }

  /**
   * Works off `slicing_cleanup`: deletes the previews nobody opens any more, and tells a connected bridge the
   * discards it has not confirmed, the first 100; each one it confirms lets the next go (`slicingMessage`).
   * Repeating a discard does no harm; an older bridge never confirms.
   */
  async slicingCleanup(): Promise<void> {
    try {
      await deleteGivenUpPreviews(this.env.DB, this.env.FILES);
    } catch (err) {
      console.error('Deleting previews of slicings failed', err);
    }
    if (!(await this.slicingState()).connected) return;
    for (const id of await pendingDiscards(this.env.DB))
      this.broadcastAny({ type: 'slicing.discard', slicing_id: id });
  }

  private broadcastAny(msg: SlicingAppMessage): void {
    for (const ws of this.ctx.getWebSockets(BRIDGE_TAG)) {
      try {
        ws.send(JSON.stringify(msg));
      } catch {
        // A closing socket: the next connection syncs after its hello.
      }
    }
  }

  private send(ws: WebSocket, msg: AppChannelMessage | SlicingAppMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // A closing socket: the next connection gets the wish after its hello.
    }
  }

  private broadcast(msg: AppChannelMessage): void {
    for (const ws of this.ctx.getWebSockets(BRIDGE_TAG)) this.send(ws, msg);
  }

  // ------------------------------------------------------------------------------------------------------------
  // State for the routes

  async snapshot(): Promise<HubSnapshot> {
    const [status, camera, publication] = await Promise.all([
      this.ctx.storage.get<HeldStatus>(K.status),
      this.ctx.storage.get<HeldCameraState>(K.camera),
      this.ctx.storage.get<Publication>(K.publication),
    ]);
    return {
      connected: this.connected(),
      status: status ?? null,
      camera: camera ?? null,
      publication: publication ?? null,
    };
  }

  /** A new publication of the bridge replaces the one before. */
  async setPublication(publication: Publication): Promise<void> {
    await this.ctx.storage.put(K.publication, publication);
  }

  /** Forgets the publication if it is still `id` (a late call never removes a newer one). */
  async clearPublication(id: string): Promise<void> {
    const current = await this.ctx.storage.get<Publication>(K.publication);
    if (current?.id === id) await this.ctx.storage.delete(K.publication);
  }

  // ------------------------------------------------------------------------------------------------------------
  // Leases

  /**
   * Makes a lease, or renews `viewerId` when it is the person's own and has not expired. `previous`: the session of
   * the renewed lease, which the caller closes before it makes a new one.
   */
  async openLease(input: {
    viewerId?: string;
    userId: number;
    quality: CameraFeed;
    scope: CameraScope;
  }): Promise<OpenLeaseResult> {
    const now = Date.now();
    const leases = await this.leases();
    const existing = input.viewerId ? leases[input.viewerId] : undefined;
    let lease: Lease;
    let previous: ViewerSession | null = null;
    if (existing && existing.userId === input.userId && existing.expiresAt > now) {
      previous = existing.session;
      lease = { ...existing, quality: input.quality, scope: input.scope, session: null };
    } else {
      const all = Object.values(leases).filter((l) => l.expiresAt > now);
      if (
        all.length >= CAMERA_LIMITS.total ||
        all.filter((l) => l.userId === input.userId).length >= CAMERA_LIMITS.per_user
      )
        return { ok: false, reason: 'too_many' };
      lease = {
        id: crypto.randomUUID(),
        userId: input.userId,
        quality: input.quality,
        scope: input.scope,
        expiresAt: 0,
        session: null,
      };
    }
    lease.expiresAt = now + CAMERA_TIMING.lease_ms;
    leases[lease.id] = lease;
    if (existing && existing.quality !== lease.quality) {
      // The layout changed: the feed it watched before lingers like any other.
      const demand = await this.demand();
      lingerAfter([existing], leases, now, demand);
      await this.ctx.storage.put(K.demand, demand);
    }
    await this.ctx.storage.put(K.leases, leases);
    await this.update(now);
    return { ok: true, lease, previous, snapshot: await this.snapshot() };
  }

  /** Records the viewer's SFU session on its lease. `false`: the lease is gone (the caller closes the session). */
  async attachSession(viewerId: string, userId: number, session: ViewerSession): Promise<boolean> {
    const leases = await this.leases();
    const lease = leases[viewerId];
    if (!lease || lease.userId !== userId || lease.expiresAt <= Date.now()) return false;
    lease.session = session;
    await this.ctx.storage.put(K.leases, leases);
    return true;
  }

  /** The person's own live lease, or `null`. */
  async lease(viewerId: string, userId: number): Promise<Lease | null> {
    const lease = (await this.leases())[viewerId];
    return lease && lease.userId === userId && lease.expiresAt > Date.now() ? lease : null;
  }

  /** Renews the person's own lease; `null` when there is none (expired or not theirs). */
  async heartbeat(viewerId: string, userId: number): Promise<{ lease: Lease; snapshot: HubSnapshot } | null> {
    const now = Date.now();
    const leases = await this.leases();
    const lease = leases[viewerId];
    if (!lease || lease.userId !== userId || lease.expiresAt <= now) return null;
    lease.expiresAt = now + CAMERA_TIMING.lease_ms;
    await this.ctx.storage.put(K.leases, leases);
    await this.update(now);
    return { lease, snapshot: await this.snapshot() };
  }

  /** Ends the person's own lease and closes its tracks at the SFU. `false`: there was none. */
  async closeLease(viewerId: string, userId: number): Promise<boolean> {
    const now = Date.now();
    const leases = await this.leases();
    const lease = leases[viewerId];
    if (!lease || lease.userId !== userId) return false;
    delete leases[viewerId];
    const demand = await this.demand();
    lingerAfter([lease], leases, now, demand);
    await this.ctx.storage.put({ [K.leases]: leases, [K.demand]: demand });
    await this.closeSessions([lease]);
    await this.update(now);
    return lease.expiresAt > now;
  }

  override async alarm(): Promise<void> {
    await this.update(Date.now());
  }

  private async leases(): Promise<Leases> {
    return (await this.ctx.storage.get<Leases>(K.leases)) ?? {};
  }

  private async demand(): Promise<Demand> {
    return (await this.ctx.storage.get<Demand>(K.demand)) ?? { sent: [], linger: {} };
  }

  /**
   * Expires leases (closing their tracks), works out the feeds wanted, tells the bridge when they changed, and sets
   * the alarm to the next moment something changes by itself.
   */
  private async update(now: number): Promise<void> {
    const leases = await this.leases();
    const demand = await this.demand();
    const expired = Object.values(leases).filter((l) => l.expiresAt <= now);
    if (expired.length > 0) {
      for (const lease of expired) delete leases[lease.id];
      lingerAfter(expired, leases, now, demand);
      await this.ctx.storage.put(K.leases, leases);
      await this.closeSessions(expired);
    }
    const live = Object.values(leases);
    for (const feed of CAMERA_FEEDS) {
      if ((demand.linger[feed] ?? 0) <= now) delete demand.linger[feed];
    }
    const feeds = CAMERA_FEEDS.filter(
      (feed) => live.some((l) => l.quality === feed) || demand.linger[feed] !== undefined,
    );
    if (feeds.join() !== demand.sent.join()) {
      demand.sent = [...feeds];
      this.broadcast(demandMessage(feeds));
    }
    const { viewing, forgetAt } = followViewing(
      (await this.ctx.storage.get<Viewing>(K.viewing)) ?? {},
      live.map((l) => l.userId),
      now,
    );
    await this.ctx.storage.put({ [K.demand]: demand, [K.viewing]: viewing });

    const next = Math.min(
      ...live.map((l) => l.expiresAt),
      ...(forgetAt === null ? [] : [forgetAt]),
      ...Object.values(demand.linger).filter((t): t is number => t !== undefined),
    );
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(next);
    else await this.ctx.storage.deleteAlarm();
    await this.tellViewers();
  }

  /**
   * Tells the bridge who watches when that changed since it was last told (`always`: after its `hello`). The names
   * come from D1, and while it answers other calls may change who watches: so what is sent is worked out from the
   * storage only after the names of everybody in it are there. Never fails a viewer's call: the next heartbeat tries
   * again.
   */
  private async tellViewers(always = false): Promise<void> {
    if (!this.connected()) {
      // The next connection is told everything; until then nothing is left of who watched.
      await this.ctx.storage.delete(K.viewingTold);
      return;
    }
    const people = new Map<string, Person>();
    try {
      for (;;) {
        const watching = watchingNow((await this.ctx.storage.get<Viewing>(K.viewing)) ?? {});
        const key = JSON.stringify(watching);
        if (!always && key === ((await this.ctx.storage.get<string>(K.viewingTold)) ?? '[]')) return;
        const unread = watching.map(([id]) => id).filter((id) => !people.has(id));
        if (unread.length === 0) {
          await this.ctx.storage.put(K.viewingTold, key);
          this.broadcast({ type: 'camera.viewers', viewers: channelViewers(watching, people) });
          return;
        }
        for (const [id, person] of await readPeople(this.env.DB, unread)) people.set(id, person);
      }
    } catch (err) {
      console.warn(
        'Camera: telling the bridge who watches failed:',
        err instanceof Error ? err.name : 'error',
      );
    }
  }

  /** Closes the SFU tracks of leases that ended; a failure is logged, the SFU ends idle sessions by itself. */
  private async closeSessions(ended: Lease[]): Promise<void> {
    const cfg = realtimeConfig(this.env);
    if (!cfg) return;
    const sfu = createRealtimeClient(cfg);
    await Promise.all(
      ended
        .filter((l) => l.session !== null)
        .map((l) =>
          sfu.close(l.session!.sessionId, l.session!.mids).catch((err: unknown) => {
            console.warn('Camera: closing a viewer failed:', err instanceof Error ? err.message : 'error');
          }),
        ),
    );
  }
}

/** Starts the linger of every feed of `ended` that no lease in `left` keeps. */
function lingerAfter(ended: Lease[], left: Leases, now: number, demand: Demand): void {
  for (const lease of ended) {
    if (!Object.values(left).some((l) => l.quality === lease.quality && l.expiresAt > now))
      demand.linger[lease.quality] = Math.max(
        demand.linger[lease.quality] ?? 0,
        now + CAMERA_TIMING.linger_ms,
      );
  }
}

function demandMessage(feeds: readonly CameraFeed[]): AppChannelMessage {
  return feeds.length > 0 ? { type: 'camera.start', feeds: [...feeds] } : { type: 'camera.stop' };
}
