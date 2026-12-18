import { describe, expect, it } from 'vitest';
import type { Category, Item } from '../../../src/shared/inventory/schemas';
import type { ErrorResponse } from '../../../src/shared/schemas';
import { CATEGORIES } from '../../unit/inventory/fixtures';
import { api, json } from './helpers';

async function list(): Promise<Category[]> {
  return (await json<{ categories: Category[] }>(await api('/api/admin/inventory/categories'))).categories;
}

async function byName(name: string): Promise<Category> {
  const found = (await list()).find((c) => c.name.toLowerCase() === name.toLowerCase());
  if (!found) throw new Error(`Kategorie ${name} fehlt`);
  return found;
}

async function create(body: Record<string, unknown>): Promise<Response> {
  return api('/api/admin/inventory/categories', { method: 'POST', body });
}

describe('GET /api/admin/inventory/categories', () => {
  it('returns the starter set from the migration, alphabetical, with item count', async () => {
    const categories = await list();
    const strip = ({ name, item_type, unit, estimate, fields, summary }: Category) => ({
      name,
      item_type,
      unit,
      estimate,
      fields,
      summary,
    });
    // The seed renames the eight part categories and three tool categories to English (names, labels, options, unit pcs);
    // the keys, the summary and the three built-in categories ("Filament", "Sonstiges", "Werkzeug") keep their names.
    expect(categories.map((c) => c.name)).toEqual([
      'Bearings',
      'Filament',
      'Hand tools',
      'Heat-set inserts',
      'Lead screws',
      'Magnets',
      'Measuring tools',
      'Nuts',
      'Power tools',
      'Screws',
      'Shaft collars',
      'Sonstiges',
      'Washers',
      'Werkzeug',
    ]);
    const german = [...CATEGORIES].sort((a, b) => a.name.localeCompare(b.name));
    const byGerman = (name: string) => german.find((c) => c.name === name);
    const order = [
      'Lager',
      'Filament',
      'Handwerkzeug',
      'Einschmelzgewinde',
      'Spindeln',
      'Magnete',
      'Messwerkzeug',
      'Muttern',
      'Elektrowerkzeug',
      'Schrauben',
      'Stellringe',
      'Sonstiges',
      'Unterlegscheiben',
      'Werkzeug',
    ];
    categories.forEach((c, i) => {
      const original = byGerman(order[i] ?? '');
      expect(c.fields.map((f) => f.key)).toEqual(original?.fields.map((f) => f.key));
      expect(c.summary).toEqual(original?.summary);
      expect(c.item_type).toBe(original?.item_type);
      expect(c.estimate).toBe(original?.estimate);
      expect(c.unit).toBe(c.item_type === 'filament' || c.name === 'Sonstiges' ? original?.unit : 'pcs');
    });
    const filament = categories.find((c) => c.name === 'Filament');
    const noLabel = (fields: Category['fields']) => fields.map(({ label: _label, ...rest }) => rest);
    expect({ ...strip(filament as Category), fields: noLabel(filament?.fields ?? []) }).toEqual({
      ...byGerman('Filament'),
      fields: noLabel(byGerman('Filament')?.fields ?? []),
    });
    expect(filament?.fields.map((x) => x.label)).toEqual([
      'Material',
      'Variant',
      'Manufacturer',
      'Colour',
      'Colour value',
      'Diameter',
      'Nozzle temperature',
      'Bed temperature',
    ]);
    expect(filament?.item_count).toBe(2);
    expect(categories.find((c) => c.name === 'Nuts')?.item_count).toBe(0);
    expect(categories.find((c) => c.name === 'Screws')?.fields[0]).toMatchObject({
      key: 'gewinde',
      label: 'Thread',
    });
  });
});

