// Slicing for users (docs/SLICING_CHANNEL.md in the umbrella repo): the rows of `request_slicings` (migration 0016)
// and what the channel's states and the event `slicing_ended` do to them. SQL only here; the routes
// (routes/slicing.ts) decide who may, the Durable Object (bridgeHub.ts) carries the messages. No Hono.

import { filamentCost, findMaterial } from '../../shared/filaments';
import type { Language } from '../../shared/i18n/core';
import {
  isOpenSlicing,
  OPEN_SLICING_STATUSES,
  USER_SLICING_LIMITS,
  type SlicingAppMessage,
  type SlicingEndedData,
  type SlicingFilamentChoice,
  type SlicingOutdatedReason,
  type SlicingRotation,
  type SlicingStateMessage,
  type UserSlicing,
  type UserSlicingStatus,
} from '../../shared/userSlicing';
import { nowIso } from './common';
import { findSpool } from './inventory/spools';

const OPEN = OPEN_SLICING_STATUSES.map((status) => `'${status}'`).join(', ');

/** What was asked for. */
export interface SlicingParams {
  profile_id: string;
  profile_name: string | null;
  filament: SlicingFilamentChoice;
  /** What the choice was when it was made, for showing it before the bridge says more. */
  material: string | null;
  color_hex: string | null;
  rotate: SlicingRotation | null;
  orient: boolean;
  replaces_job_id: number | null;
}

type Both = { en: string; de: string };
type StoredMessage = { code: string; message: Both; detail: string | null };

interface Row {
  id: string;
  request_id: number;
  file_id: number;
  user_id: number;
  status: UserSlicingStatus;
  status_since: string;
  created_at: string;
  ended_at: string | null;
  position: number | null;
  fetched_bytes: number | null;
  total_bytes: number | null;
  params_json: string;
  result_json: string | null;
  error_json: string | null;
  warnings_json: string;
  bridge_slicing_id: string | null;
  job_id: number | null;
  cost_eur: number | null;
  preview_key: string | null;
  superseded: number;
  outdated: SlicingOutdatedReason | null;
}

export type SlicingRow = Row;

/** The figures and what the bridge made of the request (`slicing_ended`). */
type StoredResult = Pick<SlicingEndedData, 'profile' | 'filament' | 'nozzle' | 'plate_type' | 'result'> & {
  filename: string | null;
};

const parse = <T>(text: string | null, fallback: T): T => {
  if (text === null) return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
};

export const previewKey = (id: string) => `slicings/${id}.blp.gz`;

export function paramsOf(row: Row): SlicingParams {
  return parse<SlicingParams>(row.params_json, {
    profile_id: '',
    profile_name: null,
    filament: { kind: 'material', material: '', color_hex: null },
    material: null,
    color_hex: null,
    rotate: null,
    orient: false,
    replaces_job_id: null,
  });
}

/** The message of the channel that starts this slicing at the bridge (also again after a reconnect). */
export function startMessage(row: Row): SlicingAppMessage {
  const params = paramsOf(row);
  return {
    type: 'slicing.start',
    slicing_id: row.id,
    request_id: row.request_id,
    file_id: row.file_id,
    profile_id: params.profile_id,
    filament: params.filament,
    rotate: params.rotate,
    orient: params.orient,
    replaces_job_id: params.replaces_job_id,
    user_id: row.user_id,
  };
}

export async function findSlicing(db: D1Database, id: string): Promise<Row | null> {
  return db.prepare('SELECT * FROM request_slicings WHERE id = ?').bind(id).first<Row>();
}

export async function requestSlicings(db: D1Database, requestId: number): Promise<Row[]> {
  const { results } = await db
    .prepare(
      'SELECT * FROM request_slicings WHERE request_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50',
    )
    .bind(requestId)
    .all<Row>();
  return results;
}

/** The person's slicing under way, if any. */
export async function openSlicingOf(db: D1Database, userId: number): Promise<Row | null> {
  return db
    .prepare(`SELECT * FROM request_slicings WHERE user_id = ? AND status IN (${OPEN}) LIMIT 1`)
    .bind(userId)
    .first<Row>();
}

