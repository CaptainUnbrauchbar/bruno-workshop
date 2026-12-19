// Import of an inventory export: the way rows of the former inventory app come over, and "restore from backup".
// Rules: docs/MIGRATION.md (main repo), decision 5.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type {
  Category,
  InventoryImportResult,
  InventoryStatus,
  Item,
  Location,
} from '../../../src/shared/inventory/schemas';
import type { ErrorResponse, Export } from '../../../src/shared/schemas';
import { importInventory } from '../../../src/worker/services/inventory/import';
import { call, loginAs } from '../helpers';
import { api, json, startOver } from './helpers';

const IMPORT = '/api/admin/inventory/import';

/** The export file of the former inventory app (<= 1.0.0): three lists at the top level, no counters. */
interface OldExport {
  exported_at: string;
  locations: Location[];
  categories: Category[];
  items: Item[];
}

const exportAll = async () => json<Export>(await api('/api/admin/export'));

async function oldExport(): Promise<OldExport> {
  const { exported_at, inventory } = await exportAll();
  const { locations, categories, items } = inventory;
  return { exported_at, locations, categories, items };
}

const post = (path: string, body: unknown) => api(path, { method: 'POST', body });
const created = async <T extends { id: number }>(path: string, body: unknown): Promise<T> => {
  const res = await post(`/api/admin/inventory/${path}`, body);
  expect(res.status, path).toBe(201);
  return json<T>(res);
};

/**
 * A fresh instance: migrated, accounts exist, the inventory holds nothing but the
 * starter categories, and no ID was ever handed out for locations and items.
 */
async function freshDatabase(): Promise<void> {
  await startOver();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM items'),
    env.DB.prepare('UPDATE locations SET parent_id = NULL'),
    env.DB.prepare('DELETE FROM locations'),
    env.DB.prepare("DELETE FROM sqlite_sequence WHERE name IN ('items', 'locations')"),
  ]);
}

const counts = () =>
  env.DB.prepare(
    `SELECT (SELECT count(*) FROM locations) AS locations, (SELECT count(*) FROM categories) AS categories,
            (SELECT count(*) FROM items) AS items`,
  ).first();

const location = (
  id: number,
  name: string,
  parent_id: number | null = null,
  notes: string | null = null,
) => ({
  id,
  name,
  parent_id,
  notes,
  created_at: '2026-01-02T03:04:05Z',
});

const part = (id: number, name: string, overrides: Record<string, unknown> = {}) => ({
  id,
  item_type: 'part',
  name,
  category: 'Sonstiges',
  location_id: null,
  quantity: 1,
  min_quantity: null,
  stock_level: null,
  unit: 'Stk',
  price: null,
  image_key: null,
  notes: null,
  attributes: {},
  created_at: '2026-01-02T03:04:05Z',
  updated_at: '2026-02-03T04:05:06Z',
  ...overrides,
});