describe('POST /api/admin/inventory/categories', () => {
  it('creates a category with fields; new items take over its unit', async () => {
    const res = await create({
      name: 'Kabel',
      unit: 'm',
      fields: [
        { key: 'querschnitt_mm2', label: 'Querschnitt', kind: 'number', unit: 'mm²', options: ['x'] },
        { key: 'farbe', label: 'Farbe', kind: 'select', options: ['Rot', 'Rot', 'Schwarz'], default: '' },
      ],
      summary: ['farbe'],
    });
    expect(res.status).toBe(201);
    const category = await json<Category>(res);
    expect(category).toMatchObject({
      name: 'Kabel',
      item_type: 'part',
      unit: 'm',
      estimate: false,
      item_count: 0,
    });
    // Cleaned up: options only for select fields, no duplicates, empty presets dropped.
    expect(category.fields).toEqual([
      { key: 'querschnitt_mm2', label: 'Querschnitt', kind: 'number', unit: 'mm²' },
      { key: 'farbe', label: 'Farbe', kind: 'select', options: ['Rot', 'Schwarz'] },
    ]);

    const item = await json<Item>(
      await api('/api/admin/inventory/items', { method: 'POST', body: { name: 'Litze', category: 'kabel' } }),
    );
    expect(item).toMatchObject({ category: 'Kabel', unit: 'm' });
  });

  it('filament: always g and never estimated', async () => {
    const category = await json<Category>(
      await create({ name: 'Proben', item_type: 'filament', unit: 'Stk', estimate: true }),
    );
    expect(category).toMatchObject({ item_type: 'filament', unit: 'g', estimate: false });
  });

  it('tool: custom unit allowed, never estimated', async () => {
    const category = await json<Category>(
      await create({ name: 'Wrench sets', item_type: 'tool', unit: 'Set', estimate: true }),
    );
    expect(category).toMatchObject({ item_type: 'tool', unit: 'Set', estimate: false });
  });

  it('rejects duplicate names (409) and invalid fields (400)', async () => {
    const duplicate = await create({ name: 'screws' });
    expect(duplicate.status).toBe(409);
    expect((await json<ErrorResponse>(duplicate)).error.message).toBe(
      'The category “Screws” already exists.',
    );

    const invalid = await create({
      name: 'Filamentreste',
      item_type: 'filament',
      fields: [
        { key: 'farbe', label: 'Farbe', kind: 'text' },
        { key: 'farbe', label: 'Farbe', kind: 'text' },
        { key: 'leergewicht_g', label: 'Leer', kind: 'number' },
      ],
      summary: ['fehlt'],
    });
    expect(invalid.status).toBe(400);
    const { error } = await json<ErrorResponse>(invalid);
    expect(error.details?.map((d) => d.path)).toEqual(['fields.1.key', 'fields.2.key', 'summary.0']);

    const badKey = await create({ name: 'X', fields: [{ key: 'Länge', label: 'Länge', kind: 'text' }] });
    expect(badKey.status).toBe(400);
  });
});

describe('PATCH /api/admin/inventory/categories/:id', () => {
  it('changes fields; chips of removed fields are dropped', async () => {
    const bearings = await byName('Bearings');
    const res = await api(`/api/admin/inventory/categories/${bearings.id}`, {
      method: 'PATCH',
      body: { fields: bearings.fields.filter((f) => f.key !== 'breite_mm'), estimate: true },
    });
    expect(res.status).toBe(200);
    const updated = await json<Category>(res);
    expect(updated.fields.map((f) => f.key)).not.toContain('breite_mm');
    expect(updated.summary).toEqual(['bezeichnung', 'innendurchmesser_mm', 'aussendurchmesser_mm']);
    expect(updated.estimate).toBe(true);
    // Values are kept on the item.
    const item = await json<Item>(await api('/api/admin/inventory/items/6'));
    expect(item.attributes.breite_mm).toBe(7);
  });

  it('renaming changes the category of all items', async () => {
    const before = await json<Item>(await api('/api/admin/inventory/items/6'));
    const bearings = await byName('Bearings');
    const res = await api(`/api/admin/inventory/categories/${bearings.id}`, {
      method: 'PATCH',
      body: { name: 'Ball bearings' },
    });
    expect((await json<Category>(res)).item_count).toBe(1);
    const item = await json<Item>(await api('/api/admin/inventory/items/6'));
    expect(item.category).toBe('Ball bearings');
    expect(item.updated_at >= before.updated_at).toBe(true);
  });

  it('changing only the case works, names of other categories do not', async () => {
    const bearings = await byName('Bearings');
    expect(
      (
        await api(`/api/admin/inventory/categories/${bearings.id}`, {
          method: 'PATCH',
          body: { name: 'BEARINGS' },
        })
      ).status,
    ).toBe(200);
    const taken = await api(`/api/admin/inventory/categories/${bearings.id}`, {
      method: 'PATCH',
      body: { name: 'Magnets' },
    });
    expect(taken.status).toBe(409);
  });

  it('"Filament", "Sonstiges" and "Werkzeug" cannot be renamed, their fields can be changed', async () => {
    for (const name of ['Filament', 'Sonstiges', 'Werkzeug']) {
      const cat = await byName(name);
      const rename = await api(`/api/admin/inventory/categories/${cat.id}`, {
        method: 'PATCH',
        body: { name: `${name} renamed` },
      });
      expect(rename.status, name).toBe(409);
    }
    const filament = await byName('Filament');
    const fields = [...filament.fields, { key: 'trocknung', label: 'Trocknung', kind: 'text' }];
    const res = await api(`/api/admin/inventory/categories/${filament.id}`, {
      method: 'PATCH',
      body: { fields },
    });
    expect(res.status).toBe(200);
    expect((await json<Category>(res)).fields.at(-1)?.key).toBe('trocknung');
  });

  it('unknown category → 404', async () => {
    expect(
      (await api('/api/admin/inventory/categories/999', { method: 'PATCH', body: { name: 'X' } })).status,
    ).toBe(404);
  });
});

