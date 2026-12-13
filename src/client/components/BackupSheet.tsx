// Gespeicherte Backups (R2) anzeigen, herunterladen und sofort sichern.

import { Download, LoaderCircle, Save } from 'lucide-react';
import { useBackups, useCreateBackup } from '../api/queries';
import { useT } from '../i18n';
import { formatDateTime } from '../lib/format';
import { formatKb } from '../lib/image';
import { useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ErrorState } from './QueryState';

export function BackupSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  const { data: backups, isPending, isError, error, refetch } = useBackups(open);
  const create = useCreateBackup();
  const online = useOnline();

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={t.backups.title}
      description={t.backups.description}
      footer={
        <button
          type="button"
          className="btn btn-primary flex-1"
          disabled={create.isPending || !online}
          onClick={() => create.mutate(undefined, { onSuccess: () => toast.success(t.backups.saved) })}
        >
          {create.isPending ? (
            <LoaderCircle className="size-5 animate-spin" aria-hidden />
          ) : (
            <Save className="size-5" aria-hidden />
          )}
          {t.backups.now}
        </button>
      }
    >
      {!online && <p className="muted mb-2 text-sm">{t.common.offlineHint}</p>}
      {isPending ? (
        <div className="card h-32 animate-pulse" aria-label={t.backups.loading} />
      ) : isError ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : backups.length === 0 ? (
        <p className="muted py-4 text-sm">{t.backups.empty}</p>
      ) : (
        <ul className="card divide-y divide-stone-200 dark:divide-stone-800">
          {backups.map((backup) => (
            <li key={backup.name}>
              <a
                href={`/api/backups/${encodeURIComponent(backup.name)}`}
                download={backup.name}
                className="flex min-h-14 items-center gap-3 px-4 hover:bg-stone-50 dark:hover:bg-stone-800/40"
              >
                <span className="flex-1">
                  <span className="block font-medium">{formatDateTime(backup.created_at)}</span>
                  <span className="muted block text-xs">{formatKb(backup.size)}</span>
                </span>
                <Download
                  className="size-5 text-accent-600 dark:text-accent-400"
                  aria-label={t.backups.download}
                />
              </a>
            </li>
          ))}
        </ul>
      )}
    </BottomSheet>
  );
}
