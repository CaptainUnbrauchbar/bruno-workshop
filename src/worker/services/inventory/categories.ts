// Categories: logic and SQL. No Hono import.
// Items refer to their category by name (items.category, case-insensitive).

import {
  DEFAULT_CATEGORY,
  DEFAULT_UNIT,
  DEFAULT_UNITS,
  FILAMENT_CATEGORY,
  TOOL_CATEGORY,
  categoryIssues,
  isProtectedCategory,
} from '../../../shared/inventory/categories';
import { canonicalRange } from '../../../shared/inventory/range';
import type { Language } from '../../../shared/i18n/core';
import {
  FieldDefSchema,
  type Category,
  type CategoryCreate,
  type CategoryPatch,
  type FieldDef,
  type ItemType,
} from '../../../shared/inventory/schemas';
import type { Msg } from '../../../shared/i18n/api';
import { conflict, notFound, validationError } from '../../lib/errors';
import { nowIso } from '../common';

interface CategoryRow {
  id: number;
  name: string;
  item_type: ItemType;
  unit: string;
  estimate: number;
  fields: string;
  summary: string;
  slicer_preset: string | null;
  item_count: number;
  created_at: string;
  updated_at: string;
}

const CATEGORY_SELECT = `SELECT c.id, c.name, c.item_type, c.unit, c.estimate, c.fields, c.summary, c.slicer_preset,
  c.created_at, c.updated_at, (SELECT count(*) FROM items i WHERE i.category = c.name COLLATE NOCASE) AS item_count
  FROM categories c`;

