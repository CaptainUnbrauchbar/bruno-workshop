// The bridge → app channel (contract 1): what the bridge sends to /api/bridge/* and what the app answers, and the
// part of a request's detail that shows it (`machine`). The contract is docs/BRIDGE_APP_CHANNEL.md in the umbrella
// repo `bruno`; docs/API.md describes the same calls. Pure zod, no Hono. Not to be confused with bridge.ts, which
// is what the admin's browser reads of the bridge's own API.
//
// A "request" is a row of the app's `jobs`; a "job" here is a machine job of the bridge.

import { z } from 'zod';
import {
  BOOKING_CAUSES,
  BOOKING_STATUSES,
  BRIDGE_LIMITS,
  EVENT_RESULTS,
  FAILURE_CAUSES,
  MACHINE_JOB_STATES,
  PAUSE_CAUSES,
  PRINT_OUTCOMES,
  PROGRESS_STATES,
} from './bridgeRules';
import { ApiTokenKindSchema, JobSchema, JobStatusSchema } from './schemas';

const PositiveIdSchema = z.number().int().positive();
const CountSchema = z.number().int().min(0);

/** The form of an id of the channel: a UUID of any version. Stored in lower case. */
export const CHANNEL_ID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/** A UUID as the bridge makes it for an event or a booking. */
const ChannelIdSchema = z
  .string()
  .regex(CHANNEL_ID_PATTERN)
  .meta({
    description:
      'A UUID the bridge makes when it writes the event or booking into its outbox. A repeat with the same id ' +
      'has no second effect. A call with one item may send it as the header `Idempotency-Key` instead',
    example: '0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6e',
  });

/** ISO 8601 in UTC with `Z`; fractions of a second are accepted and cut off by the service. */
const ChannelTimestampSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/)
  .refine((value) => !Number.isNaN(Date.parse(value)))
  .meta({ description: 'ISO 8601 in UTC, to the second', example: '2026-12-18T14:03:00Z' });

const StoredTimestampSchema = z
  .string()
  .meta({ description: 'ISO 8601 UTC', example: '2026-12-18T14:03:00Z' });

// ---------------------------------------------------------------------------------------------------------
// GET /api/bridge/hello
// ---------------------------------------------------------------------------------------------------------

export const BridgeHelloSchema = z
  .object({
    contract: z.number().int().meta({ description: 'The newest contract the app speaks' }),
    contracts: z.array(z.number().int()).meta({ description: 'All contracts it speaks' }),
    app_version: z.string(),
    now: StoredTimestampSchema.meta({ description: "The app's clock" }),
    token: ApiTokenKindSchema,
    limits: z.object({
      events_per_call: z.number().int(),
      bookings_per_call: z.number().int(),
      body_bytes: z.number().int(),
      progress_interval_seconds: z.number().int(),
      progress_stale_seconds: z.number().int(),
    }),
    event_types: z.array(z.string()).meta({
      description: 'The event types this app acts on; any other comes back as `unsupported`',
    }),
  })
  .meta({ id: 'BridgeHello' });
export type BridgeHello = z.infer<typeof BridgeHelloSchema>;

// ---------------------------------------------------------------------------------------------------------
// POST /api/bridge/events
// ---------------------------------------------------------------------------------------------------------

/**
 * An event as the body is read: what every event has. `job` and `data` are checked per type afterwards (the schemas
 * below), so that an event of a type this app does not know comes back as `unsupported` instead of being refused:
 * a newer bridge must be able to talk to an older app.
 */
export const BridgeEventSchema = z
  .object({
    id: ChannelIdSchema.optional(),
    type: z
      .string()
      .min(1)
      .max(40)
      .meta({
        description:
          'Job events: `job_started`, `job_completed`, `job_failed`, `job_cancelled`, `job_outcome`, `job_removed`. ' +
          'Notices: `print_finished`, `print_failed`, `print_paused`, `hms_error`. Slicing: `slicing_ended`',
        example: 'job_completed',
      }),
    occurred_at: ChannelTimestampSchema,
    expires_at: z.unknown().optional().meta({
      description:
        'Timestamp. Required for a notice; a job event never expires, and one sent with it is ignored',
    }),
    job: z
      .unknown()
      .optional()
      .meta({
        description:
          '`{ id, request_id, filename, plate }`: the machine job. Required with a `request_id` for a job event; ' +
          'null for a notice without a job',
      }),
    data: z.unknown().optional().meta({ description: 'Per type, see docs/API.md' }),
  })
  .meta({
    id: 'BridgeEvent',
    example: {
      id: '0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6e',
      type: 'job_completed',
      occurred_at: '2026-12-18T14:03:00Z',
      job: { id: 41, request_id: 7, filename: 'bracket.gcode.3mf', plate: 1 },
      data: { open_jobs: 0, print_seconds: 5321, energy: null },
    },
  });
