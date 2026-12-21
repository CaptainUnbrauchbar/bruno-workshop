// Reading the inventory with a permission (/api/inventory/*): people see only the kinds of items granted to them,
// read-only. Seed: Lea may read filament (items 7 and 8), Max has no inventory permission, items 1–6 are parts.
import { describe, expect, it } from 'vitest';
import type { Category, Item } from '../../../src/shared/inventory/schemas';

type ItemList = { items: Item[] };
type CategoryList = { categories: Category[] };
import type { ApiTokenCreated, ErrorResponse, User } from '../../../src/shared/schemas';
import { call, json, loginAs } from '../helpers';
import { api } from './helpers';

const WEBP = (() => {
  const bytes = new Uint8Array(64);
  bytes.set(
    [...'RIFF'].map((c) => c.charCodeAt(0)),
    0,
  );
  bytes.set(
    [...'WEBP'].map((c) => c.charCodeAt(0)),
    8,
  );
  return bytes;
})();

async function items(cookie: string, query = ''): Promise<Item[]> {
  const res = await call(`/api/inventory/items${query}`, { cookie });
  expect(res.status).toBe(200);
  return (await json<ItemList>(res)).items;
}

async function grant(id: number, permissions: string[]): Promise<User> {
  const res = await api(`/api/admin/users/${id}`, { method: 'PATCH', body: { permissions } });
  expect(res.status).toBe(200);
  return json<User>(res);
}

async function photo(id: number): Promise<string> {
  const res = await api(`/api/admin/inventory/items/${id}/image`, {
    method: 'PUT',
    raw: { data: WEBP, type: 'image/webp' },
  });
  expect(res.status).toBe(200);
  return (await json<Item>(res)).image_key ?? '';
}

