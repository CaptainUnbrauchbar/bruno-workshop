// Import of an inventory export ("restore from backup"), including the export format of the former inventory app
// (≤ 1.0.0). No Hono import.
//
// Rules (docs/MIGRATION.md in the main repo, decision 5):
// - It replaces, it does not merge: the three tables are overwritten as a whole in one transaction (a D1 batch).
//   Refused with 409 when they hold data, unless `replace` confirms it.
// - IDs and timestamps stay as they are in the file: printed QR labels and `jobs.spool_id` point to them.
// - IDs are never reused. An export has every row, but not the AUTOINCREMENT counter: if the newest items were
//   deleted before the export, a plain insert would hand their IDs out again. So the counter of each table ends
//   at least SEQUENCE_MARGIN above the highest imported ID; an explicit counter in the file (`sequences`) wins if
//   it is higher, and a counter is never lowered.
// - Categories are linked by name, case-insensitively. "Filament" and "Sonstiges" exist afterwards.
// - Locations form a tree: parents are inserted before their children.
// - `weighed_at` (migration 0013, the last weighing of a spool) is read when the file has it; a file without it (from
//   before the field) leaves it `NULL`, as the tables are replaced as a whole and there is no current value to keep.
// - Photos are not touched: the keys in `image_key` point into the bucket IMAGES, which stays as it is.
// - Codes (`T001`, `F001`, `O001`, migration 0014): a row keeps the code it carries when it is one of its kind and
//   unique in the file; every other row gets the next free number, above the database's counter, the file's
//   counter and every kept code, so no code is handed out twice. Counters are never lowered.

import {
  DEFAULT_CATEGORY,
  DEFAULT_UNIT,
  FILAMENT_CATEGORY,
  TOOL_CATEGORY,
} from '../../../shared/inventory/categories';
import {
  INVENTORY_TABLES,
  type CodeCounters,
  type ImportCategory,
  type ImportItem,
  type ImportLocation,
  type InventoryCounts,
  type InventoryImport,
  type InventoryImportData,
  type InventoryImportResult,
  type InventoryTable,
  type ItemType,
} from '../../../shared/inventory/schemas';
import {
  CODE_PREFIXES,
  codeNumber,
  codePrefix,
  formatCode,
  isCodeOf,
  type CodePrefix,
} from '../../../shared/inventory/codes';
import { upgradeAttributes, upgradeFieldDef } from '../../../shared/inventory/range';
import { normalizeSpoolFields } from '../../../shared/inventory/spoolFields';
import { conflict, validationError, type ErrorDetail } from '../../lib/errors';
import { nowIso } from '../common';
import { ensureCategoryStatement } from './categories';
import { readCodeCounters, readSequences } from './export';
import { assertSpoolIdsUniqueInFile, spoolIssueMessage } from './spoolFields';

/** Distance between the highest imported ID and the next ID handed out. */
export const SEQUENCE_MARGIN = 1000;
/** Rows travel as JSON text in one bound parameter per statement; D1 allows 2 MB per value. */
const CHUNK_CHARS = 250_000;
const MAX_REPORTED_ISSUES = 20;

/** As SQLite compares with `COLLATE NOCASE`: only A–Z fold, "Ä" and "ä" stay different. */
const nocaseKey = (name: string): string => name.replace(/[A-Z]/g, (ch) => ch.toLowerCase());

interface Checked {
  locations: ImportLocation[];
  categories: ImportCategory[];
  items: ImportItem[];
  /** Categories the items name but the file does not contain, plus the two built-in ones if missing. */
  addedCategories: { name: string; itemType: ItemType; unit: string }[];
}

