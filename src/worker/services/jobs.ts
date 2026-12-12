// Druckaufträge: Logik und SQL. Kein Hono-Import – nutzbar für HTTP-Routen und später für MCP.

import {
  MAX_QUEUED_PER_USER,
  canDeleteJob,
  canEditJob,
  canViewJob,
  fileUrl,
  type FileKind,
  type JobStatus,
  type Printer,
} from '../../shared/jobs';
import {
  LinkSchema,
  type Job,
  type JobCreate,
  type JobFile,
  type JobPatch,
  type Link,
  type MoveDirection,
  type QueueSummary,
  type SessionUser,
} from '../../shared/schemas';
import { conflict, forbidden, notFound, validationError } from '../lib/errors';
import { nowIso, parseJson } from './common';
import { insertEventStatement, markReadStatement } from './events';

// `viewer`: wer fragt (für ungelesene Nachrichten). Erster gebundener Parameter jeder Abfrage mit JOB_SELECT.
// Platz in der Warteschlange: Rang unter den wartenden Aufträgen desselben Druckers.
const RANKED_CTE = `viewer(id) AS (SELECT ?), ranked AS (
  SELECT id, ROW_NUMBER() OVER (PARTITION BY printer ORDER BY queue_pos, id) AS position
  FROM jobs WHERE status = 'queued'
)`;

const FILES_JSON = `(SELECT json_group_array(json_object(
    'id', f.id, 'job_id', f.job_id, 'kind', f.kind, 'filename', f.filename,
    'content_type', f.content_type, 'size', f.size, 'created_at', f.created_at, 'volume_cm3', f.volume_cm3,
    'size_x_mm', f.size_x_mm, 'size_y_mm', f.size_y_mm, 'size_z_mm', f.size_z_mm, 'deleted_at', f.deleted_at))
  FROM job_files f WHERE f.job_id = j.id)`;

// Nachrichten = Einträge mit Text (Kommentare und Statuswechsel mit Begründung).
const COMMENT_COUNT = `(SELECT count(*) FROM job_events e WHERE e.job_id = j.id AND e.body IS NOT NULL)`;
const UNREAD_COUNT = `(SELECT count(*) FROM job_events e
  WHERE e.job_id = j.id AND e.body IS NOT NULL AND (e.user_id IS NULL OR e.user_id <> (SELECT id FROM viewer))
    AND e.id > coalesce((SELECT jr.last_event_id FROM job_reads jr
                         WHERE jr.job_id = j.id AND jr.user_id = (SELECT id FROM viewer)), 0))`;
const LAST_ACTIVITY = `max(j.updated_at,
  coalesce((SELECT max(e.created_at) FROM job_events e WHERE e.job_id = j.id), j.updated_at))`;

const JOB_SELECT = `WITH ${RANKED_CTE}
  SELECT j.id, j.user_id, u.name AS user_name, j.printer, j.status, j.title, j.description, j.links,
    j.quantity, j.material, j.color, j.color_hex, j.spool_id, j.filament_used_g, j.filament_cost_eur,
    j.filament_deducted, j.paper_size, j.color_mode, j.duplex, j.needed_by,
    r.position AS queue_position, j.via_api, ${FILES_JSON} AS files, ${COMMENT_COUNT} AS comment_count,
    ${UNREAD_COUNT} AS unread_count, ${LAST_ACTIVITY} AS last_activity_at,
    j.created_at, j.updated_at, j.status_changed_at, j.started_at, j.finished_at
  FROM jobs j JOIN users u ON u.id = j.user_id LEFT JOIN ranked r ON r.id = j.id`;

type JobRow = Omit<Job, 'links' | 'files' | 'duplex' | 'filament_deducted' | 'via_api'> & {
  links: string;
  files: string;
  duplex: number | null;
  filament_deducted: number;
  via_api: number;
};

function parseLinks(text: string): Link[] {
  const raw = parseJson(text);
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((value) => {
    const parsed = LinkSchema.safeParse(value);
    return parsed.success ? [parsed.data] : [];
  });
}

