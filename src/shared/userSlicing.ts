// Slicing for users (docs/SLICING_CHANNEL.md in the umbrella repo): a person with the permission `slicing.own`
// slices their own 3D request through the app; the bridge slices over its control channel and reports the end as the
// event `slicing_ended` (docs/BRIDGE_APP_CHANNEL.md, section 4.6) with the preview uploaded before it (section 13).
// The messages of the channel's area `slicing`, the event, and the app's own API for it. The same in client and
// Worker; the client imports types and the pure helpers only.

import { z } from 'zod';

/** The feature the bridge names in `hello` when it slices for the app. */
export const SLICING_FEATURE = 'slicing';

/** Limits of the contract (section 5) and of the app. */
export const USER_SLICING_LIMITS = {
  /** Slicings per person and day (admins: none). */
  per_day: 20,
  /**
   * A slicing the bridge began longer ago than this – or never answered – ends as `timeout` at the app; the bridge's
   * own limit is 16 minutes. The time in the bridge's line does not count.
   */
  open_ms: 30 * 60_000,
  /** One that still waits in the line after so long ends as well: no bridge came back for it. */
  waiting_ms: 24 * 60 * 60_000,
  /** The page asks this often while a slicing is under way. */
  poll_ms: 2_000,
  /** The largest preview the bridge may upload (gzipped). */
  preview_bytes: 8 * 1024 * 1024,
  /** At most this many ids in one `slicing.sync`. */
  sync_max: 50,
} as const;

/** The states of a slicing in the app: `requested` until the bridge says more; `discarded` once no longer wanted. */
export const USER_SLICING_STATUSES = [
  'requested',
  'waiting',
  'fetching',
  'slicing',
  'importing',
  'done',
  'failed',
  'cancelled',
  'discarded',
] as const;
export type UserSlicingStatus = (typeof USER_SLICING_STATUSES)[number];
export const OPEN_SLICING_STATUSES = ['requested', 'waiting', 'fetching', 'slicing', 'importing'] as const;

export function isOpenSlicing(status: UserSlicingStatus): boolean {
  return (OPEN_SLICING_STATUSES as readonly string[]).includes(status);
}

/** Why a result counts as outdated: something changed after it was sliced. */
export const SLICING_OUTDATED_REASONS = ['spool_changed', 'file_deleted', 'request_changed'] as const;
export type SlicingOutdatedReason = (typeof SLICING_OUTDATED_REASONS)[number];

const timestamp = z.string();
const Degrees = z.number().min(-360).max(360);
export const SlicingRotationSchema = z.object({ x: Degrees, y: Degrees, z: Degrees });
export type SlicingRotation = z.infer<typeof SlicingRotationSchema>;

// ---------------------------------------------------------------------------------------------------------------
// The channel (area `slicing`)

export const SlicingProfileSchema = z.object({
  id: z.string().min(1).max(300),
  name: z.string().max(300),
  layer_height_mm: z.number().positive().nullable(),
  variant: z.string().max(64).nullable(),
  tree_supports: z.boolean().nullable(),
  supports: z.boolean(),
});
export type SlicingCatalogProfile = z.infer<typeof SlicingProfileSchema>;

const NozzleSchema = z.object({ diameter_mm: z.number().positive(), flow: z.string().max(32) });

export const SlicingCatalogMessageSchema = z.object({
  type: z.literal('slicing.catalog'),
  available: z.boolean(),
  reason: z.string().max(64).nullable(),
  nozzle: NozzleSchema.nullable(),
  plate_type: z.string().max(64).nullable(),
  max_model_bytes: z.number().int().min(0),
  mock: z.boolean(),
  profiles: z.array(SlicingProfileSchema).max(100),
});

export const SLICING_CHANNEL_STATUSES = [
  'waiting',
  'fetching',
  'slicing',
  'importing',
  'done',
  'failed',
  'cancelled',
  'unknown',
] as const;

export const SlicingStateMessageSchema = z.object({
  type: z.literal('slicing.state'),
  slicing_id: z.string().max(64),
  status: z.enum(SLICING_CHANNEL_STATUSES),
  position: z.number().int().min(1).nullable(),
  status_since: timestamp.nullable(),
  fetched_bytes: z.number().int().min(0).nullable(),
  total_bytes: z.number().int().min(0).nullable(),
});
export type SlicingStateMessage = z.infer<typeof SlicingStateMessageSchema>;

