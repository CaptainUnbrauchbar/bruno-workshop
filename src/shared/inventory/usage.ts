// The filament bookings of the bridge as the inventory shows them (to-do spool-usage-view): the usage of a spool,
// the bookings that wait for a spool, and assigning one afterwards. Pure zod, no Hono. The bookings themselves come
// in through POST /api/bridge/bookings (docs/BRIDGE_APP_CHANNEL.md in the umbrella repo, section 5).
import { z } from 'zod';

const IdSchema = z.number().int().positive();
const Timestamp = z.string().meta({ description: 'ISO 8601, UTC', example: '2026-12-18T14:03:00Z' });

export const BOOKING_CAUSES = ['completed', 'failed', 'cancelled'] as const;
export const OPEN_BOOKING_STATUSES = ['unassigned', 'spool_missing'] as const;
export type OpenBookingStatus = (typeof OPEN_BOOKING_STATUSES)[number];

/** What every booking row shows: the print it came from. */
const printFields = {
  id: z.string().meta({ description: 'The id the bridge gave the booking' }),
  occurred_at: Timestamp.meta({ description: 'When the print ended' }),
  cause: z.enum(BOOKING_CAUSES).meta({ description: 'How the print ended' }),
  share: z
    .number()
    .nullable()
    .meta({ description: 'The printed share the grams were scaled with (1 for a completed print)' }),
  grams: z.number().meta({ description: 'What the print took from the spool' }),
  request: z.object({ id: IdSchema, title: z.string().nullable() }).nullable().meta({
    description: 'The request of the print; `title` null when it was deleted. Null: a print of no request',
  }),
  job: z.object({ id: IdSchema, filename: z.string().nullable(), plate: z.number().int().nullable() }).meta({
    description: 'The machine job of the bridge; file and plate only where the app heard of the job',
  }),
  slot: z
    .object({ ams_id: z.number().int(), tray_id: z.number().int() })
    .nullable()
    .meta({ description: 'The slot the filament came from (the external spool is 255 / 254)' }),
};

export const SpoolBookingSchema = z
  .object({
    ...printFields,
    cost_eur: z.number().nullable(),
    remaining_before_g: z.number().nullable().meta({ description: 'The net weight of the spool before' }),
    remaining_after_g: z
      .number()
      .nullable()
      .meta({ description: 'After; 0 with less before than `grams`: the spool did not go below 0' }),
    assigned: z.object({ by: z.string().nullable(), at: Timestamp }).nullable().meta({
      description: 'An admin assigned it to this spool afterwards; `by` null once that account is gone',
    }),
    deducted: z.boolean().meta({
      description:
        'Its grams were taken off the spool. False: assigned afterwards without deducting, because the spool ' +
        'was weighed after the print (the weighing holds them already)',
    }),
    corrected_g: z
      .number()
      .nullable()
      .meta({
        description:
          'The spool ran out in this print and was empty: what was taken off on top of `grams` to bring it to 0. ' +
          'Null: nothing was corrected',
      }),
  })
  .meta({ id: 'SpoolBooking' });
export type SpoolBooking = z.infer<typeof SpoolBookingSchema>;

export const SpoolUsageSchema = z
  .object({
    spool_id: IdSchema,
    total_g: z.number().meta({ description: 'The grams of all bookings on this spool' }),
    count: z.number().int().min(0),
    weighed_at: Timestamp.nullable().meta({
      description:
        'When the spool was last weighed (`weigh`, or a gross weight typed in its form); null: never',
    }),
    bookings: z.array(SpoolBookingSchema).meta({ description: 'Newest first' }),
  })
  .meta({
    id: 'SpoolUsage',
    description:
      'What prints took from a spool. Weighings and corrections by hand change the weight as well and are not ' +
      'in this list',
  });
export type SpoolUsage = z.infer<typeof SpoolUsageSchema>;

export const OpenBookingSchema = z
  .object({
    ...printFields,
    status: z.enum(OPEN_BOOKING_STATUSES).meta({
      description:
        '`unassigned`: the slot had no spool; `spool_missing`: the spool it named no longer exists',
    }),
    missing_spool_id: IdSchema.nullable().meta({ description: 'With `spool_missing`: the id it named' }),
    material: z.string().nullable(),
    color_hex: z.string().nullable(),
    filament_index: z.number().int().nullable().meta({ description: 'Which filament of the file' }),
  })
  .meta({ id: 'OpenBooking' });
export type OpenBooking = z.infer<typeof OpenBookingSchema>;

export const OpenBookingListSchema = z
  .object({ bookings: z.array(OpenBookingSchema).meta({ description: 'Newest first' }) })
  .meta({ id: 'OpenBookingList' });
export type OpenBookingList = z.infer<typeof OpenBookingListSchema>;

export const BookingAssignSchema = z
  .object({
    spool_id: IdSchema.meta({ description: 'The filament spool (an item of the inventory)' }),
    deduct: z
      .boolean()
      .default(true)
      .meta({
        description:
          'False: the booking gets its spool and nothing is taken off – for a spool weighed after the print, ' +
          'whose weighing holds those grams already. Default true',
      }),
  })
  .meta({ id: 'BookingAssign' });
export type BookingAssign = z.infer<typeof BookingAssignSchema>;

export const BookingAssignResultSchema = z
  .object({
    spool_id: IdSchema,
    grams: z.number(),
    remaining_before_g: z.number(),
    remaining_after_g: z
      .number()
      .meta({ description: 'Never below 0: less before than `grams` leaves 0, and the answer says so here' }),
    cost_eur: z.number().nullable(),
    deducted: z
      .boolean()
      .meta({ description: 'False when it was recorded without deducting (`deduct: false`)' }),
  })
  .meta({ id: 'BookingAssignResult' });

export const BookingRunoutAnswerSchema = z
  .object({ empty: z.boolean().meta({ description: 'Whether the spool was empty when it ran out' }) })
  .meta({ id: 'BookingRunoutAnswer' });

export const BookingRunoutResultSchema = z
  .object({
    spool_id: IdSchema,
    empty: z.boolean(),
    corrected_g: z.number().nullable().meta({
      description:
        'What was taken off the spool to bring it to 0; null with `empty: false` or `weight_changed`',
    }),
    weight_changed: z.boolean().meta({
      description:
        'It was empty, but a person set its weight after it ran out: that weight stays, nothing was corrected',
    }),
    remaining_g: z.number(),
  })
  .meta({ id: 'BookingRunoutResult' });
export type BookingRunoutResult = z.infer<typeof BookingRunoutResultSchema>;

export const OpenBookingCountSchema = z
  .object({ count: z.number().int().min(0).meta({ description: 'Bookings that wait for a spool' }) })
  .meta({ id: 'OpenBookingCount' });
export type OpenBookingCount = z.infer<typeof OpenBookingCountSchema>;
export type BookingAssignResult = z.infer<typeof BookingAssignResultSchema>;
