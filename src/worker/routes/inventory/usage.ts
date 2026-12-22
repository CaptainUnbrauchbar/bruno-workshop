// The filament bookings of the bridge in the inventory (to-do spool-usage-view): the usage of a spool, the bookings
// that deducted nothing, assigning one to a spool afterwards, and the question a run-out left open. Admins only (/api/admin/*, src/worker/index.ts);
// a bridge token never reaches them (lib/bridgeScope.ts lists what it may call).

import { createRoute, z } from '@hono/zod-openapi';
import {
  BookingAssignResultSchema,
  BookingAssignSchema,
  BookingRunoutAnswerSchema,
  BookingRunoutResultSchema,
  OpenBookingCountSchema,
  OpenBookingListSchema,
  SpoolUsageSchema,
} from '../../../shared/inventory/usage';
import { conflict, notFound, validationError } from '../../lib/errors';
import {
  IdParamSchema,
  createRouter,
  errorResponses,
  forbiddenResponse,
  jsonBody,
  jsonContent,
} from '../../lib/openapi';
import { answerRunout, assignBooking } from '../../services/bridge/bookings';
import { openBookingCount, openBookings, spoolUsage } from '../../services/inventory/usage';

const tags = ['Inventory: Filament usage'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/items/{id}/usage',
    tags,
    summary: 'What prints took from a spool',
    description:
      'The bookings of the printer bridge deducted from this spool, newest first (at most 200; `total_g` and ' +
      '`count` cover all of them): when, which request and file, how many grams, the weight before and after. ' +
      'Weighings and corrections by hand change the weight as well and are not in this list.',
    request: { params: IdParamSchema },
    responses: {
      200: jsonContent(SpoolUsageSchema, 'The usage'),
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const usage = await spoolUsage(c.env.DB, id);
    if (!usage) throw notFound((m) => m.inventory.notASpool(id));
    return c.json(usage, 200);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/bookings/open',
    tags,
    summary: 'Usage without a spool',
    description:
      'Bookings of the printer bridge that deducted nothing: the slot had no spool (`unassigned`), or the spool it ' +
      'named no longer exists (`spool_missing`). Newest first; empty when every booking has its spool.',
    responses: { 200: jsonContent(OpenBookingListSchema, 'The bookings'), 403: forbiddenResponse },
  }),
  async (c) => c.json({ bookings: await openBookings(c.env.DB) }, 200),
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/bookings/open/count',
    tags,
    summary: 'How many bookings wait for a spool',
    description: 'The count of `GET /api/admin/inventory/bookings/open`, for a notice that must stay cheap.',
    responses: { 200: jsonContent(OpenBookingCountSchema, 'The count'), 403: forbiddenResponse },
  }),
  async (c) => c.json({ count: await openBookingCount(c.env.DB) }, 200),
);

const BookingParamSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .meta({ description: 'The id of the booking', example: '0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6e' }),
});

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/inventory/bookings/{id}/assign',
    tags,
    summary: 'Assign a booking to a spool afterwards',
    description:
      'For a booking without a spool: it is deducted from this spool once, by the rule of a booking that came ' +
      'with its spool – never below 0 (`remaining_after_g` is then 0 and `remaining_before_g` less than `grams`), ' +
      'the gross weight and the sums of the request follow – and it records who assigned it. `deduct: false` ' +
      'records it on the spool without taking anything off (the spool was weighed after the print). A booking ' +
      'that has its spool already is a 409: nothing is deducted twice. A spool that is gone, also one deleted at ' +
      'the same moment, is a 400 and leaves the booking open.',
    request: { params: BookingParamSchema, body: jsonBody(BookingAssignSchema) },
    responses: {
      200: jsonContent(BookingAssignResultSchema, 'Deducted'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const { spool_id: spoolId, deduct } = c.req.valid('json');
    const outcome = await assignBooking(c.env.DB, id, spoolId, c.get('user').id, { deduct });
    switch (outcome.result) {
      case 'not_found':
        throw notFound((m) => m.inventory.bookingNotFound);
      case 'already_booked':
        throw conflict((m) => m.inventory.bookingHasSpool);
      case 'not_a_spool':
        throw validationError(
          (m) => m.inventory.notASpool(spoolId),
          [{ path: 'spool_id', message: (m) => m.inventory.notASpool(spoolId) }],
        );
      case 'assigned':
        return c.json(
          {
            spool_id: outcome.spool_id,
            grams: outcome.grams,
            remaining_before_g: outcome.remaining_before_g,
            remaining_after_g: outcome.remaining_after_g,
            cost_eur: outcome.cost_eur,
            deducted: outcome.deducted,
          },
          200,
        );
    }
  },
);

app.openapi(
  createRoute({
    method: 'put',
    path: '/api/admin/inventory/bookings/{id}/runout',
    tags,
    summary: 'Was the spool empty?',
    description:
      'The question of a print whose filament ran out, when nobody answered it at the printer. Yes: what the ' +
      'inventory still has on the spool is taken off, it has 0 g then and its gross weight follows – unless a person ' +
      'set its weight after it ran out: that one stays (`weight_changed`). No: the spool stays as it is. Once: a booking without an open question is a 409 and nothing changes.',
    request: { params: BookingParamSchema, body: jsonBody(BookingRunoutAnswerSchema) },
    responses: {
      200: jsonContent(BookingRunoutResultSchema, 'Answered'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const { empty } = c.req.valid('json');
    const outcome = await answerRunout(c.env.DB, id, empty, c.get('user').id);
    if (outcome.result === 'not_found') throw notFound((m) => m.inventory.bookingNotFound);
    if (outcome.result === 'no_question') throw conflict((m) => m.inventory.bookingNoQuestion);
    return c.json(
      {
        spool_id: outcome.spool_id,
        empty,
        corrected_g: outcome.corrected_g,
        weight_changed: outcome.weight_changed,
        remaining_g: outcome.remaining_g,
      },
      200,
    );
  },
);

export default app;
