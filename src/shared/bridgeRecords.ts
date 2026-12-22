// What the bridge reported, as it travels in the export and the weekly backup (the part `bridge`) and comes back
// through POST /api/admin/bridge-records/import: the inbox of its events, its machine jobs and its filament
// bookings, row for row as the tables hold them (migration 0010).
//
// Not here, on purpose:
// - `bridge_progress`. A snapshot is replaced every 30 seconds and stale after two minutes; after a restore the
//   next one of a running print arrives by itself, and the end of a job is in its machine job.
// - API tokens and with them `api_tokens.kind`. The export never holds tokens; a bridge token is made anew.

import { z } from 'zod';
import { BOOKING_CAUSES, BOOKING_STATUSES, MACHINE_JOB_STATES, PRINT_OUTCOMES } from './bridgeRules';
import { JOB_STATUSES } from './jobs';

/** The id of an event or a booking, a UUID of the bridge; stored in lower case. */
const RecordIdSchema = z
  .string()
  .regex(/^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/)
  .transform((id) => id.toLowerCase());
const IdSchema = z.number().int().positive();
const TimeSchema = z.string().min(1).max(40);
const StatusSchema = z.enum(JOB_STATUSES);

export const BridgeEventRecordSchema = z
  .object({
    id: RecordIdSchema,
    type: z.string().min(1).max(40),
    request_id: IdSchema.nullable(),
    job_id: IdSchema.nullable(),
    occurred_at: TimeSchema,
    received_at: TimeSchema,
    result: z.enum(['applied', 'recorded', 'ignored']),
    reason: z.string().max(64).nullable(),
    status_before: StatusSchema.nullable(),
    status_after: StatusSchema.nullable(),
    payload: z.unknown().meta({ description: 'The event as the app understood it' }),
  })
  .meta({ id: 'BridgeEventRecord', description: 'An event of the bridge the app has acted on (the inbox)' });
export type BridgeEventRecord = z.infer<typeof BridgeEventRecordSchema>;

export const MachineJobRecordSchema = z
  .object({
    request_id: IdSchema,
    job_id: IdSchema,
    filename: z.string().max(255).nullable(),
    plate: z.number().int().nullable(),
    state: z.enum(MACHINE_JOB_STATES),
    failure_reason: z.string().max(64).nullable(),
    outcome: z.enum(PRINT_OUTCOMES).nullable(),
    outcome_at: TimeSchema.nullable(),
    started_at: TimeSchema.nullable(),
    ended_at: TimeSchema.nullable(),
    print_seconds: z.number().int().min(0).nullable(),
    energy_wh: z.number().min(0).nullable(),
    energy_cost_eur: z.number().min(0).nullable(),
    energy_eur_per_kwh: z.number().min(0).nullable(),
    updated_at: TimeSchema,
  })
  .meta({ id: 'MachineJobRecord', description: 'What the app heard about a machine job of a request' });
export type MachineJobRecord = z.infer<typeof MachineJobRecordSchema>;

