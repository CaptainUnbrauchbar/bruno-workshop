// What the restore of the printer's records would add, read from the chosen export or backup before anything is
// sent: the part `bridge` (its events, machine jobs and filament bookings) and, per record, whether it would be
// linked to its request. The page Import & restore restores them with the same file right after its inventory.
// DOM-free. The worker decides in the end (POST /api/admin/bridge-records/import, services/bridge/records.ts); this
// is only a look at the file, by the same rule: a record keeps its request when this app has that very request –
// the same id with the same `created_at` as in the file's own list of requests.

export interface RecordCounts {
  events: number;
  jobs: number;
  bookings: number;
}

export type RecordKind = keyof RecordCounts;

/** A record of the file that names a request (events and bookings may name none; a machine job always does). */
interface NamedRecord {
  kind: RecordKind;
  requestId: number;
}

export interface RecordsPreview {
  /** Rows of the part `bridge`. */
  counts: RecordCounts;
  /** The records that name a request. */
  named: NamedRecord[];
  /** The file's requests: id → `created_at`. */
  requests: ReadonlyMap<number, string>;
}

export type RecordsRead =
  /** No part `bridge`: a file made before the records were saved, or the export of the former inventory app. */
  | { state: 'none' }
  /** A part `bridge` that is not the three lists: the worker would refuse it. */
  | { state: 'malformed' }
  | { state: 'found'; preview: RecordsPreview };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const requestOf = (row: unknown): number | null =>
  isObject(row) && typeof row.request_id === 'number' && Number.isInteger(row.request_id)
    ? row.request_id
    : null;

/** Reads the part `bridge` of a parsed file (an export or backup of this app). */
export function readRecords(file: unknown): RecordsRead {
  if (!isObject(file)) return { state: 'none' };
  const bridge = file.bridge;
  if (bridge === undefined || bridge === null) return { state: 'none' };
  if (!isObject(bridge)) return { state: 'malformed' };
  const { events, jobs, bookings } = bridge;
  if (!Array.isArray(events) || !Array.isArray(jobs) || !Array.isArray(bookings))
    return { state: 'malformed' };

  const named: NamedRecord[] = [];
  const name = (kind: RecordKind, rows: unknown[]) => {
    for (const row of rows) {
      const requestId = requestOf(row);
      if (requestId !== null) named.push({ kind, requestId });
    }
  };
  name('events', events);
  name('jobs', jobs);
  name('bookings', bookings);

  const requests = new Map<number, string>();
  if (Array.isArray(file.jobs)) {
    for (const job of file.jobs) {
      if (isObject(job) && typeof job.id === 'number' && typeof job.created_at === 'string') {
        requests.set(job.id, job.created_at);
      }
    }
  }
  return {
    state: 'found',
    preview: {
      counts: { events: events.length, jobs: jobs.length, bookings: bookings.length },
      named,
      requests,
    },
  };
}

const none = (): RecordCounts => ({ events: 0, jobs: 0, bookings: 0 });

/**
 * Of the records that name a request, how many would keep it (`linked`: this app has that very request) and how
 * many would not (`unlinked`: an event or booking comes back without it, a machine job is left out). `existing`:
 * the requests of this app.
 */
export function linkPreview(
  preview: Pick<RecordsPreview, 'named' | 'requests'>,
  existing: readonly { id: number; created_at: string }[],
): { linked: RecordCounts; unlinked: RecordCounts } {
  const here = new Map(existing.map((job) => [job.id, job.created_at]));
  const linked = none();
  const unlinked = none();
  for (const { kind, requestId } of preview.named) {
    const created = preview.requests.get(requestId);
    const same = created !== undefined && here.get(requestId) === created;
    (same ? linked : unlinked)[kind] += 1;
  }
  return { linked, unlinked };
}

export const totalOf = (counts: RecordCounts): number => counts.events + counts.jobs + counts.bookings;
