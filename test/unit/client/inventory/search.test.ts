import { describe, expect, it } from 'vitest';
import './setup';
import {
  filterItems,
  inventoryQueryToParams,
  isDefaultQuery,
  parseInventoryQuery,
  sortItems,
  type InventoryQuery,
} from '../../../../src/client/lib/inventory/search';
import { makeItem } from '../../inventory/fixtures';

const zylinder = makeItem({
  id: 1,
  name: 'Zylinderkopfschraube M3×10',
  category: 'Schrauben',
  quantity: 180,
  min_quantity: 50,
  location_path: 'Werkstattregal › Sortimentskasten',
  attributes: { gewinde: 'M3', laenge_mm: 10, material: 'Edelstahl A2', magnetisch: true },
  updated_at: '2026-12-02T10:00:00Z',
});
const mutter = makeItem({
  id: 2,
  name: 'Mutter M3',
  category: 'Muttern',
  stock_level: 'low',
  is_low: true,
  attributes: { gewinde: 'M3', material: 'Messing' },
  updated_at: '2026-12-05T10:00:00Z',
});
const pla = makeItem({
  id: 3,
  name: 'PLA Orange',
  item_type: 'filament',
  category: 'Filament',
  quantity: 165,
  min_quantity: 200,
  unit: 'g',
  is_low: true,
  notes: 'Für Prototypen',
  attributes: { material: 'PLA', durchmesser_mm: 1.75, farbe_hex: '#FF8800' },
  updated_at: '2026-12-03T10:00:00Z',
});
const lager = makeItem({
  id: 4,
  name: 'Kugellager 608ZZ',
  category: 'Lager',
  quantity: 12,
  updated_at: '2026-12-04T10:00:00Z',
});
const senkkopf = makeItem({
  id: 5,
  name: 'Senkkopfschraube M3×12',
  category: 'Schrauben',
  stock_level: 'high',
  attributes: { gewinde: 'M3' },
  updated_at: '2026-12-01T10:00:00Z',
});
const scheibe = makeItem({
  id: 6,
  name: 'Unterlegscheibe M3',
  category: 'Unterlegscheiben',
  stock_level: 'medium',
  updated_at: '2026-12-01T10:00:00Z',
});
const multimeter = makeItem({
  id: 7,
  name: 'Multimeter Fluke 117',
  item_type: 'tool',
  category: 'Messwerkzeug',
  quantity: 1,
  attributes: { art: 'Multimeter', hersteller: 'Fluke' },
  updated_at: '2026-12-01T09:00:00Z',
});
const items = [zylinder, mutter, pla, lager, senkkopf, scheibe, multimeter];

const query = (overrides: Partial<InventoryQuery> = {}): InventoryQuery => ({
  q: '',
  filter: 'all',
  category: null,
  sort: 'name',
  ...overrides,
});
const ids = (list: { id: number }[]) => list.map((i) => i.id);

describe('filterItems – search', () => {
  it('every word must occur (name, attribute values)', () => {
    expect(ids(filterItems(items, query({ q: 'm3 messing' })))).toEqual([2]);
  });

  it('m3x10 finds M3×10', () => {
    expect(ids(filterItems(items, query({ q: 'm3x10' })))).toEqual([1]);
  });

  it('decimal comma finds number attributes', () => {
    expect(ids(filterItems(items, query({ q: '1,75' })))).toEqual([3]);
  });

  it('searches notes, category and location path', () => {
    expect(ids(filterItems(items, query({ q: 'prototypen' })))).toEqual([3]);
    expect(ids(filterItems(items, query({ q: 'lager' })))).toEqual([4]);
    expect(ids(filterItems(items, query({ q: 'sortimentskasten' })))).toEqual([1]);
  });

  it('attribute keys and boolean values do not count', () => {
    expect(filterItems(items, query({ q: 'gewinde' }))).toEqual([]);
    expect(filterItems(items, query({ q: 'true' }))).toEqual([]);
  });

  it('an empty search returns everything', () => {
    expect(filterItems(items, query({ q: '   ' }))).toHaveLength(items.length);
  });
});

