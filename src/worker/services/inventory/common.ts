// Shared SQL building blocks and helpers of the inventory services. Static SQL fragments, values always via
// .bind(). `nowIso` comes from ../common.ts.

import {
  AttributeValueSchema,
  type Attributes,
  type Item,
  type Location,
} from '../../../shared/inventory/schemas';
import { effectiveFilamentId } from '../../../shared/inventory/spoolFields';

/**
 * Recursive CTE over all locations: path ("Shelf › Box"), depth and sort key.
 * `sort_key` sorts as a tree (parents before children, siblings alphabetical).
 * The depth limit protects against endless recursion should a cycle ever get into the data.
 */
export const LOCATION_TREE_CTE = `loc_tree(id, path, depth, sort_key) AS (
    SELECT id, name, 0, lower(name) || char(2) || printf('%010d', id)
    FROM locations WHERE parent_id IS NULL
  UNION ALL
    SELECT l.id, t.path || ' › ' || l.name, t.depth + 1,
           t.sort_key || char(1) || lower(l.name) || char(2) || printf('%010d', l.id)
    FROM locations l JOIN loc_tree t ON l.parent_id = t.id
    WHERE t.depth < 32
)`;

/** "Low stock" – same rule as isLowStock() in src/shared/stock.ts. */
export const IS_LOW_SQL = `(CASE WHEN i.stock_level IS NOT NULL THEN i.stock_level = 'low'
  ELSE i.min_quantity IS NOT NULL AND i.quantity <= i.min_quantity END)`;

export const ITEM_COLUMNS = `i.id, i.code, i.item_type, i.name, i.category, i.location_id, i.quantity, i.min_quantity,
  i.stock_level, i.unit, i.price, i.image_key, i.notes, i.attributes, i.weighed_at,
  i.created_at, i.updated_at,
  t.path AS location_path,
  ${IS_LOW_SQL} AS is_low,
  (SELECT cat.slicer_preset FROM categories cat WHERE cat.name = i.category COLLATE NOCASE) AS slicer_preset`;

export const LOCATION_COLUMNS = `l.id, l.code, l.name, l.parent_id, l.notes, l.created_at, t.path, t.depth,
  (SELECT count(*) FROM items i WHERE i.location_id = l.id) AS item_count,
  (SELECT count(*) FROM locations c WHERE c.parent_id = l.id) AS child_count`;

export type ItemRow = Omit<Item, 'attributes' | 'is_low' | 'filament_id' | 'slicer_preset'> & {
  attributes: string;
  is_low: number;
  /** The preset of the item's category (`categories.slicer_preset`). */
  slicer_preset: string | null;
};
export type LocationRow = Location;

/** Reads the JSON from the DB; unusable values are discarded instead of breaking the whole list. */
export function parseAttributes(json: string): Attributes {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return {};
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const result: Attributes = {};
  for (const [key, value] of Object.entries(raw)) {
    const parsed = AttributeValueSchema.safeParse(value);
    if (parsed.success) result[key] = parsed.data;
  }
  return result;
}

export function mapItem(row: ItemRow): Item {
  const attributes = parseAttributes(row.attributes);
  return {
    id: row.id,
    code: row.code,
    item_type: row.item_type,
    name: row.name,
    category: row.category,
    location_id: row.location_id,
    quantity: row.quantity,
    min_quantity: row.min_quantity,
    stock_level: row.stock_level,
    unit: row.unit,
    price: row.price,
    image_key: row.image_key,
    notes: row.notes,
    attributes,
    weighed_at: row.weighed_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    location_path: row.location_path,
    is_low: row.is_low === 1,
    filament_id: effectiveFilamentId(row.item_type, attributes),
    // The filament type's OrcaSlicer preset; parts and tools have none even if their category held one.
    slicer_preset: row.item_type === 'filament' ? (row.slicer_preset ?? null) : null,
  };
}

export function mapLocation(row: LocationRow): Location {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    parent_id: row.parent_id,
    notes: row.notes,
    created_at: row.created_at,
    path: row.path,
    depth: row.depth,
    item_count: row.item_count,
    child_count: row.child_count,
  };
}

/** Escapes %, _ and \ for `LIKE … ESCAPE '\'`. */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
