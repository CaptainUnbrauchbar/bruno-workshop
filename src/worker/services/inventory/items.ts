// Items: logic and SQL. No Hono import – usable for HTTP routes and later for MCP.

import { defaultCategory, defaultUnit } from '../../../shared/inventory/categories';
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
import { normalizeCode } from '../../../shared/inventory/codes';
import { tokenizeSearch } from '../../../shared/inventory/format';
import { roundPrice } from '../../../shared/inventory/price';
import { normalizeRangeAttributes } from '../../../shared/inventory/range';
import {
  NAME_MAX_LENGTH,
  type Attributes,
  type Item,
  type ItemCreate,
  type ItemPatch,
  type ItemType,
  type SpoolFieldsPatch,
  type SpoolFieldsCondition,
} from '../../../shared/inventory/schemas';
import { FILAMENT_SPOOL_KEYS, mergeAttributesPatch } from '../../../shared/inventory/spoolFields';
import type { Msg } from '../../../shared/i18n/api';
import { conflict, notFound, validationError } from '../../lib/errors';
import { nowIso } from '../common';
import { ensureCategoryStatement, lookupCategory, lookupCategoryFields } from './categories';
import {
  assertCondition,
  assertSpoolIdsFree,
  checkSpoolFields,
  conditionSql,
  keptSpoolFieldsSql,
  spoolCondition,
  spoolConflictOr,
} from './spoolFields';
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
  /** Only items of these kinds (what the person may read); an empty list finds nothing. */
  types?: readonly ItemType[];
  category?: string;
  /** Only items directly at this location. */
  locationId?: number;
  /** Items at this location and all sub-locations. */
  locationTreeId?: number;
  lowOnly?: boolean;
  /** Page: at most `limit` items after skipping `offset` (in the order of the list). Without `limit`: all. */
  limit?: number;
  offset?: number;
}