describe('filterItems – filters', () => {
  it('quick filter type and "Running low"', () => {
    expect(ids(filterItems(items, query({ filter: 'filament' })))).toEqual([3]);
    expect(ids(filterItems(items, query({ filter: 'tool' })))).toEqual([7]);
    expect(filterItems(items, query({ filter: 'part' }))).toHaveLength(5);
    expect(ids(filterItems(items, query({ filter: 'low' }))).sort()).toEqual([2, 3]);
  });

  it('category case-insensitive', () => {
    expect(ids(filterItems(items, query({ category: 'schrauben' }))).sort()).toEqual([1, 5]);
  });

  it('filter and search combined', () => {
    expect(ids(filterItems(items, query({ q: 'm3', filter: 'low' })))).toEqual([2]);
  });
});

describe('sortItems', () => {
  it('name: naturally sorted (M3 before M10)', () => {
    const list = [makeItem({ id: 1, name: 'Schraube M10' }), makeItem({ id: 2, name: 'schraube M3' })];
    expect(ids(sortItems(list, 'name'))).toEqual([2, 1]);
  });

  it('last changed: newest first', () => {
    expect(ids(sortItems(items, 'updated')).slice(0, 4)).toEqual([2, 4, 3, 1]);
  });

  it('stock: running low first, then counted by quantity, then estimated by level', () => {
    // Running low: PLA (counted) before Mutter (estimated). Then Multimeter 1, Lager 12, Zylinder 180, medium, high.
    expect(ids(sortItems(items, 'quantity'))).toEqual([3, 2, 7, 4, 1, 6, 5]);
  });

  it('does not modify the input', () => {
    const copy = [...items];
    sortItems(items, 'quantity');
    expect(items).toEqual(copy);
  });
});

describe('URL state', () => {
  it('reads parameters and falls back to the default for invalid values', () => {
    expect(parseInventoryQuery(new URLSearchParams('q=m3&f=low&cat=Schrauben&sort=quantity'))).toEqual({
      q: 'm3',
      filter: 'low',
      category: 'Schrauben',
      sort: 'quantity',
    });
    expect(parseInventoryQuery(new URLSearchParams('f=kaputt&sort=preis&cat='))).toEqual(query());
  });

  it('writes only deviations from the default', () => {
    expect(inventoryQueryToParams(query()).toString()).toBe('');
    const q = query({ q: 'm3 messing', filter: 'part', sort: 'updated' });
    expect(parseInventoryQuery(inventoryQueryToParams(q))).toEqual(q);
    expect(parseInventoryQuery(new URLSearchParams('f=tool')).filter).toBe('tool');
  });

  it('default means: no search, no filter (sorting does not matter)', () => {
    expect(isDefaultQuery(query({ sort: 'updated' }))).toBe(true);
    expect(isDefaultQuery(query({ category: 'Lager' }))).toBe(false);
  });
});

describe('search by code', () => {
  it('finds an item by its code with or without leading zeros, in any case', () => {
    const items = [
      makeItem({ id: 1, name: 'Screw', code: 'T042' }),
      makeItem({ id: 2, name: 'Nut', code: 'T420' }),
      makeItem({ id: 3, name: 'PLA', item_type: 'filament', code: 'F042' }),
    ];
    const query = (q: string) =>
      filterItems(items, { q, filter: 'all', category: null, sort: 'name' }).map((i) => i.code);
    expect(query('T042')).toEqual(['T042']);
    // `t42` is T042 without its zero, and still text: T420 contains it.
    expect(query('t42').sort()).toEqual(['T042', 'T420']);
    expect(query('f42')).toEqual(['F042']);
    expect(query('042').sort()).toEqual(['F042', 'T042']);
  });
});
