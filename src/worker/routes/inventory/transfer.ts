// Inventory: import ("restore from backup", also for the export format of the former inventory app ≤ 1.0.0) and the
// status of the inventory for the import screen and the QR labels. Admins only (/api/admin/*). The export is part
// of `GET /api/admin/export` (routes/admin.ts).

import { createRoute } from '@hono/zod-openapi';
import {
  InventoryImportQuerySchema,
  InventoryImportResultSchema,
  InventoryImportSchema,
  InventoryStatusSchema,
} from '../../../shared/inventory/schemas';
import { createRouter, errorResponses, forbiddenResponse, jsonBody, jsonContent } from '../../lib/openapi';
import { SEQUENCE_MARGIN, importInventory } from '../../services/inventory/import';
import { inventoryStatus } from '../../services/inventory/status';

const tags = ['Inventory: Import'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/inventory/import',
    tags,
    summary: 'Import the inventory (restore from a backup)',
    description:
      'Body: the JSON export of the former inventory app or an export of this app (`GET /api/admin/export`, ' +
      'also a stored backup). Replaces locations, categories and items completely in one transaction – nothing ' +
      'is merged. IDs and timestamps stay as they are in the file (printed QR labels and the `spool_id` of jobs ' +
      'point to them). If the inventory already holds locations, items, or changed or own categories, it needs ' +
      '`replace=true` (otherwise 409). Afterwards the counter of every table is at least ' +
      `${SEQUENCE_MARGIN} above the highest imported ID (a higher value in \`sequences\` wins), so that IDs of ` +
      'deleted rows are never handed out again. “Filament” and “Sonstiges” always exist afterwards. Photos are ' +
      'not touched.',
    request: { query: InventoryImportQuerySchema, body: jsonBody(InventoryImportSchema) },
    responses: {
      200: jsonContent(InventoryImportResultSchema, 'Imported'),
      400: errorResponses[400],
      403: forbiddenResponse,
      409: errorResponses[409],
    },
  }),
  async (c) => {
    const { replace } = c.req.valid('query');
    const result = await importInventory(c.env.DB, c.req.valid('json'), {
      replace: replace === '1' || replace === 'true',
    });
    return c.json(result, 200);
  },
);

app.openapi(
  createRoute({
    method: 'get',
    path: '/api/admin/inventory/status',
    tags,
    summary: 'State of the inventory',
    description: 'Row counts, the counters of the tables and the base URL of the QR labels.',
    responses: { 200: jsonContent(InventoryStatusSchema, 'State'), 403: forbiddenResponse },
  }),
  async (c) => c.json(await inventoryStatus(c.env.DB, c.env.PUBLIC_BASE_URL), 200),
);

export default app;
