// Inventory part of the export and of the weekly backup (services/maintenance.ts): all locations, categories and
// items plus the AUTOINCREMENT counters. Photos are not included, they stay in R2. No Hono import.

import {
  INVENTORY_TABLES,
  type CodeCounters,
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
  try {
    const { results } = await db
      .prepare('SELECT name, seq FROM sqlite_sequence WHERE name IN (?, ?, ?)')
      .bind(...INVENTORY_TABLES)
      .all<{ name: string; seq: number }>();
    const seq = (table: string) => results.find((row) => row.name === table)?.seq ?? 0;
    return { locations: seq('locations'), categories: seq('categories'), items: seq('items') };
  } catch {
    // Reading the internal table is only proven in the local runtime. Should a database refuse it, the export and
    // the weekly backup must not fail with it: the highest existing ID is a lower bound, and the import adds its
    // own safety margin on top (import.ts).
    const row = await db
      .prepare(
        `SELECT (SELECT coalesce(max(id), 0) FROM locations) AS locations,
                (SELECT coalesce(max(id), 0) FROM categories) AS categories,
                (SELECT coalesce(max(id), 0) FROM items) AS items`,
      )
      .first<InventorySequences>();
    return row ?? { locations: 0, categories: 0, items: 0 };
  }
}

/** The next number per code letter (migration 0014 creates all three rows). */
export async function readCodeCounters(db: D1Database): Promise<CodeCounters> {
  const { results } = await db
    .prepare('SELECT prefix, next FROM code_counters')
    .all<{ prefix: keyof CodeCounters; next: number }>();
  const next = (prefix: keyof CodeCounters) => results.find((row) => row.prefix === prefix)?.next ?? 1;
  return { T: next('T'), F: next('F'), O: next('O') };
}

/** All locations, categories and items in one object. */
export async function buildInventoryExport(db: D1Database): Promise<InventoryExport> {
  const [locations, categories, items, sequences, codeCounters] = await Promise.all([
    listLocations(db),
    listCategories(db),
    listItems(db),
    readSequences(db),
    readCodeCounters(db),
  ]);
  return { locations, categories, items, sequences, code_counters: codeCounters };
}
