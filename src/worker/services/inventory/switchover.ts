// Switch-over from the old inventory-app to the app's own inventory tables. No Hono import.
//
// Local is the default. The old app over HTTP (remote.ts) is only asked while BOTH hold: `INVENTORY_URL` is
// configured and the flag `inventory_migrated` in `app_settings` is not set. A successful import sets the flag
// (import.ts); an admin can clear it again to go back to the old app, or set it by hand.

import type { InventoryCounts, InventoryStatus } from '../../../shared/inventory/schemas';
import type { Bindings } from '../../env';
import { nowIso } from '../common';
import { readSequences } from './export';
import { localSpoolSource } from './local';
import { clearInventoryCache, inventoryConfig, remoteSpoolSource } from './remote';
import type { SpoolSource } from './spools';

const MIGRATED_KEY = 'inventory_migrated';

/** When the flag was set, `null` = not set. */
export async function inventoryMigratedAt(db: D1Database): Promise<string | null> {
  const row = await db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .bind(MIGRATED_KEY)
    .first<{ value: string }>();
  return row?.value ?? null;
}

/** Sets the flag as part of a batch (the import); an earlier date stays. */
export function setMigratedStatement(db: D1Database, now = new Date()): D1PreparedStatement {
  return db
    .prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING')
    .bind(MIGRATED_KEY, nowIso(now));
}

export async function setInventoryMigrated(db: D1Database, migrated: boolean, now = new Date()) {
  if (migrated) await setMigratedStatement(db, now).run();
  else await db.prepare('DELETE FROM app_settings WHERE key = ?').bind(MIGRATED_KEY).run();
  // The other side may have changed in the meantime: never answer from spools cached before the switch.
  clearInventoryCache();
}

/** Where the filament picker, the spool photos and the deduction go. */
export async function spoolSource(env: Bindings): Promise<SpoolSource> {
  const config = inventoryConfig(env);
  if (config && (await inventoryMigratedAt(env.DB)) === null) return remoteSpoolSource(config);
  return localSpoolSource(env.DB, env.IMAGES);
}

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

export async function inventoryStatus(env: Bindings): Promise<InventoryStatus> {
  const [migratedAt, counts, sequences] = await Promise.all([
    inventoryMigratedAt(env.DB),
    countInventory(env.DB),
    readSequences(env.DB),
  ]);
  const remoteConfigured = inventoryConfig(env) !== null;
  return {
    source: remoteConfigured && migratedAt === null ? 'remote' : 'local',
    migrated: migratedAt !== null,
    migrated_at: migratedAt,
    remote_configured: remoteConfigured,
    counts,
    sequences,
    public_base_url: env.PUBLIC_BASE_URL?.trim().replace(/\/+$/, '') || null,
  };
}