/** Parents before their children. Reports parents that are missing in the file and cycles. */
function orderLocations(
  locations: ImportLocation[],
  issue: (path: string, message: ErrorDetail['message']) => void,
): ImportLocation[] {
  const byId = new Map(locations.map((location) => [location.id, location]));
  const index = new Map(locations.map((location, i) => [location.id, i]));
  const depth = new Map<number, number>();
  let cyclic = false;

  for (const start of locations) {
    const chain: ImportLocation[] = [];
    const onChain = new Set<number>();
    let current: ImportLocation | undefined = start;
    let base = -1;
    while (current) {
      const known = depth.get(current.id);
      if (known !== undefined) {
        base = known;
        break;
      }
      if (onChain.has(current.id)) {
        cyclic = true;
        break;
      }
      chain.push(current);
      onChain.add(current.id);
      current = current.parent_id === null ? undefined : byId.get(current.parent_id);
    }
    for (const location of chain.reverse()) depth.set(location.id, ++base);
  }

  locations.forEach((location, i) => {
    const parentId = location.parent_id;
    if (parentId !== null && !byId.has(parentId)) {
      issue(`locations.${i}.parent_id`, (m) => m.inventory.importParentMissing(parentId));
    }
  });
  if (cyclic) issue('locations', (m) => m.inventory.importLocationCycle);

  return [...locations].sort(
    (a, b) =>
      (depth.get(a.id) ?? 0) - (depth.get(b.id) ?? 0) || (index.get(a.id) ?? 0) - (index.get(b.id) ?? 0),
  );
}

/** Checks what the schema cannot see (references between the rows) and prepares the rows for inserting. */
function check(data: InventoryImportData, prefix: string): Checked {
  const issues: ErrorDetail[] = [];
  const issue = (path: string, message: ErrorDetail['message']) =>
    issues.push({ path: prefix + path, message });

  for (const table of INVENTORY_TABLES) {
    const seen = new Set<number>();
    data[table].forEach((row, i) => {
      if (seen.has(row.id)) issue(`${table}.${i}.id`, (m) => m.inventory.importDuplicateId(row.id));
      seen.add(row.id);
    });
  }

  const locations = orderLocations(data.locations, issue);
  const locationIds = new Set(data.locations.map((location) => location.id));
  data.items.forEach((item, i) => {
    const locationId = item.location_id;
    if (locationId !== null && !locationIds.has(locationId)) {
      issue(`items.${i}.location_id`, (m) => m.inventory.importLocationMissing(locationId));
    }
  });

  // Spool fields (AP-32) in their stored form, as the app writes them; filament only.
  const spoolAttributes = data.items.map((item, i) => {
    const result = normalizeSpoolFields(item.item_type, item.attributes);
    for (const found of result.issues) {
      issue(`items.${i}.attributes.${found.key}`, spoolIssueMessage(found));
    }
    return result.attributes;
  });

  const categoryKeys = new Set<string>();
  data.categories.forEach((category, i) => {
    const key = nocaseKey(category.name);
    if (categoryKeys.has(key)) {
      issue(`categories.${i}.name`, (m) => m.inventory.importDuplicateCategory(category.name));
    }
    categoryKeys.add(key);
  });

  if (issues.length > 0) {
    const reported = issues.slice(0, MAX_REPORTED_ISSUES);
    throw validationError(
      (m) => m.errors.invalidInput(reported.map((d) => `${d.path}: ${d.message(m)}`).join('; ')),
      reported,
    );
  }
  // An NFC tag or a Bambu spool may belong to one item only (409, as when creating an item).
  assertSpoolIdsUniqueInFile(
    data.items.map((item, i) => ({ id: item.id, attributes: spoolAttributes[i] ?? {} })),
    prefix,
  );

  // The built-in categories always exist afterwards, with their fixed kind.
  const builtIn: Checked['addedCategories'] = [
    { name: DEFAULT_CATEGORY, itemType: 'part', unit: DEFAULT_UNIT },
    { name: FILAMENT_CATEGORY, itemType: 'filament', unit: 'g' },
    { name: TOOL_CATEGORY, itemType: 'tool', unit: DEFAULT_UNIT },
  ];
  const addedCategories = builtIn.filter((category) => !categoryKeys.has(nocaseKey(category.name)));
  for (const category of addedCategories) categoryKeys.add(nocaseKey(category.name));

  // Categories only the items know: without fields, as the app itself creates a category for an item. Filament
  // only if every item of that category is one (the rule of the inventory's migration 0004).
  const missing = new Map<string, { name: string; itemType: ItemType }>();
  for (const item of data.items) {
    const key = nocaseKey(item.category);
    if (categoryKeys.has(key)) continue;
    const entry = missing.get(key);
    if (!entry) missing.set(key, { name: item.category, itemType: item.item_type });
    else if (item.item_type === 'part') entry.itemType = 'part';
  }
  for (const { name, itemType } of missing.values()) {
    addedCategories.push({ name, itemType, unit: itemType === 'filament' ? 'g' : DEFAULT_UNIT });
  }

  // Files from before ranges (this app before the change, the former inventory app ≤ 1.0.0) hold the nozzle and bed
  // temperature as plain numbers: convert them like migration 0006 does, so a restored backup matches.
  // The preset as the app stores it: an empty text is none.
  const categories = data.categories.map((category) => ({
    ...category,
    fields: category.fields.map(upgradeFieldDef),
    slicer_preset: category.slicer_preset || null,
  }));
  const items = data.items.map((item, i) => ({
    ...item,
    attributes: upgradeAttributes(spoolAttributes[i] ?? item.attributes),
  }));

  return { locations, categories, items, addedCategories };
}

