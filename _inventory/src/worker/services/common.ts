// Gemeinsame SQL-Bausteine und Hilfsfunktionen der Services. Statische SQL-Fragmente, Werte immer per .bind().

import { AttributeValueSchema, type Attributes, type Item, type Location } from '../../shared/schemas';

/** ISO-8601 UTC ohne Millisekunden, z. B. 2026-12-11T14:03:00Z. */
export function nowIso(date = new Date()): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/**
 * Rekursiver CTE über alle Lagerorte: Pfad ("Regal › Kiste"), Tiefe und Sortierschlüssel.
 * `sort_key` sortiert als Baum (Eltern vor Kindern, Geschwister alphabetisch).
 * Die Tiefenbegrenzung schützt vor Endlosrekursion, falls je ein Zyklus in die Daten gelangt.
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

/** „Bald leer“ – gleiche Regel wie isLowStock() in src/shared/stock.ts. */
export const IS_LOW_SQL = `(CASE WHEN i.stock_level IS NOT NULL THEN i.stock_level = 'low'
  ELSE i.min_quantity IS NOT NULL AND i.quantity <= i.min_quantity END)`;

export const ITEM_COLUMNS = `i.id, i.item_type, i.name, i.category, i.location_id, i.quantity, i.min_quantity,
  i.stock_level, i.unit, i.price, i.image_key, i.notes, i.attributes, i.created_at, i.updated_at,
  t.path AS location_path,
  ${IS_LOW_SQL} AS is_low`;

export const LOCATION_COLUMNS = `l.id, l.name, l.parent_id, l.notes, l.created_at, t.path, t.depth,
  (SELECT count(*) FROM items i WHERE i.location_id = l.id) AS item_count,
  (SELECT count(*) FROM locations c WHERE c.parent_id = l.id) AS child_count`;

export type ItemRow = Omit<Item, 'attributes' | 'is_low'> & { attributes: string; is_low: number };
export type LocationRow = Location;

/** Liest das JSON aus der DB; unbrauchbare Werte werden verworfen statt die ganze Liste zu brechen. */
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
  return {
    id: row.id,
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
    attributes: parseAttributes(row.attributes),
    created_at: row.created_at,
    updated_at: row.updated_at,
    location_path: row.location_path,
    is_low: row.is_low === 1,
  };
}

export function mapLocation(row: LocationRow): Location {
  return {
    id: row.id,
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

/** Maskiert %, _ und \ für `LIKE … ESCAPE '\'`. */
export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