export type BridgeEvent = z.infer<typeof BridgeEventSchema>;

export const BridgeEventsSchema = z
  .object({ events: z.array(BridgeEventSchema).min(1).max(BRIDGE_LIMITS.events_per_call) })
  .meta({ id: 'BridgeEvents' });

const jobFields = {
  id: PositiveIdSchema,
  filename: z.string().min(1).max(255),
  plate: z.number().int().min(1),
};
/** The job of a job event: it points to a request. */
const LinkedJobSchema = z.object({ ...jobFields, request_id: PositiveIdSchema });
/** The job of a notice: there may be none, and it may have no request. */
const NoticeJobSchema = z.object({ ...jobFields, request_id: PositiveIdSchema.nullable() }).nullable();

const EnergySchema = z.object({
  wh: z.number().min(0),
  cost_eur: z.number().min(0).nullable().optional(),
  eur_per_kwh: z.number().min(0).nullable().optional(),
});
const secondsField = CountSchema.nullable().optional();
/** The text of the bridge's catalogue for a printer code, in both languages; `null` or absent without one. */
const NoticeMessageSchema = z
  .object({ en: z.string().max(500), de: z.string().max(500) })
  .nullable()
  .optional();
/** A slot of the printer as the bridge names it (the external spool is 255 / 254). */
const BookingSlotSchema = z.object({ ams_id: CountSchema, tray_id: CountSchema });
const endFields = {
  open_jobs: CountSchema,
  print_seconds: secondsField,
  printed_share: z.number().min(0).max(1).nullable().optional(),
  energy: EnergySchema.nullable().optional(),
};

// A job event never expires. An `expires_at` that comes with one is dropped like any field the app does not know:
// refusing it would park the event in the bridge's outbox for good.
const jobEventBase = {
  id: ChannelIdSchema,
  occurred_at: ChannelTimestampSchema,
  job: LinkedJobSchema,
};
const noticeBase = {
  id: ChannelIdSchema,
  occurred_at: ChannelTimestampSchema,
  expires_at: ChannelTimestampSchema,
  job: NoticeJobSchema.optional(),
};

/** Every event type this app acts on, with the fields of its type. Unknown fields are dropped. */
export const TypedBridgeEventSchema = z.discriminatedUnion('type', [
  z.object({
    ...jobEventBase,
    type: z.literal('job_started'),
    data: z.object({ estimated_seconds: secondsField }).nullable().optional(),
  }),
  z.object({ ...jobEventBase, type: z.literal('job_completed'), data: z.object(endFields) }),
  z.object({
    ...jobEventBase,
    type: z.literal('job_failed'),
    data: z.object({ ...endFields, reason: z.string().min(1).max(64) }),
  }),
  z.object({ ...jobEventBase, type: z.literal('job_cancelled'), data: z.object(endFields) }),
  z.object({
    ...jobEventBase,
    type: z.literal('job_outcome'),
    data: z.object({ outcome: z.enum(PRINT_OUTCOMES) }),
  }),
  z.object({
    ...jobEventBase,
    type: z.literal('job_removed'),
    data: z.object({ open_jobs: CountSchema }),
  }),
  z.object({
    ...noticeBase,
    type: z.literal('print_finished'),
    data: z
      .object({ name: z.string().max(255).nullable().optional() })
      .nullable()
      .optional(),
  }),
  z.object({
    ...noticeBase,
    type: z.literal('print_failed'),
    data: z.object({
      reason: z.enum(FAILURE_CAUSES),
      print_error: z.number().int().nullable().optional(),
      message: NoticeMessageSchema,
      name: z.string().max(255).nullable().optional(),
    }),
  }),
  z.object({
    ...noticeBase,
    type: z.literal('print_paused'),
    data: z.object({
      cause: z.enum(PAUSE_CAUSES),
      print_error: z.number().int().nullable().optional(),
      /** What `print_error` means, else the HMS error that explains the pause, in both languages; `null` when the
       * bridge has no text (the code stands alone then). Absent on older bridges. */
      message: NoticeMessageSchema,
      /** With `filament_runout`: the slot that ran out, its spool and how far the print is; absent when not known. */
      runout: z
        .object({
          slot: BookingSlotSchema,
          spool: z.object({ id: PositiveIdSchema, name: z.string().max(255).nullable() }).nullable(),
          percent: z.number().min(0).max(100),
          layer: CountSchema.nullable(),
        })
        .nullable()
        .optional()
        .catch(null),
    }),
  }),
  z.object({
    ...noticeBase,
    type: z.literal('hms_error'),
    data: z.object({
      code: z.string().min(1).max(40),
      message: NoticeMessageSchema,
    }),
  }),
]);
export type TypedBridgeEvent = z.infer<typeof TypedBridgeEventSchema>;
export type BridgeJobEvent = Extract<TypedBridgeEvent, { type: `job_${string}` }>;
export type BridgeNotice = Exclude<TypedBridgeEvent, BridgeJobEvent>;

