import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Item } from '../../../src/shared/inventory/schemas';
import type { ErrorResponse, Export } from '../../../src/shared/schemas';
import { api, json } from './helpers';

const names = (items: Item[]) => items.map((i) => i.name).sort();

describe('GET /api/admin/inventory/items', () => {
  it('returns all 8 seed items with location path and is_low', async () => {
    const res = await api('/api/admin/inventory/items');
    expect(res.status).toBe(200);
    const { items } = await json<{ items: Item[] }>(res);
    expect(items).toHaveLength(8);
    const schraube = items.find((i) => i.id === 1);
    expect(schraube?.location_path).toBe('Workshop shelf › Screw assortment box');
    expect(schraube?.attributes).toMatchObject({ gewinde: 'M3', laenge_mm: 10 });
    expect(schraube?.is_low).toBe(false);
  });

  it('search "m3" matches screw and heat-set insert', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=m3'));
    expect(names(items)).toEqual(['Heat-set insert M3', 'Socket head screw M3×10']);
  });

  it('search "PETG" matches only the PETG filament', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=PETG'));
    expect(names(items)).toEqual(['PETG Black']);
  });

  it('every word must occur; m3x10 matches M3×10', async () => {
    const both = await json<{ items: Item[] }>(
      await api(`/api/admin/inventory/items?q=${encodeURIComponent('m3 brass')}`),
    );
    expect(names(both.items)).toEqual(['Heat-set insert M3']);
    const x = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=m3x10'));
    expect(names(x.items)).toEqual(['Socket head screw M3×10']);
  });

  it('searches the location path and attribute values, not attribute keys', async () => {
    const byPath = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=dry box'));
    expect(names(byPath.items)).toEqual(['PETG Black', 'PLA Orange']);
    const byKey = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=laenge_mm'));
    expect(byKey.items).toHaveLength(0);
  });

  it('low=1 returns heat-set insert and PLA', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?low=1'));
    expect(names(items)).toEqual(['Heat-set insert M3', 'PLA Orange']);
    expect(items.every((i) => i.is_low)).toBe(true);
  });

  it('filters by type, category and location', async () => {
    const filament = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?type=filament'));
    expect(filament.items).toHaveLength(2);
    const bearings = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?category=bearings'));
    expect(names(bearings.items)).toEqual(['Ball bearing 608ZZ']);
    const ort = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?location_id=1'));
    expect(ort.items).toHaveLength(3);
  });

  it('treats % and _ in the search as ordinary characters', async () => {
    const { items } = await json<{ items: Item[] }>(
      await api(`/api/admin/inventory/items?q=${encodeURIComponent('%')}`),
    );
    expect(items).toHaveLength(0);
  });
});