// Search text per item: name, category, notes, location path and attribute *values* (not keys, otherwise "mm"
// would match every item). Normalisation matching normalizeSearch(): lower case, × → x, umlauts.
const SEARCH_HAYSTACK = `replace(replace(replace(replace(lower(
    coalesce(i.code, '') || ' ' || i.name || ' ' || i.category || ' ' || coalesce(i.notes, '') || ' ' || coalesce(t.path, '') || ' ' ||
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
  if (filters.types) {
    where.push(filters.types.length ? `i.item_type IN (${filters.types.map(() => '?').join(', ')})` : '0');
    params.push(...filters.types);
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
    // A code finds its entry also without the leading zeros (`t42` → `T042`).
    const code = normalizeCode(term);
    if (code) {
      where.push(`(${SEARCH_HAYSTACK} LIKE ? ESCAPE '\\' OR i.code = ?)`);
      params.push(`%${escapeLike(term)}%`, code);
    } else {
      where.push(`${SEARCH_HAYSTACK} LIKE ? ESCAPE '\\'`);
      params.push(`%${escapeLike(term)}%`);
    }
  }

  const sql = `WITH RECURSIVE ${LOCATION_TREE_CTE}
    SELECT ${ITEM_COLUMNS}
    FROM items i LEFT JOIN loc_tree t ON t.id = i.location_id
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY i.name COLLATE NOCASE, i.id
    ${filters.limit !== undefined || filters.offset ? 'LIMIT ? OFFSET ?' : ''}`;
  if (filters.limit !== undefined || filters.offset) params.push(filters.limit ?? -1, filters.offset ?? 0);

  const { results } = await db
    .prepare(sql)
    .bind(...params)
    .all<ItemRow>();
  return results.map(mapItem);
}

async function findItemRow(db: D1Database, id: number): Promise<ItemRow | null> {
  return db
    .prepare(
      `WITH RECURSIVE ${LOCATION_TREE_CTE}
       SELECT ${ITEM_COLUMNS}
       FROM items i LEFT JOIN loc_tree t ON t.id = i.location_id
       WHERE i.id = ?`,
    )
    .bind(id)
    .first<ItemRow>();
}

export async function findItem(db: D1Database, id: number): Promise<Item | null> {
  const row = await findItemRow(db, id);
  return row ? mapItem(row) : null;
}

/**
 * An item as a change reads it, with the stored row: the write goes through only while the row is still as read
 * (`UNCHANGED_SQL`), so nothing written in between is undone. `updated_at` cannot tell, it has whole seconds.
 */
async function readForChange(db: D1Database, id: number): Promise<{ item: Item; seen: ItemRow }> {
  const row = await findItemRow(db, id);
  if (!row) throw notFound((m) => m.inventory.itemNotFound(id));
  return { item: mapItem(row), seen: row };
}

/** The condition that the row is as `seen`: every column a PATCH writes, with `unchangedParams`. */
const UNCHANGED_SQL = `item_type = ? AND name = ? AND category = ? AND location_id IS ? AND quantity = ?
  AND min_quantity IS ? AND stock_level IS ? AND unit = ? AND price IS ? AND notes IS ? AND attributes = ?`;

const unchangedParams = (seen: ItemRow) => [
  seen.item_type,
  seen.name,
  seen.category,
  seen.location_id,
  seen.quantity,
  seen.min_quantity,
  seen.stock_level,
  seen.unit,
  seen.price,
  seen.notes,
  seen.attributes,
];

/** How often a change reads the item again when somebody wrote it between its read and its write. */
const CHANGE_ATTEMPTS = 2;

/** Kind of the item a photo belongs to (`null`: no item has this photo). */
export async function findImageItemType(db: D1Database, key: string): Promise<ItemType | null> {
  const row = await db
    .prepare('SELECT item_type FROM items WHERE image_key = ?')
    .bind(key)
    .first<{ item_type: ItemType }>();
  return row?.item_type ?? null;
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

/** Price from the input: rounded to 4 decimal places, missing = `null` (unknown). */
const priceOrNull = (price: number | null | undefined) =>
  price === null || price === undefined ? null : roundPrice(price);

/**
 * Filament rules when creating/editing:
 * - If empty and gross weight are known and `preferWeight` is set, `quantity` is calculated from them.
 * - Afterwards `bruttogewicht_g` is aligned with `quantity` (as soon as `leergewicht_g` is known).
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

/** Name on creation: the given one; for filament otherwise from material, additive and colour. */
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

/**
 * Values of `range` fields of the category: checked and written in the canonical form (`"230–250"`, `"240"`).
 * An invalid value is a validation error with the field in `details`.
 */
async function normalizeRanges(
  db: D1Database,
  category: string,
  attributes: Attributes,
): Promise<Attributes> {
  const fields = await lookupCategoryFields(db, category);
  if (!fields.some((f) => f.kind === 'range')) return attributes;
  const result = normalizeRangeAttributes(fields, attributes);
  const [first] = result.invalid;
  if (first) {
    throw validationError(
      (m) => m.inventory.rangeInvalid(first.label),
      result.invalid.map((field) => ({
        path: `attributes.${field.key}`,
        message: (m) => m.inventory.rangeInvalidShort,
      })),
    );
  }
  return result.attributes;
}

/** `lang`: language of the request, for the filament name and the default unit. */
export async function createItem(db: D1Database, input: ItemCreate, lang: Language): Promise<Item> {
  const name = nameForCreate(input, lang);
  await assertLocationExists(db, input.location_id);

  let { quantity, attributes } = input;
  const requestedCategory = input.category ?? defaultCategory(input.item_type);
  attributes = checkSpoolFields(input.item_type, attributes);
  attributes = await normalizeRanges(db, requestedCategory, attributes);
  await assertSpoolIdsFree(db, attributes);
  // Known category: its spelling and unit; an unknown one is created below without fields.
  const category = await lookupCategory(db, requestedCategory);
  const categoryName = category?.name ?? requestedCategory;
  let unit = input.unit ?? defaultUnit(input.item_type, category, lang);
  // Only parts may have an estimated stock; filament is weighed and tools are counted.
  let stockLevel = input.item_type === 'part' ? (input.stock_level ?? null) : null;
  if (input.item_type === 'filament') {
    unit = FILAMENT_UNIT;
    ({ quantity, attributes } = applyFilamentRules(attributes, quantity, true));
  }

  const now = nowIso();
  const insert = db
    .prepare(
      `INSERT INTO items (item_type, name, category, location_id, quantity, min_quantity, stock_level, unit,
                          price, notes, attributes, quantity_set_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
      now,
    );
  const statements = category
    ? [insert]
    : [ensureCategoryStatement(db, categoryName, input.item_type, unit), insert];
  let results: D1Result<{ id: number }>[];
  try {
    results = await db.batch<{ id: number }>(statements);
  } catch (err) {
    throw await spoolConflictOr(db, err, attributes, null);
  }
  const row = results.at(-1)?.results[0];
  if (!row) throw new Error('INSERT lieferte keine ID');
  return getItem(db, row.id);
}