/** JSON arrays of at most CHUNK_CHARS characters each (a single larger row gets its own chunk). */
function chunks(rows: unknown[]): string[] {
  const result: string[] = [];
  let current: string[] = [];
  let size = 0;
  for (const row of rows) {
    const json = JSON.stringify(row);
    if (current.length > 0 && size + json.length > CHUNK_CHARS) {
      result.push(`[${current.join(',')}]`);
      current = [];
      size = 0;
    }
    current.push(json);
    size += json.length + 1;
  }
  if (current.length > 0) result.push(`[${current.join(',')}]`);
  return result;
}

/**
 * Codes for the rows of a file: kept where valid and unique (the first row in the file wins), otherwise the next
 * free number of the row's letter, handed out in the order `sortKey` gives (the order of migration 0014, so an old
 * file without codes is numbered as the migration numbers a database). Every row leaves with a code, so the insert
 * never meets a code the trigger would hand out at the same time. Returns the counters after the file.
 */
export function assignImportCodes<T extends { code?: string | null | undefined }>(
  rows: T[],
  kindOf: (row: T) => Parameters<typeof codePrefix>[0],
  floor: CodeCounters,
  sortKey: (row: T) => string,
): { rows: (T & { code: string })[]; counters: CodeCounters } {
  const kept = new Set<string>();
  const next: CodeCounters = { ...floor };
  const keep = rows.map((row) => {
    const code = row.code;
    if (typeof code !== 'string' || !isCodeOf(code, kindOf(row)) || kept.has(code)) return null;
    kept.add(code);
    const prefix = codePrefix(kindOf(row));
    next[prefix] = Math.max(next[prefix], codeNumber(code) + 1);
    return code;
  });
  const given = new Map<number, string>();
  const missing = rows
    .map((row, i) => ({ row, i, key: sortKey(row) }))
    .filter(({ i }) => !keep[i])
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.i - b.i));
  for (const { row, i } of missing) {
    const prefix: CodePrefix = codePrefix(kindOf(row));
    given.set(i, formatCode(prefix, next[prefix]++));
  }
  const result = rows.map((row, i) => ({ ...row, code: keep[i] ?? given.get(i) ?? '' }));
  return { rows: result, counters: next };
}

const pad = (id: number) => String(id).padStart(13, '0');

/** Items as migration 0014 numbers them: category and name without regard to case, then the id. */
const itemSortKey = (item: ImportItem): string =>
  `${nocaseKey(item.category)}\u0002${nocaseKey(item.name)}\u0002${pad(item.id)}`;

/** Locations in tree order, as the location list and migration 0014 have them (siblings by name, then id). */
function locationSortKeys(locations: ImportLocation[]): (location: ImportLocation) => string {
  const byId = new Map(locations.map((location) => [location.id, location]));
  const keys = new Map<number, string>();
  const keyOf = (location: ImportLocation, depth = 0): string => {
    const known = keys.get(location.id);
    if (known !== undefined) return known;
    const own = `${nocaseKey(location.name)}\u0002${pad(location.id)}`;
    const parent = location.parent_id === null ? undefined : byId.get(location.parent_id);
    // The checks before refuse cycles; the depth limit only guards the recursion.
    const key = parent && depth < 32 ? `${keyOf(parent, depth + 1)}\u0001${own}` : own;
    keys.set(location.id, key);
    return key;
  };
  return (location) => keyOf(location);
}