describe('DELETE /api/admin/inventory/categories/:id', () => {
  it('moves items to "Sonstiges", values are kept', async () => {
    const magnets = await byName('Magnets');
    expect((await api(`/api/admin/inventory/categories/${magnets.id}`, { method: 'DELETE' })).status).toBe(
      204,
    );
    const item = await json<Item>(await api('/api/admin/inventory/items/3'));
    expect(item.category).toBe('Sonstiges');
    expect(item.attributes.guete).toBe('N52');
    expect((await list()).some((c) => c.name === 'Magnets')).toBe(false);
  });

  it('filament items go to "Filament"', async () => {
    const proben = await json<Category>(await create({ name: 'Proben', item_type: 'filament' }));
    await api('/api/admin/inventory/items/7', { method: 'PATCH', body: { category: 'Proben' } });
    expect((await api(`/api/admin/inventory/categories/${proben.id}`, { method: 'DELETE' })).status).toBe(
      204,
    );
    expect((await json<Item>(await api('/api/admin/inventory/items/7'))).category).toBe('Filament');
  });

  it('tool items go to "Werkzeug"', async () => {
    const specialty = await json<Category>(await create({ name: 'Specialty tools', item_type: 'tool' }));
    const tool = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: { item_type: 'tool', name: 'Fluke 87V', category: 'Specialty tools', quantity: 1 },
      }),
    );
    expect((await api(`/api/admin/inventory/categories/${specialty.id}`, { method: 'DELETE' })).status).toBe(
      204,
    );
    expect((await json<Item>(await api(`/api/admin/inventory/items/${tool.id}`))).category).toBe('Werkzeug');
  });

  it('"Sonstiges", "Filament" and "Werkzeug" cannot be deleted', async () => {
    for (const name of ['Sonstiges', 'Filament', 'Werkzeug']) {
      const category = await byName(name);
      expect((await api(`/api/admin/inventory/categories/${category.id}`, { method: 'DELETE' })).status).toBe(
        409,
      );
    }
  });
});

describe('items with a new category', () => {
  it('create the category without fields', async () => {
    const item = await json<Item>(
      await api('/api/admin/inventory/items', {
        method: 'POST',
        body: { name: 'Lüfter 40 mm', category: 'Elektronik', unit: 'Pack' },
      }),
    );
    expect(item.category).toBe('Elektronik');
    expect(await byName('Elektronik')).toMatchObject({
      item_type: 'part',
      unit: 'Pack',
      fields: [],
      item_count: 1,
    });
  });

  it('also when changing, and take over the spelling of a known category', async () => {
    await api('/api/admin/inventory/items/1', { method: 'PATCH', body: { category: 'Werkzeug' } });
    expect((await byName('Werkzeug')).item_count).toBe(1);
    const item = await json<Item>(
      await api('/api/admin/inventory/items/2', { method: 'PATCH', body: { category: 'NUTS' } }),
    );
    expect(item.category).toBe('Nuts');
  });
});
