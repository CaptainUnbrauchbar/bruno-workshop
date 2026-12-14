// Teile: Logik und SQL. Kein Hono-Import – nutzbar für HTTP-Routen und später für MCP.

import { defaultUnit } from '../../../shared/inventory/categories';
import type { Language } from '../../../shared/i18n/core';
import {
  FILAMENT_UNIT,
  filamentName,
  netWeight,
  numberAttribute,
  quantityFromAttributes,
  roundWeight,
  syncFilament,
} from '../../../shared/inventory/filament';
import { tokenizeSearch } from '../../../shared/inventory/format';
import { roundPrice } from '../../../shared/inventory/price';
import {
  NAME_MAX_LENGTH,
  type Attributes,
  type Item,
  type ItemCreate,
  type ItemPatch,
  type ItemType,
} from '../../../shared/inventory/schemas';
import type { Msg } from '../../../shared/i18n/api';
import { notFound, validationError } from '../../lib/errors';
import { nowIso } from '../common';
import { ensureCategoryStatement, lookupCategory } from './categories';
import {
  IS_LOW_SQL,
  ITEM_COLUMNS,
  LOCATION_TREE_CTE,
  escapeLike,
  mapItem,
  parseAttributes,
  type ItemRow,
} from './common';

export interface ItemFilters {
  q?: string;
  type?: ItemType;
  category?: string;
  /** Nur Teile direkt an diesem Ort. */
  locationId?: number;
  /** Teile an diesem Ort und allen Unterorten. */
  locationTreeId?: number;
  lowOnly?: boolean;
}

// Suchtext je Teil: Name, Kategorie, Notizen, Ortspfad und Attribut-*Werte* (Keys nicht, sonst trifft
// "mm" jedes Teil). Normalisierung passend zu normalizeSearch(): Kleinbuchstaben, × → x, Umlaute.
const SEARCH_HAYSTACK = `replace(replace(replace(replace(lower(
    i.name || ' ' || i.category || ' ' || coalesce(i.notes, '') || ' ' || coalesce(t.path, '') || ' ' ||
    coalesce((SELECT group_concat(je.value, ' ') FROM json_each(i.attributes) AS je
              WHERE je.type IN ('text', 'integer', 'real')), '')
  ), '×', 'x'), 'Ä', 'ä'), 'Ö', 'ö'), 'Ü', 'ü')`;

export async function listItems(db: D1Database, filters: ItemFilters = {}): Promise<Item[]> {
  const where: string[] = [];
  const params: (string | number)[] = [];

  if (filters.type) {
    where.push('i.item_type = ?');
    params.push(filters.type);
  }
  if (filters.category) {
    where.push('i.category = ? COLLATE NOCASE');
    params.push(filters.category.trim());
  }
  if (filters.locationId !== undefined) {
    where.push('i.location_id = ?');
    params.push(filters.locationId);
  }
  if (filters.locationTreeId !== undefined) {
    where.push(`i.location_id IN (
      WITH RECURSIVE sub(id) AS (
        SELECT ? UNION SELECT l.id FROM locations l JOIN sub ON l.parent_id = sub.id
      ) SELECT id FROM sub)`);
    params.push(filters.locationTreeId);
  }
  if (filters.lowOnly) {
    where.push(IS_LOW_SQL);
  }
  for (const term of tokenizeSearch(filters.q ?? '')) {
    where.push(`${SEARCH_HAYSTACK} LIKE ? ESCAPE '\\'`);
    params.push(`%${escapeLike(term)}%`);
  }

  const sql = `WITH RECURSIVE ${LOCATION_TREE_CTE}
    SELECT ${ITEM_COLUMNS}
    FROM items i LEFT JOIN loc_tree t ON t.id = i.location_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY i.name COLLATE NOCASE, i.id`;

  const { results } = await db
    .prepare(sql)
    .bind(...params)
    .all<ItemRow>();
  return results.map(mapItem);
}

export async function findItem(db: D1Database, id: number): Promise<Item | null> {
  const row = await db
    .prepare(
      `WITH RECURSIVE ${LOCATION_TREE_CTE}
       SELECT ${ITEM_COLUMNS}
       FROM items i LEFT JOIN loc_tree t ON t.id = i.location_id
       WHERE i.id = ?`,
    )
    .bind(id)
    .first<ItemRow>();
  return row ? mapItem(row) : null;
}

export async function getItem(db: D1Database, id: number): Promise<Item> {
  const item = await findItem(db, id);
  if (!item) throw notFound((m) => m.inventory.itemNotFound(id));
  return item;
}

async function assertLocationExists(db: D1Database, locationId: number | null | undefined): Promise<void> {
  if (locationId === null || locationId === undefined) return;
  const row = await db.prepare('SELECT 1 AS ok FROM locations WHERE id = ?').bind(locationId).first();
  if (!row) {
    throw validationError(
      (m) => m.inventory.locationMissing(locationId),
      [{ path: 'location_id', message: (m) => m.inventory.unknownLocation }],
    );
  }
}