describe('CRUD /api/admin/inventory/items', () => {
  it('creates an item, reads, changes and deletes it', async () => {
    const created = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: {
        name: 'Nut M3',
        category: 'Nuts',
        location_id: 2,
        quantity: 100,
        attributes: { gewinde: 'M3' },
      },
    });
    expect(created.status).toBe(201);
    const item = await json<Item>(created);
    expect(item).toMatchObject({ id: 9, item_type: 'part', unit: 'pcs', quantity: 100, min_quantity: null });
    expect(item.created_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

    const fetched = await json<Item>(await api('/api/admin/inventory/items/9'));
    expect(fetched.location_path).toBe('Workshop shelf › Screw assortment box');

    const patched = await api('/api/admin/inventory/items/9', {
      method: 'PATCH',
      body: {
        name: 'Hex nut M3',
        attributes: { gewinde: 'M3', form: 'Hex' },
        location_id: null,
      },
    });
    expect(patched.status).toBe(200);
    const updated = await json<Item>(patched);
    expect(updated.name).toBe('Hex nut M3');
    expect(updated.attributes).toEqual({ gewinde: 'M3', form: 'Hex' });
    expect(updated.location_id).toBeNull();
    expect(updated.location_path).toBeNull();
    expect(updated.quantity).toBe(100);
    expect(updated.category).toBe('Nuts');

    expect((await api('/api/admin/inventory/items/9', { method: 'DELETE' })).status).toBe(204);
    expect((await api('/api/admin/inventory/items/9')).status).toBe(404);
  });

  it('PATCH replaces attributes completely and leaves missing fields unchanged', async () => {
    const res = await api('/api/admin/inventory/items/1', {
      method: 'PATCH',
      body: { attributes: { gewinde: 'M3' } },
    });
    const item = await json<Item>(res);
    expect(item.attributes).toEqual({ gewinde: 'M3' });
    expect(item.name).toBe('Socket head screw M3×10');
    expect(item.min_quantity).toBe(50);
  });

  it('never reuses IDs (AUTOINCREMENT)', async () => {
    await api('/api/admin/inventory/items/8', { method: 'DELETE' });
    const item = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: { name: 'Neu' } }),
    );
    expect(item.id).toBe(9);
  });

  it('takes the unit of the template, or Stk', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: { name: 'Kabel', unit: 'm' } }),
    );
    expect(item.unit).toBe('m');
    expect(item.category).toBe('Sonstiges');
  });

  it('rejects invalid input, message in the language of the request', async () => {
    const res = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: { name: '', quantity: -1 },
      headers: { 'Accept-Language': 'de-DE,de;q=0.9,en;q=0.5' },
    });
    expect(res.status).toBe(400);
    const { error } = await json<ErrorResponse>(res);
    expect(error.code).toBe('validation_error');
    expect(error.message).toContain('Name darf nicht leer sein');
    expect(error.details?.map((d) => d.path)).toEqual(['name', 'quantity']);
  });

  it('rejects unknown storage locations', async () => {
    const res = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: { name: 'X', location_id: 99 },
    });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.message).toContain('Location #99');
  });

  it('answers in the language from Accept-Language, otherwise in the instance default', async () => {
    const message = async (lang?: string) =>
      (
        await json<ErrorResponse>(
          await api('/api/admin/inventory/items/999', lang ? { headers: { 'Accept-Language': lang } } : {}),
        )
      ).error.message;
    expect(await message()).toBe('Item #999 not found.');
    expect(await message('de')).toBe('Teil #999 wurde nicht gefunden.');
    expect(await message('de-AT,en;q=0.5')).toBe('Teil #999 wurde nicht gefunden.');
    expect(await message('fr-FR,fr;q=0.9')).toBe('Item #999 not found.');
    expect(await message('fr,de;q=0.8,en;q=0.5')).toBe('Teil #999 wurde nicht gefunden.');
  });

  it('reports 404 as a uniform error', async () => {
    const res = await api('/api/admin/inventory/items/999');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: { code: 'not_found', message: 'Item #999 not found.' },
    });
  });
});

describe('price', () => {
  it('seed: prices per piece and per spool, otherwise null', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items'));
    const price = (id: number) => items.find((i) => i.id === id)?.price;
    expect(price(1)).toBe(0.08);
    expect(price(7)).toBe(22.99);
    expect(price(2)).toBeNull();
  });

  it('create, change, delete via null; PATCH without price leaves it alone', async () => {
    const created = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: { name: 'Mutter M4', price: 0.04 } }),
    );
    expect(created.price).toBe(0.04);
    expect(
      (await json<Item>(await api('/api/admin/inventory/items', { method: 'POST', body: { name: 'X' } })))
        .price,
    ).toBeNull();

    const renamed = await json<Item>(
      await api(`/api/admin/inventory/items/${created.id}`, {
        method: 'PATCH',
        body: { name: 'Mutter M4 A2' },
      }),
    );
    expect(renamed.price).toBe(0.04);
    const changed = await json<Item>(
      await api(`/api/admin/inventory/items/${created.id}`, { method: 'PATCH', body: { price: 0.05 } }),
    );
    expect(changed.price).toBe(0.05);
    const cleared = await json<Item>(
      await api(`/api/admin/inventory/items/${created.id}`, { method: 'PATCH', body: { price: null } }),
    );
    expect(cleared.price).toBeNull();
  });

  it('filament: the spool price is kept when weighing and adjusting', async () => {
    await api('/api/admin/inventory/items/7/weigh', { method: 'POST', body: { bruttogewicht_g: 800 } });
    await api('/api/admin/inventory/items/7/adjust', { method: 'POST', body: { delta: -50 } });
    const item = await json<Item>(await api('/api/admin/inventory/items/7'));
    expect(item).toMatchObject({ price: 22.99, quantity: 500 });
  });

  it('rounds to 4 decimal places, negative or too high → 400', async () => {
    const rounded = await json<Item>(
      await api('/api/admin/inventory/items/2', { method: 'PATCH', body: { price: 0.123456 } }),
    );
    expect(rounded.price).toBe(0.1235);

    const negative = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: { name: 'X', price: -1 },
    });
    expect(negative.status).toBe(400);
    expect((await json<ErrorResponse>(negative)).error.details?.[0]).toMatchObject({
      path: 'price',
      message: 'Must not be negative',
    });
    const huge = await api('/api/admin/inventory/items/2', { method: 'PATCH', body: { price: 5_000_000 } });
    expect(huge.status).toBe(400);
  });

  it('is part of the export', async () => {
    const exported = await json<Export>(await api('/api/admin/export'));
    expect(exported.inventory.items.find((i) => i.id === 8)?.price).toBe(24.99);
  });
});

