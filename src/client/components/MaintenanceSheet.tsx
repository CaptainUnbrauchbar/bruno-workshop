// Admin: Speicherbelegung, abgelaufene Dateien löschen, Backups und Export (Seite „Mehr“).

import { DatabaseBackup, Download, HardDrive, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { formatBytes, formatDateTime, plural } from '../../shared/format';
import { useBackups, useCreateBackup, usePurgeExpired, useStorage } from '../api/queries';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ConfirmDialog } from './ConfirmDialog';

function MaintenanceContent() {
  const { data: storage } = useStorage();
  const { data: backups, isPending: backupsPending } = useBackups();
  const purge = usePurgeExpired();
  const backup = useCreateBackup();
  const [confirmPurge, setConfirmPurge] = useState(false);

  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <h3 className="section-title">Dateien</h3>
        <div className="card space-y-2 p-4">
          <p className="flex items-center gap-2 font-medium">
            <HardDrive className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
            {storage
              ? `${plural(storage.files, 'Datei', 'Dateien')} · ${formatBytes(storage.bytes)}`
              : 'Lade …'}
          </p>
          <p className="muted text-sm">
            Dateien abgeholter und abgelehnter Aufträge werden nach {storage?.retention_days ?? 90} Tagen
            automatisch gelöscht (jede Nacht). Die Aufträge bleiben im Archiv.
          </p>
          {storage && storage.purgeable_files > 0 && (
            <button
              type="button"
              className="btn btn-secondary w-full"
              onClick={() => setConfirmPurge(true)}
              disabled={purge.isPending}
            >
              <Trash2 className="size-5" aria-hidden />
              {plural(storage.purgeable_files, 'abgelaufene Datei', 'abgelaufene Dateien')} jetzt löschen (
              {formatBytes(storage.purgeable_bytes)})
            </button>
          )}
        </div>
      </section>

      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h3 className="section-title">Backups</h3>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            disabled={backup.isPending}
            onClick={() => backup.mutate(undefined, { onSuccess: () => toast.success('Backup angelegt.') })}
          >
            {backup.isPending ? (
              <LoaderCircle className="size-4 animate-spin" aria-hidden />
            ) : (
              <Plus className="size-4" aria-hidden />
            )}
            Jetzt sichern
          </button>
        </div>
        <p className="muted text-sm">
          Jeden Sonntag automatisch, die letzten 5 bleiben. Enthalten: Nutzer (ohne PINs), Aufträge und
          Verlauf – keine Dateien.
        </p>
        <ul className="card divide-y divide-stone-200 dark:divide-stone-800">
          {backupsPending && <li className="muted px-4 py-3 text-sm">Lade …</li>}
          {backups?.length === 0 && <li className="muted px-4 py-3 text-sm">Noch keine Backups.</li>}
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
                <Download className="muted size-5 shrink-0" aria-label="Herunterladen" />
              </a>
            </li>
          ))}
        </ul>
        <a href="/api/admin/export" download className="btn btn-ghost btn-sm">
          <Download className="size-4" aria-hidden />
          Aktuellen Stand als JSON herunterladen
        </a>
      </section>

      <ConfirmDialog
        open={confirmPurge}
        title="Abgelaufene Dateien löschen?"
        message="Die Dateien werden endgültig gelöscht; die Aufträge bleiben im Archiv."
        confirmLabel="Löschen"
        pending={purge.isPending}
        onClose={() => setConfirmPurge(false)}
        onConfirm={() =>
          purge.mutate(undefined, {
            onSuccess: (result) => {
              setConfirmPurge(false);
              toast.success(
                `${plural(result.files, 'Datei', 'Dateien')} gelöscht, ${formatBytes(result.bytes)} frei.`,
              );
            },
          })
        }
      />
    </div>
  );
}

export function MaintenanceSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <BottomSheet open={open} onClose={onClose} title="Speicher & Backups">
      {open && <MaintenanceContent />}
    </BottomSheet>
  );
}
