// Inventory part of the export and of the weekly backup (services/maintenance.ts): all locations, categories and
// items plus the AUTOINCREMENT counters. Photos are not included, they stay in R2. No Hono import.

import {
  INVENTORY_TABLES,
  type InventoryExport,
  type InventorySequences,
} from '../../../shared/inventory/schemas';
import { listCategories } from './categories';
import { listItems } from './items';
import { listLocations } from './locations';

/**
 * Highest ID ever handed out per table, also of rows deleted since (SQLite keeps it in `sqlite_sequence`). A table
 * that never had a row has no entry there and counts as 0.
 */
export async function readSequences(db: D1Database): Promise<InventorySequences> {
  const { results } = await db
    .prepare('SELECT name, seq FROM sqlite_sequence WHERE name IN (?, ?, ?)')
    .bind(...INVENTORY_TABLES)
    .all<{ name: string; seq: number }>();
  const seq = (table: string) => results.find((row) => row.name === table)?.seq ?? 0;
  return { locations: seq('locations'), categories: seq('categories'), items: seq('items') };
}

/** Alle Orte, Kategorien und Teile in einem Objekt. */
export async function buildInventoryExport(db: D1Database): Promise<InventoryExport> {
  const [locations, categories, items, sequences] = await Promise.all([
    listLocations(db),
    listCategories(db),
    listItems(db),
    readSequences(db),
  ]);
  return { locations, categories, items, sequences };
}