describe('POST /api/admin/inventory/items/:id/adjust', () => {
  it('changes the quantity by delta', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items/1/adjust', { method: 'POST', body: { delta: -5 } }),
    );
    expect(item.quantity).toBe(175);
  });

  it('never goes below 0', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items/3/adjust', { method: 'POST', body: { delta: -1000 } }),
    );
    expect(item.quantity).toBe(0);
    expect(item.is_low).toBe(true);
  });

  it('carries the gross weight along for filament', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items/8/adjust', { method: 'POST', body: { delta: -15 } }),
    );
    expect(item.quantity).toBe(150);
    expect(item.attributes.bruttogewicht_g).toBe(380);
  });

  it('updates updated_at', async () => {
    await env.DB.prepare("UPDATE items SET updated_at = '2020-01-01T00:00:00Z' WHERE id = 1").run();
    const item = await json<Item>(
      await api('/api/admin/inventory/items/1/adjust', { method: 'POST', body: { delta: 1 } }),
    );
    expect(item.updated_at > '2020-01-01T00:00:00Z').toBe(true);
  });

  it('stays consistent under parallel calls', async () => {
    await Promise.all(
      Array.from({ length: 10 }, () =>
        api('/api/admin/inventory/items/7/adjust', { method: 'POST', body: { delta: -10 } }),
      ),
    );
    const item = await json<Item>(await api('/api/admin/inventory/items/7'));
    expect(item.quantity).toBe(830);
    expect(item.attributes.bruttogewicht_g).toBe(1080);
  });
});

describe('POST /api/admin/inventory/items/:id/weigh', () => {
  it('PETG at 800 g gross gives 550 g net', async () => {
    const res = await api('/api/admin/inventory/items/7/weigh', {
      method: 'POST',
      body: { bruttogewicht_g: 800 },
    });
    expect(res.status).toBe(200);
    const item = await json<Item>(res);
    expect(item.quantity).toBe(550);
    expect(item.attributes.bruttogewicht_g).toBe(800);
  });

  it('is rejected with 400 for components', async () => {
    const res = await api('/api/admin/inventory/items/1/weigh', {
      method: 'POST',
      body: { bruttogewicht_g: 10 },
    });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.code).toBe('validation_error');
  });

  it('needs an empty weight', async () => {
    await api('/api/admin/inventory/items/8', { method: 'PATCH', body: { attributes: { material: 'PLA' } } });
    const res = await api('/api/admin/inventory/items/8/weigh', {
      method: 'POST',
      body: { bruttogewicht_g: 500 },
    });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.message).toContain('empty spool weight');
  });
});

describe('name on creation', () => {
  it('filament without a name: from material, Zusatz and colour', async () => {
    const res = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: {
        item_type: 'filament',
        attributes: { material: 'PLA', zusatz: 'Basic', farbe_name: 'Weiß', hersteller: 'Bambu Lab' },
      },
    });
    expect(res.status).toBe(201);
    expect((await json<Item>(res)).name).toBe('PLA Basic Weiß');
  });

  it('a given name takes precedence', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: { item_type: 'filament', name: 'TPU for AMS (68D)', attributes: { material: 'TPU' } },
      }),
    );
    expect(item.name).toBe('TPU for AMS (68D)');
  });

  it('without a name and without material/colour, or for components: 400 on the name', async () => {
    for (const body of [{ item_type: 'filament', attributes: { hersteller: 'eSUN' } }, { quantity: 5 }]) {
      const res = await api('/api/admin/inventory/items', { method: 'POST', body });
      expect(res.status).toBe(400);
      const { error } = await json<ErrorResponse>(res);
      expect(error.code).toBe('validation_error');
      expect(error.details?.map((d) => d.path)).toEqual(['name']);
    }
  });
});

