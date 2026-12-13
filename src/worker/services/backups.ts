// Backups: komplettes JSON-Backup (wie GET /api/export) als Datei in R2 unter `backups/`.
// Der Cron-Trigger (wrangler.jsonc) sichert wöchentlich; behalten werden die neuesten BACKUP_KEEP.
// Fotos sind nicht enthalten, sie liegen ohnehin in R2. Kein Hono-Import.

import type { Backup, Export } from '../../shared/schemas';
import { notFound } from '../lib/errors';
import { listCategories } from './categories';
import { nowIso } from './common';
import { listItems } from './items';
import { listLocations } from './locations';

export const BACKUP_PREFIX = 'backups/';
export const BACKUP_KEEP = 5;
const BACKUP_NAME_PATTERN = /^inventar-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.json$/;

/** Alle Orte, Kategorien und Teile in einem Objekt. */
export async function buildExport(db: D1Database, now = new Date()): Promise<Export> {
  const [locations, categories, items] = await Promise.all([
    listLocations(db),
    listCategories(db),
    listItems(db),
  ]);
  return { exported_at: nowIso(now), locations, categories, items };
}

/** Dateiname mit Zeitstempel ohne Doppelpunkte (Windows), z. B. `inventar-2026-12-13T03-00-00Z.json`. */
export function backupName(now: Date): string {
  return `inventar-${nowIso(now).replace(/:/g, '-')}.json`;
}

function toBackup(object: R2Object): Backup {
  return {
    name: object.key.slice(BACKUP_PREFIX.length),
    size: object.size,
    created_at: nowIso(object.uploaded),
  };
}

/** Alle Backups, neueste zuerst (der Name enthält den Zeitstempel). */
export async function listBackups(bucket: R2Bucket): Promise<Backup[]> {
  const objects: R2Object[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: BACKUP_PREFIX, cursor });
    objects.push(...page.objects);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return objects
    .filter((o) => BACKUP_NAME_PATTERN.test(o.key.slice(BACKUP_PREFIX.length)))
    .map(toBackup)
    .sort((a, b) => b.name.localeCompare(a.name));
}

/** Löscht alle bis auf die neuesten `keep` Backups und gibt die gelöschten Namen zurück. */
export async function pruneBackups(bucket: R2Bucket, keep = BACKUP_KEEP): Promise<string[]> {
  const old = (await listBackups(bucket)).slice(keep).map((b) => b.name);
  if (old.length > 0) await bucket.delete(old.map((name) => BACKUP_PREFIX + name));
  return old;
}

/** Sichert den aktuellen Stand und räumt danach alte Backups ab. */
export async function createBackup(
  db: D1Database,
  bucket: R2Bucket,
  now = new Date(),
): Promise<{ backup: Backup; deleted: string[] }> {
  const data = await buildExport(db, now);
  const object = await bucket.put(BACKUP_PREFIX + backupName(now), JSON.stringify(data), {
    httpMetadata: { contentType: 'application/json' },
  });
  const deleted = await pruneBackups(bucket);
  return { backup: toBackup(object), deleted };
}

/** Ein Backup zum Herunterladen. Ungültige oder unbekannte Namen → 404. */
export async function getBackup(bucket: R2Bucket, name: string): Promise<R2ObjectBody> {
  const object = BACKUP_NAME_PATTERN.test(name) ? await bucket.get(BACKUP_PREFIX + name) : null;
  if (!object) throw notFound(`Backup „${name}“ wurde nicht gefunden.`);
  return object;
}