/** Preis aus der Eingabe: auf 4 Nachkommastellen gerundet, fehlend = `null` (unbekannt). */
const priceOrNull = (price: number | null | undefined) =>
  price === null || price === undefined ? null : roundPrice(price);

/**
 * Filament-Regeln beim Anlegen/Bearbeiten:
 * - Sind Leer- und Bruttogewicht bekannt und `preferWeight` gesetzt, wird `quantity` daraus berechnet.
 * - Danach wird `bruttogewicht_g` an `quantity` angeglichen (sobald `leergewicht_g` bekannt ist).
 */
function applyFilamentRules(
  attributes: Attributes,
  quantity: number,
  preferWeight: boolean,
): { attributes: Attributes; quantity: number } {
  const fromWeight = preferWeight ? quantityFromAttributes(attributes) : undefined;
  const q = roundWeight(fromWeight ?? quantity);
  return { quantity: q, attributes: syncFilament(attributes, q) };
}

/** Name beim Anlegen: der angegebene, bei Filament sonst aus Material, Zusatz und Farbe. */
function nameForCreate(input: ItemCreate, lang: Language): string {
  const name = input.name ?? (input.item_type === 'filament' ? filamentName(input.attributes, lang) : '');
  if (name === '') {
    const message: Msg = (m) =>
      input.item_type === 'filament' ? m.inventory.nameMissingFilament : m.inventory.validation.name_empty;
    throw validationError(message, [{ path: 'name', message }]);
  }
  if (name.length > NAME_MAX_LENGTH) {
    const message: Msg = (m) => m.inventory.validation.name_too_long;
    throw validationError(message, [{ path: 'name', message }]);
  }
  return name;
}

/** `lang`: Sprache der Anfrage, für den Filament-Namen und die Standard-Einheit. */
export async function createItem(db: D1Database, input: ItemCreate, lang: Language): Promise<Item> {
  const name = nameForCreate(input, lang);
  await assertLocationExists(db, input.location_id);

  let { quantity, attributes } = input;
  // Bekannte Kategorie: deren Schreibweise und Einheit; eine unbekannte wird unten ohne Felder angelegt.
  const category = await lookupCategory(db, input.category);
  const categoryName = category?.name ?? input.category;
  let unit = input.unit ?? defaultUnit(input.item_type, category, lang);
  // Filament wird gewogen, nie geschätzt.
  let stockLevel = input.stock_level ?? null;
  if (input.item_type === 'filament') {
    unit = FILAMENT_UNIT;
    stockLevel = null;
    ({ quantity, attributes } = applyFilamentRules(attributes, quantity, true));
  }

  const now = nowIso();
  const insert = db
    .prepare(
      `INSERT INTO items (item_type, name, category, location_id, quantity, min_quantity, stock_level, unit,
                          price, notes, attributes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id`,
    )
    .bind(
      input.item_type,
      name,
      categoryName,
      input.location_id ?? null,
      quantity,
      input.min_quantity ?? null,
      stockLevel,
      unit,
      priceOrNull(input.price),
      input.notes ?? null,
      JSON.stringify(attributes),
      now,
      now,
    );
  const statements = category
    ? [insert]
    : [ensureCategoryStatement(db, categoryName, input.item_type, unit), insert];
  const results = await db.batch<{ id: number }>(statements);
  const row = results.at(-1)?.results[0];
  if (!row) throw new Error('INSERT lieferte keine ID');
  return getItem(db, row.id);
}