/**
 * A PATCH of an item. It computes the new row from what it read – the fields it does not send are written back as
 * read – so an `adjust`, a `weigh`, a booking of the bridge, a spool field or another save between that read and
 * the write would be undone by it. So the write is conditional on the row being as read; if it is not, the PATCH
 * reads again and applies itself to the new state, once more; a second miss is a 409 (somebody keeps writing the
 * item: send it again).
 */
export async function updateItem(db: D1Database, id: number, patch: ItemPatch): Promise<Item> {
  for (let attempt = 1; attempt <= CHANGE_ATTEMPTS; attempt++) {
    const updated = await updateOnce(db, id, patch);
    if (updated) return updated;
  }
  throw conflict((m) => m.inventory.itemChangedMeanwhile);
}

/** One try of `updateItem`; `null` when the item changed after it was read. */
async function updateOnce(db: D1Database, id: number, patch: ItemPatch): Promise<Item | null> {
  const { item: existing, seen } = await readForChange(db, id);
  if (Object.keys(patch).length === 0) return existing;

  if (patch.location_id !== undefined && patch.location_id !== existing.location_id) {
    await assertLocationExists(db, patch.location_id);
  }

  const itemType = patch.item_type ?? existing.item_type;
  let quantity = patch.quantity ?? existing.quantity;
  // `attributes` replaces the stored ones, except spool fields and the gross weight of filament the request leaves
  // out: the bridge, `adjust` or `weigh` may have written them since the client read the item.
  const merged = patch.attributes
    ? mergeAttributesPatch(existing.attributes, patch.attributes, itemType)
    : null;
  let attributes = merged
    ? await normalizeRanges(db, patch.category ?? existing.category, merged.attributes)
    : existing.attributes;
  // Spool fields: in their stored form, filament only (also when only the kind changes), unique.
  if (patch.attributes || itemType !== existing.item_type)
    attributes = checkSpoolFields(itemType, attributes);
  if (patch.attributes) await assertSpoolIdsFree(db, attributes, id);
  let unit = patch.unit ?? existing.unit;
  let stockLevel =
    itemType === 'part' ? (patch.stock_level !== undefined ? patch.stock_level : existing.stock_level) : null;

  // A gross weight typed into the form is a weighing: its time is kept (`weighed_at`, see `weighFilament`).
  let weighed = false;
  if (itemType === 'filament') {
    unit = FILAMENT_UNIT;
    // Weight takes precedence, unless the client sets the quantity explicitly and the gross weight stays the same.
    // A gross weight the request leaves out is the stored one, which `adjust` and `weigh` keep current; so a form
    // opened before a booking or a weighing cannot put the old quantity back.
    const bruttoChanged =
      numberAttribute(attributes, 'bruttogewicht_g') !==
      numberAttribute(existing.attributes, 'bruttogewicht_g');
    const preferWeight = patch.quantity === undefined || bruttoChanged;
    ({ quantity, attributes } = applyFilamentRules(attributes, quantity, preferWeight));
    const sentGross = patch.attributes?.bruttogewicht_g;
    weighed = bruttoChanged && sentGross !== undefined && sentGross !== null;
  }

  // Other category: adopt the known spelling or create the category without fields.
  let categoryName = existing.category;
  let ensureCategory: D1PreparedStatement | null = null;
  if (patch.category !== undefined && patch.category !== existing.category) {
    const category = await lookupCategory(db, patch.category);
    categoryName = category?.name ?? patch.category;
    if (!category) ensureCategory = ensureCategoryStatement(db, categoryName, itemType, unit);
  }

  // The kept spool fields come from the row itself, so that a link between reading and writing survives as well. Not
  // the gross weight: the quantity written here is computed from the one read above, and the two must match.
  const keptSpool = merged ? merged.kept.filter((key) => FILAMENT_SPOOL_KEYS.includes(key)) : [];
  const written = keptSpoolFieldsSql(itemType === 'filament' ? keptSpool : []);
  const update = db
    .prepare(
      `UPDATE items SET item_type = ?, name = ?, category = ?, location_id = ?, quantity = ?, min_quantity = ?,
                        stock_level = ?, unit = ?, price = ?, notes = ?, attributes = ${written.sql},
                        weighed_at = CASE WHEN ? THEN ? ELSE weighed_at END,
                        quantity_set_at = CASE WHEN ? THEN ? ELSE quantity_set_at END, updated_at = ?
       WHERE id = ? AND ${UNCHANGED_SQL}
       RETURNING id`,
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
      ...written.params,
      weighed ? 1 : 0,
      nowIso(),
      weighed || quantity !== existing.quantity ? 1 : 0,
      nowIso(),
      nowIso(),
      id,
      ...unchangedParams(seen),
    );
  let results: D1Result<{ id: number }>[];
  try {
    results = await db.batch<{ id: number }>(ensureCategory ? [ensureCategory, update] : [update]);
  } catch (err) {
    throw await spoolConflictOr(db, err, attributes, id);
  }
  // No row: written meanwhile (or deleted, which the next read reports).
  if (!results.at(-1)?.results[0]) return null;
  return getItem(db, id);
}

