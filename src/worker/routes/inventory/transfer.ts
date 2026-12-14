// Inventory: import ("restore from backup", also the way the data of the former inventory-app comes over) and the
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

const tags = ['Inventar: Import'];
const app = createRouter();

app.openapi(
  createRoute({
    method: 'post',
    path: '/api/admin/inventory/import',
    tags,
    summary: 'Inventar importieren (aus Backup wiederherstellen)',
    description:
      'Body: der JSON-Export der früheren Inventar-App oder ein Export dieser App (`GET /api/admin/export`, auch ' +
      'ein gespeichertes Backup). Ersetzt Lagerorte, Kategorien und Teile vollständig in einer Transaktion – es ' +
      'wird nichts zusammengeführt. IDs und Zeitstempel bleiben, wie sie in der Datei stehen (gedruckte ' +
      'QR-Etiketten und `spool_id` der Aufträge zeigen darauf). Enthält das Inventar schon Lagerorte, Teile oder ' +
      'geänderte bzw. eigene Kategorien, braucht es `replace=true` (sonst 409). Danach liegt der Zähler jeder ' +
      `Tabelle mindestens ${SEQUENCE_MARGIN} über der höchsten importierten ID (ein höherer Wert in \`sequences\` ` +
      'gilt), damit IDs gelöschter Zeilen nie neu vergeben werden. „Filament“ und „Sonstiges“ gibt es danach ' +
      'immer. Fotos werden nicht angefasst.',
    request: { query: InventoryImportQuerySchema, body: jsonBody(InventoryImportSchema) },
    responses: {
      200: jsonContent(InventoryImportResultSchema, 'Importiert'),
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
    summary: 'Stand des Inventars',
    description: 'Anzahl der Zeilen, Zähler der Tabellen und die Basis-URL der QR-Etiketten.',
    responses: { 200: jsonContent(InventoryStatusSchema, 'Stand'), 403: forbiddenResponse },
  }),
  async (c) => c.json(await inventoryStatus(c.env.DB, c.env.PUBLIC_BASE_URL), 200),
);

export default app;
