// The printer's records in the import of the page Import & restore: an export or backup of this app also holds what
// the printer bridge reported (its events, prints (machine jobs) and filament bookings). The preview of the file
// names them and how many keep their job; right after the inventory the page restores them with the same file
// (POST /api/admin/bridge-records/import, which adds, never replaces, and deducts nothing) and shows the counts of
// the answer. lib/bridgeRecordsPreview.ts reads the file; the worker decides.

import { CircleAlert, CircleCheck, LoaderCircle } from 'lucide-react';
import type { BridgeRecordsImportResult } from '../../../shared/bridgeRecords';
import { ApiError, errorMessage } from '../../api/client';
import { useAllJobs } from '../../api/queries';
import { useT } from '../../i18n';
import { linkPreview, totalOf, type RecordCounts, type RecordsRead } from '../../lib/bridgeRecordsPreview';

/** "12 events, 3 prints, 5 bookings" in the active language; kinds with none are left out. */
export function useRecordCountsText() {
  const r = useT().transfer.records;
  return (counts: RecordCounts): string => {
    const parts = [
      counts.events > 0 ? r.eventCount(counts.events) : null,
      counts.jobs > 0 ? r.jobCount(counts.jobs) : null,
      counts.bookings > 0 ? r.bookingCount(counts.bookings) : null,
    ].filter((part): part is string => part !== null);
    return parts.length > 0 ? parts.join(', ') : r.none;
  };
}

/** Whether the import restores records after the inventory: a file with at least one of them. */
export const restoresRecords = (read: RecordsRead | null): boolean =>
  read?.state === 'found' && totalOf(read.preview.counts) > 0;

/** The rows of the preview for the printer's records (inside its `dl`), for a file of this app. */
export function RecordsPreviewRows({ read }: { read: RecordsRead }) {
  const r = useT().transfer.records;
  const countsText = useRecordCountsText();
  const preview = read.state === 'found' ? read.preview : null;
  // The jobs of this app, to tell which records keep their job (the worker uses the same rule).
  const { data: jobs, isPending: checking } = useAllJobs((preview?.named.length ?? 0) > 0);
  const links = preview && jobs ? linkPreview(preview, jobs.jobs) : null;

  return (
    <>
      <div className="flex gap-3">
        <dt className="muted w-32 shrink-0">{r.title}</dt>
        <dd className="min-w-0 flex-1 font-medium">{preview ? countsText(preview.counts) : r.none}</dd>
      </div>
      {preview && preview.named.length > 0 && (
        <div className="flex gap-3">
          <dt className="muted w-32 shrink-0">{r.withRequest}</dt>
          <dd className="min-w-0 flex-1">
            {links ? (
              <span className="font-medium">{countsText(links.linked)}</span>
            ) : checking ? (
              <span className="muted">{r.checking}</span>
            ) : null}
            {links && totalOf(links.unlinked) > 0 && (
              <span className="muted block">{r.withoutRequest(countsText(links.unlinked))}</span>
            )}
          </dd>
        </div>
      )}
    </>
  );
}

/** At most this many problems of a refused file are listed (as for the inventory). */
const MAX_SHOWN_ISSUES = 5;

/** Worth another try: no connection or a server error. A 4xx is the Worker refusing the file: the same again. */
export const isRetryable = (error: unknown): boolean =>
  !(error instanceof ApiError) || error.status === 0 || error.status >= 500;

export type RecordsOutcome =
  | { state: 'pending' }
  | { state: 'done'; result: BridgeRecordsImportResult }
  | { state: 'failed'; error: unknown };

/**
 * What the restore of the records did, below the inventory's result: its counts, or its error – with a retry when
 * the connection or the server failed, without one when the Worker refused the file.
 */
export function RecordsOutcomeCard({ outcome, onRetry }: { outcome: RecordsOutcome; onRetry: () => void }) {
  const t = useT();
  const r = t.transfer.records;
  const countsText = useRecordCountsText();

  if (outcome.state === 'pending') {
    return (
      <p role="status" className="card flex items-center gap-2 p-4 text-sm">
        <LoaderCircle className="size-5 animate-spin" aria-hidden />
        {r.restoring}
      </p>
    );
  }
  if (outcome.state === 'failed') {
    const { error } = outcome;
    const retryable = isRetryable(error);
    const details = error instanceof ApiError ? error.details.slice(0, MAX_SHOWN_ISSUES) : [];
    return (
      <div role="alert" className="card space-y-2 border-l-4 border-bad p-4 text-sm">
        <p className="flex items-center gap-2 text-base font-semibold">
          <CircleAlert className="size-5 text-bad" aria-hidden />
          {r.failed}
        </p>
        {details.length > 0 ? (
          <ul className="list-disc space-y-1 pl-5">
            {details.map((detail) => (
              <li key={`${detail.path}-${detail.message}`}>
                {detail.path && <code className="break-all">{detail.path}: </code>}
                {detail.message}
              </li>
            ))}
          </ul>
        ) : (
          <p className="break-words">{errorMessage(error)}</p>
        )}
        <p className="muted">{retryable ? r.failedHint : r.refused}</p>
        {retryable && (
          <button type="button" className="btn btn-secondary w-full" onClick={onRetry}>
            {r.retry}
          </button>
        )}
      </div>
    );
  }
  const { result } = outcome;
  return (
    <div role="status" className="card space-y-2 border-l-4 border-ok p-4 text-sm">
      <p className="flex items-center gap-2 text-base font-semibold">
        <CircleCheck className="size-5 text-ok" aria-hidden />
        {r.done}
      </p>
      <p>{totalOf(result.imported) > 0 ? r.imported(countsText(result.imported)) : r.nothingNew}</p>
      {totalOf(result.already_there) > 0 && (
        <p className="muted">{r.alreadyThere(countsText(result.already_there))}</p>
      )}
      {totalOf(result.without_request) > 0 && (
        <p className="muted">{r.without(countsText(result.without_request))}</p>
      )}
    </div>
  );
}
