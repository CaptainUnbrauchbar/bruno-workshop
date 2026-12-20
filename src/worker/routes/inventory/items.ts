// HTTP routes for items: validation (zod) → service → JSON. Admins only (/api/admin/*, src/worker/index.ts).

import { createRoute } from '@hono/zod-openapi';
import {
  AdjustSchema,
  ItemCreateSchema,
  ItemListQuerySchema,
  ItemListSchema,
  ItemPatchSchema,
  ItemSchema,
  SpoolFieldsWriteSchema,
  SpoolLookupQuerySchema,
  WeighSchema,
} from '../../../shared/inventory/schemas';
import { validationError } from '../../lib/errors';
import { requestLanguage } from '../../lib/language';
import {
  IdParamSchema,
  createRouter,
  errorResponses,
  forbiddenResponse,
  jsonBody,
  jsonContent,
} from '../../lib/openapi';
import {
  adjustQuantity,
  createItem,
  deleteItem,
  getItem,
  listItems,
  setSpoolFields,
  updateItem,
  weighFilament,
} from '../../services/inventory/items';
import { findBySpoolId } from '../../services/inventory/spoolFields';

const tags = ['Inventory: Items'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/items',
    tags,
    summary: 'List and search items',
    description:
      '`q` is split into words; every word must occur in the name, category, notes, location path or an attribute ' +
      'value. Sorted by name, then id; `limit` and `offset` page through the list (without `limit`: all items).',
    request: { query: ItemListQuerySchema },
    responses: {
      200: jsonContent(ItemListSchema, 'Filtered list'),
      400: errorResponses[400],
      403: forbiddenResponse,
    },
  }),
  async (c) => {
    const query = c.req.valid('query');
    const items = await listItems(c.env.DB, {
      q: query.q,
      type: query.type,
      category: query.category,
      locationId: query.location_id,
      lowOnly: query.low === '1' || query.low === 'true',
      limit: query.limit,
      offset: query.offset,
    });
    return c.json({ items }, 200);
  },
);