describe('POST /api/admin/inventory/import', () => {
  it('keeps IDs and timestamps and never hands out the ID of a row deleted before the export', async () => {
    // The old inventory: its newest rows are deleted again, so their IDs are used up but not in the export.
    const newestItems = [
      await created<Item>('items', { name: 'Label printed, then thrown away' }),
      await created<Item>('items', { name: 'Another one' }),
    ];
    const newestLocation = await created<Location>('locations', { name: 'Box that is gone' });
    const newestCategory = await created<Category>('categories', { name: 'Kabel' });
    expect(newestItems.map((i) => i.id)).toEqual([9, 10]);
    expect([newestLocation.id, newestCategory.id]).toEqual([4, 15]);
    for (const path of ['items/9', 'items/10', 'locations/4', 'categories/15']) {
      expect((await api(`/api/admin/inventory/${path}`, { method: 'DELETE' })).status, path).toBe(204);
    }
    // Rows the import has to bring over unchanged.
    await api('/api/admin/inventory/items/7/adjust', { method: 'POST', body: { delta: -30 } });
    const file = await oldExport();
    expect(file.items.map((i) => i.id)).toEqual(expect.arrayContaining([1, 2, 3, 4, 5, 6, 7, 8]));
    expect(Math.max(...file.items.map((i) => i.id))).toBe(8);

    await freshDatabase();
    const res = await post(IMPORT, file);
    expect(res.status).toBe(200);
    const result = await json<InventoryImportResult>(res);
    expect(result).toEqual({
      imported: { locations: 3, categories: 14, items: 8 },
      added_categories: [],
      replaced: { locations: 0, categories: 14, items: 0 },
      // 1000 above the highest imported ID each.
      sequences: { locations: 1003, categories: 1014, items: 1008 },
    });

    // Everything is back: same IDs, same timestamps, same values, and the derived fields are computed again.
    const { inventory } = await exportAll();
    expect(inventory.locations).toEqual(file.locations);
    expect(inventory.categories).toEqual(file.categories);
    expect(inventory.items).toEqual(file.items);
    const spool = inventory.items.find((i) => i.id === 7);
    expect(spool).toMatchObject({ quantity: 900, location_path: 'Filament dry box' });
    expect(spool?.attributes.bruttogewicht_g).toBe(1150);

    // New rows: far above everything the old inventory ever handed out.
    const item = await created<Item>('items', { name: 'First item in the merged app' });
    const place = await created<Location>('locations', { name: 'First location in the merged app' });
    const category = await created<Category>('categories', { name: 'First category in the merged app' });
    expect(item.id).toBe(1009);
    expect(place.id).toBe(1004);
    expect(category.id).toBe(1015);
    for (const used of [9, 10]) expect(item.id).not.toBe(used);
    expect((await api('/api/admin/inventory/items/9')).status).toBe(404);
    expect((await api('/api/admin/inventory/items/10')).status).toBe(404);
  });

  it('replaces instead of merging, and only with an explicit confirmation when there is data', async () => {
    const file = {
      locations: [location(40, 'Garage')],
      categories: [],
      items: [part(70, 'Zange', { location_id: 40 })],
    };
    const before = await exportAll();

    const refused = await post(IMPORT, file);
    expect(refused.status).toBe(409);
    const { error } = await json<ErrorResponse>(refused);
    expect(error.code).toBe('conflict');
    expect(error.message).toContain('3 locations, 14 categories, 8 items');
    expect(error.message).toContain('replace=true');
    expect((await exportAll()).inventory).toEqual(before.inventory);

    const res = await post(`${IMPORT}?replace=true`, file);
    expect(res.status).toBe(200);
    const result = await json<InventoryImportResult>(res);
    expect(result.replaced).toEqual({ locations: 3, categories: 14, items: 8 });
    expect(result.imported).toEqual({ locations: 1, categories: 0, items: 1 });

    // Nothing of the old content is left; the three built-in categories exist again.
    const { inventory } = await exportAll();
    expect(inventory.locations.map((l) => l.id)).toEqual([40]);
    expect(inventory.items.map((i) => [i.id, i.name, i.location_path])).toEqual([[70, 'Zange', 'Garage']]);
    expect(inventory.categories.map((c) => c.name)).toEqual(['Filament', 'Sonstiges', 'Werkzeug']);
    expect(result.added_categories.sort()).toEqual(['Filament', 'Sonstiges', 'Werkzeug']);
  });

  it('untouched starter categories are no data: a fresh database takes the first import as it is', async () => {
    await freshDatabase();
    expect(
      (await post(IMPORT, { locations: [location(1, 'Regal')], categories: [], items: [] })).status,
    ).toBe(200);
    // Now there is a location: the next import needs the confirmation.
    expect((await post(IMPORT, { locations: [], categories: [], items: [] })).status).toBe(409);

    // A category changed in the app counts as data as well.
    await freshDatabase();
    const { categories } = await json<{ categories: Category[] }>(
      await api('/api/admin/inventory/categories'),
    );
    const magnets = categories.find((c) => c.name === 'Magnets');
    await env.DB.prepare(
      "UPDATE categories SET unit = 'Pack', updated_at = '2030-01-01T00:00:00Z' WHERE id = ?",
    )
      .bind(magnets?.id ?? 0)
      .run();
    expect((await post(IMPORT, { locations: [], categories: [], items: [] })).status).toBe(409);

    // And so does one the user created.
    await freshDatabase();
    await env.DB.prepare(
      "INSERT INTO categories (name, created_at, updated_at) VALUES ('Kabel', '2030-01-01T00:00:00Z', '2030-01-01T00:00:00Z')",
    ).run();
    expect((await post(IMPORT, { locations: [], categories: [], items: [] })).status).toBe(409);
  });

  it('takes the export of this app (inventory nested), explicit counters win when they are higher', async () => {
    // Use up IDs, so that the counters are above the highest row.
    await created<Item>('items', { name: 'Gone' });
    expect((await api('/api/admin/inventory/items/9', { method: 'DELETE' })).status).toBe(204);
    const backup = await exportAll();
    expect(backup.inventory.sequences).toEqual({ locations: 3, categories: 14, items: 9 });
    expect(backup.users).toHaveLength(4);

    await freshDatabase();
    // The whole combined export goes in as it is; users, jobs and events in it are ignored.
    const file = { ...backup, inventory: { ...backup.inventory, sequences: { locations: 2, items: 5000 } } };
    const res = await post(IMPORT, file);
    expect(res.status).toBe(200);
    const result = await json<InventoryImportResult>(res);
    // locations: the counter in the file is lower than 3 + 1000; categories: none given; items: 5000 wins.
    expect(result.sequences).toEqual({ locations: 1003, categories: 1014, items: 5000 });
    expect((await created<Item>('items', { name: 'New' })).id).toBe(5001);
    expect((await exportAll()).inventory.items.map((i) => i.id)).toEqual(
      expect.arrayContaining(backup.inventory.items.map((i) => i.id)),
    );
    expect((await exportAll()).users).toHaveLength(4);

    // A counter is never lowered: restoring the same backup again leaves it where it is.
    const again = await json<InventoryImportResult>(
      await post(`${IMPORT}?replace=true`, { inventory: backup.inventory }),
    );
    expect(again.sequences.items).toBe(5001);
    expect((await created<Item>('items', { name: 'Newer' })).id).toBe(5002);
  });

  it('inserts parent locations before their children, whatever the order and the IDs in the file', async () => {
    // Two rows too large for one statement: without sorting, the child would be inserted first and fail.
    const filler = 'x'.repeat(200_000);
    const file = {
      locations: [
        location(1, 'Fach', 2, filler),
        location(2, 'Kiste', 7, filler),
        location(7, 'Regal'),
        location(3, 'Schublade', 1),
      ],
      categories: [],
      items: [part(5, 'Schraube', { location_id: 3 })],
    };
    const res = await post(`${IMPORT}?replace=true`, file);
    expect(res.status).toBe(200);
    const { locations } = await json<{ locations: Location[] }>(await api('/api/admin/inventory/locations'));
    expect(locations.map((l) => [l.id, l.path, l.depth])).toEqual([
      [7, 'Regal', 0],
      [2, 'Regal › Kiste', 1],
      [1, 'Regal › Kiste › Fach', 2],
      [3, 'Regal › Kiste › Fach › Schublade', 3],
    ]);
    expect(locations.find((l) => l.id === 1)?.notes).toHaveLength(200_000);
    const item = await json<Item>(await api('/api/admin/inventory/items/5'));
    expect(item.location_path).toBe('Regal › Kiste › Fach › Schublade');
  });

  it('links categories by name without regard to case and guarantees "Filament", "Sonstiges" and "Werkzeug"', async () => {
    const category = (id: number, name: string, item_type = 'part', unit = 'Stk') => ({
      id,
      name,
      item_type,
      unit,
      estimate: false,
      fields: [{ key: 'gewinde', label: 'Gewinde', kind: 'text' }],
      summary: ['gewinde'],
      created_at: '2026-01-02T03:04:05Z',
      updated_at: '2026-01-02T03:04:05Z',
    });
    const file = {
      locations: [],
      // No "Sonstiges" or "Werkzeug"; the filament category is spelled differently.
      categories: [category(4, 'Schrauben'), category(6, 'FILAMENT', 'filament', 'g')],
      items: [
        part(1, 'M3', { category: 'schrauben' }),
        part(2, 'Litze rot', { category: 'Kabel' }),
        part(3, 'Litze schwarz', { category: 'kabel' }),
        part(4, 'PLA Rot', { item_type: 'filament', unit: 'g', category: 'Proben' }),
        // Only a spool names the built-in category: it is still the one for parts.
        part(5, 'PLA Blau', { item_type: 'filament', unit: 'g', category: 'sonstiges' }),
        part(6, 'Multimeter', { item_type: 'tool', category: 'Messwerkzeug' }),
      ],
    };
    const res = await post(`${IMPORT}?replace=true`, file);
    expect(res.status).toBe(200);
    const result = await json<InventoryImportResult>(res);
    expect(result.added_categories).toEqual(['Sonstiges', 'Werkzeug', 'Kabel', 'Proben', 'Messwerkzeug']);

    const { categories } = await json<{ categories: Category[] }>(
      await api('/api/admin/inventory/categories'),
    );
    expect(categories.map((c) => [c.name, c.item_type, c.unit, c.item_count, c.fields.length])).toEqual([
      ['FILAMENT', 'filament', 'g', 0, 1],
      ['Kabel', 'part', 'Stk', 2, 0],
      ['Messwerkzeug', 'tool', 'Stk', 1, 0],
      ['Proben', 'filament', 'g', 1, 0],
      ['Schrauben', 'part', 'Stk', 1, 1],
      ['Sonstiges', 'part', 'Stk', 1, 0],
      ['Werkzeug', 'tool', 'Stk', 0, 0],
    ]);
    // Imported categories keep their IDs, added ones get new ones above the counter.
    expect(categories.find((c) => c.name === 'Schrauben')?.id).toBe(4);
    expect(categories.find((c) => c.name === 'Sonstiges')?.id).toBeGreaterThan(1006);
    // The item keeps the spelling it had.
    expect((await json<Item>(await api('/api/admin/inventory/items/1'))).category).toBe('schrauben');
    // The built-in ones are still protected, whatever their spelling.
    for (const name of ['FILAMENT', 'Sonstiges', 'Werkzeug']) {
      const cat = categories.find((c) => c.name === name);
      expect(
        (await api(`/api/admin/inventory/categories/${cat?.id}`, { method: 'DELETE' })).status,
        name,
      ).toBe(409);
    }
  });

  it('photos stay where they are: the key comes over, the object in the bucket is not touched', async () => {
    const photo = new Uint8Array(64);
    photo.set([0x52, 0x49, 0x46, 0x46], 0); // "RIFF"
    photo.set([0x57, 0x45, 0x42, 0x50], 8); // "WEBP"
    const uploaded = await json<Item>(
      await api('/api/admin/inventory/items/7/image', {
        method: 'PUT',
        raw: { data: photo, type: 'image/webp' },
      }),
    );
    const key = uploaded.image_key ?? '';
    const file = await oldExport();
    // The item loses its photo in the app, the export still knows the key (the bucket is shared with the old app).
    await env.DB.prepare('UPDATE items SET image_key = NULL WHERE id = 7').run();

    expect((await post(`${IMPORT}?replace=true`, file)).status).toBe(200);
    expect((await json<Item>(await api('/api/admin/inventory/items/7'))).image_key).toBe(key);
    const res = await api(`/api/admin/inventory/images/${key}`);
    expect(res.status).toBe(200);
    expect((await res.arrayBuffer()).byteLength).toBe(64);
    expect((await env.IMAGES.list({ prefix: 'items/' })).objects.map((o) => o.key)).toEqual([key]);
  });

  it('ignores derived fields of the export and everything else in the file', async () => {
    const file = await oldExport();
    const tampered = {
      something_else: [1, 2, 3],
      exported_at: file.exported_at,
      locations: file.locations.map((l) => ({
        ...l,
        path: 'bogus',
        depth: 99,
        item_count: 99,
        child_count: 99,
      })),
      categories: file.categories.map((c) => ({ ...c, item_count: 99 })),
      items: file.items.map((i) => ({ ...i, location_path: 'bogus', is_low: !i.is_low, extra: true })),
    };
    expect((await post(`${IMPORT}?replace=true`, tampered)).status).toBe(200);
    const { inventory } = await exportAll();
    expect(inventory.locations).toEqual(file.locations);
    expect(inventory.categories).toEqual(file.categories);
    expect(inventory.items).toEqual(file.items);
  });

  it('refuses a file that does not fit together, and changes nothing', async () => {
    const before = (await exportAll()).inventory;
    const cases: { file: unknown; path: string; message: string }[] = [
      {
        file: { locations: [location(1, 'A'), location(1, 'B')], categories: [], items: [] },
        path: 'locations.1.id',
        message: 'ID 1 appears more than once',
      },
      {
        file: { locations: [location(1, 'A', 9)], categories: [], items: [] },
        path: 'locations.0.parent_id',
        message: 'Parent location #9 is not in the file',
      },
      {
        file: { locations: [location(1, 'A', 2), location(2, 'B', 1)], categories: [], items: [] },
        path: 'locations',
        message: 'The locations form a cycle',
      },
      {
        file: { locations: [], categories: [], items: [part(1, 'X', { location_id: 5 })] },
        path: 'items.0.location_id',
        message: 'Location #5 is not in the file',
      },
      {
        file: {
          inventory: {
            locations: [],
            categories: [
              { ...before.categories[0], id: 1, name: 'Kabel' },
              { ...before.categories[0], id: 2, name: 'KABEL' },
            ],
            items: [],
          },
        },
        path: 'inventory.categories.1.name',
        message: 'The category “KABEL” appears more than once',
      },
      {
        file: { locations: [], categories: [], items: [part(1, 'PLA', { item_type: 'filament' })] },
        path: 'items.0.unit',
        message: 'Filament always uses the unit g',
      },
      {
        // Deleting the item would delete this object from the bucket.
        file: {
          locations: [],
          categories: [],
          items: [part(1, 'X', { image_key: 'backups/inventar-2026-12-13T03-00-00Z.json' })],
        },
        path: 'items.0.image_key',
        message: 'Not a photo of the inventory',
      },
      {
        file: { locations: [], categories: [], items: [part(1, '   ')] },
        path: 'items.0.name',
        message: 'Name must not be empty',
      },
      {
        file: { locations: [], items: [] },
        path: '(body)',
        message: 'Expected an inventory export',
      },
      {
        file: { users: [], jobs: [], events: [] },
        path: '(body)',
        message: 'Expected an inventory export',
      },
    ];
    for (const { file, path, message } of cases) {
      const res = await post(`${IMPORT}?replace=true`, file);
      expect(res.status, path).toBe(400);
      const { error } = await json<ErrorResponse>(res);
      expect(error.code).toBe('validation_error');
      expect(error.details?.map((d) => d.path)).toContain(path);
      expect(error.details?.find((d) => d.path === path)?.message).toContain(message);
    }
    expect((await exportAll()).inventory).toEqual(before);
    expect(await counts()).toEqual({ locations: 3, categories: 14, items: 8 });
  });

  it('is one transaction: a row the database rejects leaves everything as it was', async () => {
    const before = (await exportAll()).inventory;
    // Past the schema on purpose (the route would answer 400): the CHECK of the table fails in the middle of the
    // batch, after the old rows were deleted and the locations inserted.
    const file = {
      locations: [location(50, 'Keller')],
      categories: [],
      items: [part(1, 'Fine'), part(2, 'Negative', { quantity: -5 })],
    } as Parameters<typeof importInventory>[1];
    await expect(importInventory(env.DB, file, { replace: true })).rejects.toThrow(/CHECK constraint failed/);

    expect((await exportAll()).inventory).toEqual(before);
  });

  it('answers in the language of the request', async () => {
    const res = await api(IMPORT, {
      method: 'POST',
      body: { locations: [], categories: [], items: [] },
      headers: { 'Accept-Language': 'de' },
    });
    expect(res.status).toBe(409);
    expect((await json<ErrorResponse>(res)).error.message).toContain('3 Lagerorte, 14 Kategorien, 8 Teile');
  });
});