/** How many slicings the person asked for in the last 24 hours. */
export async function slicingsToday(db: D1Database, userId: number, now: Date): Promise<number> {
  const since = nowIso(new Date(now.getTime() - 24 * 60 * 60_000));
  const row = await db
    .prepare('SELECT count(*) AS n FROM request_slicings WHERE user_id = ? AND created_at > ?')
    .bind(userId, since)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/** The ids of the slicings that have not ended, for `slicing.sync`. */
export async function openSlicingIds(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare(`SELECT id FROM request_slicings WHERE status IN (${OPEN}) ORDER BY created_at LIMIT ?`)
    .bind(USER_SLICING_LIMITS.sync_max)
    .all<{ id: string }>();
  return results.map((row) => row.id);
}

/** The latest done result of a request and file that a new slicing replaces (its job, on hold). */
export async function currentResult(db: D1Database, requestId: number, fileId: number): Promise<Row | null> {
  return db
    .prepare(
      `SELECT * FROM request_slicings WHERE request_id = ? AND file_id = ? AND status = 'done' AND superseded = 0
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(requestId, fileId)
    .first<Row>();
}

export async function insertSlicing(
  db: D1Database,
  input: { id: string; requestId: number; fileId: number; userId: number; params: SlicingParams },
  now: Date,
): Promise<Row> {
  const at = nowIso(now);
  await db
    .prepare(
      `INSERT INTO request_slicings (id, request_id, file_id, user_id, status, status_since, created_at, params_json)
       VALUES (?, ?, ?, ?, 'requested', ?, ?, ?)`,
    )
    .bind(input.id, input.requestId, input.fileId, input.userId, at, at, JSON.stringify(input.params))
    .run();
  return (await findSlicing(db, input.id))!;
}

/** Ends a slicing at the app (no answer of the bridge will come for it). */
export async function failSlicing(db: D1Database, id: string, code: string, message: Both, now: Date) {
  const at = nowIso(now);
  await db
    .prepare(
      `UPDATE request_slicings SET status = 'failed', status_since = ?, ended_at = ?, position = NULL, error_json = ?
       WHERE id = ? AND status IN (${OPEN})`,
    )
    .bind(at, at, JSON.stringify({ code, message, detail: null } satisfies StoredMessage), id)
    .run();
}

/**
 * A `slicing.state` of the bridge. Answers what the caller has to do: `resend` the start (the bridge does not know
 * a slicing that never began there – a restart lost its line), or `lost` (it ended without a word).
 */
export async function applyState(
  db: D1Database,
  message: SlicingStateMessage,
): Promise<{ action: 'resend'; row: Row } | { action: 'lost'; row: Row } | null> {
  const row = await findSlicing(db, message.slicing_id);
  if (!row || !isOpenSlicing(row.status)) return null;
  if (message.status === 'unknown') {
    return row.status === 'requested' || row.status === 'waiting'
      ? { action: 'resend', row }
      : { action: 'lost', row };
  }
  // The end comes with `slicing_ended`; until then the slicing is finishing.
  const status: UserSlicingStatus =
    message.status === 'done' || message.status === 'failed' || message.status === 'cancelled'
      ? 'importing'
      : message.status;
  await db
    .prepare(
      `UPDATE request_slicings SET status = ?, status_since = ?, position = ?, fetched_bytes = ?, total_bytes = ?
       WHERE id = ? AND status IN (${OPEN})`,
    )
    .bind(
      status,
      status === row.status ? row.status_since : (message.status_since ?? nowIso()),
      status === 'waiting' ? message.position : null,
      message.fetched_bytes,
      message.total_bytes,
      row.id,
    )
    .run();
  return null;
}

/** Grams × the spool's price per kg, else the material's typical price; `null` without grams. */
async function costOf(db: D1Database, data: SlicingEndedData): Promise<number | null> {
  const grams = data.result?.filament_grams;
  if (grams == null) return null;
  const spoolId = data.filament?.spool_id ?? null;
  const spool = spoolId !== null ? await findSpool(db, spoolId).catch(() => null) : null;
  const perKg = spool?.price_per_kg ?? findMaterial(data.filament?.material)?.typicalEurPerKg ?? null;
  return perKg === null ? null : filamentCost(grams, perKg);
}

/** A slicing that ended now: one through the app with its row, or an admin's from the slicing view. */
export type EndedSlicing =
  | { origin: 'app'; data: SlicingEndedData; row: Row }
  | { origin: 'admin'; data: SlicingEndedData; row: null };

export type EndedOutcome =
  { result: 'recorded'; row: Row; fresh: boolean } | { result: 'ignored'; reason: 'slicing_not_found' };

/**
 * `slicing_ended` of a slicing through the app: the figures, the error or the warnings, the job. A newer result of
 * the same request and file supersedes the one before. `fresh`: it ended now (an end told twice is no news).
 */
export async function applyEnded(db: D1Database, data: SlicingEndedData, now: Date): Promise<EndedOutcome> {
  if (!data.app_slicing_id) return { result: 'ignored', reason: 'slicing_not_found' };
  const row = await findSlicing(db, data.app_slicing_id);
  if (!row) return { result: 'ignored', reason: 'slicing_not_found' };
  if (!isOpenSlicing(row.status)) return { result: 'recorded', row, fresh: false };
  const at = nowIso(now);
  const stored: StoredResult = {
    filename: data.filename,
    profile: data.profile,
    filament: data.filament,
    nozzle: data.nozzle,
    plate_type: data.plate_type,
    result: data.result,
  };
  const statements = [
    db
      .prepare(
        `UPDATE request_slicings SET status = ?, status_since = ?, ended_at = ?, position = NULL, result_json = ?,
                error_json = ?, warnings_json = ?, bridge_slicing_id = ?, job_id = ?, cost_eur = ?, preview_key = ?
         WHERE id = ?`,
      )
      .bind(
        data.status,
        at,
        at,
        JSON.stringify(stored),
        data.error ? JSON.stringify(data.error) : null,
        JSON.stringify(data.warnings),
        data.slicing_id,
        data.job_id,
        data.status === 'done' ? await costOf(db, data) : null,
        data.status === 'done' && data.result?.preview ? previewKey(row.id) : null,
        row.id,
      ),
  ];
  if (data.status === 'done') {
    statements.push(
      db
        .prepare(
          `UPDATE request_slicings SET superseded = 1
           WHERE request_id = ? AND file_id = ? AND id <> ? AND status = 'done' AND superseded = 0`,
        )
        .bind(row.request_id, row.file_id, row.id),
    );
  }
  await db.batch(statements);
  return { result: 'recorded', row: (await findSlicing(db, row.id))!, fresh: true };
}

/** Cancels a slicing the bridge has not taken yet (`requested`); the bridge drops it if it still comes. */
export async function cancelRequested(db: D1Database, id: string, now: Date): Promise<void> {
  const at = nowIso(now);
  await db
    .prepare(
      `UPDATE request_slicings SET status = 'cancelled', status_since = ?, ended_at = ?, position = NULL
       WHERE id = ? AND status = 'requested'`,
    )
    .bind(at, at, id)
    .run();
}

/** Marks results as no longer wanted; answers those that were open or done (their bridge side is told). */
export async function discardSlicings(db: D1Database, rows: Row[], now: Date): Promise<void> {
  if (rows.length === 0) return;
  const at = nowIso(now);
  const statement = db.prepare(
    `UPDATE request_slicings SET status = 'discarded', status_since = ?, ended_at = coalesce(ended_at, ?),
            position = NULL WHERE id = ?`,
  );
  await db.batch(rows.map((row) => statement.bind(at, at, row.id)));
}

/** Marks the current results of a request (or of one file) as outdated. */
export async function markOutdated(
  db: D1Database,
  requestId: number,
  reason: SlicingOutdatedReason,
  fileId?: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE request_slicings SET outdated = ?
       WHERE request_id = ? AND (? IS NULL OR file_id = ?) AND status = 'done' AND superseded = 0 AND outdated IS NULL`,
    )
    .bind(reason, requestId, fileId ?? null, fileId ?? null)
    .run();
}

/** Open slicings older than `open_ms`: they end as `timeout` (the bridge's own limit is far below). */
export async function staleOpenSlicings(db: D1Database, now: Date): Promise<Row[]> {
  const before = nowIso(new Date(now.getTime() - USER_SLICING_LIMITS.open_ms));
  const { results } = await db
    .prepare(`SELECT * FROM request_slicings WHERE status IN (${OPEN}) AND created_at < ?`)
    .bind(before)
    .all<Row>();
  return results;
}

/** The slicing as the API shows it, with its texts in `lang`. */
export function toApi(row: Row, lang: Language): UserSlicing {
  const params = paramsOf(row);
  const stored = parse<StoredResult | null>(row.result_json, null);
  const error = parse<StoredMessage | null>(row.error_json, null);
  const warnings = parse<StoredMessage[]>(row.warnings_json, []);
  const text = (message: StoredMessage) => ({
    code: message.code,
    message: message.message[lang] ?? message.message.en,
    detail: message.detail,
  });
  return {
    id: row.id,
    request_id: row.request_id,
    file_id: row.file_id,
    filename: stored?.filename ?? null,
    user_id: row.user_id,
    status: row.status,
    status_since: row.status_since,
    created_at: row.created_at,
    ended_at: row.ended_at,
    position: row.position,
    fetched_bytes: row.fetched_bytes,
    total_bytes: row.total_bytes,
    profile:
      stored?.profile ??
      (params.profile_id ? { id: params.profile_id, name: params.profile_name ?? params.profile_id } : null),
    filament: {
      spool_id:
        stored?.filament?.spool_id ?? (params.filament.kind === 'spool' ? params.filament.spool_id : null),
      material: stored?.filament?.material ?? params.material,
      color_hex: stored?.filament?.color_hex ?? params.color_hex,
      preset: stored?.filament?.preset ?? null,
    },
    rotate: params.rotate,
    orient: params.orient,
    nozzle: stored?.nozzle ?? null,
    plate_type: stored?.plate_type ?? null,
    result: stored?.result ? { ...stored.result, preview: row.preview_key !== null } : null,
    cost_eur: row.cost_eur,
    error: error ? text(error) : null,
    warnings: warnings.map(text),
    job_id: row.job_id,
    current: row.status === 'done' && row.superseded === 0,
    outdated: row.outdated,
  };
}
