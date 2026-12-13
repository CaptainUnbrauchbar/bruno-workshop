// Admin: Speicherbelegung, abgelaufene Dateien löschen, Backups und Export (Seite „Mehr“).

import { DatabaseBackup, Download, HardDrive, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useBackups, useCreateBackup, usePurgeExpired, useStorage } from '../api/queries';
import { useT } from '../i18n';
import { formatBytes, formatDateTime } from '../lib/format';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ConfirmDialog } from './ConfirmDialog';

function MaintenanceContent() {
  const t = useT();
  const { data: storage } = useStorage();
  const { data: backups, isPending: backupsPending } = useBackups();
  const purge = usePurgeExpired();
  const backup = useCreateBackup();
  const [confirmPurge, setConfirmPurge] = useState(false);

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <h3 className="section-title">{t.maintenance.files}</h3>
        <div className="card space-y-2 p-4">
          <p className="flex items-center gap-2 font-medium">
            <HardDrive className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
            {storage
              ? `${t.maintenance.fileCount(storage.files)} · ${formatBytes(storage.bytes)}`
              : t.common.loading}
          </p>
          <p className="muted text-sm">{t.maintenance.retention(storage?.retention_days ?? 90)}</p>
          {storage && storage.purgeable_files > 0 && (
            <button
              type="button"
              className="btn btn-secondary w-full"
              onClick={() => setConfirmPurge(true)}
              disabled={purge.isPending}
            >
              <Trash2 className="size-5" aria-hidden />
              {t.maintenance.purgeButton(
                t.maintenance.expiredFiles(storage.purgeable_files),
                formatBytes(storage.purgeable_bytes),
              )}
            </button>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="section-title">{t.maintenance.backups}</h3>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={backup.isPending}
            onClick={() =>
              backup.mutate(undefined, { onSuccess: () => toast.success(t.maintenance.backupCreated) })
            }
          >
            {backup.isPending ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
            ) : (
              <Plus className="size-4" aria-hidden />
            )}
            {t.maintenance.backupNow}
          </button>
        </div>
        <p className="muted text-sm">{t.maintenance.backupInfo}</p>
        <ul className="card divide-y divide-stone-200 dark:divide-stone-800">
          {backupsPending && <li className="muted px-4 py-3 text-sm">{t.common.loading}</li>}
          {backups?.length === 0 && <li className="muted px-4 py-3 text-sm">{t.maintenance.noBackups}</li>}
          {backups?.map((b) => (
            <li key={b.name}>
              <a
                href={`/api/admin/backups/${encodeURIComponent(b.name)}`}
                download={b.name}
                className="flex min-h-12 items-center gap-3 px-4 py-2 hover:bg-stone-50 dark:hover:bg-stone-800/40"
              >
                <DatabaseBackup className="muted size-5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium">{formatDateTime(b.created_at)}</span>
                  <span className="muted block text-xs">{formatBytes(b.size)}</span>
                </span>
                <Download className="muted size-5 shrink-0" aria-label={t.maintenance.download} />
              </a>
            </li>
          ))}
        </ul>
        <a href="/api/admin/export" download className="btn btn-ghost btn-sm">
          <Download className="size-4" aria-hidden />
          {t.maintenance.exportJson}
        </a>
      </section>

      <ConfirmDialog
        open={confirmPurge}
        title={t.maintenance.purgeTitle}
        message={t.maintenance.purgeText}
        confirmLabel={t.common.delete}
        pending={purge.isPending}
        onClose={() => setConfirmPurge(false)}
        onConfirm={() =>
          purge.mutate(undefined, {
            onSuccess: (result) => {
              setConfirmPurge(false);
              toast.success(
                t.maintenance.purged(t.maintenance.fileCount(result.files), formatBytes(result.bytes)),
              );
            },
          })
        }
      />
    </div>
  );
}

export function MaintenanceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const t = useT();
  return (
    <BottomSheet open={open} onClose={onClose} title={t.maintenance.title}>
      {open && <MaintenanceContent />}
    </BottomSheet>
  );
}