describe('the time of the last weighing (items.weighed_at) in export, backup and restore', () => {
  const SPOOL = 7;
  const weighedAt = (id: number) =>
    env.DB.prepare('SELECT weighed_at FROM items WHERE id = ?')
      .bind(id)
      .first<{ weighed_at: string | null }>()
      .then((row) => row?.weighed_at);

  it('is in the export and the backup, and a restore brings it back', async () => {
    const weigh = await post(`/api/admin/inventory/items/${SPOOL}/weigh`, { bruttogewicht_g: 1100 });
    expect(weigh.status).toBe(200);
    const stored = await weighedAt(SPOOL);
    expect(stored).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    const backup = await exportAll();
    const exported = backup.inventory.items;
    expect(exported.find((i) => i.id === SPOOL)?.weighed_at).toBe(stored);
    expect(exported.filter((i) => i.id !== SPOOL).every((i) => i.weighed_at === null)).toBe(true);

    // The backup file in the bucket (what the weekly run writes) carries it as well; the restore reads that file.
    const made = await json<{ name: string }>(await post('/api/admin/backups', {}));
    const file = await json<Export>(await api(`/api/admin/backups/${made.name}`));
    expect(file.inventory.items.find((i) => i.id === SPOOL)?.weighed_at).toBe(stored);

    await freshDatabase();
    expect(await weighedAt(SPOOL)).toBeUndefined();
    expect((await post(IMPORT, file)).status).toBe(200);
    expect(await weighedAt(SPOOL)).toBe(stored);
    expect((await exportAll()).inventory.items).toEqual(exported);
  });

  it('an export from before the field imports, with the time left empty', async () => {
    await post(`/api/admin/inventory/items/${SPOOL}/weigh`, { bruttogewicht_g: 1100 });
    const backup = await exportAll();
    const old = backup.inventory.items.map(({ weighed_at: _dropped, ...rest }) => rest);
    expect(old.every((item) => !('weighed_at' in item))).toBe(true);

    // The tables are replaced as a whole: the current value is not kept, a file without the field holds none.
    const res = await post(`${IMPORT}?replace=true`, { inventory: { ...backup.inventory, items: old } });
    expect(res.status).toBe(200);
    expect(await weighedAt(SPOOL)).toBeNull();
    expect((await exportAll()).inventory.items.every((i) => i.weighed_at === null)).toBe(true);

    // The former inventory app's format has it neither.
    const former = await oldExport();
    const res2 = await post(`${IMPORT}?replace=true`, { ...former, items: old });
    expect(res2.status).toBe(200);
    expect(await weighedAt(SPOOL)).toBeNull();
  });

  it('takes null and an offset time, and refuses what is no time', async () => {
    const { inventory } = await exportAll();
    const item = (weighed_at: unknown) => ({ ...part(1, 'X'), weighed_at });
    for (const value of [null, '2026-12-18T14:03:00Z', '2026-12-18T15:03:00.250+01:00']) {
      const res = await post(`${IMPORT}?replace=true`, {
        locations: [],
        categories: [],
        items: [item(value)],
      });
      expect(res.status, String(value)).toBe(200);
      expect(await weighedAt(1)).toBe(value);
    }
    const before = (await exportAll()).inventory;
    for (const value of ['yesterday', '', '2026-13-45T99:00:00Z', '2026-12-18', 17, true]) {
      const res = await post(`${IMPORT}?replace=true`, {
        inventory: { ...inventory, items: [item(value)] },
      });
      expect(res.status, String(value)).toBe(400);
      const { error } = await json<ErrorResponse>(res);
      expect(error.details?.map((d) => d.path)).toContain('inventory.items.0.weighed_at');
    }
    expect((await exportAll()).inventory).toEqual(before);
  });
});

