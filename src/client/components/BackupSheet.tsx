// Gespeicherte Backups (R2) anzeigen, herunterladen und sofort sichern.

import { Download, LoaderCircle, Save } from 'lucide-react';
import { formatDateTime } from '../../shared/format';
import { useBackups, useCreateBackup } from '../api/queries';
import { formatKb } from '../lib/image';
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ErrorState } from './QueryState';

export function BackupSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { data: backups, isPending, isError, error, refetch } = useBackups(open);
  const create = useCreateBackup();
  const online = useOnline();

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Backups"
      description="Automatisch jeden Sonntag in der Nacht; die letzten 5 bleiben. Fotos sind nicht enthalten, sie liegen ohnehin im Speicher."
      footer={
        <button
          type="button"
          className="btn btn-primary flex-1"
          disabled={create.isPending || !online}
          onClick={() => create.mutate(undefined, { onSuccess: () => toast.success('Backup gespeichert.') })}
        >
          {create.isPending ? (
            <LoaderCircle className="size-5 animate-spin" aria-hidden />
          ) : (
            <Save className="size-5" aria-hidden />
          )}
          Jetzt sichern
        </button>
      }
    >
      {!online && <p className="muted mb-2 text-sm">{OFFLINE_HINT}</p>}
      {isPending ? (
        <div className="card h-32 animate-pulse" aria-label="Lade Backups …" />
      ) : isError ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : backups.length === 0 ? (
        <p className="muted py-4 text-sm">
          Noch keine Backups. Das erste entsteht am Sonntag oder mit „Jetzt sichern“.
        </p>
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
                  aria-label="Herunterladen"
                />
              </a>
            </li>
          ))}
        </ul>
      )}
    </BottomSheet>
  );
}