export const BridgeEventResultSchema = z
  .object({
    id: z.string(),
    result: z.enum(EVENT_RESULTS).meta({
      description:
        'Every result is final: the bridge is done with the event. `applied`: a job event ran its rule. ' +
        '`recorded`: a notice was stored. `ignored`: understood, no effect (`reason`). `expired`: it came after ' +
        '`expires_at`. `unsupported`: this app does not know the type',
    }),
    duplicate: z.boolean().meta({
      description: 'The id was stored before: `result` is that of the first time, nothing happened now',
    }),
    reason: z
      .string()
      .optional()
      .meta({
        description:
          'With `ignored`: `request_not_found`, `request_not_3d`, `request_closed` or `superseded` (a person ' +
          'set the status of the request after the event happened); `slicing_not_found` for a `slicing_ended` of ' +
          'a slicing the app does not hold',
      }),
    request: z
      .object({
        id: PositiveIdSchema,
        status: JobStatusSchema,
        changed: z.boolean().meta({
          description: 'This event changed the status; a repeat says what the first time said',
        }),
      })
      .optional()
      .meta({ description: 'With `applied`: the request afterwards' }),
  })
  .meta({ id: 'BridgeEventResult' });
export type BridgeEventResult = z.infer<typeof BridgeEventResultSchema>;

export const BridgeEventResultsSchema = z
  .object({
    results: z.array(BridgeEventResultSchema).meta({ description: 'One per event, in the order sent' }),
  })
  .meta({ id: 'BridgeEventResults' });

// ---------------------------------------------------------------------------------------------------------
// POST /api/bridge/bookings
// ---------------------------------------------------------------------------------------------------------

/** The part of the print a booking covers, for a print whose spool changed or ran out. */
export const BookingSpanSchema = z
  .object({
    from_percent: z.number().min(0).max(100),
    to_percent: z.number().min(0).max(100),
    from_layer: CountSchema.nullable().meta({
      description: 'The layers printed before it; `null` when not known',
    }),
    to_layer: CountSchema.nullable(),
  })
  .meta({ id: 'BookingSpan', example: { from_percent: 0, to_percent: 62, from_layer: 0, to_layer: 142 } });

/** The run-out that ended the part of a booking. */
export const BookingRunoutSchema = z
  .object({
    occurred_at: ChannelTimestampSchema,
    percent: z.number().min(0).max(100),
    layer: CountSchema.nullable(),
    waited_seconds: CountSchema.nullable().meta({
      description:
        'How long the print stood still: 0 when the printer went on by itself, `null` when it never did',
    }),
    went_on_from: BookingSlotSchema.nullable().meta({
      description: 'The slot the print went on from when it was another one',
    }),
    empty: z
      .boolean()
      .nullable()
      .meta({
        description:
          'What a person answered to "was the spool empty?" while the print ran. `true`: after the grams the rest of ' +
          'the spool is taken off too, so that it has 0 g. `null`: nobody answered, an admin may in the app',
      }),
  })
  .meta({ id: 'BookingRunout' });