/**
 * A discard took effect: nothing of the slicing runs or waits on hold at the bridge any more. A bridge up to v0.12.0
 * never says so.
 */
export const SlicingDiscardedMessageSchema = z.object({
  type: z.literal('slicing.discarded'),
  slicing_id: z.string().max(64),
});

/** What the bridge sends in the area `slicing`. */
export const SlicingBridgeMessageSchema = z.discriminatedUnion('type', [
  SlicingCatalogMessageSchema,
  SlicingStateMessageSchema,
  SlicingDiscardedMessageSchema,
]);

export const SlicingFilamentChoiceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('spool'), spool_id: z.number().int().positive() }),
  z.object({
    kind: z.literal('material'),
    material: z.string().trim().min(1).max(50),
    color_hex: z
      .string()
      .regex(/^#[0-9A-Fa-f]{6}$/)
      .nullable(),
  }),
]);
export type SlicingFilamentChoice = z.infer<typeof SlicingFilamentChoiceSchema>;

/** What the app sends in the area `slicing`. */
export type SlicingAppMessage =
  | {
      type: 'slicing.start';
      slicing_id: string;
      request_id: number;
      file_id: number;
      profile_id: string;
      filament: SlicingFilamentChoice;
      rotate: SlicingRotation | null;
      orient: boolean;
      replaces_job_id: number | null;
      user_id: number;
      /**
       * The person is an admin: a person's slicing never takes the place of its job. A bridge up to v0.12.0 ignores
       * it.
       */
      by_admin: boolean;
    }
  | { type: 'slicing.cancel'; slicing_id: string }
  | { type: 'slicing.discard'; slicing_id: string }
  | { type: 'slicing.sync'; open: string[] };

// ---------------------------------------------------------------------------------------------------------------
// The event `slicing_ended` (BRIDGE_APP_CHANNEL.md 4.6)

export const SLICING_ENDED_EVENT = 'slicing_ended';
/** The bridge's code for a person's slicing that is not needed: an admin sliced the model already. No fault. */
export const SLICED_BY_ADMIN = 'sliced_by_admin';

/** A text for reading is cut, never refused: a 400 would park the event at the bridge, and its result with it. */
const Text = (max: number) => z.string().transform((text) => text.slice(0, max));
const Both = z.object({ en: Text(500), de: Text(500) });
const EndedMessage = z.object({ code: z.string().max(64), message: Both, detail: Text(2000).nullable() });
const Amount = z.number().min(0).nullable();

export const SlicingEndedDataSchema = z.object({
  slicing_id: z.string().max(64).nullable(),
  app_slicing_id: z.string().max(64).nullable(),
  origin: z.enum(['admin', 'app']),
  request_id: z.number().int().positive(),
  file_id: z.number().int().positive(),
  filename: Text(255).nullable(),
  status: z.enum(['done', 'failed', 'cancelled']),
  error: EndedMessage.nullable(),
  warnings: z.array(EndedMessage).transform((warnings) => warnings.slice(0, 20)),
  result: z
    .object({
      print_time_seconds: Amount,
      filament_grams: Amount,
      support_grams: Amount,
      filament_meters: Amount,
      layer_count: Amount,
      preview: z.boolean(),
    })
    .nullable(),
  profile: z.object({ id: Text(300), name: Text(300) }).nullable(),
  filament: z
    .object({
      preset: Text(300).nullable(),
      material: Text(50).nullable(),
      color_hex: z.string().max(9).nullable(),
      spool_id: z.number().int().positive().nullable(),
    })
    .nullable(),
  nozzle: z.object({ diameter_mm: z.number().nullable(), flow: z.string().max(32).nullable() }).nullable(),
  plate_type: z.string().max(64).nullable(),
  job_id: z.number().int().positive().nullable(),
  /** The jobs that went from the bridge's queue for this slicing's own; a bridge up to v0.12.0 does not say. */
  replaced_job_ids: z
    .array(z.number().int().positive())
    .transform((ids) => ids.slice(0, 100))
    .optional(),
});
export type SlicingEndedData = z.infer<typeof SlicingEndedDataSchema>;

