// Inventory codes (migration 0014): the one-time numbering of existing rows, codes for new rows, counters that
// never hand a number out twice, the import and the search.
import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { InventoryImportResult, Item, Location } from '../../../src/shared/inventory/schemas';
import type { Export } from '../../../src/shared/schemas';
import type { ApiTokenCreated } from '../../../src/shared/schemas';
import { call, loginAs } from '../helpers';
import { api, json } from './helpers';

const post = (path: string, body: unknown) => api(path, { method: 'POST', body });
const created = async <T extends { id: number }>(path: string, body: unknown): Promise<T> => {
  const res = await post(`/api/admin/inventory/${path}`, body);
  expect(res.status, path).toBe(201);
  return json<T>(res);
};
const exportAll = async () => json<Export>(await api('/api/admin/export'));
const counters = async () =>
  (await env.DB.prepare('SELECT prefix, next FROM code_counters ORDER BY prefix').all()).results;
const codesById = async (table: 'items' | 'locations') =>
  (await env.DB.prepare(`SELECT id, code FROM ${table} ORDER BY id`).all<{ id: number; code: string }>())
    .results;

describe('migration 0014_inventory_codes', () => {
  it('numbers existing rows once: by kind, category, name and id; locations in tree order', async () => {
    // The data as it stood before the migration: migrations up to 0013, then the seed, then 0014.
    await reset();
    await applyD1Migrations(
      env.DB,
      env.TEST_MIGRATIONS.filter((m) => m.name < '0014'),
    );
    // Without the seed's permissions: their codes need migration 0015.
    await env.DB.batch(
      env.TEST_SEED.flatMap((m) => m.queries)
        .filter((sql) => !sql.includes('INSERT INTO user_permissions'))
        .map((sql) => env.DB.prepare(sql)),
    );
    // A second part of the same category, its name in lower case: the order ignores case, then the id decides.
    await env.DB.prepare(
      "INSERT INTO items (id, item_type, name, category, unit) VALUES (20, 'part', 'ball bearing 608ZZ', 'Bearings', 'pcs')",
    ).run();
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

    // Parts by category: Bearings (6, 20), Heat-set inserts (2), Lead screws (5), Magnets (3), Screws (1),
    // Shaft collars (4); filament: PETG Black (7), PLA Orange (8).
    expect(await codesById('items')).toEqual([
      { id: 1, code: 'T006' },
      { id: 2, code: 'T003' },
      { id: 3, code: 'T005' },
      { id: 4, code: 'T007' },
      { id: 5, code: 'T004' },
      { id: 6, code: 'T001' },
      { id: 7, code: 'F001' },
      { id: 8, code: 'F002' },
      { id: 20, code: 'T002' },
    ]);
    // Tree order: Filament dry box (3), Workshop shelf (1) › Screw assortment box (2).
    expect(await codesById('locations')).toEqual([
      { id: 1, code: 'O002' },
      { id: 2, code: 'O003' },
      { id: 3, code: 'O001' },
    ]);
    expect(await counters()).toEqual([
      { prefix: 'F', next: 3 },
      { prefix: 'O', next: 4 },
      { prefix: 'T', next: 8 },
    ]);
  });
});