/**
 * Sets or removes spool fields of an item and changes nothing else (for the bridge, which links tags and Bambu
 * spools at its touch panel). One statement patches only these keys of `attributes`, so an edit, adjust or weigh at
 * the same moment keeps its values. `null` or an empty text removes a field; values are checked and unique as on
 * a PATCH of the item.
 *
 * With `ifCurrent` (what the caller read) the same statement also requires the fields named to still have those
 * values (`null` = empty), so of two writers that read the same state only one writes; the other gets 409
 * `precondition_failed` with what is stored now. Without it the write is unconditional, as before.
 */
export async function setSpoolFields(
  db: D1Database,
  id: number,
  fields: SpoolFieldsPatch,
  ifCurrent?: SpoolFieldsCondition,
): Promise<Item> {
  const item = await getItem(db, id);
  const condition = spoolCondition(ifCurrent);
  // The cheap check first, with a precise answer; the statement below is the one that holds under a race.
  assertCondition(item.attributes, condition);
  const sent = Object.entries(fields).filter(
    (entry): entry is [string, string | null] => entry[1] !== undefined,
  );
  if (sent.length === 0) return item;
  const values: Attributes = {};
  for (const [key, value] of sent) if (value !== null) values[key] = value;
  const normalized = checkSpoolFields(item.item_type, values);
  await assertSpoolIdsFree(db, normalized, id);
  // A removed field becomes null, which json_patch deletes (RFC 7396).
  const changes = Object.fromEntries(sent.map(([key]) => [key, normalized[key] ?? null]));
  const guard = conditionSql(condition);
  let row: { id: number } | null;
  try {
    row = await db
      .prepare(
        `UPDATE items SET attributes = json_patch(attributes, ?), updated_at = ?
         WHERE id = ? AND item_type = ?${guard.sql} RETURNING id`,
      )
      .bind(JSON.stringify(changes), nowIso(), id, item.item_type, ...guard.params)
      .first<{ id: number }>();
  } catch (err) {
    throw await spoolConflictOr(db, err, normalized, id);
  }
  // Nothing matched: the kind changed, the item went, or – with a condition – another write changed a field named
  // since the check. Read again: a gone item is a 404, a field that differs a 409, otherwise start over.
  if (!row) return setSpoolFields(db, id, fields, ifCurrent);
  return getItem(db, id);
}

/** Deletes an item. Returns the image key so that the caller can remove the image in R2. */
export async function deleteItem(db: D1Database, id: number): Promise<{ image_key: string | null }> {
  const row = await db
    .prepare('DELETE FROM items WHERE id = ? RETURNING image_key')
    .bind(id)
    .first<{ image_key: string | null }>();
  if (!row) throw notFound((m) => m.inventory.itemNotFound(id));
  return row;
}

