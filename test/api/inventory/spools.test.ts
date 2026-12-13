// Filament for the request form from the app's own inventory tables (the default), and the switch between them and
// the former inventory-app: remote only while INVENTORY_URL is configured AND the flag `inventory_migrated` is not
// set. The remote path itself is covered by ../filaments.test.ts.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { InventoryImportResult, InventoryStatus, Item } from '../../../src/shared/inventory/schemas';
import type { ErrorResponse, FilamentOverview, Job } from '../../../src/shared/schemas';
import { INVENTORY_ENV, SAMPLE, call, fakeInventory, loginAs, stubOutbound, type FakeItem } from '../helpers';
import { api, json } from './helpers';

const STATUS = '/api/admin/inventory/status';

const overview = async (callEnv?: typeof INVENTORY_ENV) =>
  json<FilamentOverview>(await call('/api/filaments', { cookie: await loginAs('max'), env: callEnv }));

const status = async (callEnv?: Record<string, string>) =>
  json<InventoryStatus>(await api(STATUS, { env: callEnv }));

const setMigrated = (migrated: boolean, callEnv?: typeof INVENTORY_ENV) =>
  api(STATUS, { method: 'PUT', body: { migrated }, env: callEnv });

/** What the former inventory-app would answer: one spool that the own tables do not have. */
const remoteSpools = (): FakeItem[] => [
  {
    id: 70,
    name: 'ASA Grau',
    item_type: 'filament',
    quantity: 500,
    price: 30,
    attributes: { material: 'ASA', farbe_name: 'Grau', nenngewicht_g: 1000 },
  },
];

describe('filament from the own inventory tables', () => {
  it('lists the spools with filament left for everyone signed in', async () => {
    // An empty spool and parts do not belong into the list.
    await api('/api/admin/inventory/items', {
      method: 'POST',
      body: { item_type: 'filament', name: 'TPU leer', quantity: 0, attributes: { material: 'TPU' } },
    });
    expect(await overview()).toEqual({
      connected: true,
      error: null,
      spools: [
        {
          id: 7,
          name: 'PETG Schwarz',
          material: 'PETG',
          color_name: 'Schwarz',
          color_hex: '#1A1A1A',
          manufacturer: 'eSUN',
          remaining_g: 930,
          price_per_kg: 22.99,
          image_url: null,
        },
        {
          id: 8,
          name: 'PLA Orange',
          material: 'PLA',
          color_name: 'Orange',
          color_hex: '#F57C00',
          manufacturer: 'Polymaker',
          remaining_g: 165,
          price_per_kg: 24.99,
          image_url: null,
        },
      ],
    });
    expect((await call('/api/filaments')).status).toBe(401);
  });

  it('no filament in the inventory at all: not connected, the form falls back to its basic materials', async () => {
    // All spools used up: still an inventory, with nothing in stock.
    for (const id of [7, 8]) {
      await api(`/api/admin/inventory/items/${id}/adjust`, { method: 'POST', body: { delta: -5000 } });
    }
    expect(await overview()).toEqual({ connected: true, error: null, spools: [] });

    for (const id of [7, 8]) await api(`/api/admin/inventory/items/${id}`, { method: 'DELETE' });
    expect(await overview()).toEqual({ connected: false, error: null, spools: [] });
  });

  it('serves the photo of a spool from the bucket IMAGES, to friends too', async () => {
    const upload = (id: number) =>
      api(`/api/admin/inventory/items/${id}/image`, {
        method: 'PUT',
        raw: { data: SAMPLE.webp, type: 'image/webp' },
      });
    const spool = await json<Item>(await upload(7));
    const screw = await json<Item>(await upload(1));
    const name = spool.image_key?.split('/').at(-1) ?? '';
    expect(name).toMatch(/^[0-9a-f-]{36}\.webp$/);

    const max = await loginAs('max');
    const listed = (await overview()).spools.find((s) => s.id === 7);
    expect(listed?.image_url).toBe(`/api/filaments/7/image/${name}`);

    const res = await call(listed?.image_url ?? '', { cookie: max });
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(SAMPLE.webp);

    // Only spools, only the current photo; the inventory's own image route stays closed to friends.
    expect((await call('/api/filaments/7/image/old.webp', { cookie: max })).status).toBe(404);
    expect((await call('/api/filaments/8/image/' + name, { cookie: max })).status).toBe(404);
    const screwName = screw.image_key?.split('/').at(-1) ?? '';
    expect((await call(`/api/filaments/1/image/${screwName}`, { cookie: max })).status).toBe(404);
    expect((await call(`/api/admin/inventory/images/${spool.image_key}`, { cookie: max })).status).toBe(403);
    expect((await call(`/api/filaments/7/image/${name}`)).status).toBe(401);

    // The object is gone from the bucket: 404, not an error.
    await env.IMAGES.delete(spool.image_key ?? '');
    expect((await call(`/api/filaments/7/image/${name}`, { cookie: max })).status).toBe(404);
  });

  it('deducts the usage from the spool when a job is marked done, once', async () => {
    const admin = await loginAs('admin');
    const patch = (id: number, body: unknown) =>
      call(`/api/admin/jobs/${id}`, { method: 'PATCH', cookie: admin, body });

    const res = await patch(1, { status: 'done', filament: { spool_id: 7, grams: 25.04, deduct: true } });
    expect(res.status).toBe(200);
    expect(await json<Job>(res)).toMatchObject({
      status: 'done',
      spool_id: 7,
      filament_used_g: 25.04,
      filament_cost_eur: 0.58,
      filament_deducted: true,
    });
    // Rounded to 0.1 g like the old integration; the gross weight follows.
    const spool = await json<Item>(await api('/api/admin/inventory/items/7'));
    expect(spool.quantity).toBe(905);
    expect(spool.attributes.bruttogewicht_g).toBe(1155);

    expect((await patch(1, { filament: { spool_id: 7, grams: 30, deduct: true } })).status).toBe(409);
    expect((await json<Item>(await api('/api/admin/inventory/items/7'))).quantity).toBe(905);

    // Unknown spool, a part instead of a spool, no spool at all: nothing is deducted.
    for (const spool_id of [99, 1, null]) {
      const refused = await patch(2, { filament: { spool_id, grams: 5, deduct: true } });
      expect(refused.status, String(spool_id)).toBe(400);
      expect((await json<ErrorResponse>(refused)).error.code).toBe('validation_error');
    }
    // Without deducting, the price of the spool still gives the cost.
    const priced = await json<Job>(await patch(2, { filament: { spool_id: 8, grams: 100, deduct: false } }));
    expect(priced).toMatchObject({ filament_cost_eur: 2.5, filament_deducted: false });
    expect((await json<Item>(await api('/api/admin/inventory/items/8'))).quantity).toBe(165);
  });
});