export const BridgeBookingSchema = z
  .object({
    id: ChannelIdSchema.optional(),
    job_id: PositiveIdSchema.meta({ description: "The bridge's job" }),
    request_id: PositiveIdSchema.nullable().meta({
      description: 'The request of the job, or null. The spool is booked either way',
    }),
    spool_id: PositiveIdSchema.nullable().meta({
      description:
        'The filament item of the inventory that was in the slot over the span booked; null when the slot had no ' +
        'spool assigned then',
    }),
    grams: z.number().positive().max(10_000).meta({ description: 'Rounded to 0.01 g' }),
    occurred_at: ChannelTimestampSchema.meta({ description: 'When the print ended' }),
    cause: z.enum(BOOKING_CAUSES).meta({ description: 'How the print ended' }),
    share: z
      .number()
      .min(0)
      .max(1)
      .nullable()
      .optional()
      .meta({
        description:
          'How far the print got: 1 for a completed print. The grams of a print without a spool change are the ' +
          "file's grams scaled with it; with a change each booking takes the part of its own span",
      }),
    filament: z
      .object({
        index: z.number().int().min(1),
        material: z.string().max(50).nullable().optional(),
        color_hex: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .nullable()
          .optional(),
      })
      .nullable()
      .optional()
      .meta({ description: 'Which filament of the file; shown where there is no spool' }),
    slot: BookingSlotSchema.nullable()
      .optional()
      .meta({ description: 'The slot it came from (the external spool is 255 / 254)' }),
    span: BookingSpanSchema.nullable().optional().meta({
      description: 'The part of the print it covers; absent for a whole print from one spool',
    }),
    runout: BookingRunoutSchema.nullable().optional().meta({
      description: 'The run-out that ended this part; absent without one',
    }),
  })
  .meta({
    id: 'BridgeBooking',
    example: {
      id: '0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6f',
      job_id: 41,
      request_id: 7,
      spool_id: 7,
      grams: 23.4,
      occurred_at: '2026-12-18T14:03:00Z',
      cause: 'completed',
      share: 1,
      filament: { index: 1, material: 'PETG', color_hex: '#1A1A1A' },
      slot: { ams_id: 0, tray_id: 2 },
    },
  });
export type BridgeBooking = z.infer<typeof BridgeBookingSchema>;

export const BridgeBookingsSchema = z
  .object({ bookings: z.array(BridgeBookingSchema).min(1).max(BRIDGE_LIMITS.bookings_per_call) })
  .meta({ id: 'BridgeBookings' });

export const BridgeBookingResultSchema = z
  .object({
    id: z.string(),
    result: z.enum(BOOKING_STATUSES).meta({
      description:
        'Every result is final: the bridge is done with the booking. `booked`: stored and taken off the spool. ' +
        '`unassigned`: stored without a spool. `spool_missing`: the spool no longer exists (or the id is no ' +
        'filament); stored, nothing deducted',
    }),
    duplicate: z.boolean(),
    spool: z
      .object({ id: PositiveIdSchema, remaining_g: z.number() })
      .optional()
      .meta({ description: 'With `booked`: the spool and what was left on it after this booking' }),
    cost_eur: z.number().nullable().optional().meta({
      description:
        "The grams at the spool's price per kg at the booking; without a price the typical price of the material",
    }),
  })
  .meta({ id: 'BridgeBookingResult' });
export type BridgeBookingResult = z.infer<typeof BridgeBookingResultSchema>;

export const BridgeBookingResultsSchema = z
  .object({
    results: z.array(BridgeBookingResultSchema).meta({ description: 'One per booking, in the order sent' }),
  })
  .meta({ id: 'BridgeBookingResults' });

// ---------------------------------------------------------------------------------------------------------
// PUT /api/bridge/requests/{request_id}/progress
// ---------------------------------------------------------------------------------------------------------

const ProgressStateSchema = z.enum(PROGRESS_STATES).meta({
  id: 'ProgressState',
  description:
    '`preparing` (upload, start, heating), `printing`, `paused`; `finished`, `failed` and `cancelled` are the end ' +
    'of the job',
});

const progressValues = {
  job_id: PositiveIdSchema.meta({ description: "The bridge's job" }),
  state: ProgressStateSchema,
  percent: z.number().int().min(0).max(100).nullable(),
  layer: CountSchema.nullable(),
  total_layers: CountSchema.nullable(),
  remaining_minutes: CountSchema.nullable(),
};

