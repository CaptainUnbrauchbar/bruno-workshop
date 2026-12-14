// Data transfer (More › Inventory, admins only): where the request form reads spools from – the former
// inventory-app or this app's own tables –, the row counts, the import of an export file (the way the rows come
// over, afterwards "restore from backup") and the switch in both directions. Plan: docs/MIGRATION.md in the
// main repo, decisions 5 and 9. A lazy chunk.

import {
  ArrowLeftRight,
  CircleAlert,
  CircleCheck,
  Database,
  FileJson,
  LoaderCircle,
  Upload,
} from 'lucide-react';
import { useRef, useState, type ChangeEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import type {
  InventoryCounts,
  InventoryImportResult,
  InventoryStatus,
} from '../../../shared/inventory/schemas';
import { ApiError, errorMessage } from '../../api/client';
import { useImportInventory, useInventoryStatus, useSetInventoryMigrated } from '../../api/inventory/queries';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { PageHeader } from '../../components/PageHeader';
import { ErrorState } from '../../components/QueryState';
import { useT } from '../../i18n';
import { appName } from '../../lib/appConfig';
import { formatDateTime, formatNumber } from '../../lib/format';
import { readImportFile, replacesData, type ImportPreview } from '../../lib/inventory/importPreview';
import { INVENTORY_PATHS } from '../../lib/inventory/routes';
import { useOnline } from '../../lib/online';
import { toast } from '../../lib/toast';

/** At most this many problems of a refused file are listed. */
const MAX_SHOWN_ISSUES = 5;

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="section-title">{title}</h2>
      {children}
    </section>
  );
}

function SourceCard({ status }: { status: InventoryStatus }) {
  const t = useT();
  const online = useOnline();
  const change = useSetInventoryMigrated();
  const [confirm, setConfirm] = useState<'local' | 'remote' | null>(null);
  const local = status.source === 'local';

  return (
    <div className="card space-y-3 p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent-100 text-accent-900 dark:bg-accent-400/15 dark:text-accent-200">
          <Database className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-lg leading-tight font-semibold">
            {local ? t.transfer.sourceLocal : t.transfer.sourceRemote}
          </p>
          <p className="muted mt-1 text-sm">
            {local ? t.transfer.sourceLocalText : t.transfer.sourceRemoteText}
          </p>
          {status.migrated_at && (
            <p className="muted mt-1 text-sm">{t.transfer.switchedAt(formatDateTime(status.migrated_at))}</p>
          )}
        </div>
      </div>
      {status.remote_configured ? (
        <button
          type="button"
          className="btn btn-secondary w-full"
          disabled={!online || change.isPending}
          title={online ? undefined : t.common.offlineHint}
          onClick={() => setConfirm(local ? 'remote' : 'local')}
        >
          <ArrowLeftRight className="size-5" aria-hidden />
          {local ? t.transfer.useRemote : t.transfer.useLocal}
        </button>
      ) : (
        <p className="muted text-sm">{t.transfer.remoteMissing}</p>
      )}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'remote' ? t.transfer.useRemoteTitle : t.transfer.useLocalTitle}
        message={confirm === 'remote' ? t.transfer.useRemoteText : t.transfer.useLocalText}
        confirmLabel={t.transfer.switch}
        tone={confirm === 'remote' ? 'danger' : 'primary'}
        pending={change.isPending}
        onClose={() => setConfirm(null)}
        onConfirm={() => {
          const toLocal = confirm === 'local';
          change.mutate(toLocal, {
            onSuccess: () => toast.success(toLocal ? t.transfer.switchedLocal : t.transfer.switchedRemote),
            onSettled: () => setConfirm(null),
          });
        }}
      />
    </div>
  );
}

