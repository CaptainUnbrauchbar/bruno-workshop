// Verlauf eines Auftrags: Nachrichten, Statuswechsel und Lesestand. Kein Hono-Import.

import type { JobStatus } from '../../shared/jobs';
import type { JobEvent, SessionUser } from '../../shared/schemas';
import { forbidden, notFound } from '../lib/errors';
import { nowIso } from './common';

const EVENT_SELECT = `SELECT e.id, e.job_id, e.user_id, u.name AS user_name, e.kind, e.status, e.body, e.created_at
  FROM job_events e LEFT JOIN users u ON u.id = e.user_id`;

export async function listEvents(db: D1Database, jobId: number): Promise<JobEvent[]> {
  const { results } = await db
    .prepare(`${EVENT_SELECT} WHERE e.job_id = ? ORDER BY e.id`)
    .bind(jobId)
    .all<JobEvent>();
  return results;
}

export async function getEvent(db: D1Database, id: number): Promise<JobEvent> {
  const event = await db.prepare(`${EVENT_SELECT} WHERE e.id = ?`).bind(id).first<JobEvent>();
  if (!event) throw notFound(`Eintrag #${id} wurde nicht gefunden.`);
  return event;
}

/** Statement für einen neuen Eintrag (für `db.batch`). Liefert per RETURNING die ID. */
export function insertEventStatement(
  db: D1Database,
  event: {
    jobId: number;
    userId: number | null;
    kind: 'comment' | 'status';
    status?: JobStatus;
    body?: string | null;
  },
  createdAt = nowIso(),
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO job_events (job_id, user_id, kind, status, body, created_at) VALUES (?, ?, ?, ?, ?, ?)
       RETURNING id`,
    )
    .bind(event.jobId, event.userId, event.kind, event.status ?? null, event.body ?? null, createdAt);
}

/** Lesestand setzen; geht nie zurück. */
export function markReadStatement(
  db: D1Database,
  jobId: number,
  userId: number,
  lastEventId: number,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO job_reads (job_id, user_id, last_event_id) VALUES (?, ?, ?)
       ON CONFLICT (job_id, user_id) DO UPDATE SET last_event_id = max(last_event_id, excluded.last_event_id)`,
    )
    .bind(jobId, userId, lastEventId);
}

/** Markiert den Verlauf bis `lastEventId` (höchstens bis zum neuesten Eintrag) als gelesen. */
export async function markRead(
  db: D1Database,
  jobId: number,
  userId: number,
  lastEventId: number,
): Promise<void> {
  const row = await db
    .prepare('SELECT max(id) AS id FROM job_events WHERE job_id = ?')
    .bind(jobId)
    .first<{ id: number | null }>();
  const latest = row?.id ?? 0;
  const upTo = Math.min(lastEventId, latest);
  if (upTo <= 0) return;
  await markReadStatement(db, jobId, userId, upTo).run();
}

export async function addComment(
  db: D1Database,
  actor: SessionUser,
  jobId: number,
  body: string,
): Promise<JobEvent> {
  const now = nowIso();
  const [inserted] = await db.batch<{ id: number }>([
    insertEventStatement(db, { jobId, userId: actor.id, kind: 'comment', body }, now),
    db.prepare('UPDATE jobs SET updated_at = ? WHERE id = ?').bind(now, jobId),
  ]);
  const id = inserted?.results[0]?.id;
  if (id === undefined) throw new Error('INSERT lieferte keine ID');
  // Wer antwortet, hat den Verlauf bis hierhin gelesen.
  await markReadStatement(db, jobId, actor.id, id).run();
  return getEvent(db, id);
}

/** Nachricht löschen: Verfasser oder Admin. Statuswechsel bleiben im Verlauf. */
export async function deleteComment(
  db: D1Database,
  actor: SessionUser,
  jobId: number,
  eventId: number,
): Promise<void> {
  const event = await db
    .prepare('SELECT id, user_id, kind FROM job_events WHERE id = ? AND job_id = ?')
    .bind(eventId, jobId)
    .first<{ id: number; user_id: number | null; kind: 'comment' | 'status' }>();
  if (!event || event.kind !== 'comment') throw notFound(`Nachricht #${eventId} wurde nicht gefunden.`);
  if (actor.role !== 'admin' && event.user_id !== actor.id) {
    throw forbidden('Nur eigene Nachrichten lassen sich löschen.');
  }
  await db.prepare('DELETE FROM job_events WHERE id = ?').bind(eventId).run();
}

/** Alle Einträge (für den Export). */
export async function listAllEvents(db: D1Database): Promise<JobEvent[]> {
  const { results } = await db.prepare(`${EVENT_SELECT} ORDER BY e.id`).all<JobEvent>();
  return results;
}