// Before /items/{id}, which would otherwise take “lookup” for an ID.
app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/items/lookup',
    tags,
    summary: 'Find the spool of an NFC tag or of a Bambu spool',
    description:
      'For the bridge at the printer: the filament item whose `attributes.nfc_uid` or `attributes.bambu_tray_uuid` ' +
      'is the given value. Give exactly one of the two; it is normalised as when writing (upper case, without ' +
      'spaces, colons and dashes).',
    request: { query: SpoolLookupQuerySchema },
    responses: {
      200: jsonContent(ItemSchema, 'The item'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { nfc_uid, bambu_tray_uuid } = c.req.valid('query');
    if ((nfc_uid === undefined) === (bambu_tray_uuid === undefined)) {
      throw validationError((m) => m.inventory.lookupNeedsOne);
    }
    const item =
      nfc_uid !== undefined
        ? await findBySpoolId(c.env.DB, 'nfc_uid', nfc_uid)
        : await findBySpoolId(c.env.DB, 'bambu_tray_uuid', bambu_tray_uuid ?? '');
    return c.json(item, 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/inventory/items',
    tags,
    summary: 'Create an item',
    description:
      'For filament with `leergewicht_g` and `bruttogewicht_g` the server computes `quantity`. ' +
      'Without `name` it builds the name of a filament from `material`, `zusatz` and `farbe_name`. ' +
      '`nfc_uid` and `bambu_tray_uuid` are normalised and must be unique (409 names the item that holds the value).',
    request: { body: jsonBody(ItemCreateSchema) },
    responses: {
      201: jsonContent(ItemSchema, 'Created item'),
      400: errorResponses[400],
      403: forbiddenResponse,
      409: errorResponses[409],
    },
  }),
  async (c) => {
    const item = await createItem(c.env.DB, c.req.valid('json'), requestLanguage(c));
    return c.json(item, 201);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/items/{id}',
    tags,
    summary: 'Get an item',
    request: { params: IdParamSchema },
    responses: { 200: jsonContent(ItemSchema, 'The item'), 403: forbiddenResponse, 404: errorResponses[404] },
  }),
  async (c) => c.json(await getItem(c.env.DB, c.req.valid('param').id), 200),
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/admin/inventory/items/{id}',
    tags,
    summary: 'Edit an item',
    description:
      'Only the fields sent are changed; `attributes` is replaced as a whole, except the spool fields `nfc_uid`, ' +
      '`bambu_tray_uuid` and `tray_info_idx` and, for filament, the gross weight `bruttogewicht_g`: one left out ' +
      'keeps its stored value (the bridge writes the spool fields when it links a spool, `adjust` and `weigh` the ' +
      'gross weight), `null` removes a spool field. The gross weight follows the quantity as long as the empty ' +
      'weight `leergewicht_g` is known, so `null` there leaves the quantity as it is and the gross weight is ' +
      'derived again. Better change quantities through `adjust`/`weigh`. 409 also when the item was written at ' +
      'the same moment twice in a row (a weighing, a booking, another save): load it again and repeat.',
    request: { params: IdParamSchema, body: jsonBody(ItemPatchSchema) },
    responses: {
      200: jsonContent(ItemSchema, 'Changed item'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => {
    const item = await updateItem(c.env.DB, c.req.valid('param').id, c.req.valid('json'));
    return c.json(item, 200);
  },
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/admin/inventory/items/{id}/spool-fields',
    tags,
    summary: 'Set or remove spool fields',
    description:
      'For the bridge at the printer when it links a tag or a Bambu spool: changes only the spool fields sent ' +
      '(`nfc_uid`, `bambu_tray_uuid`, `tray_info_idx`) and no other attribute, in one statement, so an edit, ' +
      'adjust or weigh at the same moment keeps its values. `null` or an empty text removes a field. Values are ' +
      'normalised, filament only (400) and unique (409 names the item that holds the value), as on a PATCH of the item. ' +
      'Optional `if_current` (the values the caller read, `null` = empty): the write happens only if those fields still ' +
      'have them, otherwise 409 `precondition_failed` with the stored values in `error.current`.',
    request: { params: IdParamSchema, body: jsonBody(SpoolFieldsWriteSchema) },
    responses: {
      200: jsonContent(ItemSchema, 'The item with its new spool fields'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => {
    const { if_current, ...fields } = c.req.valid('json');
    const item = await setSpoolFields(c.env.DB, c.req.valid('param').id, fields, if_current);
    return c.json(item, 200);
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/admin/inventory/items/{id}',
    tags,
    summary: 'Delete an item',
    description: 'Also deletes its photo.',
    request: { params: IdParamSchema },
    responses: { 204: { description: 'Deleted' }, 403: forbiddenResponse, 404: errorResponses[404] },
  }),
  async (c) => {
    const { image_key } = await deleteItem(c.env.DB, c.req.valid('param').id);
    if (image_key) {
      try {
        await c.env.IMAGES.delete(image_key);
      } catch (err) {
        // The item is deleted; an orphaned image is no reason for an error.
        console.error('Could not delete the image', image_key, err);
      }
    }
    return c.body(null, 204);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/inventory/items/{id}/adjust',
    tags,
    summary: 'Change the quantity (±)',
    description:
      'Atomic; the quantity never goes below zero. For filament `bruttogewicht_g` is kept in step.',
    request: { params: IdParamSchema, body: jsonBody(AdjustSchema) },
    responses: {
      200: jsonContent(ItemSchema, 'The item with its new quantity'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const item = await adjustQuantity(c.env.DB, c.req.valid('param').id, c.req.valid('json').delta);
    return c.json(item, 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/inventory/items/{id}/weigh',
    tags,
    summary: 'Weigh a filament spool',
    description:
      'Sets `quantity` = max(0, bruttogewicht_g − leergewicht_g). Only for filament with a known empty weight. ' +
      'The other attributes stay as they are, also a spool field written at the same moment (409 when the item ' +
      'was written at the same moment twice in a row: weigh again).',
    request: { params: IdParamSchema, body: jsonBody(WeighSchema) },
    responses: {
      200: jsonContent(ItemSchema, 'The filament with its new remaining weight'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      409: errorResponses[409],
    },
  }),
  async (c) => {
    const item = await weighFilament(c.env.DB, c.req.valid('param').id, c.req.valid('json').bruttogewicht_g);
    return c.json(item, 200);
  },
);

export default app;
