// Status of the inventory for the import screen and the QR labels: row counts, ID counters and the base address
// of the labels. No Hono import.

import type { InventoryCounts, InventoryStatus } from '../../../shared/inventory/schemas';
import { readSequences } from './export';

export async function countInventory(db: D1Database): Promise<InventoryCounts> {
  const row = await db
    .prepare(
      `SELECT (SELECT count(*) FROM locations) AS locations,
              (SELECT count(*) FROM categories) AS categories,
              (SELECT count(*) FROM items) AS items`,
    )
    .first<InventoryCounts>();
  return row ?? { locations: 0, categories: 0, items: 0 };
}

/** `publicBaseUrl`: the Worker variable `PUBLIC_BASE_URL`; empty = the address of the app (`null`). */
export async function inventoryStatus(
  db: D1Database,
  publicBaseUrl: string | undefined,
): Promise<InventoryStatus> {
  const [counts, sequences] = await Promise.all([countInventory(db), readSequences(db)]);
  return { counts, sequences, public_base_url: publicBaseUrl?.trim().replace(/\/+$/, '') || null };
}
