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
const items = [zylinder, mutter, pla, lager, senkkopf, scheibe];

const query = (overrides: Partial<InventoryQuery> = {}): InventoryQuery => ({
  q: '',
  filter: 'all',
  category: null,
  sort: 'name',
  ...overrides,
});
const ids = (list: { id: number }[]) => list.map((i) => i.id);

describe('filterItems – Suche', () => {
  it('jedes Wort muss vorkommen (Name, Attributwerte)', () => {
    expect(ids(filterItems(items, query({ q: 'm3 messing' })))).toEqual([2]);
  });

  it('m3x10 findet M3×10', () => {
    expect(ids(filterItems(items, query({ q: 'm3x10' })))).toEqual([1]);
  });

  it('Dezimalkomma findet Zahlenattribute', () => {
    expect(ids(filterItems(items, query({ q: '1,75' })))).toEqual([3]);
  });

  it('durchsucht Notizen, Kategorie und Ortspfad', () => {
    expect(ids(filterItems(items, query({ q: 'prototypen' })))).toEqual([3]);
    expect(ids(filterItems(items, query({ q: 'lager' })))).toEqual([4]);
    expect(ids(filterItems(items, query({ q: 'sortimentskasten' })))).toEqual([1]);
  });

  it('Attribut-Keys und Wahrheitswerte zählen nicht', () => {
    expect(filterItems(items, query({ q: 'gewinde' }))).toEqual([]);
    expect(filterItems(items, query({ q: 'true' }))).toEqual([]);
  });

  it('leere Suche liefert alles', () => {
    expect(filterItems(items, query({ q: '   ' }))).toHaveLength(items.length);
  });
});

describe('filterItems – Filter', () => {
  it('Schnellfilter Typ und „Bald leer“', () => {
    expect(ids(filterItems(items, query({ filter: 'filament' })))).toEqual([3]);
    expect(filterItems(items, query({ filter: 'part' }))).toHaveLength(5);
    expect(ids(filterItems(items, query({ filter: 'low' }))).sort()).toEqual([2, 3]);
  });

  it('Kategorie ohne Beachtung der Groß-/Kleinschreibung', () => {
    expect(ids(filterItems(items, query({ category: 'schrauben' }))).sort()).toEqual([1, 5]);
  });

  it('Filter und Suche kombiniert', () => {
    expect(ids(filterItems(items, query({ q: 'm3', filter: 'low' })))).toEqual([2]);
  });
});

describe('sortItems', () => {
  it('Name: natürlich sortiert (M3 vor M10)', () => {
    const list = [makeItem({ id: 1, name: 'Schraube M10' }), makeItem({ id: 2, name: 'schraube M3' })];
    expect(ids(sortItems(list, 'name'))).toEqual([2, 1]);
  });

  it('Zuletzt geändert: neueste zuerst', () => {
    expect(ids(sortItems(items, 'updated')).slice(0, 4)).toEqual([2, 4, 3, 1]);
  });

  it('Bestand: bald leer zuerst, dann gezählt nach Menge, dann geschätzt nach Stufe', () => {
    // Bald leer: PLA (gezählt) vor Mutter (geschätzt). Danach Lager 12, Zylinder 180, Mittel, Viel.
    expect(ids(sortItems(items, 'quantity'))).toEqual([3, 2, 4, 1, 6, 5]);
  });

  it('verändert die Eingabe nicht', () => {
    const copy = [...items];
    sortItems(items, 'quantity');
    expect(items).toEqual(copy);
  });
});

describe('URL-Zustand', () => {
  it('liest Parameter und fällt bei ungültigen Werten auf Standard zurück', () => {
    expect(parseInventoryQuery(new URLSearchParams('q=m3&f=low&cat=Schrauben&sort=quantity'))).toEqual({
      q: 'm3',
      filter: 'low',
      category: 'Schrauben',
      sort: 'quantity',
    });
    expect(parseInventoryQuery(new URLSearchParams('f=kaputt&sort=preis&cat='))).toEqual(query());
  });

  it('schreibt nur Abweichungen vom Standard', () => {
    expect(inventoryQueryToParams(query()).toString()).toBe('');
    const q = query({ q: 'm3 messing', filter: 'part', sort: 'updated' });
    expect(parseInventoryQuery(inventoryQueryToParams(q))).toEqual(q);
  });

  it('Standard heißt: keine Suche, kein Filter (Sortierung egal)', () => {
    expect(isDefaultQuery(query({ sort: 'updated' }))).toBe(true);
    expect(isDefaultQuery(query({ category: 'Lager' }))).toBe(false);
  });
});
