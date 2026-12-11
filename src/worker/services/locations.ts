// Lagerorte (Hierarchie Regal › Kiste › Fach): Logik und SQL. Kein Hono-Import.

import type { Location, LocationCreate, LocationDetail, LocationPatch } from '../../shared/schemas';
import { conflict, notFound, validationError } from '../lib/errors';
import { LOCATION_COLUMNS, LOCATION_TREE_CTE, mapLocation, nowIso, type LocationRow } from './common';
import { listItems } from './items';

export async function listLocations(db: D1Database): Promise<Location[]> {
  const { results } = await db
    .prepare(
      `WITH RECURSIVE ${LOCATION_TREE_CTE}
       SELECT ${LOCATION_COLUMNS}
       FROM locations l JOIN loc_tree t ON t.id = l.id
       ORDER BY t.sort_key`,
    )
    .all<LocationRow>();
  return results.map(mapLocation);
}

export async function findLocation(db: D1Database, id: number): Promise<Location | null> {
  const row = await db
    .prepare(
      `WITH RECURSIVE ${LOCATION_TREE_CTE}
       SELECT ${LOCATION_COLUMNS}
       FROM locations l JOIN loc_tree t ON t.id = l.id
       WHERE l.id = ?`,
    )
    .bind(id)
    .first<LocationRow>();
  return row ? mapLocation(row) : null;
}

export async function getLocation(db: D1Database, id: number): Promise<Location> {
  const location = await findLocation(db, id);
  if (!location) throw notFound(`Lagerort #${id} wurde nicht gefunden.`);
  return location;
}

/** Ort mit direkten Unterorten und Teilen; mit `recursive` auch Teile aus allen Unterorten. */
export async function getLocationDetail(
  db: D1Database,
  id: number,
  recursive = false,
): Promise<LocationDetail> {
  const location = await getLocation(db, id);
  const { results } = await db
    .prepare(
      `WITH RECURSIVE ${LOCATION_TREE_CTE}
       SELECT ${LOCATION_COLUMNS}
       FROM locations l JOIN loc_tree t ON t.id = l.id
       WHERE l.parent_id = ?
       ORDER BY t.sort_key`,
    )
    .bind(id)
    .all<LocationRow>();
  const items = await listItems(db, recursive ? { locationTreeId: id } : { locationId: id });
  return { ...location, children: results.map(mapLocation), items };
}

async function assertParentExists(db: D1Database, parentId: number | null | undefined): Promise<void> {
  if (parentId === null || parentId === undefined) return;
  const row = await db.prepare('SELECT 1 AS ok FROM locations WHERE id = ?').bind(parentId).first();
  if (!row) {
    throw validationError(`Übergeordneter Ort #${parentId} existiert nicht.`, [
      { path: 'parent_id', message: 'Unbekannter Lagerort' },
    ]);
  }
}

/** true, wenn `candidateId` der Ort `id` selbst oder einer seiner (Unter-)Unterorte ist. */
async function isSelfOrDescendant(db: D1Database, id: number, candidateId: number): Promise<boolean> {
  const row = await db
    .prepare(
      `WITH RECURSIVE sub(id) AS (
         SELECT ? UNION SELECT l.id FROM locations l JOIN sub ON l.parent_id = sub.id
       )
       SELECT 1 AS hit FROM sub WHERE id = ?`,
    )
    .bind(id, candidateId)
    .first();
  return row !== null;
}

export async function createLocation(db: D1Database, input: LocationCreate): Promise<Location> {
  await assertParentExists(db, input.parent_id);
  const row = await db
    .prepare('INSERT INTO locations (name, parent_id, notes, created_at) VALUES (?, ?, ?, ?) RETURNING id')
    .bind(input.name, input.parent_id ?? null, input.notes ?? null, nowIso())
    .first<{ id: number }>();
  if (!row) throw new Error('INSERT lieferte keine ID');
  return getLocation(db, row.id);
}

export async function updateLocation(db: D1Database, id: number, patch: LocationPatch): Promise<Location> {
  const existing = await getLocation(db, id);
  if (Object.keys(patch).length === 0) return existing;

  if (patch.parent_id !== undefined && patch.parent_id !== null && patch.parent_id !== existing.parent_id) {
    await assertParentExists(db, patch.parent_id);
    if (await isSelfOrDescendant(db, id, patch.parent_id)) {
      throw conflict('Ein Ort kann nicht in sich selbst oder in einen seiner Unterorte verschoben werden.');
    }
  }

  await db
    .prepare('UPDATE locations SET name = ?, parent_id = ?, notes = ? WHERE id = ?')
    .bind(
      patch.name ?? existing.name,
      patch.parent_id !== undefined ? patch.parent_id : existing.parent_id,
      patch.notes !== undefined ? patch.notes : existing.notes,
      id,
    )
    .run();
  return getLocation(db, id);
}

export async function deleteLocation(db: D1Database, id: number): Promise<void> {
  const location = await getLocation(db, id);
  if (location.child_count > 0 || location.item_count > 0) {
    const parts: string[] = [];
    if (location.child_count > 0) {
      parts.push(location.child_count === 1 ? '1 Unterort' : `${location.child_count} Unterorte`);
    }
    if (location.item_count > 0) {
      parts.push(location.item_count === 1 ? '1 Teil' : `${location.item_count} Teile`);
    }
    throw conflict(
      `„${location.name}“ enthält noch ${parts.join(' und ')}. Verschiebe oder lösche sie zuerst.`,
    );
  }
  try {
    await db.prepare('DELETE FROM locations WHERE id = ?').bind(id).run();
  } catch (err) {
    // Fallback, falls zwischen Prüfung und Löschen etwas hinzukam (ON DELETE RESTRICT greift).
    if (err instanceof Error && /FOREIGN KEY/i.test(err.message)) {
      throw conflict(`„${location.name}“ ist nicht leer und kann nicht gelöscht werden.`);
    }
    throw err;
  }
}