describe('inventory codes', () => {
  it('new rows get the next code of their kind; a deleted code is never handed out again', async () => {
    // The seed came in after the migration: its rows got their codes in the order of insertion.
    expect((await codesById('items')).map((r) => r.code)).toEqual([
      'T001',
      'T002',
      'T003',
      'T004',
      'T005',
      'T006',
      'F001',
      'F002',
    ]);
    const part = await created<Item>('items', { name: 'Cable tie' });
    expect(part.code).toBe('T007');
    const spool = await created<Item>('items', {
      item_type: 'filament',
      name: 'PLA White',
      attributes: { material: 'PLA' },
    });
    expect(spool.code).toBe('F003');
    const place = await created<Location>('locations', { name: 'Drawer' });
    expect(place.code).toBe('O004');

    expect((await api(`/api/admin/inventory/items/${part.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await created<Item>('items', { name: 'Next' })).code).toBe('T008');
    expect((await api(`/api/admin/inventory/locations/${place.id}`, { method: 'DELETE' })).status).toBe(204);
    expect((await created<Location>('locations', { name: 'Shelf 2' })).code).toBe('O005');
  });

  it('also through the API with a token; after 999 a fourth digit follows', async () => {
    await env.DB.prepare("UPDATE code_counters SET next = 1000 WHERE prefix = 'T'").run();
    const tokenRes = await call('/api/tokens', {
      method: 'POST',
      cookie: await loginAs('admin'),
      body: { name: 'Script' },
    });
    const { token } = await json<ApiTokenCreated>(tokenRes);
    const res = await call('/api/admin/inventory/items', {
      method: 'POST',
      token,
      origin: null,
      body: { name: 'Token part' },
    });
    expect(res.status).toBe(201);
    expect((await json<Item>(res)).code).toBe('T1000');
    expect((await created<Item>('items', { name: 'Admin part' })).code).toBe('T1001');
  });

  it('a part that becomes filament gets a new F code, a tool stays in the T row', async () => {
    const res = await api('/api/admin/inventory/items/1', {
      method: 'PATCH',
      body: { item_type: 'filament', category: 'Filament' },
    });
    expect(res.status).toBe(200);
    expect((await json<Item>(res)).code).toBe('F003');
    const tool = await api('/api/admin/inventory/items/2', {
      method: 'PATCH',
      body: { item_type: 'tool', category: 'Werkzeug' },
    });
    expect((await json<Item>(tool)).code).toBe('T002');
  });

  it('the search finds an entry by its code, with or without leading zeros, in any case', async () => {
    for (const q of ['T003', 't3', 't003', 'T0003']) {
      const { items } = await json<{ items: Item[] }>(await api(`/api/admin/inventory/items?q=${q}`));
      expect(
        items.map((i) => i.code),
        q,
      ).toEqual(['T003']);
    }
    const { items: filament } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=f2'));
    expect(filament.map((i) => i.code)).toEqual(['F002']);
  });

  it('export and restore keep the codes; counters come along and are never lowered', async () => {
    await created<Item>('items', { name: 'Gone' });
    expect((await api('/api/admin/inventory/items/9', { method: 'DELETE' })).status).toBe(204);
    const backup = await exportAll();
    expect(backup.inventory.code_counters).toEqual({ T: 8, F: 3, O: 4 });
    expect(backup.inventory.items.find((i) => i.id === 7)?.code).toBe('F001');

    // Restore into a database whose counters were reset: the file's counters win.
    await env.DB.prepare('UPDATE code_counters SET next = 1').run();
    const res = await post('/api/admin/inventory/import?replace=true', { inventory: backup.inventory });
    expect(res.status).toBe(200);
    expect(await json<InventoryImportResult>(res)).toBeTruthy();
    const after = await exportAll();
    expect(after.inventory.items.map((i) => [i.id, i.code])).toEqual(
      backup.inventory.items.map((i) => [i.id, i.code]),
    );
    expect(after.inventory.locations.map((l) => l.code)).toEqual(
      backup.inventory.locations.map((l) => l.code),
    );
    expect(after.inventory.code_counters).toEqual({ T: 8, F: 3, O: 4 });
    expect((await created<Item>('items', { name: 'After restore' })).code).toBe('T008');
  });

  it('an import keeps valid unique codes and gives the others new ones above every counter', async () => {
    const backup = await exportAll();
    // In the order of the ids: of two rows with the same code, the first in the file keeps it.
    const ordered = [...backup.inventory.items].sort((a, b) => a.id - b.id);
    const items = ordered.map((item) => {
      if (item.id === 1) return { ...item, code: 'T050' }; // kept, lifts the counter
      if (item.id === 2) return { ...item, code: 'T050' }; // duplicate → new
      if (item.id === 3) return { ...item, code: 'F009' }; // wrong kind → new
      if (item.id === 4) return { ...item, code: null }; // none (an old file) → new
      if (item.id === 5) return { ...item, code: 't5' }; // not the stored form → new
      return item;
    });
    const res = await post('/api/admin/inventory/import?replace=true', {
      inventory: { ...backup.inventory, items, code_counters: undefined },
    });
    expect(res.status).toBe(200);
    const codes = Object.fromEntries((await codesById('items')).map((r) => [r.id, r.code]));
    // New ones in category order: Heat-set inserts (2), Lead screws (5), Magnets (3), Shaft collars (4).
    expect(codes).toMatchObject({ 1: 'T050', 2: 'T051', 5: 'T052', 3: 'T053', 4: 'T054', 6: 'T006' });
    expect((await created<Item>('items', { name: 'Next' })).code).toBe('T055');
  });

  it('an old file without codes is numbered like the migration numbers a database', async () => {
    const backup = await exportAll();
    const strip = <T extends { code?: string }>(rows: T[]) => rows.map(({ code: _code, ...row }) => row);
    await env.DB.prepare('UPDATE code_counters SET next = 1').run();
    const res = await post('/api/admin/inventory/import?replace=true', {
      locations: strip(backup.inventory.locations),
      categories: backup.inventory.categories,
      items: strip(backup.inventory.items),
    });
    expect(res.status).toBe(200);
    // Numbered as migration 0014 numbers a database: by category and name; locations in tree order.
    expect((await codesById('items')).map((r) => r.code)).toEqual([
      'T005',
      'T002',
      'T004',
      'T006',
      'T003',
      'T001',
      'F001',
      'F002',
    ]);
    expect((await codesById('locations')).map((r) => r.code)).toEqual(['O002', 'O003', 'O001']);
  });
});