/** The snapshot carries nothing else: no camera, no temperatures, no AMS. Unknown fields are dropped. */
export const BridgeProgressSchema = z
  .object({
    ...progressValues,
    expected_end_at: ChannelTimestampSchema.nullable(),
    captured_at: ChannelTimestampSchema.meta({ description: 'When the bridge read the values' }),
  })
  .meta({
    id: 'BridgeProgress',
    description: 'Unknown values are null, never 0',
    example: {
      job_id: 41,
      state: 'printing',
      percent: 42,
      layer: 120,
      total_layers: 300,
      remaining_minutes: 95,
      expected_end_at: '2026-12-18T15:38:00Z',
      captured_at: '2026-12-18T14:03:00Z',
    },
  });
export type BridgeProgress = z.infer<typeof BridgeProgressSchema>;

export const BridgeProgressResultSchema = z
  .object({
    stored: z.boolean(),
    reason: z
      .enum(['older', 'ended'])
      .optional()
      .meta({
        description:
          'With `stored: false`: `older` – a newer snapshot is stored already; `ended` – the job has ended and ' +
          'this snapshot says it is still running',
      }),
  })
  .meta({ id: 'BridgeProgressResult' });
export type BridgeProgressResult = z.infer<typeof BridgeProgressResultSchema>;

// ---------------------------------------------------------------------------------------------------------
// GET /api/bridge/requests/{request_id}/files (and /files/{file_id}: the bytes of one)
// ---------------------------------------------------------------------------------------------------------

/** A model file of a request, for the bridge to fetch and slice (AP-60). */
export const BridgeRequestFileSchema = z
  .object({
    id: PositiveIdSchema.meta({ description: 'The file; `GET …/files/{id}` gives its bytes' }),
    kind: z.literal('model'),
    filename: z.string().meta({ description: 'The name the person uploaded, with its extension' }),
    content_type: z.string(),
    size: CountSchema.meta({ description: 'Bytes; the `Content-Length` of the download' }),
    created_at: StoredTimestampSchema,
  })
  .meta({ id: 'BridgeRequestFile' });
export type BridgeRequestFile = z.infer<typeof BridgeRequestFileSchema>;

export const BridgeRequestFilesSchema = z
  .object({
    files: z.array(BridgeRequestFileSchema).meta({
      description: 'The model files of the request that are not deleted, oldest first; may be empty',
    }),
  })
  .meta({
    id: 'BridgeRequestFiles',
    example: {
      files: [
        {
          id: 12,
          kind: 'model',
          filename: 'bracket.stl',
          content_type: 'model/stl',
          size: 184684,
          created_at: '2026-12-18T14:03:00Z',
        },
      ],
    },
  });
export type BridgeRequestFiles = z.infer<typeof BridgeRequestFilesSchema>;

// ---------------------------------------------------------------------------------------------------------
// The machine part of a request (GET /api/jobs/{id})
// ---------------------------------------------------------------------------------------------------------

export const MachineProgressSchema = z
  .object({
    ...progressValues,
    expected_end_at: StoredTimestampSchema.nullable(),
    captured_at: StoredTimestampSchema,
    received_at: StoredTimestampSchema.meta({ description: 'When the app got it (its own clock)' }),
    stale: z.boolean().meta({
      description:
        `Not an end state and received more than ${BRIDGE_LIMITS.progress_stale_seconds} s ago: there are no ` +
        'fresh values, do not show these as current',
    }),
  })
  .meta({ id: 'MachineProgress' });
export type MachineProgress = z.infer<typeof MachineProgressSchema>;

export const MachinePrintErrorSchema = z
  .object({
    code: z.number().int().nullable().meta({
      description:
        "The printer's `print_error` (e.g. `50364436`, shown as `0300-8014`); null when it named none",
      example: 50364436,
    }),
    message: z
      .object({ en: z.string(), de: z.string() })
      .nullable()
      .meta({
        description:
          "The text of the bridge's catalogue for the code, or for the HMS entry that stopped the print, in both " +
          'languages; null without one (show the code alone)',
      }),
  })
  .meta({ id: 'MachinePrintError' });
export type MachinePrintError = z.infer<typeof MachinePrintErrorSchema>;

