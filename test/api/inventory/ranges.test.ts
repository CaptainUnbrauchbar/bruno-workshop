// Fields of the kind `range` (nozzle and bed temperature of a filament): validation when an item is written, the
// migration 0006 that turned the old number fields into ranges, and the import of files from before.
import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Category, Item } from '../../../src/shared/inventory/schemas';
import type { ErrorResponse } from '../../../src/shared/schemas';
import { api, json, startOver } from './helpers';

const post = (path: string, body: unknown, headers?: Record<string, string>) =>
  api(`/api/admin/inventory/${path}`, { method: 'POST', body, headers });
const patch = (path: string, body: unknown) => api(`/api/admin/inventory/${path}`, { method: 'PATCH', body });

const spool = (attributes: Record<string, unknown>) => ({
  item_type: 'filament',
  category: 'Filament',
  name: 'Test spool',
  attributes: { material: 'PLA', nenngewicht_g: 1000, ...attributes },
});

describe('the seed', () => {
  it('has the two temperatures of the Filament category as ranges, with the spools filled in', async () => {
    const { categories } = await json<{ categories: Category[] }>(
      await api('/api/admin/inventory/categories'),
    );
    const filament = categories.find((c) => c.name === 'Filament');
    expect(filament?.fields.filter((f) => f.kind === 'range')).toEqual([
      { key: 'temp_duese', label: 'Nozzle temperature', kind: 'range', unit: '°C' },
      { key: 'temp_bett', label: 'Bed temperature', kind: 'range', unit: '°C' },
    ]);
    const petg = await json<Item>(await api('/api/admin/inventory/items/7'));
    expect(petg.attributes).toMatchObject({ temp_duese: '230–250', temp_bett: '70–80' });
  });
});

describe('writing items with range fields', () => {
  it('stores the canonical text, whatever the client sends', async () => {
    const res = await post('items', spool({ temp_duese: '250 to 230', temp_bett: 60.0 }));
    expect(res.status).toBe(201);
    const item = await json<Item>(res);
    expect(item.attributes).toMatchObject({ temp_duese: '230–250', temp_bett: '60' });
    const stored = await env.DB.prepare('SELECT attributes FROM items WHERE id = ?')
      .bind(item.id)
      .first<{ attributes: string }>();
    expect(JSON.parse(stored?.attributes ?? '{}')).toMatchObject({ temp_duese: '230–250', temp_bett: '60' });
  });

  it('accepts a single value, a unit and comma decimals', async () => {
    const item = await json<Item>(
      await post('items', spool({ temp_duese: '240 °C', temp_bett: '52,5 - 60 °C' })),
    );
    expect(item.attributes).toMatchObject({ temp_duese: '240', temp_bett: '52.5–60' });
  });

  it('updates through PATCH and normalises there too', async () => {
    const res = await patch('items/7', {
      attributes: {
        ...(await json<Item>(await api('/api/admin/inventory/items/7'))).attributes,
        temp_duese: '235-245',
      },
    });
    expect(res.status).toBe(200);
    expect((await json<Item>(res)).attributes.temp_duese).toBe('235–245');
  });

  it('checks against the category the item moves to', async () => {
    const part = await json<Item>(await post('items', { name: 'A part', attributes: { temp_duese: 'hot' } }));
    expect(part.attributes.temp_duese).toBe('hot'); // “Sonstiges” has no such field: free attributes stay free
    const res = await patch(`items/${part.id}`, {
      item_type: 'filament',
      category: 'Filament',
      attributes: { temp_duese: 'hot' },
    });
    expect(res.status).toBe(400);
  });

  it('answers 400 with the field in details, in the language of the request', async () => {
    const res = await post('items', spool({ temp_duese: 'hot', temp_bett: '20000' }));
    expect(res.status).toBe(400);
    const { error } = await json<ErrorResponse>(res);
    expect(error.code).toBe('validation_error');
    expect(error.message).toContain('Nozzle temperature');
    expect(error.details?.map((d) => d.path)).toEqual(['attributes.temp_duese', 'attributes.temp_bett']);
    expect(error.details?.[0]?.message).toMatch(/range like 230–250/);

    const de = await post('items', spool({ temp_duese: 'heiß' }), { 'Accept-Language': 'de' });
    const german = await json<ErrorResponse>(de);
    expect(de.status).toBe(400);
    expect(german.error.message).toContain('Bereich');
    expect(german.error.details?.[0]?.message).toMatch(/Bereich wie 230–250/);
  });

  it('refuses rejected values for any category field of the kind range', async () => {
    const category = await json<Category>(
      await post('categories', {
        name: 'Heaters',
        fields: [{ key: 'power_w', label: 'Power', kind: 'range', unit: 'W', default: '100 - 80' }],
      }),
    );
    expect(category.fields[0]).toMatchObject({ kind: 'range', unit: 'W', default: '80–100' });
    expect(
      (await post('items', { name: 'Heater', category: 'Heaters', attributes: { power_w: '-5' } })).status,
    ).toBe(400);
    const ok = await json<Item>(
      await post('items', { name: 'Heater', category: 'Heaters', attributes: { power_w: '80 to 100 W' } }),
    );
    expect(ok.attributes.power_w).toBe('80–100');
  });

  it('refuses a default that is no range when a category is created', async () => {
    const res = await post('categories', {
      name: 'Heaters',
      fields: [{ key: 'power_w', label: 'Power', kind: 'range', default: 'warm' }],
    });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.details?.[0]).toMatchObject({ path: 'fields.0.default' });
  });
});

