// Kategorien: Logik und SQL. Kein Hono-Import.
// Teile verweisen über den Namen auf ihre Kategorie (items.category, ohne Beachtung der Groß-/Kleinschreibung).

import {
  DEFAULT_CATEGORY,
  DEFAULT_UNIT,
  DEFAULT_UNITS,
  FILAMENT_CATEGORY,
  categoryIssues,
  isProtectedCategory,
} from '../../../shared/inventory/categories';
import type { Language } from '../../../shared/i18n/core';
import {
  FieldDefSchema,
  type Category,
  type CategoryCreate,
  type CategoryPatch,
  type FieldDef,
  type ItemType,
} from '../../../shared/inventory/schemas';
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
  item_count: number;
  created_at: string;
  updated_at: string;
}

const CATEGORY_SELECT = `SELECT c.id, c.name, c.item_type, c.unit, c.estimate, c.fields, c.summary, c.created_at,
  c.updated_at, (SELECT count(*) FROM items i WHERE i.category = c.name COLLATE NOCASE) AS item_count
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
  // Defensiv: Ungültige Einträge (z. B. per SQL von Hand eingetragen) werden übersprungen statt zu scheitern.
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
    item_count: row.item_count,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function listCategories(db: D1Database): Promise<Category[]> {
  const { results } = await db
    .prepare(`${CATEGORY_SELECT} ORDER BY c.name COLLATE NOCASE`)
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

/** Nur die Angaben, die die Teile-Logik braucht (ohne Zählung). */
export async function lookupCategory(
  db: D1Database,
  name: string,
): Promise<Pick<Category, 'name' | 'item_type' | 'unit'> | null> {
  return db
    .prepare('SELECT name, item_type, unit FROM categories WHERE name = ?')
    .bind(name.trim())
    .first<Pick<Category, 'name' | 'item_type' | 'unit'>>();
}

/** Legt eine Kategorie ohne Felder an, falls es sie noch nicht gibt (für Teile mit neuer Kategorie). */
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

/** Einheit nur bei Zahlen, Auswahlwerte nur bei Auswahl, leere Vorbelegung weglassen. */
function cleanField(field: FieldDef): FieldDef {
  const clean: FieldDef = { key: field.key, label: field.label, kind: field.kind };
  if (field.kind === 'number' && field.unit) clean.unit = field.unit;
  if (field.kind === 'select' && field.options && field.options.length > 0) {
    clean.options = [...new Set(field.options)];
  }
  if (field.default !== undefined && field.default !== '') clean.default = field.default;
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

  const now = nowIso();
  try {
    const row = await db
      .prepare(
        `INSERT INTO categories (name, item_type, unit, estimate, fields, summary, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      )
      .bind(
        input.name,
        input.item_type,
        filament ? 'g' : (input.unit ?? DEFAULT_UNITS[lang]),
        !filament && input.estimate ? 1 : 0,
        JSON.stringify(fields),
        JSON.stringify(input.summary),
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

/** Ändert eine Kategorie. Umbenennen ändert in einem Zug die Kategorie aller betroffenen Teile. */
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

  const filament = existing.item_type === 'filament';
  const now = nowIso();
  const statements = [
    db
      .prepare(
        `UPDATE categories SET name = ?, unit = ?, estimate = ?, fields = ?, summary = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        name,
        filament ? 'g' : (patch.unit ?? existing.unit),
        !filament && (patch.estimate ?? existing.estimate) ? 1 : 0,
        JSON.stringify(fields),
        JSON.stringify(summary),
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
 * Löscht eine Kategorie. Ihre Teile kommen nach „Sonstiges“ (Filament nach „Filament“); die Werte bleiben
 * in den Attributen erhalten und erscheinen dort als freie Attribute.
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
    db
      .prepare(
        `UPDATE items SET category = CASE item_type WHEN 'filament' THEN ? ELSE ? END, updated_at = ?
         WHERE category = ? COLLATE NOCASE`,
      )
      .bind(FILAMENT_CATEGORY, DEFAULT_CATEGORY, now, existing.name),
    db.prepare('DELETE FROM categories WHERE id = ?').bind(id),
  ]);
}