function parseJsonArray(json: string): unknown[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function mapCategory(row: CategoryRow): Category {
  // Defensive: invalid entries (e.g. entered by hand via SQL) are skipped instead of failing.
  const fields = parseJsonArray(row.fields).flatMap((f) => {
    const parsed = FieldDefSchema.safeParse(f);
    return parsed.success ? [parsed.data] : [];
  });
  const summary = parseJsonArray(row.summary).filter((k): k is string => typeof k === 'string');
  return {
    id: row.id,
    name: row.name,
    item_type: row.item_type,
    unit: row.unit,
    estimate: row.estimate === 1,
    fields,
    summary,
    slicer_preset: row.slicer_preset,
    item_count: row.item_count,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** All categories, or only those for the kinds of items given (what a person may read). */
export async function listCategories(db: D1Database, types?: readonly ItemType[]): Promise<Category[]> {
  const where = types
    ? `WHERE ${types.length ? `c.item_type IN (${types.map(() => '?').join(', ')})` : '0'}`
    : '';
  const { results } = await db
    .prepare(`${CATEGORY_SELECT} ${where} ORDER BY c.name COLLATE NOCASE`)
    .bind(...(types ?? []))
    .all<CategoryRow>();
  return results.map(mapCategory);
}

export async function getCategory(db: D1Database, id: number): Promise<Category> {
  const row = await db.prepare(`${CATEGORY_SELECT} WHERE c.id = ?`).bind(id).first<CategoryRow>();
  if (!row) throw notFound((m) => m.inventory.categoryNotFound(id));
  return mapCategory(row);
}

export async function findCategoryByName(db: D1Database, name: string): Promise<Category | null> {
  const row = await db.prepare(`${CATEGORY_SELECT} WHERE c.name = ?`).bind(name.trim()).first<CategoryRow>();
  return row ? mapCategory(row) : null;
}

/** Only the details the item logic needs (without the count). */
export async function lookupCategory(
  db: D1Database,
  name: string,
): Promise<Pick<Category, 'name' | 'item_type' | 'unit'> | null> {
  return db
    .prepare('SELECT name, item_type, unit FROM categories WHERE name = ?')
    .bind(name.trim())
    .first<Pick<Category, 'name' | 'item_type' | 'unit'>>();
}

/** Field definitions of a category by name (none if it does not exist); invalid entries are skipped. */
export async function lookupCategoryFields(db: D1Database, name: string): Promise<FieldDef[]> {
  const row = await db
    .prepare('SELECT fields FROM categories WHERE name = ?')
    .bind(name.trim())
    .first<{ fields: string }>();
  if (!row) return [];
  return parseJsonArray(row.fields).flatMap((f) => {
    const parsed = FieldDefSchema.safeParse(f);
    return parsed.success ? [parsed.data] : [];
  });
}

/** Creates a category without fields if it does not exist yet (for items with a new category). */
export function ensureCategoryStatement(
  db: D1Database,
  name: string,
  itemType: ItemType,
  unit: string,
): D1PreparedStatement {
  const now = nowIso();
  return db
    .prepare(
      `INSERT OR IGNORE INTO categories (name, item_type, unit, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(name, itemType, itemType === 'filament' ? 'g' : unit, now, now);
}

/** Unit only for numbers, choice values only for choices, omit an empty preset. */
function cleanField(field: FieldDef): FieldDef {
  const clean: FieldDef = { key: field.key, label: field.label, kind: field.kind };
  if ((field.kind === 'number' || field.kind === 'range') && field.unit) clean.unit = field.unit;
  if (field.kind === 'select' && field.options && field.options.length > 0) {
    clean.options = [...new Set(field.options)];
  }
  if (field.default !== undefined && field.default !== '') {
    // A range default is stored in the canonical form (an invalid one is reported by `categoryIssues`).
    const range =
      field.kind === 'range' && typeof field.default === 'string' ? canonicalRange(field.default) : null;
    clean.default = range ?? field.default;
  }
  return clean;
}

function assertValid(itemType: ItemType, fields: FieldDef[], summary: string[]): void {
  const issues = categoryIssues(itemType, fields, summary);
  const first = issues[0];
  if (first) {
    throw validationError(
      (m) => m.inventory.categoryIssue(first),
      issues.map((issue) => ({ path: issue.path, message: (m) => m.inventory.categoryIssue(issue) })),
    );
  }
}

/**
 * The OrcaSlicer preset as stored: `null` for none (an empty text too). Only filament categories have one; a
 * value on another kind is a validation error.
 */
function slicerPresetFor(itemType: ItemType, value: string | null | undefined): string | null {
  const preset = value?.trim() ? value.trim() : null;
  if (preset !== null && itemType !== 'filament') {
    const message: Msg = (m) => m.inventory.slicerPresetFilamentOnly;
    throw validationError(message, [{ path: 'slicer_preset', message }]);
  }
  return preset;
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Error && /UNIQUE/i.test(err.message);
}

async function assertNameFree(db: D1Database, name: string, ownId?: number): Promise<void> {
  const other = await db
    .prepare('SELECT id, name FROM categories WHERE name = ?')
    .bind(name)
    .first<{ id: number; name: string }>();
  if (other && other.id !== ownId) throw conflict((m) => m.inventory.categoryExists(other.name));
}

export async function createCategory(
  db: D1Database,
  input: CategoryCreate,
  lang: Language,
): Promise<Category> {
  await assertNameFree(db, input.name);
  const filament = input.item_type === 'filament';
  const fields = input.fields.map(cleanField);
  assertValid(input.item_type, fields, input.summary);
  const slicerPreset = slicerPresetFor(input.item_type, input.slicer_preset);

  const now = nowIso();
  try {
    const row = await db
      .prepare(
        `INSERT INTO categories (name, item_type, unit, estimate, fields, summary, slicer_preset, created_at,
                                 updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .bind(
        input.name,
        input.item_type,
        filament ? 'g' : (input.unit ?? DEFAULT_UNITS[lang]),
        input.item_type === 'part' && input.estimate ? 1 : 0,
        JSON.stringify(fields),
        JSON.stringify(input.summary),
        slicerPreset,
        now,
        now,
      )
      .first<{ id: number }>();
    if (!row) throw new Error('INSERT lieferte keine ID');
    return getCategory(db, row.id);
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict((m) => m.inventory.categoryExists(input.name));
    throw err;
  }
}

/** Changes a category. Renaming changes the category of all affected items in one go. */
export async function updateCategory(db: D1Database, id: number, patch: CategoryPatch): Promise<Category> {
  const existing = await getCategory(db, id);
  if (Object.keys(patch).length === 0) return existing;

  const name = patch.name ?? existing.name;
  const renamed = name !== existing.name;
  if (renamed) {
    if (isProtectedCategory(existing.name)) {
      throw conflict((m) => m.inventory.categoryBuiltinRename(existing.name));
    }
    await assertNameFree(db, name, id);
  }

  const fields = patch.fields ? patch.fields.map(cleanField) : existing.fields;
  // Ohne neue Chip-Liste: Keys entfernter Felder still herausnehmen.
  const keys = new Set(fields.map((f) => f.key));
  const summary = patch.summary ?? existing.summary.filter((k) => keys.has(k));
  assertValid(existing.item_type, fields, summary);
  const slicerPreset =
    patch.slicer_preset !== undefined
      ? slicerPresetFor(existing.item_type, patch.slicer_preset)
      : existing.slicer_preset;

  const filament = existing.item_type === 'filament';
  const now = nowIso();
  const statements = [
    db
      .prepare(
        `UPDATE categories SET name = ?, unit = ?, estimate = ?, fields = ?, summary = ?, slicer_preset = ?,
                               updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        name,
        filament ? 'g' : (patch.unit ?? existing.unit),
        existing.item_type === 'part' && (patch.estimate ?? existing.estimate) ? 1 : 0,
        JSON.stringify(fields),
        JSON.stringify(summary),
        slicerPreset,
        now,
        id,
      ),
  ];
  if (renamed) {
    statements.push(
      db
        .prepare('UPDATE items SET category = ?, updated_at = ? WHERE category = ? COLLATE NOCASE')
        .bind(name, now, existing.name),
    );
  }
  try {
    await db.batch(statements);
  } catch (err) {
    if (isUniqueViolation(err)) throw conflict((m) => m.inventory.categoryExists(name));
    throw err;
  }
  return getCategory(db, id);
}

/**
 * Deletes a category. Its items move to "Sonstiges" (filament to "Filament"); the values stay
 * in the attributes and show up there as free attributes.
 */
export async function deleteCategory(db: D1Database, id: number): Promise<void> {
  const existing = await getCategory(db, id);
  if (isProtectedCategory(existing.name)) {
    throw conflict((m) => m.inventory.categoryBuiltinDelete(existing.name));
  }
  const now = nowIso();
  await db.batch([
    ensureCategoryStatement(db, DEFAULT_CATEGORY, 'part', DEFAULT_UNIT),
    ensureCategoryStatement(db, FILAMENT_CATEGORY, 'filament', 'g'),
    ensureCategoryStatement(db, TOOL_CATEGORY, 'tool', DEFAULT_UNIT),
    db
      .prepare(
        `UPDATE items
         SET category = CASE item_type WHEN 'filament' THEN ? WHEN 'tool' THEN ? ELSE ? END, updated_at = ?
         WHERE category = ? COLLATE NOCASE`,
      )
      .bind(FILAMENT_CATEGORY, TOOL_CATEGORY, DEFAULT_CATEGORY, now, existing.name),
    db.prepare('DELETE FROM categories WHERE id = ?').bind(id),
  ]);
}