describe('migration 0006_temperature_ranges', () => {
  const FILAMENT_OLD = [
    { key: 'material', label: 'Material', kind: 'select', options: ['PLA', 'PETG'] },
    { key: 'durchmesser_mm', label: 'Durchmesser', kind: 'number', unit: 'mm', default: 1.75 },
    { key: 'temp_duese', label: 'Düsentemperatur', kind: 'number', unit: '°C' },
    { key: 'farbe_hex', label: 'Farbwert', kind: 'color' },
    { key: 'temp_bett', label: 'Betttemperatur', kind: 'number', unit: '°C' },
  ];

  /** The database as it was before the migration: everything up to 0005, then rows in the old shape. */
  async function beforeMigration(): Promise<D1PreparedStatement[]> {
    await reset();
    const all = env.TEST_MIGRATIONS;
    const upTo0005 = all.filter((m) => m.name < '0006');
    await applyD1Migrations(env.DB, upTo0005);
    const migration = all.find((m) => m.name.startsWith('0006_'));
    expect(migration, 'migration 0006 exists').toBeDefined();
    return (migration?.queries ?? []).map((sql) => env.DB.prepare(sql));
  }

  const insertItem = (id: number, attributes: string) =>
    env.DB.prepare(
      `INSERT INTO items (id, item_type, name, category, unit, attributes) VALUES (?, 'filament', ?, 'Own filament', 'g', ?)`,
    ).bind(id, `Spool ${id}`, attributes);

  it('turns the temperature fields into ranges and keeps the order and everything else', async () => {
    const migration = await beforeMigration();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO categories (name, item_type, unit, fields, summary) VALUES ('Own filament', 'filament', 'g', ?, '["material"]')`,
      ).bind(JSON.stringify(FILAMENT_OLD)),
      env.DB.prepare(
        `INSERT INTO categories (name, item_type, unit, fields) VALUES ('Printers', 'part', 'Stk', ?)`,
      ).bind(
        JSON.stringify([
          { key: 'temp_duese', label: 'Nozzle', kind: 'text' },
          { key: 'laenge_mm', label: 'Länge', kind: 'number', unit: 'mm' },
        ]),
      ),
    ]);
    const before = await env.DB.prepare(
      "SELECT name, fields, summary, updated_at FROM categories WHERE name <> 'Filament' ORDER BY id",
    ).all<{ name: string; fields: string; summary: string; updated_at: string }>();

    await env.DB.batch(migration);

    const read = async (name: string) => {
      const row = await env.DB.prepare('SELECT fields, summary, updated_at FROM categories WHERE name = ?')
        .bind(name)
        .first<{ fields: string; summary: string; updated_at: string }>();
      return { ...row, parsed: JSON.parse(row?.fields ?? '[]') as Record<string, unknown>[] };
    };

    const own = await read('Own filament');
    // Same order, same keys inside each field, only the two kinds changed.
    expect(own.parsed.map((f) => f.key)).toEqual(FILAMENT_OLD.map((f) => f.key));
    expect(own.parsed).toEqual(
      FILAMENT_OLD.map((f) => (f.key.startsWith('temp_') ? { ...f, kind: 'range' } : f)),
    );
    expect(own.parsed.map((f) => Object.keys(f))).toEqual(FILAMENT_OLD.map((f) => Object.keys(f)));
    expect(own.summary).toBe('["material"]');

    // A field with that key but another kind, and other categories, stay as they are.
    const printers = before.results.find((c) => c.name === 'Printers');
    expect((await read('Printers')).fields).toBe(printers?.fields);
    // The starter category of the migration 0005 is converted too, in its original order.
    const starter = await read('Filament');
    expect(starter.parsed.map((f) => f.key)).toEqual([
      'material',
      'zusatz',
      'hersteller',
      'farbe_name',
      'farbe_hex',
      'durchmesser_mm',
      'temp_duese',
      'temp_bett',
    ]);
    expect(starter.parsed.filter((f) => f.kind === 'range').map((f) => f.key)).toEqual([
      'temp_duese',
      'temp_bett',
    ]);
    // The conversion does not count as a user change (the import takes untouched starter categories for no data).
    const stamps = await env.DB.prepare(
      'SELECT count(*) AS changed FROM categories WHERE updated_at <> created_at',
    ).first<{ changed: number }>();
    expect(stamps?.changed).toBe(0);
  });

  it('turns numeric temperatures of the items into text and leaves the rest', async () => {
    const migration = await beforeMigration();
    await env.DB.batch([
      insertItem(
        1,
        '{"material":"PLA","temp_duese":240,"temp_bett":60,"durchmesser_mm":1.75,"farbe_hex":"#FF0000"}',
      ),
      insertItem(2, '{"temp_duese":240.5,"temp_bett":52.5,"nenngewicht_g":1000}'),
      insertItem(3, '{"temp_duese":240.0,"temp_bett":-5}'),
      insertItem(4, '{"temp_duese":"230–250","temp_bett":"70-80","note":true}'),
      insertItem(5, '{"temp_duese":true,"temp_bett":null}'),
      insertItem(6, '{"material":"PETG"}'),
      insertItem(7, '{}'),
    ]);

    await env.DB.batch(migration);

    const rows = await env.DB.prepare('SELECT id, attributes FROM items ORDER BY id').all<{
      id: number;
      attributes: string;
    }>();
    const byId = Object.fromEntries(rows.results.map((r) => [r.id, JSON.parse(r.attributes) as unknown]));
    expect(byId[1]).toEqual({
      material: 'PLA',
      temp_duese: '240',
      temp_bett: '60',
      durchmesser_mm: 1.75,
      farbe_hex: '#FF0000',
    });
    // Order of the keys stays as well.
    expect(Object.keys(byId[1] as object)).toEqual([
      'material',
      'temp_duese',
      'temp_bett',
      'durchmesser_mm',
      'farbe_hex',
    ]);
    expect(byId[2]).toEqual({ temp_duese: '240.5', temp_bett: '52.5', nenngewicht_g: 1000 });
    // 240.0 is "240", never "240.0".
    expect(byId[3]).toEqual({ temp_duese: '240', temp_bett: '-5' });
    expect(byId[4]).toEqual({ temp_duese: '230–250', temp_bett: '70-80', note: true });
    expect(byId[5]).toEqual({ temp_duese: true, temp_bett: null });
    expect(byId[6]).toEqual({ material: 'PETG' });
    expect(byId[7]).toEqual({});
  });

  it('changes nothing when it runs again', async () => {
    const migration = await beforeMigration();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO categories (name, item_type, unit, fields) VALUES ('Own filament', 'filament', 'g', ?)`,
      ).bind(JSON.stringify(FILAMENT_OLD)),
      insertItem(1, '{"temp_duese":240,"temp_bett":52.5}'),
    ]);
    await env.DB.batch(migration);
    const snapshot = async () => ({
      categories: (await env.DB.prepare('SELECT * FROM categories ORDER BY id').all()).results,
      items: (await env.DB.prepare('SELECT * FROM items ORDER BY id').all()).results,
    });
    const once = await snapshot();
    await env.DB.batch(migration);
    expect(await snapshot()).toEqual(once);
  });
});