type FileJson = Omit<JobFile, 'url' | 'size_mm'> & {
  size_x_mm: number | null;
  size_y_mm: number | null;
  size_z_mm: number | null;
};

function toJobFile(f: FileJson): JobFile {
  const { size_x_mm: x, size_y_mm: y, size_z_mm: z, ...rest } = f;
  return {
    ...rest,
    volume_cm3: f.volume_cm3 ?? null,
    size_mm: x !== null && y !== null && z !== null ? [x, y, z] : null,
    deleted_at: f.deleted_at ?? null,
    url: fileUrl(f),
  };
}

function isFileJson(value: unknown): value is FileJson {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'number' && typeof v.filename === 'string' && typeof v.kind === 'string';
}

function parseFiles(text: string): JobFile[] {
  const raw = parseJson(text);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(isFileJson)
    .sort((a, b) => a.id - b.id)
    .map(toJobFile);
}

function mapJob(row: JobRow): Job {
  return {
    id: row.id,
    user_id: row.user_id,
    user_name: row.user_name,
    printer: row.printer,
    status: row.status,
    title: row.title,
    description: row.description,
    links: parseLinks(row.links),
    quantity: row.quantity,
    material: row.material,
    color: row.color,
    color_hex: row.color_hex,
    spool_id: row.spool_id,
    filament_used_g: row.filament_used_g,
    filament_cost_eur: row.filament_cost_eur,
    filament_deducted: row.filament_deducted === 1,
    paper_size: row.paper_size,
    color_mode: row.color_mode,
    duplex: row.duplex === null ? null : row.duplex === 1,
    needed_by: row.needed_by,
    queue_position: row.queue_position,
    via_api: row.via_api === 1,
    files: parseFiles(row.files),
    comment_count: row.comment_count,
    unread_count: row.unread_count,
    last_activity_at: row.last_activity_at,
    created_at: row.created_at,
    updated_at: row.updated_at,
    status_changed_at: row.status_changed_at,
    started_at: row.started_at,
    finished_at: row.finished_at,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Lesen
// ---------------------------------------------------------------------------------------------------------

export interface JobFilters {
  userId?: number;
  status?: JobStatus;
  printer?: Printer;
}

/** `viewerId`: für wen `unread_count` gezählt wird. */
export async function listJobs(db: D1Database, viewerId: number, filters: JobFilters = {}): Promise<Job[]> {
  const where: string[] = [];
  const params: (string | number)[] = [viewerId];
  if (filters.userId !== undefined) {
    where.push('j.user_id = ?');
    params.push(filters.userId);
  }
  if (filters.status) {
    where.push('j.status = ?');
    params.push(filters.status);
  }
  if (filters.printer) {
    where.push('j.printer = ?');
    params.push(filters.printer);
  }
  const sql = `${JOB_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY j.id DESC`;
  const { results } = await db
    .prepare(sql)
    .bind(...params)
    .all<JobRow>();
  return results.map(mapJob);
}

export async function findJob(db: D1Database, viewerId: number, id: number): Promise<Job | null> {
  const row = await db.prepare(`${JOB_SELECT} WHERE j.id = ?`).bind(viewerId, id).first<JobRow>();
  return row ? mapJob(row) : null;
}

export async function getJob(db: D1Database, viewerId: number, id: number): Promise<Job> {
  const job = await findJob(db, viewerId, id);
  if (!job) throw notFound(`Auftrag #${id} wurde nicht gefunden.`);
  return job;
}

/** Wie getJob, aber fremde Aufträge sind für Nicht-Admins „nicht gefunden“ (verrät nicht, dass es sie gibt). */
export async function getVisibleJob(db: D1Database, actor: SessionUser, id: number): Promise<Job> {
  const job = await findJob(db, actor.id, id);
  if (!job || !canViewJob(actor, job)) throw notFound(`Auftrag #${id} wurde nicht gefunden.`);
  return job;
}

export function assertCanEdit(actor: SessionUser, job: Job): void {
  if (!canEditJob(actor, job)) {
    throw forbidden(
      'Der Auftrag wartet nicht mehr und lässt sich deshalb nicht mehr ändern. Schreib dem Admin, wenn sich etwas ändern soll.',
    );
  }
}

export async function queueSummary(db: D1Database): Promise<QueueSummary> {
  const { results } = await db
    .prepare(
      `SELECT printer, status, count(*) AS n FROM jobs
       WHERE status IN ('queued', 'printing') GROUP BY printer, status`,
    )
    .all<{ printer: Printer; status: 'queued' | 'printing'; n: number }>();
  const summary: QueueSummary = { '3d': { waiting: 0, printing: 0 }, paper: { waiting: 0, printing: 0 } };
  for (const row of results) {
    summary[row.printer][row.status === 'queued' ? 'waiting' : 'printing'] = row.n;
  }
  return summary;
}

// ---------------------------------------------------------------------------------------------------------
// Anlegen und Bearbeiten
// ---------------------------------------------------------------------------------------------------------

interface JobContent {
  printer: Printer;
  title: string;
  description: string;
  links: Link[];
  quantity: number;
  material: string | null;
  color: string | null;
  color_hex: string | null;
  spool_id: number | null;
  paper_size: string | null;
  color_mode: 'bw' | 'color' | null;
  duplex: boolean | null;
  needed_by: string | null;
}

const emptyToNull = (value: string | null | undefined) =>
  value === undefined || value === '' ? null : value;

/** Leere Texte → null; Felder des anderen Druckers werden entfernt. */
function normalizeContent(content: JobContent): JobContent {
  const is3d = content.printer === '3d';
  return {
    ...content,
    links: content.links.map((l) => ({ url: l.url, label: emptyToNull(l.label) })),
    material: is3d ? emptyToNull(content.material) : null,
    color: is3d ? emptyToNull(content.color) : null,
    color_hex: is3d ? (content.color_hex?.toUpperCase() ?? null) : null,
    spool_id: is3d ? content.spool_id : null,
    paper_size: is3d ? null : emptyToNull(content.paper_size),
    color_mode: is3d ? null : content.color_mode,
    duplex: is3d ? null : content.duplex,
    needed_by: emptyToNull(content.needed_by),
  };
}

async function queueEdge(db: D1Database, printer: Printer, edge: 'min' | 'max'): Promise<number | null> {
  const row = await db
    .prepare(`SELECT ${edge}(queue_pos) AS pos FROM jobs WHERE printer = ? AND status = 'queued'`)
    .bind(printer)
    .first<{ pos: number | null }>();
  return row?.pos ?? null;
}

const endOfQueue = async (db: D1Database, printer: Printer) =>
  ((await queueEdge(db, printer, 'max')) ?? 0) + 1;
const startOfQueue = async (db: D1Database, printer: Printer) =>
  ((await queueEdge(db, printer, 'min')) ?? 1) - 1;

interface QueueSlot {
  pos: number;
  /** Schiebt die Aufträge hinter dem Platz um 1 nach hinten; im selben Batch wie das Einreihen ausführen. */
  shift: D1PreparedStatement | null;
}

/**
 * Platz für einen Auftrag, der (neu) in die Warteschlange kommt. Über die API eingereichte Aufträge sind
 * nachrangig und kommen ans Ende. Alle anderen reihen sich hinter den letzten wartenden App-Auftrag ein, also vor
 * die API-Aufträge, und ohne wartenden App-Auftrag an die Spitze. Manuell verschobene Aufträge bleiben, wo sie sind.
 */
async function queueSlot(db: D1Database, printer: Printer, viaApi: boolean): Promise<QueueSlot> {
  if (viaApi) return { pos: await endOfQueue(db, printer), shift: null };
  const last = await db
    .prepare(
      `SELECT id, queue_pos FROM jobs WHERE printer = ? AND status = 'queued' AND via_api = 0
       ORDER BY queue_pos DESC, id DESC LIMIT 1`,
    )
    .bind(printer)
    .first<{ id: number; queue_pos: number }>();
  if (!last) return { pos: await startOfQueue(db, printer), shift: null };
  return {
    pos: last.queue_pos + 1,
    shift: db
      .prepare(
        `UPDATE jobs SET queue_pos = queue_pos + 1
         WHERE printer = ? AND status = 'queued' AND (queue_pos, id) > (?, ?)`,
      )
      .bind(printer, last.queue_pos, last.id),
  };
}

/** `viaApi`: über ein API-Token eingereicht (nachrangig in der Warteschlange, siehe `queueSlot`). */
export async function createJob(
  db: D1Database,
  actor: SessionUser,
  input: JobCreate,
  viaApi = false,
): Promise<Job> {
  const queued = await db
    .prepare("SELECT count(*) AS n FROM jobs WHERE user_id = ? AND status = 'queued'")
    .bind(actor.id)
    .first<{ n: number }>();
  if ((queued?.n ?? 0) >= MAX_QUEUED_PER_USER) {
    throw validationError(
      `Du hast schon ${MAX_QUEUED_PER_USER} wartende Aufträge. Warte, bis einige gedruckt sind, oder ziehe welche zurück.`,
    );
  }

  const content = normalizeContent({
    printer: input.printer,
    title: input.title,
    description: input.description,
    links: input.links,
    quantity: input.quantity,
    material: input.material ?? null,
    color: input.color ?? null,
    color_hex: input.color_hex ?? null,
    spool_id: input.spool_id ?? null,
    paper_size: input.paper_size ?? null,
    color_mode: input.color_mode ?? null,
    duplex: input.duplex ?? null,
    needed_by: input.needed_by ?? null,
  });
  const now = nowIso();
  const slot = await queueSlot(db, content.printer, viaApi);
  const insert = db
    .prepare(
      `INSERT INTO jobs (user_id, printer, status, title, description, links, quantity, material, color,
                         color_hex, spool_id, paper_size, color_mode, duplex, needed_by, queue_pos, via_api,
                         created_at, updated_at, status_changed_at)
       VALUES (?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING id`,
    )
    .bind(
      actor.id,
      content.printer,
      content.title,
      content.description,
      JSON.stringify(content.links),
      content.quantity,
      content.material,
      content.color,
      content.color_hex,
      content.spool_id,
      content.paper_size,
      content.color_mode,
      content.duplex === null ? null : content.duplex ? 1 : 0,
      content.needed_by,
      slot.pos,
      viaApi ? 1 : 0,
      now,
      now,
      now,
    );
  const results = await db.batch<{ id: number }>(slot.shift ? [slot.shift, insert] : [insert]);
  const id = results[results.length - 1]?.results[0]?.id;
  if (id === undefined) throw new Error('INSERT lieferte keine ID');
  return getJob(db, actor.id, id);
}

/**
 * Inhalt ändern (Besitzer nur bei wartenden Aufträgen). Anderer Drucker → in dessen Warteschlange wie ein neuer
 * Auftrag (`queueSlot`).
 */
export async function updateJob(
  db: D1Database,
  actor: SessionUser,
  id: number,
  patch: JobPatch,
): Promise<Job> {
  const job = await getVisibleJob(db, actor, id);
  assertCanEdit(actor, job);
  if (Object.keys(patch).length === 0) return job;

  const content = normalizeContent({
    printer: patch.printer ?? job.printer,
    title: patch.title ?? job.title,
    description: patch.description ?? job.description,
    links: patch.links ?? job.links,
    quantity: patch.quantity ?? job.quantity,
    material: patch.material !== undefined ? patch.material : job.material,
    color: patch.color !== undefined ? patch.color : job.color,
    color_hex: patch.color_hex !== undefined ? patch.color_hex : job.color_hex,
    spool_id: patch.spool_id !== undefined ? patch.spool_id : job.spool_id,
    paper_size: patch.paper_size !== undefined ? patch.paper_size : job.paper_size,
    color_mode: patch.color_mode !== undefined ? patch.color_mode : job.color_mode,
    duplex: patch.duplex !== undefined ? patch.duplex : job.duplex,
    needed_by: patch.needed_by !== undefined ? patch.needed_by : job.needed_by,
  });
  const slot =
    content.printer !== job.printer && job.status === 'queued'
      ? await queueSlot(db, content.printer, job.via_api)
      : null;

  const update = db
    .prepare(
      `UPDATE jobs SET printer = ?, title = ?, description = ?, links = ?, quantity = ?, material = ?, color = ?,
                       color_hex = ?, spool_id = ?, paper_size = ?, color_mode = ?, duplex = ?, needed_by = ?,
                       queue_pos = coalesce(?, queue_pos), updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      content.printer,
      content.title,
      content.description,
      JSON.stringify(content.links),
      content.quantity,
      content.material,
      content.color,
      content.color_hex,
      content.spool_id,
      content.paper_size,
      content.color_mode,
      content.duplex === null ? null : content.duplex ? 1 : 0,
      content.needed_by,
      slot?.pos ?? null,
      nowIso(),
      id,
    );
  await db.batch(slot?.shift ? [slot.shift, update] : [update]);
  return getJob(db, actor.id, id);
}

/** Löscht einen Auftrag samt Dateizeilen. Liefert die R2-Keys, damit der Aufrufer die Dateien entfernt. */
export async function deleteJob(db: D1Database, actor: SessionUser, id: number): Promise<string[]> {
  const job = await getVisibleJob(db, actor, id);
  if (!canDeleteJob(actor, job)) {
    throw forbidden(
      job.status === 'printing'
        ? 'Der Auftrag wird gerade gedruckt und lässt sich nicht mehr zurückziehen.'
        : 'Der Auftrag ist schon bearbeitet und bleibt im Archiv. Nur wartende Aufträge lassen sich zurückziehen.',
    );
  }
  const { results } = await db
    .prepare('SELECT r2_key FROM job_files WHERE job_id = ?')
    .bind(id)
    .all<{ r2_key: string }>();
  await db.batch([
    db.prepare('DELETE FROM job_files WHERE job_id = ?').bind(id),
    db.prepare('DELETE FROM jobs WHERE id = ?').bind(id),
  ]);
  return results.map((r) => r.r2_key);
}

// ---------------------------------------------------------------------------------------------------------
// Admin: Status, Nachricht, Filamentverbrauch, Reihenfolge
// ---------------------------------------------------------------------------------------------------------

/** Erfasster Verbrauch (Kosten und Abzug hat der Aufrufer schon mit dem Inventar geklärt). */
export interface FilamentRecord {
  spoolId: number | null;
  grams: number;
  costEur: number | null;
  deducted: boolean;
}

export interface AdminUpdate {
  status?: JobStatus;
  comment?: string;
  filament?: FilamentRecord;
}

/** Wurde für diesen Auftrag schon Filament vom Inventar abgezogen? Dann nicht noch einmal. */
export function assertFilamentUsable(job: Job, usage: { deduct: boolean } | undefined): void {
  if (!usage) return;
  if (job.printer !== '3d') throw validationError('Filamentverbrauch gibt es nur bei 3D-Aufträgen.');
  if (usage.deduct && job.filament_deducted) {
    throw conflict(
      'Der Verbrauch wurde schon vom Inventar abgezogen. Korrigiere ihn bei Bedarf in der Inventar-App.',
    );
  }
}

/**
 * Status, Nachricht und Verbrauch setzen. Zeitstempel: `started_at` beim Wechsel auf `printing`, `finished_at` bei
 * `done`/`rejected` (bei `picked_up` nur, falls noch leer). Zurück auf `queued`: aus dem Druck an die Spitze der
 * Warteschlange, sonst wie ein neuer Auftrag (`queueSlot`). Ein Statuswechsel landet im Verlauf (mit der Nachricht als Begründung), eine
 * Nachricht ohne Statuswechsel als normale Nachricht.
 */
export async function adminUpdateJob(
  db: D1Database,
  actor: SessionUser,
  id: number,
  update: AdminUpdate,
): Promise<{ job: Job; statusChanged: boolean; eventId: number | null }> {
  const job = await getJob(db, actor.id, id);
  assertFilamentUsable(job, update.filament ? { deduct: update.filament.deducted } : undefined);
  const now = nowIso();
  let { started_at: startedAt, finished_at: finishedAt, status_changed_at: statusChangedAt } = job;
  let slot: QueueSlot | null = null;
  const status = update.status ?? job.status;
  const statusChanged = status !== job.status;

  if (statusChanged) {
    statusChangedAt = now;
    switch (status) {
      case 'queued':
        slot =
          job.status === 'printing'
            ? { pos: await startOfQueue(db, job.printer), shift: null }
            : await queueSlot(db, job.printer, job.via_api);
        startedAt = null;
        finishedAt = null;
        break;
      case 'printing':
        startedAt = now;
        finishedAt = null;
        break;
      case 'done':
      case 'rejected':
        finishedAt = now;
        break;
      case 'picked_up':
        finishedAt = finishedAt ?? now;
        break;
    }
  }

  const statements: D1PreparedStatement[] = [
    ...(slot?.shift ? [slot.shift] : []),
    db
      .prepare(
        `UPDATE jobs SET status = ?, queue_pos = coalesce(?, queue_pos), started_at = ?, finished_at = ?,
                         status_changed_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(status, slot?.pos ?? null, startedAt, finishedAt, statusChangedAt, now, id),
  ];
  if (update.filament) {
    const f = update.filament;
    statements.push(
      db
        .prepare(
          `UPDATE jobs SET spool_id = coalesce(?, spool_id), filament_used_g = ?, filament_cost_eur = ?,
                           filament_deducted = max(filament_deducted, ?)
           WHERE id = ?`,
        )
        .bind(f.spoolId, f.grams, f.costEur, f.deducted ? 1 : 0, id),
    );
  }
  const comment = update.comment?.trim() || null;
  const withEvent = statusChanged || comment !== null;
  if (withEvent) {
    statements.push(
      statusChanged
        ? insertEventStatement(
            db,
            { jobId: id, userId: actor.id, kind: 'status', status, body: comment },
            now,
          )
        : insertEventStatement(db, { jobId: id, userId: actor.id, kind: 'comment', body: comment }, now),
    );
  }
  const results = await db.batch<{ id: number }>(statements);
  const eventId = withEvent ? (results[results.length - 1]?.results[0]?.id ?? null) : null;
  if (eventId !== null) await markReadStatement(db, id, actor.id, eventId).run();
  return { job: await getJob(db, actor.id, id), statusChanged, eventId };
}

/** Verschiebt einen wartenden Auftrag innerhalb der Warteschlange seines Druckers. */
export async function moveJob(
  db: D1Database,
  actor: SessionUser,
  id: number,
  direction: MoveDirection,
): Promise<Job> {
  const job = await getJob(db, actor.id, id);
  if (job.status !== 'queued') throw validationError('Nur wartende Aufträge lassen sich verschieben.');

  const { results } = await db
    .prepare("SELECT id FROM jobs WHERE printer = ? AND status = 'queued' ORDER BY queue_pos, id")
    .bind(job.printer)
    .all<{ id: number }>();
  const order = results.map((r) => r.id);
  const index = order.indexOf(id);
  if (index === -1) return job;

  order.splice(index, 1);
  const target =
    direction === 'top'
      ? 0
      : direction === 'bottom'
        ? order.length
        : direction === 'up'
          ? Math.max(0, index - 1)
          : Math.min(order.length, index + 1);
  order.splice(target, 0, id);

  // Positionen neu durchnummerieren (die Warteschlange ist klein).
  const statement = db.prepare('UPDATE jobs SET queue_pos = ? WHERE id = ?');
  await db.batch(order.map((jobId, i) => statement.bind(i + 1, jobId)));
  return getJob(db, actor.id, id);
}

// ---------------------------------------------------------------------------------------------------------
// Dateien (Zeilen in job_files; die Objekte in R2 verwaltet die Route)
// ---------------------------------------------------------------------------------------------------------

export async function countFiles(db: D1Database, jobId: number): Promise<number> {
  const row = await db
    .prepare('SELECT count(*) AS n FROM job_files WHERE job_id = ? AND deleted_at IS NULL')
    .bind(jobId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

export interface NewFile {
  jobId: number;
  kind: FileKind;
  key: string;
  filename: string;
  contentType: string;
  size: number;
  volumeCm3?: number | null;
  sizeMm?: readonly [number, number, number] | null;
}

export async function insertFile(db: D1Database, file: NewFile): Promise<JobFile> {
  const now = nowIso();
  const results = await db.batch<FileJson>([
    db
      .prepare(
        `INSERT INTO job_files (job_id, kind, r2_key, filename, content_type, size, created_at, volume_cm3,
                                size_x_mm, size_y_mm, size_z_mm)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         RETURNING id, job_id, kind, filename, content_type, size, created_at, volume_cm3, size_x_mm, size_y_mm,
                   size_z_mm, deleted_at`,
      )
      .bind(
        file.jobId,
        file.kind,
        file.key,
        file.filename,
        file.contentType,
        file.size,
        now,
        file.volumeCm3 ?? null,
        file.sizeMm?.[0] ?? null,
        file.sizeMm?.[1] ?? null,
        file.sizeMm?.[2] ?? null,
      ),
    db.prepare('UPDATE jobs SET updated_at = ? WHERE id = ?').bind(now, file.jobId),
  ]);
  const row = results[0]?.results[0];
  if (!row) throw new Error('INSERT lieferte keine Datei');
  return toJobFile(row);
}

/** Entfernt eine Dateizeile und liefert den R2-Key. */
export async function deleteFile(db: D1Database, jobId: number, fileId: number): Promise<string> {
  const row = await db
    .prepare('DELETE FROM job_files WHERE id = ? AND job_id = ? RETURNING r2_key')
    .bind(fileId, jobId)
    .first<{ r2_key: string }>();
  if (!row) throw notFound(`Datei #${fileId} gehört nicht zu Auftrag #${jobId}.`);
  await db.prepare('UPDATE jobs SET updated_at = ? WHERE id = ?').bind(nowIso(), jobId).run();
  return row.r2_key;
}

export interface StoredFile {
  id: number;
  kind: FileKind;
  r2_key: string;
  filename: string;
  content_type: string;
  job_user_id: number;
  job_status: JobStatus;
  deleted_at: string | null;
}

/** Datei zum Ausliefern; fremde Dateien sind für Nicht-Admins „nicht gefunden“. */
export async function getVisibleFile(
  db: D1Database,
  actor: SessionUser,
  fileId: number,
): Promise<StoredFile> {
  const row = await db
    .prepare(
      `SELECT f.id, f.kind, f.r2_key, f.filename, f.content_type, f.deleted_at, j.user_id AS job_user_id,
              j.status AS job_status
       FROM job_files f JOIN jobs j ON j.id = f.job_id WHERE f.id = ?`,
    )
    .bind(fileId)
    .first<StoredFile>();
  if (!row || !canViewJob(actor, { user_id: row.job_user_id, status: row.job_status })) {
    throw notFound('Datei wurde nicht gefunden.');
  }
  if (row.deleted_at) {
    throw notFound(
      'Die Datei wurde gelöscht (Aufbewahrungsfrist abgelaufen oder von Hand). Der Auftrag bleibt im Archiv.',
    );
  }
  return row;
}