describe('reading the inventory with a permission', () => {
  it('shows only the kinds granted: filament for Lea', async () => {
    const lea = await loginAs('lea');
    const list = await items(lea);
    expect(list.map((i) => i.id).sort((a, b) => a - b)).toEqual([7, 8]);
    // Every field, prices and notes included (the owner's decision): the same item as the admin sees it.
    const asAdmin = await json<Item>(await api('/api/admin/inventory/items/7'));
    expect(list.find((i) => i.id === 7)).toEqual(asAdmin);

    // Filters work inside what may be read; asking for parts finds nothing.
    expect(await items(lea, '?type=part')).toEqual([]);
    expect((await items(lea, '?q=petg')).map((i) => i.id)).toContain(7);
  });

  it('a single item of another kind is not found', async () => {
    const lea = await loginAs('lea');
    expect((await call('/api/inventory/items/7', { cookie: lea })).status).toBe(200);
    const part = await call('/api/inventory/items/1', { cookie: lea });
    expect(part.status).toBe(404);
    expect((await json<ErrorResponse>(part)).error.code).toBe('not_found');
    expect((await call('/api/inventory/items/9999', { cookie: lea })).status).toBe(404);
  });

  it('categories only of the kinds granted', async () => {
    const lea = await loginAs('lea');
    const res = await call('/api/inventory/categories', { cookie: lea });
    const { categories } = await json<CategoryList>(res);
    expect(categories.length).toBeGreaterThan(0);
    expect(new Set(categories.map((c) => c.item_type))).toEqual(new Set(['filament']));
  });

  it('photos only of items of the kinds granted', async () => {
    const spool = await photo(7);
    const screw = await photo(1);
    const lea = await loginAs('lea');
    const ok = await call(`/api/inventory/images/${spool}`, { cookie: lea });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('Content-Type')).toBe('image/webp');
    await ok.body?.cancel();
    expect((await call(`/api/inventory/images/${screw}`, { cookie: lea })).status).toBe(404);
    // A key that belongs to no item (any more) is not served either.
    expect(
      (await call('/api/inventory/images/items/7/00000000-0000-0000-0000-000000000000.webp', { cookie: lea }))
        .status,
    ).toBe(404);
  });

  it('both kinds: everything, like an admin', async () => {
    await grant(3, ['inventory.part', 'inventory.filament']);
    const lea = await loginAs('lea');
    expect(await items(lea)).toHaveLength(8);
    expect((await call('/api/inventory/items/1', { cookie: lea })).status).toBe(200);
  });

  it('read-only: the admin routes stay closed', async () => {
    const lea = await loginAs('lea');
    for (const [method, path] of [
      ['GET', '/api/admin/inventory/items'],
      ['PATCH', '/api/admin/inventory/items/7'],
      ['POST', '/api/admin/inventory/items/7/adjust'],
      ['GET', '/api/admin/inventory/locations'],
    ] as const) {
      const res = await call(path, { method, cookie: lea, body: method === 'GET' ? undefined : {} });
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  it('without an inventory permission: 403, and taking it away closes the inventory at once', async () => {
    const max = await loginAs('max');
    const res = await call('/api/inventory/items', { cookie: max });
    expect(res.status).toBe(403);
    expect((await json<ErrorResponse>(res)).error.code).toBe('forbidden');

    const lea = await loginAs('lea');
    await grant(3, []);
    expect((await call('/api/inventory/items', { cookie: lea })).status).toBe(403);
  });

  it('an admin reads everything through the same routes', async () => {
    const admin = await loginAs('admin');
    expect(await items(admin)).toHaveLength(8);
    const { categories } = await json<CategoryList>(
      await call('/api/inventory/categories', { cookie: admin }),
    );
    const all = await json<CategoryList>(await call('/api/admin/inventory/categories', { cookie: admin }));
    expect(categories).toEqual(all.categories);
  });

  it('with an API token of the person (needs the permission api_tokens as well)', async () => {
    await grant(3, ['inventory.filament', 'api_tokens']);
    const lea = await loginAs('lea');
    const res = await call('/api/tokens', { method: 'POST', cookie: lea, body: { name: 'Script' } });
    const { token } = await json<ApiTokenCreated>(res);
    const list = await call('/api/inventory/items', { token, origin: null });
    expect(list.status).toBe(200);
    expect((await json<ItemList>(list)).items.map((i) => i.item_type)).toEqual(['filament', 'filament']);
  });

  it('the sign-in status carries the permissions', async () => {
    const lea = await loginAs('lea');
    const me = await json<{ user: { permissions: string[] } }>(await call('/api/auth/me', { cookie: lea }));
    expect(me.user.permissions).toEqual([
      'jobs.3d',
      'jobs.paper',
      'queue.position',
      'camera.own',
      'inventory.filament',
    ]);
  });

  it('inventory.tool grants read-only access to tools and tool categories only', async () => {
    const tool = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: { item_type: 'tool', name: 'Digital caliper', category: 'Measuring tools', quantity: 1 },
      }),
    );
    // Lea has only inventory.filament: the tool is hidden from her.
    const lea = await loginAs('lea');
    expect((await call(`/api/inventory/items/${tool.id}`, { cookie: lea })).status).toBe(404);
    expect(await items(lea, '?type=tool')).toEqual([]);

    // Grant Max only inventory.tool: he sees the tool and tool categories, nothing else.
    await grant(2, ['inventory.tool']);
    const max = await loginAs('max');
    expect((await items(max)).map((i) => i.id)).toEqual([tool.id]);
    expect((await call(`/api/inventory/items/${tool.id}`, { cookie: max })).status).toBe(200);
    expect((await call('/api/inventory/items/1', { cookie: max })).status).toBe(404);
    expect((await call('/api/inventory/items/7', { cookie: max })).status).toBe(404);
    const { categories } = await json<CategoryList>(await call('/api/inventory/categories', { cookie: max }));
    expect(categories.length).toBeGreaterThan(0);
    expect(new Set(categories.map((c) => c.item_type))).toEqual(new Set(['tool']));
  });
});