/** The event as the intake takes it (the base fields as a notice's; `job` is always null). Unknown fields drop. */
export const SlicingEndedEventSchema = z.object({
  id: z.string().min(1).max(64),
  type: z.literal(SLICING_ENDED_EVENT),
  occurred_at: z.string().min(1).max(40),
  expires_at: z.string().min(1).max(40),
  data: SlicingEndedDataSchema,
});
export type SlicingEndedEvent = z.infer<typeof SlicingEndedEventSchema>;

// ---------------------------------------------------------------------------------------------------------------
// The app's API

export const SlicingCatalogSchema = z
  .object({
    connected: z.boolean().meta({ description: 'A bridge that slices for the app is connected' }),
    available: z.boolean().meta({ description: 'A slicing can start now' }),
    reason: z
      .string()
      .nullable()
      .meta({
        description:
          '`null` when available; `offline` (no bridge connected), `nozzle_unknown`, `no_machine_preset`, ' +
          '`plate_unknown`',
      }),
    nozzle: NozzleSchema.nullable(),
    plate_type: z.string().nullable(),
    max_model_bytes: z.number().int().min(0),
    mock: z.boolean(),
    profiles: z.array(SlicingProfileSchema),
    /** How many slicings the person has left today; `null` for admins (no limit). */
    left_today: z.number().int().min(0).nullable(),
  })
  .meta({ id: 'SlicingCatalog' });
export type SlicingCatalog = z.infer<typeof SlicingCatalogSchema>;

export const StartSlicingBodySchema = z
  .object({
    file_id: z.number().int().positive(),
    profile_id: z.string().min(1).max(300),
    filament: SlicingFilamentChoiceSchema,
    rotate: SlicingRotationSchema.nullable().optional(),
    orient: z.boolean().default(false),
  })
  .meta({ id: 'StartSlicing' });
export type StartSlicingBody = z.infer<typeof StartSlicingBodySchema>;

const Message = z.object({ code: z.string(), message: z.string(), detail: z.string().nullable() });

export const UserSlicingSchema = z
  .object({
    id: z.string(),
    request_id: z.number().int().positive(),
    file_id: z.number().int().positive(),
    filename: z.string().nullable(),
    user_id: z.number().int().positive(),
    status: z.enum(USER_SLICING_STATUSES),
    status_since: timestamp,
    created_at: timestamp,
    ended_at: timestamp.nullable(),
    /** While `waiting`: the place in the bridge's line, 1 for the next. */
    position: z.number().int().min(1).nullable(),
    fetched_bytes: z.number().int().min(0).nullable(),
    total_bytes: z.number().int().min(0).nullable(),
    profile: z.object({ id: z.string(), name: z.string() }).nullable(),
    filament: z.object({
      spool_id: z.number().int().positive().nullable(),
      material: z.string().nullable(),
      color_hex: z.string().nullable(),
      preset: z.string().nullable(),
    }),
    rotate: SlicingRotationSchema.nullable(),
    orient: z.boolean(),
    nozzle: z.object({ diameter_mm: z.number().nullable(), flow: z.string().nullable() }).nullable(),
    plate_type: z.string().nullable(),
    result: z
      .object({
        print_time_seconds: z.number().nullable(),
        filament_grams: z.number().nullable(),
        support_grams: z.number().nullable(),
        filament_meters: z.number().nullable(),
        layer_count: z.number().nullable(),
        preview: z.boolean(),
      })
      .nullable(),
    /** Grams × the spool's price per kg, else the material's typical price; an estimate. */
    cost_eur: z.number().nullable(),
    error: Message.nullable(),
    warnings: z.array(Message),
    /** The bridge's job the result became, on hold; `null` before `done`. */
    job_id: z.number().int().positive().nullable(),
    /** The latest result of the request and file. */
    current: z.boolean(),
    outdated: z.enum(SLICING_OUTDATED_REASONS).nullable(),
  })
  .meta({ id: 'UserSlicing' });
export type UserSlicing = z.infer<typeof UserSlicingSchema>;

export const UserSlicingListSchema = z
  .object({ slicings: z.array(UserSlicingSchema) })
  .meta({ id: 'UserSlicingList' });
export type UserSlicingList = z.infer<typeof UserSlicingListSchema>;
