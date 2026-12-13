// HTTP-Routen für Teile: Validierung (zod) → Service → JSON. Nur für Admins (/api/admin/*, src/worker/index.ts).

import { createRoute } from '@hono/zod-openapi';
import {
  AdjustSchema,
  ItemCreateSchema,
  ItemListQuerySchema,
  ItemListSchema,
  ItemPatchSchema,
  ItemSchema,
  WeighSchema,
} from '../../../shared/inventory/schemas';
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
  updateItem,
  weighFilament,
} from '../../services/inventory/items';

const tags = ['Inventar: Teile'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/items',
    tags,
    summary: 'Teile auflisten und suchen',
    description:
      '`q` wird in Wörter zerlegt; jedes Wort muss in Name, Kategorie, Notizen, Ortspfad oder einem Attributwert vorkommen.',
    request: { query: ItemListQuerySchema },
    responses: {
      200: jsonContent(ItemListSchema, 'Gefilterte Liste'),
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
    });
    return c.json({ items }, 200);
  },
);

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/inventory/items',
    tags,
    summary: 'Teil anlegen',
    description:
      'Bei Filament mit `leergewicht_g` und `bruttogewicht_g` berechnet der Server `quantity`. ' +
      'Ohne `name` baut er bei Filament den Namen aus `material`, `zusatz` und `farbe_name`.',
    request: { body: jsonBody(ItemCreateSchema) },
    responses: {
      201: jsonContent(ItemSchema, 'Angelegtes Teil'),
      400: errorResponses[400],
      403: forbiddenResponse,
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
    summary: 'Teil abrufen',
    request: { params: IdParamSchema },
    responses: { 200: jsonContent(ItemSchema, 'Das Teil'), 403: forbiddenResponse, 404: errorResponses[404] },
  }),
  async (c) => c.json(await getItem(c.env.DB, c.req.valid('param').id), 200),
);

app.openapi(
  createRoute({
    method: 'patch',
    path: '/api/admin/inventory/items/{id}',
    tags,
    summary: 'Teil bearbeiten',
    description:
      'Nur mitgeschickte Felder werden geändert; `attributes` wird komplett ersetzt. Mengen besser über `adjust`/`weigh`.',
    request: { params: IdParamSchema, body: jsonBody(ItemPatchSchema) },
    responses: {
      200: jsonContent(ItemSchema, 'Geändertes Teil'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const item = await updateItem(c.env.DB, c.req.valid('param').id, c.req.valid('json'));
    return c.json(item, 200);
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/admin/inventory/items/{id}',
    tags,
    summary: 'Teil löschen',
    description: 'Löscht auch das zugehörige Bild.',
    request: { params: IdParamSchema },
    responses: { 204: { description: 'Gelöscht' }, 403: forbiddenResponse, 404: errorResponses[404] },
  }),
  async (c) => {
    const { image_key } = await deleteItem(c.env.DB, c.req.valid('param').id);
    if (image_key) {
      try {
        await c.env.IMAGES.delete(image_key);
      } catch (err) {
        // Teil ist gelöscht; ein verwaistes Bild ist kein Grund für einen Fehler.
        console.error('Bild konnte nicht gelöscht werden', image_key, err);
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
    summary: 'Menge ändern (±)',
    description: 'Atomar, die Menge wird nie negativ. Bei Filament wird `bruttogewicht_g` mitgeführt.',
    request: { params: IdParamSchema, body: jsonBody(AdjustSchema) },
    responses: {
      200: jsonContent(ItemSchema, 'Teil mit neuer Menge'),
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
    summary: 'Filament-Spule wiegen',
    description:
      'Setzt `quantity` = max(0, bruttogewicht_g − leergewicht_g). Nur für Filament mit hinterlegtem Leergewicht.',
    request: { params: IdParamSchema, body: jsonBody(WeighSchema) },
    responses: {
      200: jsonContent(ItemSchema, 'Filament mit neuem Restgewicht'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const item = await weighFilament(c.env.DB, c.req.valid('param').id, c.req.valid('json').bruttogewicht_g);
    return c.json(item, 200);
  },
);

export default app;