const INSERT_LOCATIONS = `INSERT INTO locations (id, code, name, parent_id, notes, created_at)
  SELECT json_extract(value, '$.id'), json_extract(value, '$.code'), json_extract(value, '$.name'),
         json_extract(value, '$.parent_id'), json_extract(value, '$.notes'), json_extract(value, '$.created_at')
  FROM json_each(?) ORDER BY key`;

const INSERT_CATEGORIES = `INSERT INTO categories (id, name, item_type, unit, estimate, fields, summary, slicer_preset,
                                                    created_at, updated_at)
  SELECT json_extract(value, '$.id'), json_extract(value, '$.name'), json_extract(value, '$.item_type'),
         json_extract(value, '$.unit'), json_extract(value, '$.estimate'), json_extract(value, '$.fields'),
         json_extract(value, '$.summary'), json_extract(value, '$.slicer_preset'),
         json_extract(value, '$.created_at'), json_extract(value, '$.updated_at')
  FROM json_each(?) ORDER BY key`;

const INSERT_ITEMS = `INSERT INTO items (id, code, item_type, name, category, location_id, quantity, min_quantity,
                                         stock_level, unit, price, image_key, notes, attributes, weighed_at,
                                         quantity_set_at, created_at, updated_at)
  SELECT json_extract(value, '$.id'), json_extract(value, '$.code'), json_extract(value, '$.item_type'),
         json_extract(value, '$.name'),
         json_extract(value, '$.category'), json_extract(value, '$.location_id'),
         json_extract(value, '$.quantity'), json_extract(value, '$.min_quantity'),
         json_extract(value, '$.stock_level'), json_extract(value, '$.unit'), json_extract(value, '$.price'),
         json_extract(value, '$.image_key'), json_extract(value, '$.notes'),
         json_extract(value, '$.attributes'), json_extract(value, '$.weighed_at'),
         strftime('%Y-%m-%dT%H:%M:%SZ', 'now'),
         json_extract(value, '$.created_at'), json_extract(value, '$.updated_at')
  FROM json_each(?) ORDER BY key`;

// JSON columns travel as text (a string inside the row), so they are stored exactly as the app writes them.
const storedCategory = (category: ImportCategory) => ({
  ...category,
  estimate: category.estimate ? 1 : 0,
  fields: JSON.stringify(category.fields),
  summary: JSON.stringify(category.summary),
});
const storedItem = (item: ImportItem) => ({ ...item, attributes: JSON.stringify(item.attributes) });

// A row that satisfies the constraints of its table with nothing but an ID (?1), a name (?2) and a timestamp (?3).
// Items and locations carry the code number 0, which no row ever gets: no counter moves for the placeholder.
const PLACEHOLDER: Record<InventoryTable, { insert: string; remove: string }> = {
  locations: {
    insert: "INSERT INTO locations (id, code, name, created_at) VALUES (?1, 'O000', ?2, ?3)",
    remove: 'DELETE FROM locations WHERE id = ?',
  },
  categories: {
    insert: 'INSERT INTO categories (id, name, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)',
    remove: 'DELETE FROM categories WHERE id = ?',
  },
  items: {
    insert:
      "INSERT INTO items (id, code, item_type, name, created_at, updated_at) VALUES (?1, 'T000', 'part', ?2, ?3, ?3)",
    remove: 'DELETE FROM items WHERE id = ?',
  },
};

/**
 * Raises the AUTOINCREMENT counter of a table to at least `target` with ordinary SQL: a row with that ID is
 * inserted and deleted again. SQLite remembers the highest ID ever used and never goes below it, so a counter that
 * is already higher stays. (Writing `sqlite_sequence` directly works in D1 as well; this way needs no write access
 * to an internal table.)
 */
function raiseSequenceStatements(
  db: D1Database,
  table: InventoryTable,
  target: number,
  stamp: string,
): D1PreparedStatement[] {
  const { insert, remove } = PLACEHOLDER[table];
  // The name must not collide with a category of the file (UNIQUE).
  const name = `sequence-placeholder-${crypto.randomUUID()}`;
  return [db.prepare(insert).bind(target, name, stamp), db.prepare(remove).bind(target)];
}