describe('switch between the own tables and the former inventory-app', () => {
  it('status: local by default, with counts, counters and the base URL of the labels', async () => {
    expect(await status()).toEqual({
      source: 'local',
      migrated: false,
      migrated_at: null,
      remote_configured: false,
      counts: { locations: 3, categories: 10, items: 8 },
      sequences: { locations: 3, categories: 10, items: 8 },
      public_base_url: null,
    });
    expect((await status({ PUBLIC_BASE_URL: ' https://inventar.example/ ' })).public_base_url).toBe(
      'https://inventar.example',
    );
  });

  it('remote only while INVENTORY_URL is set and the flag is not; an admin sets and clears the flag', async () => {
    const calls = stubOutbound(fakeInventory(remoteSpools()));

    // Configured, not migrated: the old app answers, exactly as before the merge.
    expect(await status(INVENTORY_ENV)).toMatchObject({
      source: 'remote',
      migrated: false,
      remote_configured: true,
    });
    expect((await overview(INVENTORY_ENV)).spools.map((s) => s.id)).toEqual([70]);
    expect(calls).toHaveLength(1);

    // Flag set: the own tables, nothing goes out any more.
    const set = await setMigrated(true, INVENTORY_ENV);
    expect(set.status).toBe(200);
    const migrated = await json<InventoryStatus>(set);
    expect(migrated).toMatchObject({ source: 'local', migrated: true, remote_configured: true });
    expect(migrated.migrated_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect((await overview(INVENTORY_ENV)).spools.map((s) => s.id)).toEqual([7, 8]);
    expect(calls).toHaveLength(1);

    // The way back: flag cleared, the old app answers again (asked anew, not from the cache).
    expect(await json<InventoryStatus>(await setMigrated(false, INVENTORY_ENV))).toMatchObject({
      source: 'remote',
      migrated: false,
      migrated_at: null,
    });
    expect((await overview(INVENTORY_ENV)).spools.map((s) => s.id)).toEqual([70]);
    expect(calls).toHaveLength(2);

    // Without INVENTORY_URL the flag does not matter: always the own tables.
    expect(await status()).toMatchObject({ source: 'local', migrated: false, remote_configured: false });
    expect((await overview()).spools.map((s) => s.id)).toEqual([7, 8]);
    expect(calls).toHaveLength(2);
  });

  it('a successful import sets the flag: from then on deductions go to the own tables', async () => {
    const remote = remoteSpools();
    const calls = stubOutbound(fakeInventory(remote));
    expect((await overview(INVENTORY_ENV)).spools.map((s) => s.id)).toEqual([70]);

    // A refused import (no confirmation) changes nothing.
    const file = await json<{ inventory: unknown }>(await api('/api/admin/export'));
    expect((await api('/api/admin/inventory/import', { method: 'POST', body: file })).status).toBe(409);
    expect((await status(INVENTORY_ENV)).source).toBe('remote');

    const imported = await api('/api/admin/inventory/import?replace=true', {
      method: 'POST',
      body: file,
      env: INVENTORY_ENV,
    });
    expect(imported.status).toBe(200);
    expect((await json<InventoryImportResult>(imported)).imported.items).toBe(8);
    expect(await status(INVENTORY_ENV)).toMatchObject({ source: 'local', migrated: true });

    const before = calls.length;
    const done = await call('/api/admin/jobs/1', {
      method: 'PATCH',
      cookie: await loginAs('admin'),
      body: { status: 'done', filament: { spool_id: 7, grams: 30, deduct: true } },
      env: INVENTORY_ENV,
    });
    expect(done.status).toBe(200);
    expect((await json<Item>(await api('/api/admin/inventory/items/7'))).quantity).toBe(900);
    expect(calls).toHaveLength(before);
    expect(remote[0]?.quantity).toBe(500);
  });

  it('only admins read or change the switch; the body is validated', async () => {
    const max = await loginAs('max');
    expect((await call(STATUS, { cookie: max })).status).toBe(403);
    expect((await call(STATUS, { method: 'PUT', cookie: max, body: { migrated: true } })).status).toBe(403);
    expect((await status()).migrated).toBe(false);
    expect((await api(STATUS, { method: 'PUT', body: { migrated: 'yes' } })).status).toBe(400);
    expect((await api(STATUS, { method: 'PUT', body: {} })).status).toBe(400);
  });
});