/** Sets or removes the photo and returns the previous R2 key for cleaning up. */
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
 * Changes the quantity by `delta` (never below 0) in one statement, so two at once both count. A filament's gross
 * weight follows in the same statement (`bruttogewicht_g = leergewicht_g + quantity`, as `syncFilament` keeps it),
 * so no other write can come between the two; only an empty weight stored as text is aligned afterwards.
 */
export async function adjustQuantity(db: D1Database, id: number, delta: number): Promise<Item> {
  const row = await db
    .prepare(
      `UPDATE items SET
         quantity = max(0, round(quantity + ?, 4)),
         attributes = CASE
           WHEN item_type = 'filament' AND json_type(attributes, '$.leergewicht_g') IN ('integer', 'real')
           THEN json_set(attributes, '$.bruttogewicht_g',
                         round(json_extract(attributes, '$.leergewicht_g') + max(0, round(quantity + ?, 4)), 2))
           ELSE attributes END,
         quantity_set_at = ?,
         updated_at = ?
       WHERE id = ? AND stock_level IS NULL
       RETURNING item_type, quantity, attributes`,
    )
    .bind(delta, delta, nowIso(), nowIso(), id)
    .first<{ item_type: ItemType; quantity: number; attributes: string }>();
  if (!row) {
    const item = await getItem(db, id); // throws 404 if the item does not exist
    throw validationError((m) => m.inventory.estimatedStock(item.name));
  }

  if (row.item_type === 'filament') await syncGrossWeight(db, id, row);
  return getItem(db, id);
}

/** Whether the gross weight in `attributes` is the one `syncFilament` gives for `quantity`. */
function grossWeightInSync(attributes: Attributes, quantity: number): boolean {
  const synced = syncFilament(attributes, quantity);
  return numberAttribute(synced, 'bruttogewicht_g') === numberAttribute(attributes, 'bruttogewicht_g');
}

/**
 * Aligns a filament's gross weight with its quantity when the statement of `adjust` could not (an empty weight
 * stored as text), without undoing what another write put in the row meanwhile: the attributes are written only
 * while quantity and attributes are still those read; otherwise it reads the row again and aligns that.
 */
async function syncGrossWeight(
  db: D1Database,
  id: number,
  row: { quantity: number; attributes: string },
): Promise<void> {
  let current: { quantity: number; attributes: string } | null = row;
  for (let attempt = 1; current && attempt <= CHANGE_ATTEMPTS + 1; attempt++) {
    const attributes = parseAttributes(current.attributes);
    if (grossWeightInSync(attributes, current.quantity)) return;
    const written = await db
      .prepare(
        'UPDATE items SET attributes = ? WHERE id = ? AND quantity = ? AND attributes = ? RETURNING id',
      )
      .bind(
        JSON.stringify(syncFilament(attributes, current.quantity)),
        id,
        current.quantity,
        current.attributes,
      )
      .first();
    if (written) return;
    current = await db
      .prepare("SELECT quantity, attributes FROM items WHERE id = ? AND item_type = 'filament'")
      .bind(id)
      .first<{ quantity: number; attributes: string }>();
  }
}

/** Weigh filament: sets net remaining weight = gross − empty and the attribute `bruttogewicht_g`. */
export async function weighFilament(db: D1Database, id: number, bruttogewicht: number): Promise<Item> {
  for (let attempt = 1; attempt <= CHANGE_ATTEMPTS; attempt++) {
    const weighed = await weighOnce(db, id, bruttogewicht);
    if (weighed) return weighed;
  }
  throw conflict((m) => m.inventory.itemChangedMeanwhile);
}

/**
 * One try of `weighFilament`. The weighing sets the quantity outright; the attributes it writes are those read plus
 * the gross weight, so the write is conditional on them (a spool field linked meanwhile stays); `null` on a miss.
 */
async function weighOnce(db: D1Database, id: number, bruttogewicht: number): Promise<Item | null> {
  const { item, seen } = await readForChange(db, id);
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

  const written = await db
    .prepare(
      `UPDATE items SET quantity = ?, attributes = ?, weighed_at = ?, quantity_set_at = ?, updated_at = ?
       WHERE id = ? AND attributes = ? RETURNING id`,
    )
    .bind(quantity, JSON.stringify(attributes), nowIso(), nowIso(), nowIso(), id, seen.attributes)
    .first();
  return written ? getItem(db, id) : null;
}
