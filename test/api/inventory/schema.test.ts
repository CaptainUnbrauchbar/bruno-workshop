// Migration 0005 creates the inventory tables in one step, in their final form. This test proves that the result is
// the same as a database that ran the nine migrations of the former inventory app (kept as a reference in
// test/fixtures/inventory-migrations/): table definitions, columns in order, defaults, CHECK constraints, foreign
// keys, indexes with their collation, the starter categories byte for byte and the AUTOINCREMENT counters.
import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

const TABLES = ['locations', 'categories', 'items'] as const;

async function rows(sql: string, ...params: (string | number)[]): Promise<Record<string, unknown>[]> {
  const { results } = await env.DB.prepare(sql)
    .bind(...params)
    .all<Record<string, unknown>>();
  return results;
}

/** Whitespace is the only thing that may differ between the two definitions (line breaks, alignment). */
const normalize = (sql: unknown) => String(sql).replace(/\s+/g, ' ').trim();

async function snapshot() {
  const tables: Record<string, unknown> = {};
  for (const table of TABLES) {
    const indexes = await rows(`PRAGMA index_list(${table})`);
    tables[table] = {
      columns: await rows(`PRAGMA table_info(${table})`),
      foreignKeys: await rows(`PRAGMA foreign_key_list(${table})`),
      indexes: await Promise.all(
        indexes
          .sort((a, b) => String(a.name).localeCompare(String(b.name)))
          .map(async ({ name, unique, origin, partial }) => ({
            name,
            unique,
            origin,
            partial,
            columns: await rows(`PRAGMA index_xinfo(${String(name)})`),
          })),
      ),
    };
  }
  // The stored CREATE statements carry what no PRAGMA shows: CHECK constraints, COLLATE, AUTOINCREMENT.
  const definitions = await rows(
    `SELECT type, name, tbl_name, sql FROM sqlite_master
     WHERE tbl_name IN ('locations', 'categories', 'items') ORDER BY type, name`,
  );
  return {
    tables,
    definitions: definitions.map(({ type, name, tbl_name, sql }) => ({
      type,
      name,
      tbl_name,
      sql: sql === null ? null : normalize(sql),
    })),
    // Without the timestamps: they are the moment the migration ran.
    categories: await rows(
      'SELECT id, name, item_type, unit, estimate, fields, summary FROM categories ORDER BY id',
    ),
    otherRows: await rows(
      'SELECT (SELECT count(*) FROM locations) AS locations, (SELECT count(*) FROM items) AS items',
    ),
    sequences: await rows(
      "SELECT name, seq FROM sqlite_sequence WHERE name IN ('locations', 'categories', 'items') ORDER BY name",
    ),
  };
}

describe('migration 0005_inventory', () => {
  it('gives the same tables and starter categories as the migrations of the former inventory app', async () => {
    // setup.ts loaded the seed; the comparison is about what the migrations alone leave behind.
    // Only up to 0005: later migrations change data of the starter categories on purpose (0006: temperature ranges).
    await reset();
    await applyD1Migrations(
      env.DB,
      env.TEST_MIGRATIONS.filter((m) => m.name <= '0005_inventory.sql'),
    );
    const merged = await snapshot();
    // All starter categories are created in one instant and untouched: the import takes that for "no data yet".
    const stamps = await rows(
      'SELECT count(DISTINCT created_at) AS created, sum(updated_at <> created_at) AS changed FROM categories',
    );

    await reset();
    await applyD1Migrations(env.DB, env.TEST_INVENTORY_MIGRATIONS);
    const original = await snapshot();

    expect(merged).toEqual(original);

    // Guard against comparing two empty results.
    expect(Object.keys(merged.tables)).toEqual([...TABLES]);
    expect(merged.definitions.map((d) => d.name)).toEqual([
      'idx_items_category',
      'idx_items_location',
      'idx_items_type',
      'idx_locations_parent',
      'sqlite_autoindex_categories_1',
      'categories',
      'items',
      'locations',
    ]);
    expect(merged.categories.map((c) => c.name)).toEqual([
      'Schrauben',
      'Muttern',
      'Unterlegscheiben',
      'Einschmelzgewinde',
      'Magnete',
      'Stellringe',
      'Spindeln',
      'Lager',
      'Filament',
      'Sonstiges',
    ]);
    expect(merged.sequences).toEqual([{ name: 'categories', seq: 10 }]);
    expect(stamps).toEqual([{ created: 1, changed: 0 }]);
  });

  it('the built-in categories carry the fields of the former inventory app after its data migrations', async () => {
    const [filament] = await rows("SELECT * FROM categories WHERE name = 'filament'");
    expect(filament).toMatchObject({
      id: 9,
      name: 'Filament',
      item_type: 'filament',
      unit: 'g',
      estimate: 0,
    });
    const fields = JSON.parse(String(filament?.fields)) as { key: string; options?: string[] }[];
    // 0007: "zusatz" right after "material", "PLA Matte" and "PETG Matte" after their base material.
    expect(fields.map((f) => f.key)).toEqual([
      'material',
      'zusatz',
      'hersteller',
      'farbe_name',
      'farbe_hex',
      'durchmesser_mm',
      'temp_duese',
      'temp_bett',
    ]);
    expect(fields[0]?.options).toEqual([
      'PLA',
      'PLA Matte',
      'PETG',
      'PETG Matte',
      'TPU',
      'ABS',
      'ASA',
      'PA',
      'PC',
    ]);
    expect(filament?.summary).toBe('["material","farbe_name","hersteller","durchmesser_mm"]');

    const [other] = await rows("SELECT * FROM categories WHERE name = 'Sonstiges'");
    expect(other).toMatchObject({
      id: 10,
      item_type: 'part',
      unit: 'Stk',
      estimate: 0,
      fields: '[]',
      summary: '[]',
    });
  });
});