function CountsCard({ counts }: { counts: InventoryCounts }) {
  const t = useT();
  const cells: [string, number][] = [
    [t.transfer.locations, counts.locations],
    [t.transfer.categories, counts.categories],
    [t.transfer.items, counts.items],
  ];
  return (
    <dl className="card grid grid-cols-3 gap-px overflow-hidden bg-stone-200 dark:bg-stone-800">
      {cells.map(([label, value]) => (
        <div key={label} className="bg-white p-3 dark:bg-stone-900">
          <dt className="muted text-xs">{label}</dt>
          <dd className="text-2xl font-bold tabular-nums">{formatNumber(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** "2 locations", "9 categories", "8 items" in the active language. */
function useCountTexts() {
  const t = useT();
  return (counts: InventoryCounts): [string, string, string] => [
    t.transfer.locationCount(counts.locations),
    t.transfer.categoryCount(counts.categories),
    t.transfer.itemCount(counts.items),
  ];
}

function ImportResult({ result }: { result: InventoryImportResult }) {
  const t = useT();
  const texts = useCountTexts();
  const replacedAny = result.replaced.locations > 0 || result.replaced.items > 0;
  return (
    <div role="status" className="card space-y-2 border-l-4 border-emerald-500 p-4 text-sm">
      <p className="flex items-center gap-2 text-base font-semibold">
        <CircleCheck className="size-5 text-emerald-600 dark:text-emerald-400" aria-hidden />
        {t.transfer.done}
      </p>
      <p>{t.transfer.imported(...texts(result.imported))}</p>
      {replacedAny && <p className="muted">{t.transfer.replaced(...texts(result.replaced))}</p>}
      {result.added_categories.length > 0 && (
        <p className="muted">{t.transfer.addedCategories(result.added_categories.join(', '))}</p>
      )}
      <p className="muted">
        {t.transfer.nextIds(formatNumber(result.sequences.items), formatNumber(result.sequences.locations))}
      </p>
      <Link to={INVENTORY_PATHS.list} className="btn btn-secondary w-full">
        {t.transfer.toInventory}
      </Link>
    </div>
  );
}

function ImportFailure({ error }: { error: unknown }) {
  const t = useT();
  const details = error instanceof ApiError ? error.details.slice(0, MAX_SHOWN_ISSUES) : [];
  return (
    <div role="alert" className="card space-y-2 border-l-4 border-red-500 p-4 text-sm">
      <p className="flex items-center gap-2 text-base font-semibold">
        <CircleAlert className="size-5 text-red-600 dark:text-red-400" aria-hidden />
        {t.transfer.failed}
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
      <p className="muted">{t.transfer.nothingChanged}</p>
    </div>
  );
}

function ImportCard({ status }: { status: InventoryStatus }) {
  const t = useT();
  const online = useOnline();
  const texts = useCountTexts();
  const importer = useImportInventory();
  const inputRef = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState(false);
  const [picked, setPicked] = useState<{ name: string; preview: ImportPreview } | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [result, setResult] = useState<InventoryImportResult | null>(null);
  const [failure, setFailure] = useState<unknown>(null);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    // The same file can be chosen again (for example after correcting it).
    event.target.value = '';
    if (!file) return;
    setPicked(null);
    setFileError(null);
    setResult(null);
    setFailure(null);
    setReading(true);
    try {
      const read = readImportFile(await file.text());
      if (read.ok) setPicked({ name: file.name, preview: read.preview });
      else setFileError(t.transfer.fileErrors[read.error]);
    } catch {
      setFileError(t.transfer.fileErrors.unreadable);
    } finally {
      setReading(false);
    }
  }

  function run(replace: boolean) {
    if (!picked) return;
    setFailure(null);
    importer.mutate(
      { file: picked.preview.file, replace },
      {
        onSuccess: (imported) => {
          setConfirm(false);
          setPicked(null);
          setResult(imported);
        },
        onError: (error) => {
          // The worker also asks when only categories were changed, which the counts here cannot tell.
          if (!replace && error instanceof ApiError && error.status === 409) {
            setConfirm(true);
            return;
          }
          setConfirm(false);
          setFailure(error);
        },
      },
    );
  }

  const willReplace = replacesData(status.counts);
  const current = texts(status.counts);

  return (
    <div className="space-y-3">
      <div className="card space-y-3 p-4">
        <p className="muted text-sm">{t.transfer.importIntro}</p>
        <input
          ref={inputRef}
          type="file"
          accept="application/json,.json"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(event) => void choose(event)}
        />
        <button
          type="button"
          className={picked ? 'btn btn-secondary w-full' : 'btn btn-primary w-full'}
          disabled={reading || importer.isPending}
          onClick={() => inputRef.current?.click()}
        >
          {reading ? (
            <LoaderCircle className="size-5 animate-spin" aria-hidden />
          ) : (
            <Upload className="size-5" aria-hidden />
          )}
          {reading ? t.transfer.reading : picked ? t.transfer.chooseOther : t.transfer.chooseFile}
        </button>
        {fileError && (
          <p role="alert" className="field-error">
            {fileError}
          </p>
        )}
      </div>

      {picked && (
        <div className="card space-y-3 p-4">
          <h3 className="font-semibold">{t.transfer.preview}</h3>
          <dl className="space-y-2 text-sm">
            <div className="flex gap-3">
              <dt className="muted w-24 shrink-0">{t.transfer.file}</dt>
              <dd className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 font-medium">
                  <FileJson className="size-4 shrink-0" aria-hidden />
                  <span className="truncate">{picked.name}</span>
                </span>
                <span className="muted block">
                  {t.transfer.origins[picked.preview.origin]}
                  {picked.preview.exportedAt &&
                    ` ${t.transfer.exportedAt(formatDateTime(picked.preview.exportedAt))}`}
                </span>
              </dd>
            </div>
            <div className="flex gap-3">
              <dt className="muted w-24 shrink-0">{t.transfer.inFile}</dt>
              <dd className="min-w-0 flex-1 font-medium">{texts(picked.preview.counts).join(', ')}</dd>
            </div>
          </dl>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            <li>{willReplace ? t.transfer.willReplace(...current) : t.transfer.willFill}</li>
            {status.source === 'remote' && <li>{t.transfer.willSwitch}</li>}
          </ul>
          {!online && <p className="muted text-sm">{t.transfer.offline}</p>}
          <button
            type="button"
            className="btn btn-primary w-full"
            disabled={!online || importer.isPending}
            onClick={() => (willReplace ? setConfirm(true) : run(false))}
          >
            {importer.isPending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
            {importer.isPending ? t.transfer.importing : t.transfer.start}
          </button>
        </div>
      )}

      {failure !== null && <ImportFailure error={failure} />}
      {result && <ImportResult result={result} />}

      <ConfirmDialog
        open={confirm}
        title={t.transfer.replaceTitle}
        message={t.transfer.replaceText(...current)}
        confirmLabel={t.transfer.replaceConfirm}
        pending={importer.isPending}
        onClose={() => setConfirm(false)}
        onConfirm={() => run(true)}
      />
    </div>
  );
}

export function DataTransferPage() {
  const t = useT();
  const { data: status, isPending, isError, error, refetch } = useInventoryStatus();

  return (
    <div className="mx-auto max-w-2xl">
      <title>{`${t.transfer.title} · ${appName()}`}</title>
      <PageHeader title={t.transfer.title} back="/more" />
      <div className="space-y-6 px-3 pb-8 lg:px-6">
        {isPending ? (
          <div className="card h-48 animate-pulse" aria-label={t.transfer.loading} />
        ) : isError ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : (
          <>
            <Section title={t.transfer.source}>
              <SourceCard status={status} />
            </Section>
            <Section title={t.transfer.counts}>
              <CountsCard counts={status.counts} />
            </Section>
            <Section title={t.transfer.import}>
              <ImportCard status={status} />
            </Section>
          </>
        )}
      </div>
    </div>
  );
}