describe('creating and editing filament', () => {
  const spule = {
    item_type: 'filament',
    name: 'PLA Weiß',
    category: 'Filament',
    quantity: 0,
    attributes: { material: 'PLA', nenngewicht_g: 1000, leergewicht_g: 200, bruttogewicht_g: 1150 },
  };

  it('computes quantity from gross and empty weight and sets unit g', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: { ...spule, unit: 'Stk' } }),
    );
    expect(item.quantity).toBe(950);
    expect(item.unit).toBe('g');
  });

  it('PATCH: a new gross weight determines the quantity', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items/7', {
        method: 'PATCH',
        body: { attributes: { leergewicht_g: 250, bruttogewicht_g: 650 } },
      }),
    );
    expect(item.quantity).toBe(400);
  });

  it('PATCH: an explicitly set quantity wins when the gross weight is unchanged', async () => {
    const before = await json<Item>(await api('/api/admin/inventory/items/7'));
    const item = await json<Item>(
      await api('/api/admin/inventory/items/7', {
        method: 'PATCH',
        body: { quantity: 500, attributes: before.attributes },
      }),
    );
    expect(item.quantity).toBe(500);
    expect(item.attributes.bruttogewicht_g).toBe(750);
  });

  it('PATCH: a changed empty weight recomputes the quantity', async () => {
    const before = await json<Item>(await api('/api/admin/inventory/items/7'));
    const item = await json<Item>(
      await api('/api/admin/inventory/items/7', {
        method: 'PATCH',
        body: { attributes: { ...before.attributes, leergewicht_g: 180 } },
      }),
    );
    expect(item.quantity).toBe(1000);
  });
});

describe('estimated stock (stock_level)', () => {
  const schraube = { name: 'Pan head screw M3×8', category: 'Screws', stock_level: 'medium' };

  it('seed items are counted (stock_level null)', async () => {
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items'));
    expect(items.every((i) => i.stock_level === null)).toBe(true);
  });

  it('creates an estimated item; medium is not "running low"', async () => {
    const res = await api('/api/admin/inventory/items', { method: 'POST', body: schraube });
    expect(res.status).toBe(201);
    const item = await json<Item>(res);
    expect(item).toMatchObject({ stock_level: 'medium', is_low: false, quantity: 0 });
  });

  it('"low" counts as running low and appears with low=1', async () => {
    const { id } = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: schraube }),
    );
    const patched = await json<Item>(
      await api(`/api/admin/inventory/items/${id}`, { method: 'PATCH', body: { stock_level: 'low' } }),
    );
    expect(patched.is_low).toBe(true);
    const { items } = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?low=1'));
    expect(names(items)).toEqual(['Heat-set insert M3', 'PLA Orange', 'Pan head screw M3×8']);
  });

  it('min_quantity does not count for estimated stock', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items/2', { method: 'PATCH', body: { stock_level: 'high' } }),
    );
    expect(item.quantity).toBe(35);
    expect(item.min_quantity).toBe(50);
    expect(item.is_low).toBe(false);
  });

  it('adjust on an estimated item → 400 with a hint, unknown item still 404', async () => {
    const { id } = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: schraube }),
    );
    const res = await api(`/api/admin/inventory/items/${id}/adjust`, { method: 'POST', body: { delta: -1 } });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.message).toContain('estimated stock');
    expect(
      (await api('/api/admin/inventory/items/999/adjust', { method: 'POST', body: { delta: -1 } })).status,
    ).toBe(404);
  });

  it('back to counting with stock_level null and a quantity', async () => {
    const { id } = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: schraube }),
    );
    const counted = await json<Item>(
      await api(`/api/admin/inventory/items/${id}`, {
        method: 'PATCH',
        body: { stock_level: null, quantity: 120, min_quantity: 30 },
      }),
    );
    expect(counted).toMatchObject({ stock_level: null, quantity: 120, is_low: false });
    const adjusted = await json<Item>(
      await api(`/api/admin/inventory/items/${id}/adjust`, { method: 'POST', body: { delta: -100 } }),
    );
    expect(adjusted).toMatchObject({ quantity: 20, is_low: true });
  });

  it('filament is never estimated', async () => {
    const created = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: {
          item_type: 'filament',
          name: 'TPU Klar',
          stock_level: 'low',
          attributes: { leergewicht_g: 200 },
        },
      }),
    );
    expect(created.stock_level).toBeNull();
    const patched = await json<Item>(
      await api('/api/admin/inventory/items/7', { method: 'PATCH', body: { stock_level: 'low' } }),
    );
    expect(patched.stock_level).toBeNull();
  });

  it('rejects unknown levels', async () => {
    const res = await api('/api/admin/inventory/items', {
      method: 'POST',
      body: { ...schraube, stock_level: 'egal' },
    });
    expect(res.status).toBe(400);
  });
});

