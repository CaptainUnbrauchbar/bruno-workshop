// Changing the inventory is for admins only. One rule protects it: `app.use('/api/admin/*', requireAdmin)` in
// src/worker/index.ts. Reading is under /api/inventory/ for people with an inventory permission
// (`requireInventoryRead`; what they see is tested in read.test.ts). This test takes every inventory route from the
// OpenAPI document (nothing is listed by hand, so a new route is covered the moment it exists) and calls it without
// sign-in and as a signed-in person without any inventory permission (Max, seed).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { ApiTokenCreated, ErrorResponse } from '../../../src/shared/schemas';
import { call, json, loginAs, type CallInit } from '../helpers';

const PREFIX = '/api/admin/inventory/';
const READ_PREFIX = '/api/inventory/';
const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

interface Operation {
  method: string;
  /** As in the document, e.g. `/api/admin/inventory/items/{id}`. */
  template: string;
  /** With parameters filled in. */
  path: string;
  tags: string[];
}

const PARAMS: Record<string, string> = {
  id: '1',
  key: 'items/1/00000000-0000-0000-0000-000000000000.webp',
};

async function operations(): Promise<Operation[]> {
  const res = await call('/api/openapi.json', { cookie: await loginAs('admin') });
  const doc = await json<{ paths: Record<string, Record<string, { tags?: string[] } | undefined>> }>(res);
  return Object.entries(doc.paths).flatMap(([template, item]) =>
    METHODS.flatMap((method) => {
      const operation = item[method];
      if (!operation) return [];
      const path = template.replace(/\{(\w+)\}/g, (_, name: string) => PARAMS[name] ?? 'x');
      return [{ method: method.toUpperCase(), template, path, tags: operation.tags ?? [] }];
    }),
  );
}

const isInventory = (op: Operation) => op.template.startsWith(PREFIX) || op.template.startsWith(READ_PREFIX);
const label = (op: Operation) => `${op.method} ${op.template}`;

async function createToken(user: 'admin' | 'max'): Promise<string> {
  const res = await call('/api/tokens', {
    method: 'POST',
    cookie: await loginAs(user),
    body: { name: 'Script' },
  });
  expect(res.status).toBe(201);
  return (await json<ApiTokenCreated>(res)).token;
}

/** A body is sent where the method takes one, so that a refusal can only come from the access rule. */
function request(op: Operation, init: CallInit): Promise<Response> {
  const body = op.method === 'GET' || op.method === 'DELETE' ? undefined : {};
  return call(op.path, { ...init, method: op.method, body });
}

async function expectRefused(res: Response, status: 401 | 403, what: string) {
  expect(res.status, what).toBe(status);
  const { error } = await json<ErrorResponse>(res);
  expect(error.code, what).toBe(status === 401 ? 'unauthorized' : 'forbidden');
}

const inventoryRows = () =>
  env.DB.prepare(
    `SELECT (SELECT count(*) FROM locations) AS locations, (SELECT count(*) FROM categories) AS categories,
            (SELECT count(*) FROM items) AS items`,
  ).first();

describe('access to the inventory', () => {
  it('the OpenAPI document has the inventory, all of it under /api/admin/inventory/ or, read-only, /api/inventory/', async () => {
    const all = await operations();
    const inventory = all.filter(isInventory);
    // Items (7) + images (3) + locations (5) + categories (4) + import and status (2) + reading (4).
    expect(inventory.length).toBeGreaterThanOrEqual(25);
    expect(inventory.map((op) => op.method)).toEqual(
      expect.arrayContaining(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
    );
    // Under /api/inventory/ nothing changes anything.
    const reading = inventory.filter((op) => op.template.startsWith(READ_PREFIX));
    expect(reading.length).toBeGreaterThanOrEqual(4);
    expect(new Set(reading.map((op) => op.method))).toEqual(new Set(['GET']));
    // Whatever is tagged as inventory lives under the prefix, and the other way round.
    const tagged = all.filter((op) => op.tags.some((tag) => tag.startsWith('Inventory')));
    expect(tagged.map(label).sort()).toEqual(inventory.map(label).sort());
  });

  it('every inventory route refuses an anonymous caller (401)', async () => {
    for (const op of (await operations()).filter(isInventory)) {
      await expectRefused(await request(op, {}), 401, `${label(op)} without sign-in`);
      await expectRefused(
        await request(op, { token: 'pq_0000000000000000000000000000000000000000000', origin: null }),
        401,
        `${label(op)} with an unknown token`,
      );
    }
  });

  it('every inventory route refuses a signed-in person without inventory permission (403), by session and by API token', async () => {
    const before = await inventoryRows();
    const cookie = await loginAs('max');
    const token = await createToken('max');
    for (const op of (await operations()).filter(isInventory)) {
      await expectRefused(await request(op, { cookie }), 403, `${label(op)} as Max`);
      await expectRefused(
        await request(op, { token, origin: null }),
        403,
        `${label(op)} with the token of Max`,
      );
    }
    // Nothing got through: no row was changed, deleted or imported.
    expect(await inventoryRows()).toEqual(before);
    expect(before).toEqual({ locations: 3, categories: 14, items: 8 });
  });

  it('an admin reaches every inventory route, by session and by API token', async () => {
    const cookie = await loginAs('admin');
    const token = await createToken('admin');
    for (const op of (await operations()).filter(isInventory)) {
      // Read-only here: the point is that the access rule lets the request through to the route.
      if (op.method !== 'GET') continue;
      for (const init of [{ cookie }, { token, origin: null }]) {
        const res = await request(op, init);
        expect([401, 403], label(op)).not.toContain(res.status);
        await res.body?.cancel();
      }
    }
    const list = await call('/api/admin/inventory/items', { token, origin: null });
    expect(list.status).toBe(200);
    expect((await json<{ items: unknown[] }>(list)).items).toHaveLength(8);

    // Writing with the admin's token works too (scripts and agents use a pq_ token of an admin account).
    const created = await call('/api/admin/inventory/locations', {
      method: 'POST',
      token,
      origin: null,
      body: { name: 'Shelf B' },
    });
    expect(created.status).toBe(201);
  });
});
