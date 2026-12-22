// The bridge's records in the export and the weekly backup, and their way back (POST
// /api/admin/bridge-records/import): the inbox of its events, its machine jobs and its filament bookings. The live
// progress is not part of it (shared/bridgeRecords.ts says why). No Hono import.
//
// Rules of the restore:
// - It adds, it never replaces: a row whose id this database has is left exactly as it is, and nothing is
//   deleted. Restoring the same file twice changes nothing the second time.
// - It deducts nothing. A booking comes back as the record it is; what it took off its spool is in the inventory
//   of the same backup, which is restored on its own (services/inventory/import.ts) – inventory first.
// - A record is linked to a request only when this database has that very request: the same id with the same
//   `created_at` as in the file. Requests are not restored by any import, so in a database that was set up anew
//   the ids of the file belong to other requests. An event or a booking then comes back without its request, a
//   machine job is left out (it exists only with its request).
// - All of it is one transaction (a D1 batch).

import type {
  BookingRecord,
  BridgeEventRecord,
  BridgeRecordCounts,
  BridgeRecords,
  BridgeRecordsImport,
  BridgeRecordsImportResult,
  MachineJobRecord,
} from '../../../shared/bridgeRecords';

interface StoredEventRow extends Omit<BridgeEventRecord, 'payload'> {
  payload: string;
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

/** Every event, machine job and booking, as the tables hold them; events and bookings in the order they came. */
export async function exportBridgeRecords(db: D1Database): Promise<BridgeRecords> {
  const [events, jobs, bookings] = await db.batch<Record<string, unknown>>([
    db.prepare(
      `SELECT id, type, request_id, job_id, occurred_at, received_at, result, reason, status_before, status_after,
              payload
       FROM bridge_events ORDER BY rowid`,
    ),
    db.prepare(
      `SELECT request_id, job_id, filename, plate, state, failure_reason, outcome, outcome_at, started_at, ended_at,
              print_seconds, energy_wh, energy_cost_eur, energy_eur_per_kwh, updated_at
       FROM bridge_jobs ORDER BY request_id, job_id`,
    ),
    db.prepare(
      `SELECT id, job_id, request_id, spool_id, grams, status, cause, share, spool_name, material, color_hex,
              price_per_kg, cost_eur, spool_remaining_before, spool_remaining_after, filament_index, ams_id,
              tray_id, assigned_by, assigned_at, original_spool_id, deducted, occurred_at, received_at,
              from_percent, to_percent, from_layer, to_layer, runout_at, runout_percent, runout_layer,
              runout_waited_seconds, runout_next_ams_id, runout_next_tray_id, runout_empty,
              runout_weight_changed, corrected_g, answered_by, answered_at
       FROM bridge_bookings ORDER BY rowid`,
    ),
  ]);
  return {
    events: ((events?.results ?? []) as unknown as StoredEventRow[]).map((row) => ({
      ...row,
      payload: parsed(row.payload),
    })),
    jobs: (jobs?.results ?? []) as unknown as MachineJobRecord[],
    bookings: (bookings?.results ?? []) as unknown as BookingRecord[],
  };
}

// ---------------------------------------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------------------------------------

/** Rows travel as JSON text in one bound parameter per statement; D1 allows 2 MB per value. */
const CHUNK_CHARS = 250_000;

const column = (name: string) => `json_extract(value, '$.${name}')`;
/**
 * The value a column takes from the file. A user is not restored by any import: `assigned_by` and `answered_by`
 * (foreign keys to `users`) keep their value only when this database has that user, otherwise it is NULL – as when the account is
 * deleted (`ON DELETE SET NULL`) – instead of failing the whole restore.
 */
const valueOf = (name: string) =>
  name === 'assigned_by' || name === 'answered_by'
    ? `(SELECT id FROM users WHERE id = ${column(name)})`
    : column(name);
/** `returning`: the column the statement answers with for each row it wrote (a row it skipped answers nothing). */
const insertSql = (table: string, columns: readonly string[], guard = '', returning = '') =>
  `INSERT OR IGNORE INTO ${table} (${columns.join(', ')})
   SELECT ${columns.map(valueOf).join(', ')} FROM json_each(?) ${guard} ORDER BY key
   ${returning ? `RETURNING ${returning}` : ''}`;

const EVENT_COLUMNS = [
  'id',
  'type',
  'request_id',
  'job_id',
  'occurred_at',
  'received_at',
  'result',
  'reason',
  'status_before',
  'status_after',
  'payload',
] as const;
const JOB_COLUMNS = [
  'request_id',
  'job_id',
  'filename',
  'plate',
  'state',
  'failure_reason',
  'outcome',
  'outcome_at',
  'started_at',
  'ended_at',
  'print_seconds',
  'energy_wh',
  'energy_cost_eur',
  'energy_eur_per_kwh',
  'updated_at',
] as const;
const BOOKING_COLUMNS = [
  'id',
  'job_id',
  'request_id',
  'spool_id',
  'grams',
  'status',
  'cause',
  'share',
  'spool_name',
  'material',
  'color_hex',
  'price_per_kg',
  'cost_eur',
  'spool_remaining_before',
  'spool_remaining_after',
  'filament_index',
  'ams_id',
  'tray_id',
  'assigned_by',
  'assigned_at',
  'original_spool_id',
  'deducted',
  'occurred_at',
  'received_at',
  'from_percent',
  'to_percent',
  'from_layer',
  'to_layer',
  'runout_at',
  'runout_percent',
  'runout_layer',
  'runout_waited_seconds',
  'runout_next_ams_id',
  'runout_next_tray_id',
  'runout_empty',
  'runout_weight_changed',
  'corrected_g',
  'answered_by',
  'answered_at',
] as const;

// Events and bookings answer with the ids they wrote: those that came without their request count as such.
const INSERT_EVENTS = insertSql('bridge_events', EVENT_COLUMNS, '', 'id');
// A machine job hangs on its request: one that went since the check is skipped instead of failing the restore.
const INSERT_JOBS = insertSql(
  'bridge_jobs',
  JOB_COLUMNS,
  `WHERE EXISTS (SELECT 1 FROM jobs WHERE jobs.id = ${column('request_id')})`,
);
const INSERT_BOOKINGS = insertSql('bridge_bookings', BOOKING_COLUMNS, '', 'id');

/** One statement per chunk of rows that stays below the size D1 takes in one value. */
function chunked(db: D1Database, sql: string, rows: readonly unknown[]): D1PreparedStatement[] {
  const statements: D1PreparedStatement[] = [];
  let chunk: string[] = [];
  let size = 0;
  const flush = () => {
    if (chunk.length > 0) statements.push(db.prepare(sql).bind(`[${chunk.join(',')}]`));
    chunk = [];
    size = 0;
  };
  for (const row of rows) {
    const text = JSON.stringify(row);
    if (size + text.length > CHUNK_CHARS) flush();
    chunk.push(text);
    size += text.length + 1;
  }
  flush();
  return statements;
}

const NONE: BridgeRecordCounts = { events: 0, jobs: 0, bookings: 0 };

/** The requests of the file that this database has as the very same request (id and `created_at`). */
async function sameRequests(
  db: D1Database,
  file: BridgeRecordsImport,
  ids: Set<number>,
): Promise<Set<number>> {
  const inFile = new Map((file.jobs ?? []).map((job) => [job.id, job.created_at]));
  const asked = [...ids].filter((id) => inFile.has(id));
  if (asked.length === 0) return new Set();
  const { results } = await db
    .prepare('SELECT id, created_at FROM jobs WHERE id IN (SELECT value FROM json_each(?))')
    .bind(JSON.stringify(asked))
    .all<{ id: number; created_at: string }>();
  return new Set(results.filter((row) => inFile.get(row.id) === row.created_at).map((row) => row.id));
}

export async function restoreBridgeRecords(
  db: D1Database,
  file: BridgeRecordsImport,
): Promise<BridgeRecordsImportResult> {
  const records = file.bridge;
  if (!records) return { found: false, imported: NONE, already_there: NONE, without_request: NONE };

  const asked = new Set<number>();
  for (const row of [...records.events, ...records.bookings]) {
    if (row.request_id !== null) asked.add(row.request_id);
  }
  for (const row of records.jobs) asked.add(row.request_id);
  const same = await sameRequests(db, file, asked);

  // The ids of the events and bookings that lose their link; only those that are written count as such (one that
  // is already there stays as it is, with or without its request).
  const unlinked = { events: new Set<string>(), bookings: new Set<string>() };
  /** The row as it goes in: with its request when this database has it, otherwise without. */
  const linked = <T extends { id: string; request_id: number | null }>(
    row: T,
    kind: 'events' | 'bookings',
  ): T => {
    if (row.request_id === null || same.has(row.request_id)) return row;
    unlinked[kind].add(row.id);
    return { ...row, request_id: null };
  };
  const events = records.events.map((row) => ({
    ...linked(row, 'events'),
    payload: JSON.stringify(row.payload ?? null),
  }));
  const bookings = records.bookings.map((row) => linked(row, 'bookings'));
  const jobs = records.jobs.filter((row) => same.has(row.request_id));
  const without: BridgeRecordCounts = { events: 0, jobs: records.jobs.length - jobs.length, bookings: 0 };

  const parts = [
    { kind: 'events', statements: chunked(db, INSERT_EVENTS, events), sent: events.length },
    { kind: 'jobs', statements: chunked(db, INSERT_JOBS, jobs), sent: jobs.length },
    { kind: 'bookings', statements: chunked(db, INSERT_BOOKINGS, bookings), sent: bookings.length },
  ] as const;
  const statements = parts.flatMap((part) => part.statements);
  const outcome = statements.length > 0 ? await db.batch(statements) : [];

  const imported: BridgeRecordCounts = { events: 0, jobs: 0, bookings: 0 };
  let at = 0;
  for (const part of parts) {
    for (const _statement of part.statements) {
      const result = outcome[at];
      imported[part.kind] += result?.meta.changes ?? 0;
      if (part.kind !== 'jobs') {
        for (const row of (result?.results ?? []) as { id: string }[]) {
          if (unlinked[part.kind].has(row.id)) without[part.kind] += 1;
        }
      }
      at += 1;
    }
  }
  return {
    found: true,
    imported,
    already_there: {
      events: events.length - imported.events,
      jobs: jobs.length - imported.jobs,
      bookings: bookings.length - imported.bookings,
    },
    without_request: without,
  };
}
