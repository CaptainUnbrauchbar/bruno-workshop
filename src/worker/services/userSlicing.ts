// Slicing for users (docs/SLICING_CHANNEL.md in the umbrella repo): the rows of `request_slicings` (migration 0016)
// and what the channel's states and the event `slicing_ended` do to them. SQL only here; the routes
// (routes/slicing.ts) decide who may, the Durable Object (bridgeHub.ts) carries the messages. No Hono.

import { filamentCost, findMaterial } from '../../shared/filaments';
import type { Language } from '../../shared/i18n/core';
import { canSliceOwn, parsePermissions } from '../../shared/permissions';
import type { Role } from '../../shared/schemas';
import {
  isOpenSlicing,
  OPEN_SLICING_STATUSES,
  USER_SLICING_LIMITS,
  type SlicingAppMessage,
  type SlicingColours,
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
/** The bridge works on it: it left the line. */
const BEGUN_STATUSES = ['fetching', 'slicing', 'importing'] as const;
const BEGUN = BEGUN_STATUSES.map((status) => `'${status}'`).join(', ');
/** Ends the app decided by itself, without a word of the bridge: a result that comes after all is taken. */
const APP_ENDED_CODES: readonly string[] = ['timeout', 'bridge_lost'];

/** What was asked for. */
export interface SlicingParams {
  profile_id: string;
  profile_name: string | null;
  /** Everything in this one; with `filaments` the first of them. */
  filament: SlicingFilamentChoice;
  /** What the choice was when it was made, for showing it before the bridge says more. */
  material: string | null;
  color_hex: string | null;
  /** One per colour of a 3MF project, each with its look then; missing for everything in one. */
  filaments?: (SlicingColours[number] & { material: string | null; color_hex: string | null })[];
  rotate: SlicingRotation | null;
  orient: boolean;
  /** Not there in rows from before several could be asked for: 1. */
  copies?: number;
  /** Further STLs of the request on the same plate, with their names then; missing for none. */
  others?: { file_id: number; filename: string; copies: number }[];
  replaces_job_id: number | null;
  /** An admin asked for it; not there in rows from before it was kept. */
  by_admin?: boolean;
}

type Both = { en: string; de: string };
type StoredMessage = { code: string; message: Both; detail: string | null };

interface Row {
  id: string;
  request_id: number;
  file_id: number;
  /** The plate of a 3MF project; `null` for an STL. */
  plate: number | null;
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
  begun_at: string | null;
}

export type SlicingRow = Row;

/** The figures and what the bridge made of the request (`slicing_ended`). */
type StoredResult = Pick<SlicingEndedData, 'profile' | 'filament' | 'nozzle' | 'plate_type' | 'result'> &
  /** Missing in a result from before the 3MF projects. */
  Partial<Pick<SlicingEndedData, 'filaments' | 'filament_changes'>> & {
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

/** Whether a file is printed by this slicing: its model, or one of the others on the plate. */
export const printsFile = (row: Row, fileId: number): boolean =>
  row.file_id === fileId || (paramsOf(row).others ?? []).some((other) => other.file_id === fileId);

/** The message of the channel that starts this slicing at the bridge (also again after a reconnect). */
export function startMessage(row: Row): SlicingAppMessage {
  const params = paramsOf(row);
  return {
    type: 'slicing.start',
    slicing_id: row.id,
    request_id: row.request_id,
    file_id: row.file_id,
    profile_id: params.profile_id,
    plate: row.plate,
    ...(params.filaments
      ? { filaments: params.filaments.map(({ colour, filament }) => ({ colour, filament })) }
      : { filament: params.filament }),
    rotate: params.rotate,
    orient: params.orient,
    copies: params.copies ?? 1,
    ...(params.others ? { others: params.others.map(({ file_id, copies }) => ({ file_id, copies })) } : {}),
    replaces_job_id: params.replaces_job_id,
    user_id: row.user_id,
    by_admin: params.by_admin === true,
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

/** Whether the app closed it by itself (`timeout`, `bridge_lost`): the bridge may still bring its result. */
export function endedByApp(row: Row): boolean {
  const code = parse<StoredMessage | null>(row.error_json, null)?.code;
  return row.status === 'failed' && code !== undefined && APP_ENDED_CODES.includes(code);
}

/** Whether the result of this slicing is still to come or counts: what its preview is stored for. */
export function wantsPreview(row: Row): boolean {
  return isOpenSlicing(row.status) || endedByApp(row) || (row.status === 'done' && row.superseded === 0);
}

/** Whether one of the person's slicings is under way – also one given up that the bridge has not ended yet. */
export async function hasSlicingUnderWay(db: D1Database, userId: number, now: Date): Promise<boolean> {
  const since = nowIso(new Date(now.getTime() - USER_SLICING_LIMITS.open_ms));
  const row = await db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM request_slicings WHERE user_id = ?1 AND status IN (${OPEN}))
           OR EXISTS (SELECT 1 FROM slicing_cleanup WHERE user_id = ?1 AND running = 1 AND created_at > ?2) AS busy`,
    )
    .bind(userId, since)
    .first<{ busy: number }>();
  return row?.busy === 1;
}

/** How many slicings the person asked for in the last 24 hours, whatever became of their requests. */
export async function slicingsToday(db: D1Database, userId: number, now: Date): Promise<number> {
  const since = nowIso(new Date(now.getTime() - 24 * 60 * 60_000));
  const row = await db
    .prepare('SELECT count(*) AS n FROM slicing_starts WHERE user_id = ? AND created_at > ?')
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

/** The latest done result of a request, file and plate that a new slicing replaces (its job, on hold). */
export async function currentResult(
  db: D1Database,
  requestId: number,
  fileId: number,
  plate: number | null,
): Promise<Row | null> {
  return db
    .prepare(
      `SELECT * FROM request_slicings
       WHERE request_id = ? AND file_id = ? AND plate IS ? AND status = 'done' AND superseded = 0
       ORDER BY created_at DESC LIMIT 1`,
    )
    .bind(requestId, fileId, plate)
    .first<Row>();
}

export async function insertSlicing(
  db: D1Database,
  input: {
    id: string;
    requestId: number;
    fileId: number;
    plate: number | null;
    userId: number;
    params: SlicingParams;
  },
  now: Date,
): Promise<Row> {
  const at = nowIso(now);
  await db.batch([
    db
      .prepare(
        `INSERT INTO request_slicings
           (id, request_id, file_id, plate, user_id, status, status_since, created_at, params_json)
         VALUES (?, ?, ?, ?, ?, 'requested', ?, ?, ?)`,
      )
      .bind(
        input.id,
        input.requestId,
        input.fileId,
        input.plate,
        input.userId,
        at,
        at,
        JSON.stringify(input.params),
      ),
    db
      .prepare('INSERT INTO slicing_starts (slicing_id, user_id, created_at) VALUES (?, ?, ?)')
      .bind(input.id, input.userId, at),
    db
      .prepare('DELETE FROM slicing_starts WHERE created_at <= ?')
      .bind(nowIso(new Date(now.getTime() - 24 * 60 * 60_000))),
  ]);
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
      `UPDATE request_slicings SET status = ?, status_since = ?, position = ?, fetched_bytes = ?, total_bytes = ?,
              begun_at = coalesce(begun_at, ?)
       WHERE id = ? AND status IN (${OPEN})`,
    )
    .bind(
      status,
      status === row.status ? row.status_since : (message.status_since ?? nowIso()),
      status === 'waiting' ? message.position : null,
      message.fetched_bytes,
      message.total_bytes,
      status === 'waiting' ? null : nowIso(),
      row.id,
    )
    .run();
  return null;
}

/**
 * Grams × the spool's price per kg, else the material's typical price, over all filaments of the print; `null` when
 * the grams or the price of one are not known.
 */
async function costOf(db: D1Database, data: SlicingEndedData): Promise<number | null> {
  const several = data.filaments.length > 1;
  const used = several
    ? data.filaments
    : [
        {
          ...(data.filament ?? { spool_id: null, material: null }),
          grams: data.result?.filament_grams ?? null,
        },
      ];
  let sum = 0;
  for (const { spool_id, material, grams } of used) {
    if (grams === null) return null;
    const spool = spool_id !== null ? await findSpool(db, spool_id).catch(() => null) : null;
    const perKg = spool?.price_per_kg ?? findMaterial(material)?.typicalEurPerKg ?? null;
    if (perKg === null) return null;
    sum += filamentCost(grams, perKg);
  }
  return sum;
}

/** A slicing that ended now: one through the app with its row, or an admin's from the slicing view. */
export type EndedSlicing =
  | { origin: 'app'; data: SlicingEndedData; row: Row }
  | { origin: 'admin'; data: SlicingEndedData; row: null };

export type EndedOutcome = (
  { result: 'recorded'; row: Row; fresh: boolean } | { result: 'ignored'; reason: 'slicing_not_found' }
) & {
  /** Something is left in `slicing_cleanup`: the caller has the hub work it off. */
  cleanup: boolean;
};

/**
 * The jobs that went from the bridge's queue when a slicing brought its own (`replaced_job_ids` of `slicing_ended`,
 * the admins' slicings included): the results that became them are no longer current, whatever becomes of the
 * slicing itself, and their previews go. `true`: something is left in `slicing_cleanup`.
 */
export async function markReplaced(db: D1Database, data: SlicingEndedData, now: Date): Promise<boolean> {
  if (!data.replaced_job_ids?.length) return false;
  const gone = `request_id = ?1 AND file_id = ?2 AND status = 'done' AND superseded = 0
                AND job_id IN (SELECT value FROM json_each(?3))`;
  const bound = [data.request_id, data.file_id, JSON.stringify(data.replaced_job_ids)] as const;
  const [, marked] = await db.batch([
    // Only the preview goes: the bridge deleted the job itself.
    db
      .prepare(
        `INSERT INTO slicing_cleanup (slicing_id, user_id, tell_bridge, created_at)
         SELECT id, user_id, 0, ?4 FROM request_slicings WHERE ${gone}
         ON CONFLICT (slicing_id) DO UPDATE SET delete_preview = 1`,
      )
      .bind(...bound, nowIso(now)),
    db.prepare(`UPDATE request_slicings SET superseded = 1, preview_key = NULL WHERE ${gone}`).bind(...bound),
  ]);
  return (marked?.meta.changes ?? 0) > 0;
}

/**
 * `slicing_ended` of a slicing through the app: the figures, the error or the warnings, the job. A newer result of
 * the same request, file and plate supersedes the one before. `fresh`: it ended now (an end told twice is no news). A
 * result of one the app had closed by itself is taken (`endedByApp`); one nobody wants any more – cancelled,
 * discarded, its request deleted – is discarded at the bridge, so that no job without a slicing stays there.
 */
export async function applyEnded(db: D1Database, data: SlicingEndedData, now: Date): Promise<EndedOutcome> {
  const id = data.app_slicing_id;
  if (!id) return { result: 'ignored', reason: 'slicing_not_found', cleanup: false };
  // It runs no more, whatever became of its row.
  await db.prepare('UPDATE slicing_cleanup SET running = 0 WHERE slicing_id = ?').bind(id).run();
  const row = await findSlicing(db, id);
  const taken = row && (isOpenSlicing(row.status) || (data.status === 'done' && endedByApp(row)));
  if (!taken) {
    const unwanted =
      data.status === 'done' && (!row || row.status === 'cancelled' || row.status === 'discarded');
    if (unwanted) {
      await db
        .prepare(
          `INSERT INTO slicing_cleanup (slicing_id, user_id, created_at) VALUES (?, ?, ?)
           ON CONFLICT (slicing_id) DO UPDATE SET tell_bridge = 1, delete_preview = 1`,
        )
        .bind(id, row?.user_id ?? 0, nowIso(now))
        .run();
    }
    return row
      ? { result: 'recorded', row, fresh: false, cleanup: unwanted }
      : { result: 'ignored', reason: 'slicing_not_found', cleanup: unwanted };
  }
  const at = nowIso(now);
  const stored: StoredResult = {
    filename: data.filename,
    profile: data.profile,
    filament: data.filament,
    nozzle: data.nozzle,
    plate_type: data.plate_type,
    result: data.result,
    filaments: data.filaments,
    filament_changes: data.filament_changes,
  };
  // Asked for without a plate, the bridge says which one it was.
  const plate = row.plate ?? data.plate;
  const statements = [
    db
      .prepare(
        `UPDATE request_slicings SET status = ?, status_since = ?, ended_at = ?, position = NULL, result_json = ?,
                error_json = ?, warnings_json = ?, bridge_slicing_id = ?, job_id = ?, cost_eur = ?, preview_key = ?,
                plate = ?
         WHERE id = ? AND status = ?`,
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
        plate,
        row.id,
        row.status,
      ),
  ];
  if (data.status === 'done') {
    // The bridge keeps one job per request, file and plate, the one added last: this one, unless its end is a late
    // one and a later slicing has brought its job already (the greater id).
    const same = `request_id = ?1 AND file_id = ?2 AND plate IS ?5 AND status = 'done'`;
    const replaced = `${same} AND superseded = 0 AND id <> ${
      endedByApp(row)
        ? `coalesce((SELECT id FROM request_slicings WHERE ${same}
                     ORDER BY superseded, coalesce(job_id, 0) DESC LIMIT 1), ?3)`
        : '?3'
    }`;
    statements.push(
      // Only its preview goes: the bridge replaced its job itself.
      db
        .prepare(
          `INSERT INTO slicing_cleanup (slicing_id, user_id, tell_bridge, created_at)
           SELECT id, user_id, 0, ?4 FROM request_slicings WHERE ${replaced}
           ON CONFLICT (slicing_id) DO UPDATE SET delete_preview = 1`,
        )
        .bind(row.request_id, row.file_id, row.id, at, plate),
      db
        .prepare(`UPDATE request_slicings SET superseded = 1, preview_key = NULL WHERE ${replaced}`)
        .bind(row.request_id, row.file_id, row.id, at, plate),
    );
  }
  const [updated] = await db.batch(statements);
  // Cancelled, discarded or deleted between the look and the write: decided anew.
  if (updated?.meta.changes === 0) return applyEnded(db, data, now);
  return {
    result: 'recorded',
    row: (await findSlicing(db, row.id))!,
    fresh: true,
    cleanup: data.status === 'done',
  };
}

/**
 * Cancels a slicing the bridge has not begun as far as the app knows (`requested`, `waiting`). Should the bridge
 * bring a result all the same, it is discarded then (`applyEnded`).
 */
export async function cancelNotBegun(db: D1Database, id: string, now: Date): Promise<void> {
  const at = nowIso(now);
  await db
    .prepare(
      `UPDATE request_slicings SET status = 'cancelled', status_since = ?, ended_at = ?, position = NULL
       WHERE id = ? AND status IN ('requested', 'waiting')`,
    )
    .bind(at, at, id)
    .run();
}

/**
 * Gives slicings up: `discarded` (the result is not wanted) or `cancelled` (nobody may have it any more; only those
 * under way). What is left at the bridge and in R2 goes into `slicing_cleanup` in the same transaction.
 */
export async function giveUp(
  db: D1Database,
  rows: readonly Pick<Row, 'id'>[],
  status: 'discarded' | 'cancelled',
  now: Date,
): Promise<void> {
  if (rows.length === 0) return;
  const at = nowIso(now);
  const which = status === 'cancelled' ? `id = ? AND status IN (${OPEN})` : 'id = ?';
  const leave = db.prepare(
    `INSERT INTO slicing_cleanup (slicing_id, user_id, running, created_at)
     SELECT id, user_id, status IN (${BEGUN}), ? FROM request_slicings WHERE ${which}
     ON CONFLICT (slicing_id) DO UPDATE SET tell_bridge = 1, delete_preview = 1`,
  );
  const close = db.prepare(
    `UPDATE request_slicings SET status = '${status}', status_since = ?, ended_at = coalesce(ended_at, ?),
            position = NULL, preview_key = NULL WHERE ${which}`,
  );
  await db.batch(rows.flatMap((row) => [leave.bind(at, row.id), close.bind(at, at, row.id)]));
}

/** Whether the person may have a slicing started now: active, and an admin or with `slicing.own`. */
export async function maySliceNow(db: D1Database, userId: number): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT u.role, (SELECT group_concat(p.permission) FROM user_permissions p WHERE p.user_id = u.id) AS permissions
       FROM users u WHERE u.id = ? AND u.active = 1`,
    )
    .bind(userId)
    .first<{ role: Role; permissions: string | null }>();
  return row !== null && canSliceOwn({ role: row.role, permissions: parsePermissions(row.permissions) });
}

/** Cancels what a person has under way if they may not slice (any more). `true`: there was something. */
export async function cancelUnlessAllowed(db: D1Database, userId: number, now: Date): Promise<boolean> {
  const { results } = await db
    .prepare(`SELECT id FROM request_slicings WHERE user_id = ? AND status IN (${OPEN})`)
    .bind(userId)
    .all<{ id: string }>();
  if (results.length === 0 || (await maySliceNow(db, userId))) return false;
  await giveUp(db, results, 'cancelled', now);
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// What is left to do for slicings nobody wants any more (`slicing_cleanup`, worked off by the hub)

/** At most this many discards are under way to the bridge; each one it confirms lets the next go. */
const DISCARDS_MAX = 100;
/** At most this many previews are deleted in one go. */
const PREVIEWS_MAX = 100;
const DISCARDS =
  'SELECT slicing_id FROM slicing_cleanup WHERE tell_bridge = 1 ORDER BY created_at, slicing_id';

const dropDone = (db: D1Database) =>
  db.prepare('DELETE FROM slicing_cleanup WHERE tell_bridge = 0 AND delete_preview = 0');

/** The first discards the bridge has not confirmed, the oldest first. */
export async function pendingDiscards(db: D1Database): Promise<string[]> {
  const { results } = await db
    .prepare(`${DISCARDS} LIMIT ?`)
    .bind(DISCARDS_MAX)
    .all<{ slicing_id: string }>();
  return results.map((row) => row.slicing_id);
}

/**
 * `slicing.discarded`: the bridge has ended the slicing and deleted its job. Answers the next discard to send, if
 * more are left than are under way: the one that moved up into the first `DISCARDS_MAX` by this very confirmation
 * (one transaction, so that each of many confirmations at once lets another one go).
 */
export async function confirmDiscard(db: D1Database, id: string): Promise<string | null> {
  const [confirmed, next] = await db.batch<{ slicing_id: string }>([
    db
      .prepare(
        'UPDATE slicing_cleanup SET tell_bridge = 0, running = 0 WHERE slicing_id = ? AND tell_bridge = 1',
      )
      .bind(id),
    db.prepare(`${DISCARDS} LIMIT 1 OFFSET ?`).bind(DISCARDS_MAX - 1),
    dropDone(db),
  ]);
  return confirmed?.meta.changes ? (next?.results[0]?.slicing_id ?? null) : null;
}

/** Deletes every preview in R2 that nobody opens any more. One that fails is tried again the next time. */
export async function deleteGivenUpPreviews(db: D1Database, bucket: R2Bucket): Promise<void> {
  for (;;) {
    const { results } = await db
      .prepare('SELECT slicing_id FROM slicing_cleanup WHERE delete_preview = 1 LIMIT ?')
      .bind(PREVIEWS_MAX)
      .all<{ slicing_id: string }>();
    if (results.length === 0) return;
    const ids = results.map((row) => row.slicing_id);
    await bucket.delete(ids.map(previewKey));
    await db.batch([
      db
        .prepare(
          'UPDATE slicing_cleanup SET delete_preview = 0 WHERE slicing_id IN (SELECT value FROM json_each(?))',
        )
        .bind(JSON.stringify(ids)),
      dropDone(db),
    ]);
    if (ids.length < PREVIEWS_MAX) return;
  }
}

/** Marks the current results of a request (or of one file), and what is being sliced for it, as outdated. */
export async function markOutdated(
  db: D1Database,
  requestId: number,
  reason: SlicingOutdatedReason,
  fileId?: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE request_slicings SET outdated = ?
       WHERE request_id = ? AND (? IS NULL OR file_id = ?) AND outdated IS NULL
         AND (status IN (${OPEN}) OR (status = 'done' AND superseded = 0))`,
    )
    .bind(reason, requestId, fileId ?? null, fileId ?? null)
    .run();
}

/**
 * Slicings to end as `timeout`: begun by the bridge longer ago than `open_ms` (its own limit is far below), never
 * answered for as long, or still in its line after `waiting_ms`.
 */
export async function staleOpenSlicings(db: D1Database, now: Date): Promise<Row[]> {
  const before = (ms: number) => nowIso(new Date(now.getTime() - ms));
  const { results } = await db
    .prepare(
      `SELECT * FROM request_slicings
       WHERE (status = 'requested' AND created_at < ?1)
          OR (status IN (${BEGUN}) AND coalesce(begun_at, created_at) < ?1)
          OR (status = 'waiting' AND created_at < ?2)`,
    )
    .bind(before(USER_SLICING_LIMITS.open_ms), before(USER_SLICING_LIMITS.waiting_ms))
    .all<Row>();
  return results;
}

/** What the print takes, by filament: as the bridge said it, or until then as it was asked for. */
function filamentsOf(
  params: SlicingParams,
  stored: StoredResult | null,
  single: Pick<UserSlicing['filaments'][number], 'spool_id' | 'material' | 'color_hex'>,
): UserSlicing['filaments'] {
  if (stored?.filaments?.length) return stored.filaments;
  if (params.filaments) {
    return params.filaments.map(({ colour, filament, material, color_hex }) => ({
      colours: [colour],
      spool_id: filament.kind === 'spool' ? filament.spool_id : null,
      material,
      color_hex,
      grams: null,
      purged_grams: null,
    }));
  }
  return [{ ...single, colours: [], grams: stored?.result?.filament_grams ?? null, purged_grams: null }];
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
  const filament = {
    spool_id:
      stored?.filament?.spool_id ?? (params.filament.kind === 'spool' ? params.filament.spool_id : null),
    material: stored?.filament?.material ?? params.material,
    color_hex: stored?.filament?.color_hex ?? params.color_hex,
  };
  return {
    id: row.id,
    request_id: row.request_id,
    file_id: row.file_id,
    plate: row.plate,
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
    filament: { ...filament, preset: stored?.filament?.preset ?? null },
    filaments: filamentsOf(params, stored, filament),
    filament_changes: stored?.filament_changes ?? null,
    rotate: params.rotate,
    orient: params.orient,
    copies: params.copies ?? 1,
    others: params.others ?? [],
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
