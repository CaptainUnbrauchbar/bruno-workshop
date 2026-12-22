// The camera for viewers outside the VPN through Cloudflare Realtime (camera contract 1, docs/CAMERA_CHANNEL.md in
// the umbrella repo): the messages of the control channel between the app's Durable Object and the bridge, the
// bodies of the viewers' endpoints, the timings, and the rule of who may watch the camera of a request. The same in
// client and Worker; the client imports types and the pure helpers only.

import { z } from 'zod';

/** The qualities, as the app's printer camera names them (client/lib/printerCamera.ts) and as the tracks are named. */
export const CAMERA_FEEDS = ['1080p', '720p'] as const;
export type CameraFeed = (typeof CAMERA_FEEDS)[number];
export const CameraFeedSchema = z.enum(CAMERA_FEEDS);

/** Timings of the contract (section 4). */
export const CAMERA_TIMING = {
  /** A viewer sends a heartbeat this often. */
  heartbeat_ms: 15_000,
  /** A lease without a heartbeat expires after this long. */
  lease_ms: 45_000,
  /** The bridge is asked to stop a feed this long after the last lease of it ended. */
  linger_ms: 60_000,
  /** Somebody who watches again within this time goes on watching: the start in `camera.viewers` stays. */
  return_ms: 60_000,
  /** A viewer that is told to wait asks again after this long. */
  retry_ms: 1_000,
  /** The latest status of the bridge counts as fresh this long. */
  status_fresh_ms: 90_000,
  /** The camera of an own request stays open this long after its print ended. */
  own_after_end_ms: 10 * 60_000,
} as const;

/** Leases per person and in all. */
export const CAMERA_LIMITS = { per_user: 8, total: 32 } as const;

// ---------------------------------------------------------------------------------------------------------------
// The control channel (section 2)

export const PRINTER_STATUS_STATES = [
  'idle',
  'preparing',
  'printing',
  'paused',
  'finished',
  'failed',
  'offline',
  'unknown',
] as const;
export type PrinterStatusState = (typeof PRINTER_STATUS_STATES)[number];

/** The states of a job that is under way (the camera of an own request is open). */
export const ACTIVE_JOB_STATES = ['preparing', 'printing', 'paused'] as const;

const count = z.number().int().min(0).nullable();
const timestamp = z.string().datetime({ offset: true });

export const PrinterStatusSchema = z.object({
  state: z.enum(PRINTER_STATUS_STATES),
  percent: z.number().int().min(0).max(100).nullable(),
  layer: count,
  total_layers: count,
  remaining_minutes: count,
  expected_end_at: timestamp.nullable(),
  job_id: z.number().int().positive().nullable(),
  request_id: z.number().int().positive().nullable(),
  filament_hex: z
    .string()
    .regex(/^#[0-9A-F]{6}$/)
    .nullable(),
  captured_at: timestamp,
});
export type PrinterStatus = z.infer<typeof PrinterStatusSchema>;

export const CameraStateMessageSchema = z.object({
  type: z.literal('camera.state'),
  publishing: z.boolean(),
  feeds: z.array(CameraFeedSchema),
  error: z.string().max(64).nullable(),
});
export type CameraStateMessage = z.infer<typeof CameraStateMessageSchema>;

/** What the bridge sends. Other types are ignored (the channel can grow without a new contract). */
export const BridgeChannelMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('hello'),
    contract: z.number().int(),
    bridge_version: z.string().max(64),
    features: z.array(z.string().max(32)).max(32),
  }),
  z.object({ type: z.literal('printer.status'), status: PrinterStatusSchema }),
  CameraStateMessageSchema,
]);
export type BridgeChannelMessage = z.infer<typeof BridgeChannelMessageSchema>;

/** One person who watches through the app, for the badge on the touch panel at the printer. */
export type ChannelViewer = {
  /** `user:<id>`; the app names an admin who watches directly through the bridge the same way. */
  id: string;
  name: string | null;
  admin: boolean;
  /** ISO 8601 in UTC; kept when the person is back within `return_ms`. */
  since: string;
};

/** What the app sends to the bridge. `camera.viewers` is always the whole list, one entry per person. */
export type AppChannelMessage =
  | { type: 'camera.start'; feeds: CameraFeed[] }
  | { type: 'camera.stop' }
  | { type: 'camera.viewers'; viewers: ChannelViewer[] };

/** Largest frame either side reads. */
export const CHANNEL_MESSAGE_MAX_BYTES = 16 * 1024;

export const CAMERA_CONTRACT = 1;

// ---------------------------------------------------------------------------------------------------------------
// The publication (section 3)

const SdpSchema = z
  .string()
  .min(1)
  .max(32 * 1024);

export const PublicationInputSchema = z.object({
  sdp: SdpSchema,
  tracks: z
    .array(z.object({ mid: z.string().min(1).max(16), name: CameraFeedSchema }))
    .min(1)
    .max(CAMERA_FEEDS.length),
});
export type PublicationInput = z.infer<typeof PublicationInputSchema>;

export const PublicationAnswerSchema = z.object({ publication_id: z.string(), sdp: z.string() });
export type PublicationAnswer = z.infer<typeof PublicationAnswerSchema>;