export const MachineJobSchema = z
  .object({
    job_id: PositiveIdSchema,
    filename: z.string().nullable(),
    plate: z.number().int().nullable(),
    state: z.enum(MACHINE_JOB_STATES),
    failure_reason: z.string().nullable(),
    outcome: z.enum(PRINT_OUTCOMES).nullable().meta({
      description: 'What a person said at the plate confirmation',
    }),
    started_at: StoredTimestampSchema.nullable(),
    ended_at: StoredTimestampSchema.nullable(),
    print_seconds: z.number().int().nullable(),
    energy_wh: z.number().nullable(),
    energy_cost_eur: z.number().nullable(),
    print_error: MachinePrintErrorSchema.nullable().meta({
      description:
        "The printer's own reason a failed job failed, from the bridge's notice `print_failed` about it; null " +
        'without such a notice (none came, it came expired, or the failure was the bridge’s, such as ' +
        '`start_timeout`), and for every job that did not fail',
    }),
  })
  .meta({ id: 'MachineJob', description: 'What the bridge reported about one of its jobs for this request' });
export type MachineJob = z.infer<typeof MachineJobSchema>;

/** A run-out on the page of the request: what happened, and the question about the spool. */
export const MachineRunoutSchema = BookingRunoutSchema.extend({
  occurred_at: StoredTimestampSchema,
  corrected_g: z.number().nullable().meta({
    description:
      'What "empty" took off the spool on top of `grams`; `null` when nothing was corrected. For admins only',
  }),
  answered: z.object({ by: z.string().nullable(), at: StoredTimestampSchema }).nullable().meta({
    description: 'Who answered in the app; `null` for an answer that came with the booking. For admins only',
  }),
  weight_changed: z.boolean().meta({
    description:
      'A person set the spool\'s weight after it ran out: that weight stays, "empty" corrected nothing and an open ' +
      'question is none any more. For admins only (else false)',
  }),
  left_g: z
    .number()
    .nullable()
    .meta({
      description:
        'Set while the question is open (`PUT /api/admin/inventory/bookings/{id}/runout`): what the inventory has on ' +
        'the spool now. `null`: answered, nothing left, its weight set by a person since, no such spool, or read by ' +
        'somebody who is no admin',
    }),
}).meta({ id: 'MachineRunout' });
export type MachineRunout = z.infer<typeof MachineRunoutSchema>;

export const MachineUsageSchema = z
  .object({
    id: z.string().meta({ description: 'The id of the booking' }),
    job_id: PositiveIdSchema,
    spool_id: PositiveIdSchema.nullable(),
    spool_name: z.string().nullable(),
    spool_code: z.string().nullable().meta({
      description: 'Its code now; `null` when the spool is gone. For admins only',
    }),
    material: z.string().nullable(),
    color_hex: z.string().nullable(),
    grams: z.number(),
    cost_eur: z.number().nullable(),
    status: z.enum(BOOKING_STATUSES),
    booked_at: StoredTimestampSchema,
    slot: BookingSlotSchema.nullable(),
    span: BookingSpanSchema.nullable().meta({
      description: 'The part of the print it covers; `null` for a whole print from one spool',
    }),
    runout: MachineRunoutSchema.nullable(),
  })
  .meta({ id: 'MachineUsage', description: 'A filament booking of the bridge for this request' });
export type MachineUsage = z.infer<typeof MachineUsageSchema>;

export const MachineSchema = z
  .object({
    progress: MachineProgressSchema.nullable().meta({
      description: 'The latest progress snapshot of the running job; null when the bridge sent none',
    }),
    jobs: z.array(MachineJobSchema).meta({ description: 'Oldest first' }),
    usage: z.array(MachineUsageSchema).meta({ description: 'Oldest first' }),
    totals: z.object({
      grams: z.number(),
      filament_cost_eur: z.number().nullable(),
      energy_wh: z.number().nullable(),
      energy_cost_eur: z.number().nullable(),
    }),
  })
  .meta({
    id: 'Machine',
    description:
      'What the printer bridge reported for this request: live progress, its machine jobs and the filament used',
  });
export type Machine = z.infer<typeof MachineSchema>;

export const JobDetailSchema = JobSchema.extend({ machine: MachineSchema }).meta({ id: 'JobDetail' });
export type JobDetail = z.infer<typeof JobDetailSchema>;
