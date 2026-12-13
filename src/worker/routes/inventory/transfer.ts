// Inventar: Import ("aus Backup wiederherstellen", zugleich der Weg der Daten aus der früheren Inventar-App) und
// der Schalter, ob Filamente aus den eigenen Tabellen oder noch aus der früheren App kommen. Nur für Admins
// (/api/admin/*). Der Export steckt in `GET /api/admin/export` (routes/admin.ts).

import { createRoute } from '@hono/zod-openapi';
import {
  InventoryImportQuerySchema,
  InventoryImportResultSchema,
  InventoryImportSchema,
  InventoryStatusPatchSchema,
  InventoryStatusSchema,
} from '../../../shared/inventory/schemas';
import { createRouter, errorResponses, forbiddenResponse, jsonBody, jsonContent } from '../../lib/openapi';
import { SEQUENCE_MARGIN, importInventory } from '../../services/inventory/import';
import { inventoryStatus, setInventoryMigrated } from '../../services/inventory/switchover';

const tags = ['Inventar: Import & Umstellung'];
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
      'immer. Fotos werden nicht angefasst. Ein erfolgreicher Import setzt den Schalter `migrated`.',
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
    summary: 'Stand des Inventars und der Umstellung',
    description:
      'Woher Filamentauswahl, Spulenfotos und Abzug gerade kommen (`source`), der Schalter `migrated`, Anzahl ' +
      'der Zeilen, Zähler der Tabellen und die Basis-URL der QR-Etiketten.',
    responses: { 200: jsonContent(InventoryStatusSchema, 'Stand'), 403: forbiddenResponse },
  }),
  async (c) => c.json(await inventoryStatus(c.env), 200),
);

app.openapi(
  createRoute({
    method: 'put',
    path: '/api/admin/inventory/status',
    tags,
    summary: 'Schalter der Umstellung setzen oder löschen',
    description:
      '`migrated: false` ist der Weg zurück: Solange `INVENTORY_URL` gesetzt ist, liest die App Filamente dann ' +
      'wieder aus der früheren Inventar-App und zieht dort ab. `migrated: true` stellt auf die eigenen Tabellen ' +
      'um, ohne zu importieren. An den Daten ändert beides nichts.',
    request: { body: jsonBody(InventoryStatusPatchSchema) },
    responses: {
      200: jsonContent(InventoryStatusSchema, 'Neuer Stand'),
      400: errorResponses[400],
      403: forbiddenResponse,
    },
  }),
  async (c) => {
    await setInventoryMigrated(c.env.DB, c.req.valid('json').migrated);
    return c.json(await inventoryStatus(c.env), 200);
  },
);

export default app;
