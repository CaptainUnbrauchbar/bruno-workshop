// Testdaten für Unit-Tests der Client-Logik (ohne API).

import type { Item, Location } from '../../src/shared/schemas';

export function makeItem(overrides: Partial<Item> & Pick<Item, 'id' | 'name'>): Item {
  return {
    item_type: 'part',
    category: 'Sonstiges',
    location_id: null,
    quantity: 0,
    min_quantity: null,
    stock_level: null,
    unit: 'Stk',
    image_key: null,
    notes: null,
    attributes: {},
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    location_path: null,
    is_low: false,
    ...overrides,
  };
}

export function makeLocation(overrides: Partial<Location> & Pick<Location, 'id' | 'name'>): Location {
  return {
    parent_id: null,
    notes: null,
    created_at: '2026-12-01T10:00:00Z',
    path: overrides.name,
    depth: 0,
    item_count: 0,
    child_count: 0,
    ...overrides,
  };
}
