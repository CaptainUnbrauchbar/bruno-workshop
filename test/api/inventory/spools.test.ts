// Filament for the request form from the inventory tables: the picker (`GET /api/filaments`), the spool photos
// and the deduction when a job is marked done.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Item } from '../../../src/shared/inventory/schemas';
import type { FilamentOverview, Job } from '../../../src/shared/schemas';
import { SAMPLE, call, loginAs } from '../helpers';
import { api, json } from './helpers';

const overview = async () =>
  json<FilamentOverview>(await call('/api/filaments', { cookie: await loginAs('max') }));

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
          name: 'PETG Black',
          material: 'PETG',
          color_name: 'Black',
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

  it('cleans up material and colour; without a price there is no price per kg', async () => {
    const created = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: {
          item_type: 'filament',
          name: 'PETG Rot',
          quantity: 240,
          attributes: { material: ' PETG  Matte ', farbe_name: 'Rot', farbe_hex: 'rot', nenngewicht_g: 1000 },
        },
      }),
    );
    const { spools } = await overview();
    // By material, then colour: PETG, PETG Matte, PLA.
    expect(spools.map((s) => s.id)).toEqual([7, created.id, 8]);
    expect(spools[1]).toEqual({
      id: created.id,
      name: 'PETG Rot',
      material: 'PETG Matte', // as in the inventory, only the whitespace cleaned up
      color_name: 'Rot',
      color_hex: null, // not a colour value
      manufacturer: null,
      remaining_g: 240,
      price_per_kg: null,
      image_url: null,
    });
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
    expect((await call(`/api/filaments/abc/image/${name}`, { cookie: max })).status).toBe(404);
    expect((await call(`/api/filaments/7/image/${name}`)).status).toBe(401);

    // A used-up spool is not in the list, so neither is its photo.
    await api('/api/admin/inventory/items/7/adjust', { method: 'POST', body: { delta: -5000 } });
    expect((await call(`/api/filaments/7/image/${name}`, { cookie: max })).status).toBe(404);
    await api('/api/admin/inventory/items/7/adjust', { method: 'POST', body: { delta: 930 } });
    expect((await call(`/api/filaments/7/image/${name}`, { cookie: max })).status).toBe(200);

    // The object is gone from the bucket: 404, not an error.
    await env.IMAGES.delete(spool.image_key ?? '');
    expect((await call(`/api/filaments/7/image/${name}`, { cookie: max })).status).toBe(404);
  });

  it('records the usage when a job is marked done but never deducts, even if asked', async () => {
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
      filament_deducted: false,
    });
    // The stock is the bridge's business (bookings) and the weighing's: untouched.
    const spool = await json<Item>(await api('/api/admin/inventory/items/7'));
    expect(spool.quantity).toBe(930);
    expect(spool.attributes.bruttogewicht_g).toBe(1180);

    // The owner sees usage and cost.
    const own = await json<Job>(await call('/api/jobs/1', { cookie: await loginAs('max') }));
    expect(own).toMatchObject({ filament_used_g: 25.04, filament_cost_eur: 0.58 });

    // Correcting the usage works, with or without the old flag, and leaves the spool alone.
    for (const deduct of [true, false, undefined]) {
      const fixed = await json<Job>(await patch(1, { filament: { spool_id: 7, grams: 30, deduct } }));
      expect(fixed).toMatchObject({ filament_used_g: 30, filament_cost_eur: 0.69, filament_deducted: false });
    }
    expect((await json<Item>(await api('/api/admin/inventory/items/7'))).quantity).toBe(930);

    // The old flag with an unknown spool, a part or no spool at all: nothing to refuse, nothing deducted.
    for (const spool_id of [99, 1, null]) {
      const res = await patch(2, { filament: { spool_id, grams: 5, deduct: true } });
      expect(res.status, String(spool_id)).toBe(200);
      expect(await json<Job>(res)).toMatchObject({ filament_deducted: false });
    }
    expect((await json<Item>(await api('/api/admin/inventory/items/7'))).quantity).toBe(930);
    expect((await json<Item>(await api('/api/admin/inventory/items/8'))).quantity).toBe(165);
    // Without deducting, the price of the spool still gives the cost.
    const priced = await json<Job>(await patch(2, { filament: { spool_id: 8, grams: 100, deduct: false } }));
    expect(priced).toMatchObject({ filament_cost_eur: 2.5, filament_deducted: false });
    expect((await json<Item>(await api('/api/admin/inventory/items/8'))).quantity).toBe(165);
  });
});
