// Pflege: Dateien abgeschlossener Aufträge nach der Aufbewahrungsfrist löschen (der Auftrag bleibt im Archiv),
// Speicherübersicht, Export und wöchentliche Backups in R2 unter `backups/`. Kein Hono-Import.

import { CLOSED_STATUSES, FILE_RETENTION_DAYS } from '../../shared/jobs';
import type { Backup, Export, PurgeResult, SessionUser, Storage } from '../../shared/schemas';
import { notFound, validationError } from '../lib/errors';
import { nowIso } from './common';
import { listAllEvents } from './events';
import { buildInventoryExport } from './inventory/export';
import { getJob, listJobs } from './jobs';
import { listUsers } from './users';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Höchstens so viele Dateien je Lauf (R2 löscht bis zu 1000 Keys je Aufruf). */
const PURGE_BATCH = 500;

const cutoff = (now: Date) => nowIso(new Date(now.getTime() - FILE_RETENTION_DAYS * DAY_MS));
const CLOSED_SQL = `(${CLOSED_STATUSES.map((s) => `'${s}'`).join(', ')})`;

interface PurgeRow {
  id: number;
  r2_key: string;
  size: number;
}

async function purgeRows(
  db: D1Database,
  bucket: R2Bucket,
  rows: PurgeRow[],
  now: Date,
): Promise<PurgeResult> {
  if (rows.length === 0) return { files: 0, bytes: 0 };
  // Erst R2, dann die Zeilen markieren: Schlägt R2 fehl, bleibt alles wie es war und der nächste Lauf versucht es neu.
  await bucket.delete(rows.map((r) => r.r2_key));
  const statement = db.prepare('UPDATE job_files SET deleted_at = ? WHERE id = ?');
  const stamp = nowIso(now);
  await db.batch(rows.map((r) => statement.bind(stamp, r.id)));
  return { files: rows.length, bytes: rows.reduce((n, r) => n + r.size, 0) };
}

/** Löscht die Dateien aller abgeschlossenen Aufträge, deren Abschluss länger als die Frist zurückliegt. */
export async function purgeExpiredFiles(
  db: D1Database,
  bucket: R2Bucket,
  now = new Date(),
): Promise<PurgeResult> {
  const total: PurgeResult = { files: 0, bytes: 0 };
  for (;;) {
    const { results } = await db
      .prepare(
        `SELECT f.id, f.r2_key, f.size FROM job_files f JOIN jobs j ON j.id = f.job_id
         WHERE f.deleted_at IS NULL AND j.status IN ${CLOSED_SQL} AND j.status_changed_at <= ?
         ORDER BY f.id LIMIT ?`,
      )
      .bind(cutoff(now), PURGE_BATCH)
      .all<PurgeRow>();
    const result = await purgeRows(db, bucket, results, now);
    total.files += result.files;
    total.bytes += result.bytes;
    if (results.length < PURGE_BATCH) return total;
  }
}

/** Admin: Dateien eines Auftrags sofort löschen. Nicht, solange er wartet oder gedruckt wird. */
export async function purgeJobFiles(
  db: D1Database,
  bucket: R2Bucket,
  actor: SessionUser,
  jobId: number,
  now = new Date(),
): Promise<PurgeResult> {
  const job = await getJob(db, actor.id, jobId);
  if (job.status === 'queued' || job.status === 'printing') {
    throw validationError((m) => m.errors.openJobFiles);
  }
  const { results } = await db
    .prepare('SELECT id, r2_key, size FROM job_files WHERE job_id = ? AND deleted_at IS NULL')
    .bind(jobId)
    .all<PurgeRow>();
  return purgeRows(db, bucket, results, now);
}

export async function storageSummary(db: D1Database, now = new Date()): Promise<Storage> {
  const row = await db
    .prepare(
      `SELECT count(*) AS files, coalesce(sum(f.size), 0) AS bytes,
              coalesce(sum(CASE WHEN j.status IN ${CLOSED_SQL} AND j.status_changed_at <= ? THEN 1 ELSE 0 END), 0)
                AS purgeable_files,
              coalesce(sum(CASE WHEN j.status IN ${CLOSED_SQL} AND j.status_changed_at <= ? THEN f.size ELSE 0 END), 0)
                AS purgeable_bytes
       FROM job_files f JOIN jobs j ON j.id = f.job_id WHERE f.deleted_at IS NULL`,
    )
    .bind(cutoff(now), cutoff(now))
    .first<Omit<Storage, 'retention_days'>>();
  return {
    files: row?.files ?? 0,
    bytes: row?.bytes ?? 0,
    purgeable_files: row?.purgeable_files ?? 0,
    purgeable_bytes: row?.purgeable_bytes ?? 0,
    retention_days: FILE_RETENTION_DAYS,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Export und Backups
// ---------------------------------------------------------------------------------------------------------

export const BACKUP_PREFIX = 'backups/';
export const BACKUP_KEEP = 5;
const BACKUP_NAME_PATTERN = /^druckwarteschlange-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.json$/;

/**
 * Nutzer (ohne PINs), Aufträge, Verlauf und das Inventar. `unread_count` ist im Export immer aus Sicht niemandes.
 * The part `inventory` is what `POST /api/admin/inventory/import` takes back.
 */
export async function buildExport(db: D1Database, now = new Date()): Promise<Export> {
  const [users, jobs, events, inventory] = await Promise.all([
    listUsers(db),
    listJobs(db, 0),
    listAllEvents(db),
    buildInventoryExport(db),
  ]);
  return { exported_at: nowIso(now), users, jobs, events, inventory };
}

/** Dateiname ohne Doppelpunkte (Windows), z. B. `druckwarteschlange-2026-12-13T03-30-00Z.json`. */
export function backupName(now: Date): string {
  return `druckwarteschlange-${nowIso(now).replace(/:/g, '-')}.json`;
}

function toBackup(object: R2Object): Backup {
  return {
    name: object.key.slice(BACKUP_PREFIX.length),
    size: object.size,
    created_at: nowIso(object.uploaded),
  };
}

/** Alle Backups, neueste zuerst. */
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

export async function pruneBackups(bucket: R2Bucket, keep = BACKUP_KEEP): Promise<string[]> {
  const old = (await listBackups(bucket)).slice(keep).map((b) => b.name);
  if (old.length > 0) await bucket.delete(old.map((name) => BACKUP_PREFIX + name));
  return old;
}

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

export async function getBackup(bucket: R2Bucket, name: string): Promise<R2ObjectBody> {
  const object = BACKUP_NAME_PATTERN.test(name) ? await bucket.get(BACKUP_PREFIX + name) : null;
  if (!object) throw notFound((m) => m.errors.backupNotFound(name));
  return object;
}

/** Täglicher Cron: Dateien aufräumen; sonntags zusätzlich ein Backup. */
export async function runScheduled(
  db: D1Database,
  bucket: R2Bucket,
  now: Date,
): Promise<{ purged: PurgeResult; backup: Backup | null }> {
  const purged = await purgeExpiredFiles(db, bucket, now);
  const backup = now.getUTCDay() === 0 ? (await createBackup(db, bucket, now)).backup : null;
  // Abgelaufene Login-Sperren und Sessions gleich mit aufräumen.
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(nowIso(now)),
    db
      .prepare('DELETE FROM login_attempts WHERE window_start <= ?')
      .bind(nowIso(new Date(now.getTime() - DAY_MS))),
  ]);
  return { purged, backup };
}