describe('GET /api/admin/inventory/status', () => {
  const STATUS = '/api/admin/inventory/status';

  it('delivers the row counts, the ID counters and the base address of the labels', async () => {
    expect(await json<InventoryStatus>(await api(STATUS))).toEqual({
      counts: { locations: 3, categories: 14, items: 8 },
      sequences: { locations: 3, categories: 14, items: 8 },
      public_base_url: null,
    });
    const configured = await api(STATUS, { env: { PUBLIC_BASE_URL: ' https://inventar.example/ ' } });
    expect((await json<InventoryStatus>(configured)).public_base_url).toBe('https://inventar.example');
  });

  it('follows an import: counts and counters of the file', async () => {
    const res = await post(`${IMPORT}?replace=true`, await oldExport());
    expect(res.status).toBe(200);
    expect(await json<InventoryStatus>(await api(STATUS))).toMatchObject({
      counts: { locations: 3, categories: 14, items: 8 },
      sequences: { locations: 1003, categories: 1014, items: 1008 },
    });
  });

  it('is for admins only, and there is nothing to change', async () => {
    expect((await call(STATUS, { cookie: await loginAs('max') })).status).toBe(403);
    expect((await api(STATUS, { method: 'PUT', body: { migrated: true } })).status).toBe(404);
  });
});