interface CurrentState extends InventoryCounts {
  /** Categories added or changed since the migration created the starter set. */
  own_categories: number;
}

/**
 * What an import would overwrite. The starter categories of the migration are always there; as long as nobody
 * touched them (all created in the same instant, none changed since) they do not count as data.
 */
async function currentState(db: D1Database): Promise<CurrentState> {
  const row = await db
    .prepare(
      `SELECT (SELECT count(*) FROM locations) AS locations,
              (SELECT count(*) FROM categories) AS categories,
              (SELECT count(*) FROM items) AS items,
              (SELECT count(*) FROM categories
                WHERE updated_at <> created_at
                   OR created_at <> (SELECT min(created_at) FROM categories)) AS own_categories`,
    )
    .first<CurrentState>();
  return row ?? { locations: 0, categories: 0, items: 0, own_categories: 0 };
}

const maxId = (rows: { id: number }[]): number => rows.reduce((max, row) => Math.max(max, row.id), 0);

export async function importInventory(
  db: D1Database,
  file: InventoryImport,
  options: { replace: boolean },
  now = new Date(),
): Promise<InventoryImportResult> {
  // The export of this app nests the inventory under `inventory`; the former inventory app (≤ 1.0.0) has it at the top level.
  const nested = file.inventory !== undefined;
  const data: InventoryImportData = file.inventory ?? {
    locations: file.locations ?? [],
    categories: file.categories ?? [],
    items: file.items ?? [],
    sequences: file.sequences,
  };
  const checked = check(data, nested ? 'inventory.' : '');

  const before = await currentState(db);
  const { own_categories: ownCategories, ...replaced } = before;
  const holdsData = before.locations > 0 || before.items > 0 || ownCategories > 0;
  if (holdsData && !options.replace) {
    throw conflict((m) => m.inventory.importNotEmpty(before.locations, before.categories, before.items));
  }

  // Codes: above the database's counters and the file's, so that no code of a deleted row comes back.
  const current = await readCodeCounters(db);
  const floor = Object.fromEntries(
    CODE_PREFIXES.map((prefix) => [prefix, Math.max(current[prefix], data.code_counters?.[prefix] ?? 1)]),
  ) as CodeCounters;
  const coded = assignImportCodes(checked.items, (item) => item.item_type, floor, itemSortKey);
  const codedLocations = assignImportCodes(
    checked.locations,
    () => 'location' as const,
    coded.counters,
    locationSortKeys(checked.locations),
  );
  const counters = codedLocations.counters;

  const stamp = nowIso(now);
  const target = (table: InventoryTable): number =>
    Math.max(maxId(data[table]) + SEQUENCE_MARGIN, data.sequences?.[table] ?? 0);

  await db.batch([
    db.prepare('DELETE FROM items'),
    db.prepare('DELETE FROM categories'),
    // ON DELETE RESTRICT fires inside a single DELETE too, as soon as a parent goes before its child.
    db.prepare('UPDATE locations SET parent_id = NULL'),
    db.prepare('DELETE FROM locations'),
    ...chunks(codedLocations.rows).map((json) => db.prepare(INSERT_LOCATIONS).bind(json)),
    ...chunks(checked.categories.map(storedCategory)).map((json) => db.prepare(INSERT_CATEGORIES).bind(json)),
    ...chunks(coded.rows.map(storedItem)).map((json) => db.prepare(INSERT_ITEMS).bind(json)),
    ...CODE_PREFIXES.map((prefix) =>
      db
        .prepare('UPDATE code_counters SET next = max(next, ?) WHERE prefix = ?')
        .bind(counters[prefix], prefix),
    ),
    ...INVENTORY_TABLES.flatMap((table) => raiseSequenceStatements(db, table, target(table), stamp)),
    // After the counters: added categories get fresh IDs above them.
    ...checked.addedCategories.map((c) => ensureCategoryStatement(db, c.name, c.itemType, c.unit)),
  ]);

  return {
    imported: {
      locations: checked.locations.length,
      categories: checked.categories.length,
      items: checked.items.length,
    },
    added_categories: checked.addedCategories.map((c) => c.name),
    replaced,
    sequences: await readSequences(db),
  };
}