// ---------------------------------------------------------------------------------------------------------------
// The viewers (section 4)

export const CameraScopeSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('request'), request_id: z.number().int().positive() }),
  z.object({ kind: z.literal('printer') }),
]);
export type CameraScope = z.infer<typeof CameraScopeSchema>;

const ViewerIdSchema = z.string().regex(/^[0-9a-f-]{36}$/);

export const ViewerInputSchema = z.object({
  scope: CameraScopeSchema,
  quality: CameraFeedSchema,
  viewer_id: ViewerIdSchema.optional(),
});
export type ViewerInput = z.infer<typeof ViewerInputSchema>;

export const ViewerOfferSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('waiting'), viewer_id: z.string(), retry_ms: z.number().int() }),
  z.object({
    state: z.literal('offer'),
    viewer_id: z.string(),
    publication_id: z.string(),
    session_id: z.string(),
    sdp: z.string(),
  }),
]);
export type ViewerOffer = z.infer<typeof ViewerOfferSchema>;

export const ViewerAnswerSchema = z.object({ sdp: SdpSchema });

export const ViewerHeartbeatSchema = z.object({
  state: z.enum(['live', 'waiting']),
  publication_id: z.string().nullable(),
});
export type ViewerHeartbeat = z.infer<typeof ViewerHeartbeatSchema>;

/** The printer's state as viewers see it: the end of a print counts as `idle`, an unknown state as `offline`. */
export const CAMERA_STATUS_STATES = ['offline', 'idle', 'preparing', 'printing', 'paused'] as const;
export type CameraStatusState = (typeof CAMERA_STATUS_STATES)[number];

/** The bridge's state as a viewer's state. */
export function viewerState(state: PrinterStatusState): CameraStatusState {
  switch (state) {
    case 'preparing':
    case 'printing':
    case 'paused':
    case 'idle':
      return state;
    case 'finished':
    case 'failed':
      return 'idle';
    default:
      return 'offline';
  }
}

export const CameraStatusSchema = z
  .object({
    state: z.enum(CAMERA_STATUS_STATES).meta({
      description: '`offline` while the bridge is not connected or its status is older than 90 s',
    }),
    percent: z.number().int().nullable(),
    layer: z.number().int().nullable(),
    total_layers: z.number().int().nullable(),
    remaining_minutes: z.number().int().nullable(),
    expected_end_at: z.string().nullable(),
    filament_hex: z.string().nullable().meta({
      description: 'The colour of the filament printing now as `#RRGGBB` (uppercase), or `null`',
    }),
    own_request_id: z.number().int().nullable().meta({
      description: "The running job's request when it is the asker's own, else `null`",
    }),
    live: z.boolean().meta({ description: 'The publication is up: a viewer can subscribe now' }),
    captured_at: z.string().nullable().meta({
      description: "When the bridge read the values (the bridge's clock), `null` when no status came yet",
    }),
    updated_at: z
      .string()
      .nullable()
      .meta({ description: "When the app received the status (the app's clock)" }),
    stale: z.boolean(),
  })
  .meta({ id: 'CameraStatus' });
export type CameraStatus = z.infer<typeof CameraStatusSchema>;

// ---------------------------------------------------------------------------------------------------------------
// Who may watch (section 5)

/** The latest status of the bridge as the Durable Object holds it. */
export interface HeldStatus {
  status: PrinterStatus;
  /** The app's clock at its arrival, milliseconds. */
  received_at: number;
}

/** What the app has stored about a request's jobs (D1 `bridge_progress`, `bridge_jobs`). */
export interface RequestMachineFacts {
  progress: { state: string; received_at: string } | null;
  /** The latest `ended_at` of a job of the request, or `null`. */
  last_job_end: string | null;
}

const isActive = (state: string) => (ACTIVE_JOB_STATES as readonly string[]).includes(state);

/**
 * Whether the camera of request `requestId` is open for its owner with `camera.own`: while its job is under way, and
 * until 10 minutes after its print ended (section 5 of the contract). The owner check is the caller's.
 */
export function ownRequestCameraOpen(
  requestId: number,
  live: HeldStatus | null,
  facts: RequestMachineFacts,
  now: number,
): boolean {
  const t = CAMERA_TIMING;
  if (
    live &&
    live.status.request_id === requestId &&
    isActive(live.status.state) &&
    now - live.received_at < t.status_fresh_ms
  )
    return true;
  if (facts.progress) {
    const received = Date.parse(facts.progress.received_at);
    // Under way (within 10 minutes of its last word) or ended less than 10 minutes ago: both by the same window.
    if (Number.isFinite(received) && now - received < t.own_after_end_ms) return true;
  }
  if (facts.last_job_end) {
    const ended = Date.parse(facts.last_job_end);
    if (Number.isFinite(ended) && now - ended < t.own_after_end_ms) return true;
  }
  return false;
}

/** Whether the bridge's latest status is fresh: received recently, with the channel up. */
export function isStatusFresh(held: HeldStatus | null, connected: boolean, now: number): boolean {
  return held !== null && connected && now - held.received_at < CAMERA_TIMING.status_fresh_ms;
}