describe('import of files from before ranges', () => {
  const IMPORT = '/api/admin/inventory/import';

  it('converts the temperature fields and values of an old export', async () => {
    const { inventory } = await json<{
      inventory: { locations: unknown[]; categories: Category[]; items: Item[] };
    }>(await api('/api/admin/export'));
    // The file as the app wrote it before: kind number, numeric values.
    const old = {
      locations: inventory.locations,
      categories: inventory.categories.map((c) => ({
        ...c,
        fields: c.fields.map((f) => (f.kind === 'range' ? { ...f, kind: 'number' } : f)),
      })),
      items: inventory.items.map((i) =>
        i.id === 7
          ? { ...i, attributes: { ...i.attributes, temp_duese: 240, temp_bett: 52.5 } }
          : i.id === 8
            ? { ...i, attributes: { ...i.attributes, temp_duese: 210, temp_bett: 60 } }
            : i,
      ),
    };
    expect(old.categories.find((c) => c.name === 'Filament')?.fields.some((f) => f.kind === 'range')).toBe(
      false,
    );

    await startOver();
    const res = await api(`${IMPORT}?replace=true`, { method: 'POST', body: old });
    expect(res.status).toBe(200);

    const after = await json<{ inventory: { categories: Category[]; items: Item[] } }>(
      await api('/api/admin/export'),
    );
    const filament = after.inventory.categories.find((c) => c.name === 'Filament');
    expect(filament?.fields.filter((f) => f.kind === 'range').map((f) => f.key)).toEqual([
      'temp_duese',
      'temp_bett',
    ]);
    expect(filament?.fields.map((f) => f.key)).toEqual(
      inventory.categories.find((c) => c.name === 'Filament')?.fields.map((f) => f.key),
    );
    const byId = (id: number) => after.inventory.items.find((i) => i.id === id);
    expect(byId(7)?.attributes).toMatchObject({ temp_duese: '240', temp_bett: '52.5' });
    expect(byId(8)?.attributes).toMatchObject({ temp_duese: '210', temp_bett: '60' });
  });

  it('keeps ranges of a new export as they are', async () => {
    const exported = await json<{ inventory: unknown }>(await api('/api/admin/export'));
    await startOver();
    expect((await api(`${IMPORT}?replace=true`, { method: 'POST', body: exported })).status).toBe(200);
    const item = await json<Item>(await api('/api/admin/inventory/items/7'));
    expect(item.attributes).toMatchObject({ temp_duese: '230–250', temp_bett: '70–80' });
  });
});