export const BookingRecordSchema = z
  .object({
    id: RecordIdSchema,
    job_id: IdSchema,
    request_id: IdSchema.nullable(),
    spool_id: IdSchema.nullable(),
    grams: z.number().positive(),
    status: z.enum(BOOKING_STATUSES),
    cause: z.enum(BOOKING_CAUSES),
    share: z.number().min(0).max(1).nullable(),
    spool_name: z.string().nullable(),
    material: z.string().nullable(),
    color_hex: z.string().nullable(),
    price_per_kg: z.number().nullable(),
    cost_eur: z.number().nullable(),
    spool_remaining_before: z.number().nullable(),
    spool_remaining_after: z.number().nullable(),
    filament_index: z.number().int().nullable(),
    ams_id: z.number().int().nullable(),
    tray_id: z.number().int().nullable(),
    // An assignment to a spool afterwards (migration 0013); absent in a backup from before it.
    assigned_by: IdSchema.nullish().meta({
      description:
        'The admin who assigned the booking to its spool afterwards; a restore keeps it only if this database ' +
        'has that user (users are not restored)',
    }),
    assigned_at: TimeSchema.nullish(),
    original_spool_id: IdSchema.nullish(),
    deducted: z.union([z.literal(0), z.literal(1)]).nullish(),
    // The part of the print and its run-out (migration 0018); absent in a backup from before it.
    from_percent: z.number().nullish(),
    to_percent: z.number().nullish(),
    from_layer: z.number().int().nullish(),
    to_layer: z.number().int().nullish(),
    runout_at: TimeSchema.nullish(),
    runout_percent: z.number().nullish(),
    runout_layer: z.number().int().nullish(),
    runout_waited_seconds: z.number().int().nullish(),
    runout_next_ams_id: z.number().int().nullish(),
    runout_next_tray_id: z.number().int().nullish(),
    runout_empty: z.union([z.literal(0), z.literal(1)]).nullish(),
    runout_weight_changed: z.union([z.literal(0), z.literal(1)]).nullish(),
    corrected_g: z.number().nullish(),
    answered_by: IdSchema.nullish(),
    answered_at: TimeSchema.nullish(),
    occurred_at: TimeSchema,
    received_at: TimeSchema,
  })
  .meta({
    id: 'BookingRecord',
    description: 'A filament booking of the bridge, with what it took off its spool',
  });
export type BookingRecord = z.infer<typeof BookingRecordSchema>;

export const BridgeRecordsSchema = z
  .object({
    events: z.array(BridgeEventRecordSchema).meta({ description: 'Oldest first' }),
    jobs: z.array(MachineJobRecordSchema).meta({ description: 'Machine jobs, by request' }),
    bookings: z.array(BookingRecordSchema).meta({ description: 'Oldest first' }),
  })
  .meta({
    id: 'BridgeRecords',
    description:
      'What the printer bridge reported: its events, its machine jobs and its filament bookings. Without the ' +
      'live progress, which is worth nothing a few minutes later.',
  });
export type BridgeRecords = z.infer<typeof BridgeRecordsSchema>;

export const BridgeRecordsImportSchema = z
  .object({
    bridge: BridgeRecordsSchema.optional().meta({
      description: 'The part `bridge` of an export or backup; a file from before it existed has none',
    }),
    jobs: z
      .array(z.object({ id: IdSchema, created_at: z.string() }))
      .optional()
      .meta({
        description:
          'The jobs of the same file. Only `id` and `created_at` are read: a record is linked to its job when ' +
          'this database has that very job',
      }),
  })
  .meta({
    id: 'BridgeRecordsImport',
    description: 'An export or a stored backup of this app; everything else in the file is ignored',
  });
export type BridgeRecordsImport = z.infer<typeof BridgeRecordsImportSchema>;

const countField = z.number().int().min(0);
export const BridgeRecordCountsSchema = z
  .object({ events: countField, jobs: countField, bookings: countField })
  .meta({ id: 'BridgeRecordCounts' });
export type BridgeRecordCounts = z.infer<typeof BridgeRecordCountsSchema>;

export const BridgeRecordsImportResultSchema = z
  .object({
    found: z.boolean().meta({ description: 'The file has a part `bridge`' }),
    imported: BridgeRecordCountsSchema.meta({ description: 'Rows written' }),
    already_there: BridgeRecordCountsSchema.meta({
      description: 'Rows with an id this database has already: left exactly as they are',
    }),
    without_request: BridgeRecordCountsSchema.meta({
      description:
        'Rows whose job is not in this database (another id, or the same id for another job): events and ' +
        'bookings written without the link (also counted in `imported`; one that was already there is not ' +
        'counted here), machine jobs left out',
    }),
  })
  .meta({ id: 'BridgeRecordsImportResult' });
export type BridgeRecordsImportResult = z.infer<typeof BridgeRecordsImportResultSchema>;