export async function updateItem(db: D1Database, id: number, patch: ItemPatch): Promise<Item> {
  const existing = await getItem(db, id);
  if (Object.keys(patch).length === 0) return existing;

  if (patch.location_id !== undefined && patch.location_id !== existing.location_id) {
    await assertLocationExists(db, patch.location_id);
  }

  const itemType = patch.item_type ?? existing.item_type;
  let quantity = patch.quantity ?? existing.quantity;
  let attributes = patch.attributes ?? existing.attributes;
  let unit = patch.unit ?? existing.unit;
  let stockLevel = patch.stock_level !== undefined ? patch.stock_level : existing.stock_level;

  if (itemType === 'filament') {
    unit = FILAMENT_UNIT;
    stockLevel = null;
    // Gewicht hat Vorrang, außer der Client setzt die Menge ausdrücklich und das Bruttogewicht bleibt gleich
    // (das Formular schickt immer alle Attribute mit, auch das alte Bruttogewicht).
    const bruttoChanged =
      numberAttribute(attributes, 'bruttogewicht_g') !==
      numberAttribute(existing.attributes, 'bruttogewicht_g');
    const preferWeight = patch.quantity === undefined || bruttoChanged;
    ({ quantity, attributes } = applyFilamentRules(attributes, quantity, preferWeight));
  }

  // Andere Kategorie: bekannte Schreibweise übernehmen bzw. die Kategorie ohne Felder anlegen.
  let categoryName = existing.category;
  let ensureCategory: D1PreparedStatement | null = null;
  if (patch.category !== undefined && patch.category !== existing.category) {
    const category = await lookupCategory(db, patch.category);
    categoryName = category?.name ?? patch.category;
    if (!category) ensureCategory = ensureCategoryStatement(db, categoryName, itemType, unit);
  }

  const update = db
    .prepare(
      `UPDATE items SET item_type = ?, name = ?, category = ?, location_id = ?, quantity = ?, min_quantity = ?,
                        stock_level = ?, unit = ?, price = ?, notes = ?, attributes = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      itemType,
      patch.name ?? existing.name,
      categoryName,
      patch.location_id !== undefined ? patch.location_id : existing.location_id,
      quantity,
      patch.min_quantity !== undefined ? patch.min_quantity : existing.min_quantity,
      stockLevel,
      unit,
      patch.price !== undefined ? priceOrNull(patch.price) : existing.price,
      patch.notes !== undefined ? patch.notes : existing.notes,
      JSON.stringify(attributes),
      nowIso(),
      id,
    );
  await db.batch(ensureCategory ? [ensureCategory, update] : [update]);
  return getItem(db, id);
}

/** Löscht ein Teil. Gibt den Bild-Key zurück, damit der Aufrufer das Bild in R2 entfernen kann. */
export async function deleteItem(db: D1Database, id: number): Promise<{ image_key: string | null }> {
  const row = await db
    .prepare('DELETE FROM items WHERE id = ? RETURNING image_key')
    .bind(id)
    .first<{ image_key: string | null }>();
  if (!row) throw notFound((m) => m.inventory.itemNotFound(id));
  return row;
}

/** Setzt oder entfernt das Foto und liefert den bisherigen R2-Key zum Aufräumen. */
export async function setItemImage(
  db: D1Database,
  id: number,
  imageKey: string | null,
): Promise<{ item: Item; previousKey: string | null }> {
  const row = await db
    .prepare('SELECT image_key FROM items WHERE id = ?')
    .bind(id)
    .first<{ image_key: string | null }>();
  if (!row) throw notFound((m) => m.inventory.itemNotFound(id));
  await db
    .prepare('UPDATE items SET image_key = ?, updated_at = ? WHERE id = ?')
    .bind(imageKey, nowIso(), id)
    .run();
  return { item: await getItem(db, id), previousKey: row.image_key };
}

/**
 * Ändert die Menge atomar um `delta` (nie unter 0). Bei Filament wird danach das Bruttogewicht
 * angeglichen; die Bedingung `quantity = ?` verhindert, dass ein paralleles Adjust überschrieben wird.
 */
export async function adjustQuantity(db: D1Database, id: number, delta: number): Promise<Item> {
  const row = await db
    .prepare(
      `UPDATE items SET quantity = max(0, round(quantity + ?, 4)), updated_at = ?
       WHERE id = ? AND stock_level IS NULL
       RETURNING item_type, quantity, attributes`,
    )
    .bind(delta, nowIso(), id)
    .first<{ item_type: ItemType; quantity: number; attributes: string }>();
  if (!row) {
    const item = await getItem(db, id); // wirft 404, falls es das Teil nicht gibt
    throw validationError((m) => m.inventory.estimatedStock(item.name));
  }

  if (row.item_type === 'filament') {
    const attributes = parseAttributes(row.attributes);
    const synced = syncFilament(attributes, row.quantity);
    if (synced !== attributes) {
      await db
        .prepare('UPDATE items SET attributes = ? WHERE id = ? AND quantity = ?')
        .bind(JSON.stringify(synced), id, row.quantity)
        .run();
    }
  }
  return getItem(db, id);
}

/** Filament wiegen: setzt Netto-Restgewicht = brutto − leer und das Attribut `bruttogewicht_g`. */
export async function weighFilament(db: D1Database, id: number, bruttogewicht: number): Promise<Item> {
  const item = await getItem(db, id);
  if (item.item_type !== 'filament') {
    throw validationError((m) => m.inventory.weighOnlyFilament);
  }
  const leer = numberAttribute(item.attributes, 'leergewicht_g');
  if (leer === undefined) {
    throw validationError(
      (m) => m.inventory.tareMissing,
      [{ path: 'attributes.leergewicht_g', message: (m) => m.inventory.tareMissingShort }],
    );
  }
  const quantity = netWeight(bruttogewicht, leer);
  const attributes = syncFilament({ ...item.attributes, bruttogewicht_g: bruttogewicht }, quantity);

  await db
    .prepare('UPDATE items SET quantity = ?, attributes = ?, updated_at = ? WHERE id = ?')
    .bind(quantity, JSON.stringify(attributes), nowIso(), id)
    .run();
  return getItem(db, id);
}