describe('tools (item_type = tool)', () => {
  it('defaults to category "Werkzeug", supports locations and attributes, and filters by type=tool', async () => {
    const fallback = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: { item_type: 'tool', name: 'Torque wrench 1/4"', quantity: 1, location_id: 1 },
      }),
    );
    expect(fallback).toMatchObject({
      item_type: 'tool',
      category: 'Werkzeug',
      unit: 'pcs',
      quantity: 1,
      location_id: 1,
      location_path: 'Workshop shelf',
      stock_level: null,
    });

    const multimeter = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: {
          item_type: 'tool',
          name: 'Fluke 117',
          category: 'Measuring tools',
          location_id: 1,
          quantity: 1,
          price: 219.99,
          attributes: { art: 'Multimeter', hersteller: 'Fluke', modell: '117', zustand: 'Good' },
        },
      }),
    );
    expect(multimeter).toMatchObject({
      item_type: 'tool',
      category: 'Measuring tools',
      unit: 'pcs',
      price: 219.99,
      attributes: { art: 'Multimeter', hersteller: 'Fluke', modell: '117', zustand: 'Good' },
    });

    const listed = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?type=tool'));
    expect(names(listed.items)).toEqual(['Fluke 117', 'Torque wrench 1/4"']);
    const search = await json<{ items: Item[] }>(await api('/api/admin/inventory/items?q=fluke'));
    expect(names(search.items)).toEqual(['Fluke 117']);
  });

  it('tools are never estimated, cannot be weighed, and support adjust', async () => {
    const created = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: { item_type: 'tool', name: 'Open-end wrench 10 mm', quantity: 2, stock_level: 'low' },
      }),
    );
    expect(created.stock_level).toBeNull();

    const adjusted = await json<Item>(
      await api(`/api/admin/inventory/items/${created.id}/adjust`, { method: 'POST', body: { delta: -1 } }),
    );
    expect(adjusted.quantity).toBe(1);

    const weighed = await api(`/api/admin/inventory/items/${created.id}/weigh`, {
      method: 'POST',
      body: { bruttogewicht_g: 500 },
    });
    expect(weighed.status).toBe(400);

    const patched = await json<Item>(
      await api(`/api/admin/inventory/items/${created.id}`, {
        method: 'PATCH',
        body: { stock_level: 'high' },
      }),
    );
    expect(patched.stock_level).toBeNull();
  });

  it('switching an estimated part to a tool clears stock_level', async () => {
    const part = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: { name: 'Hex key 2.5 mm', category: 'Screws', stock_level: 'medium' },
      }),
    );
    expect(part.stock_level).toBe('medium');
    const switched = await json<Item>(
      await api(`/api/admin/inventory/items/${part.id}`, {
        method: 'PATCH',
        body: { item_type: 'tool', category: 'Hand tools', quantity: 1 },
      }),
    );
    expect(switched).toMatchObject({
      item_type: 'tool',
      category: 'Hand tools',
      stock_level: null,
      quantity: 1,
    });
  });
});
