// Verwaltung eines Auftrags auf der Detailseite (nur Admins): Status (Fertigmelden mit Filamentverbrauch,
// Ablehnen mit Begründung), Reihenfolge, Dateien vorzeitig löschen. Nachrichten laufen über den Verlauf.

import {
  ArrowDown,
  ArrowUp,
  ChevronsDown,
  ChevronsUp,
  LoaderCircle,
  Scale,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useId, useState } from 'react';
import { densityOf, formatEuro } from '../../shared/filaments';
import { formatBytes, formatDate } from '../../shared/format';
import {
  JOB_STATUSES,
  MAX_COMMENT_LENGTH,
  STATUS_LABELS,
  filePurgeDate,
  type JobStatus,
} from '../../shared/jobs';
import type { Job, MoveDirection, Spool } from '../../shared/schemas';
import { errorMessage } from '../api/client';
import { useAdminUpdateJob, useFilaments, useMoveJob, usePurgeJobFiles } from '../api/queries';
import { cn } from '../lib/cn';
import {
  estimateJob,
  priceOf,
  spoolLabel,
  suggestedGrams,
  totalVolume,
  volumesOfFiles,
} from '../lib/filament';
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { BottomSheet } from './BottomSheet';
import { ConfirmDialog } from './ConfirmDialog';
import { Swatch } from './FilamentSelector';
import { STATUS_ICONS } from './JobBadges';

const MOVES: { direction: MoveDirection; label: string; icon: typeof ArrowUp }[] = [
  { direction: 'top', label: 'Ganz nach vorn', icon: ChevronsUp },
  { direction: 'up', label: 'Einen Platz vor', icon: ArrowUp },
  { direction: 'down', label: 'Einen Platz zurück', icon: ArrowDown },
  { direction: 'bottom', label: 'Ganz nach hinten', icon: ChevronsDown },
];

type SheetMode = { kind: 'done' } | { kind: 'filament' } | { kind: 'rejected' };

/** Fertigmelden (3D: mit Verbrauch) bzw. nur den Verbrauch erfassen, oder Ablehnen mit Begründung. */
function StatusSheet({ job, mode, onClose }: { job: Job; mode: SheetMode | null; onClose: () => void }) {
  const update = useAdminUpdateJob();
  const online = useOnline();
  const is3d = job.printer === '3d';
  const withFilament = is3d && (mode?.kind === 'done' || mode?.kind === 'filament');
  const { data: overview } = useFilaments(withFilament);
  const spools = overview?.spools ?? [];
  const [spoolId, setSpoolId] = useState<number | null>(job.spool_id);
  const selected = spools.find((s) => s.id === spoolId) ?? null;
  const price = priceOf(spools, selected, job.material);
  const volume = totalVolume(volumesOfFiles(job.files));
  // Gramm brauchen nur die Dichte, keinen Preis (auch für Materialien außerhalb des Katalogs).
  const suggestion =
    volume !== null
      ? suggestedGrams(estimateJob(volume, job.quantity, densityOf(selected?.material ?? job.material), null))
      : null;
  const [grams, setGrams] = useState(() =>
    job.filament_used_g !== null
      ? String(job.filament_used_g)
      : suggestion !== null
        ? String(suggestion)
        : '',
  );
  const [deduct, setDeduct] = useState(!job.filament_deducted);
  const [comment, setComment] = useState('');
  const gramsId = useId();
  const commentId = useId();

  const gramsValue = grams.trim() === '' ? null : Number(grams.replace(',', '.'));
  const gramsValid =
    gramsValue === null || (Number.isFinite(gramsValue) && gramsValue >= 0 && gramsValue <= 10_000);
  const canDeduct = overview?.connected === true && selected !== null && !job.filament_deducted;
  const cost = gramsValue !== null && price ? (gramsValue * price.eurPerKg) / 1000 : null;

  const title =
    mode?.kind === 'rejected'
      ? 'Auftrag ablehnen'
      : mode?.kind === 'filament'
        ? 'Verbrauch erfassen'
        : 'Fertigmelden';

  function submit() {
    if (!mode || !gramsValid) return;
    const status: JobStatus | undefined =
      mode.kind === 'done' ? 'done' : mode.kind === 'rejected' ? 'rejected' : undefined;
    const filament =
      withFilament && gramsValue !== null
        ? { spool_id: spoolId, grams: gramsValue, deduct: deduct && canDeduct }
        : undefined;
    update.mutate(
      { id: job.id, patch: { status, comment: comment.trim() || undefined, filament } },
      {
        onSuccess: () => {
          toast.success(
            status
              ? `Status: ${STATUS_LABELS[status]}${filament?.deduct ? ' – Filament abgezogen' : ''}`
              : 'Verbrauch gespeichert.',
          );
          onClose();
        },
      },
    );
  }

  return (
    <BottomSheet
      open={mode !== null}
      onClose={onClose}
      title={title}
      description={job.title}
      footer={
        <>
          <button type="button" className="btn btn-secondary flex-1" onClick={onClose}>
            Abbrechen
          </button>
          <button
            type="button"
            className={cn('btn flex-1', mode?.kind === 'rejected' ? 'btn-danger' : 'btn-primary')}
            disabled={update.isPending || !gramsValid || !online}
            title={online ? undefined : OFFLINE_HINT}
            onClick={submit}
          >
            {update.isPending && <LoaderCircle className="size-5 animate-spin" aria-hidden />}
            {mode?.kind === 'rejected' ? 'Ablehnen' : mode?.kind === 'filament' ? 'Speichern' : 'Fertig'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {withFilament && (
          <>
            <div>
              <p className="label">Spule</p>
              {spools.length > 0 ? (
                <ul role="radiogroup" aria-label="Spule" className="max-h-56 space-y-1.5 overflow-y-auto">
                  {[null, ...spools].map((spool: Spool | null) => {
                    const active = (spool?.id ?? null) === spoolId;
                    return (
                      <li key={spool?.id ?? 'none'}>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setSpoolId(spool?.id ?? null)}
                          className={cn(
                            'flex min-h-12 w-full items-center gap-3 rounded-xl px-3 py-2 text-left ring-1 ring-stone-200 dark:ring-stone-700',
                            active && 'ring-2 ring-accent-400 dark:ring-accent-400',
                          )}
                        >
                          {spool ? <Swatch hex={spool.color_hex} /> : <span className="size-6" aria-hidden />}
                          <span className="min-w-0 flex-1 text-sm">
                            {spool ? (
                              <>
                                <span className="font-medium">
                                  {[spool.material, spoolLabel(spool)].filter(Boolean).join(' · ')}
                                </span>
                                <span className="muted block text-xs">
                                  {spool.remaining_g} g übrig
                                  {spool.price_per_kg !== null
                                    ? ` · ${formatEuro(spool.price_per_kg)}/kg`
                                    : ''}
                                  {spool.id === job.spool_id ? ' · gewünscht' : ''}
                                </span>
                              </>
                            ) : (
                              <span className="muted">Keine Spule aus dem Inventar</span>
                            )}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="muted text-sm">
                  {overview?.error ?? (overview ? 'Inventar-App nicht eingerichtet.' : 'Lade Spulen …')}
                </p>
              )}
            </div>

            <div>
              <label htmlFor={gramsId} className="label">
                Verbrauch in g
              </label>
              <div className="flex items-center gap-2">
                <input
                  id={gramsId}
                  className={cn('input w-32 tabular-nums', !gramsValid && 'input-invalid')}
                  inputMode="decimal"
                  placeholder={suggestion !== null ? String(suggestion) : 'z. B. 25'}
                  value={grams}
                  onChange={(e) => setGrams(e.target.value.replace(/[^\d.,]/g, ''))}
                  data-autofocus
                />
                {cost !== null && <span className="muted text-sm">≈ {formatEuro(cost)}</span>}
              </div>
              <p className="muted mt-1 text-xs">
                {suggestion !== null
                  ? `Geschätzt aus dem Modell: ca. ${suggestion} g. Genauer: Angabe aus dem Slicer.`
                  : 'Angabe aus dem Slicer. Leer lassen, wenn du es nicht erfassen willst.'}
              </p>
            </div>

            {job.filament_deducted ? (
              <p className="muted flex items-center gap-2 text-sm">
                <Scale className="size-4" aria-hidden />
                Der Verbrauch wurde schon vom Inventar abgezogen.
              </p>
            ) : (
              <label className={cn('flex min-h-12 items-center gap-3', !canDeduct && 'opacity-50')}>
                <input
                  type="checkbox"
                  className="size-5 accent-accent-500"
                  checked={deduct && canDeduct}
                  disabled={!canDeduct}
                  onChange={(e) => setDeduct(e.target.checked)}
                />
                <span className="text-sm">
                  Vom Inventar abziehen
                  {selected
                    ? ` (${spoolLabel(selected)}, noch ${selected.remaining_g} g)`
                    : ' – erst Spule wählen'}
                </span>
              </label>
            )}
          </>
        )}

        <div>
          <label htmlFor={commentId} className="label">
            {mode?.kind === 'rejected'
              ? `Begründung für ${job.user_name}`
              : `Nachricht an ${job.user_name} (optional)`}
          </label>
          <textarea
            id={commentId}
            className="input min-h-20 py-2.5"
            rows={2}
            maxLength={MAX_COMMENT_LENGTH}
            placeholder={
              mode?.kind === 'rejected'
                ? 'z. B. zu groß für den Drucker – kannst du es geteilt hochladen?'
                : 'z. B. liegt im Regal neben der Tür'
            }
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            {...(withFilament ? {} : { 'data-autofocus': true })}
          />
        </div>
        {update.isError && (
          <p className="text-sm text-red-700 dark:text-red-400">{errorMessage(update.error)}</p>
        )}
      </div>
    </BottomSheet>
  );
}

export function AdminJobPanel({ job, isFirst, isLast }: { job: Job; isFirst: boolean; isLast: boolean }) {
  const update = useAdminUpdateJob();
  const move = useMoveJob();
  const purge = usePurgeJobFiles();
  const online = useOnline();
  const [pendingStatus, setPendingStatus] = useState<JobStatus | null>(null);
  const [sheet, setSheet] = useState<SheetMode | null>(null);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const liveFiles = job.files.filter((f) => !f.deleted_at);
  const purgeDate = filePurgeDate(job);
  const canPurge = liveFiles.length > 0 && job.status !== 'queued' && job.status !== 'printing';

  function setStatus(status: JobStatus) {
    if (status === job.status) return;
    if (status === 'rejected' || (status === 'done' && job.printer === '3d')) {
      setSheet({ kind: status === 'done' ? 'done' : 'rejected' });
      return;
    }
    setPendingStatus(status);
    update.mutate(
      { id: job.id, patch: { status } },
      {
        onSuccess: () => toast.success(`Status: ${STATUS_LABELS[status]}`),
        onSettled: () => setPendingStatus(null),
      },
    );
  }

  return (
    <section
      className="card space-y-4 p-4 ring-accent-300 dark:ring-accent-800"
      aria-labelledby="admin-heading"
    >
      <h2 id="admin-heading" className="flex items-center gap-2 font-semibold">
        <ShieldCheck className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
        Verwaltung
      </h2>

      <div>
        <p className="label">Status</p>
        <div role="radiogroup" aria-label="Status" className="flex flex-wrap gap-2">
          {JOB_STATUSES.map((status) => {
            const Icon = STATUS_ICONS[status];
            const active = status === job.status;
            return (
              <button
                key={status}
                type="button"
                role="radio"
                aria-checked={active}
                className={cn('chip', active && 'chip-active')}
                disabled={update.isPending || !online}
                title={online ? undefined : OFFLINE_HINT}
                onClick={() => setStatus(status)}
              >
                {pendingStatus === status ? (
                  <LoaderCircle className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Icon className="size-4" aria-hidden />
                )}
                {STATUS_LABELS[status]}
              </button>
            );
          })}
        </div>
      </div>

      {job.status === 'queued' && (
        <div>
          <p className="label">Reihenfolge (Platz {job.queue_position})</p>
          <div className="grid grid-cols-4 gap-2">
            {MOVES.map(({ direction, label, icon: Icon }) => (
              <button
                key={direction}
                type="button"
                className="btn btn-secondary btn-icon"
                aria-label={label}
                title={label}
                disabled={
                  move.isPending ||
                  !online ||
                  ((direction === 'top' || direction === 'up') && isFirst) ||
                  ((direction === 'bottom' || direction === 'down') && isLast)
                }
                onClick={() => move.mutate({ id: job.id, direction })}
              >
                <Icon className="size-5" />
              </button>
            ))}
          </div>
        </div>
      )}

      {job.printer === '3d' && job.status !== 'queued' && job.status !== 'rejected' && (
        <button
          type="button"
          className="btn btn-secondary w-full"
          onClick={() => setSheet({ kind: 'filament' })}
          disabled={!online}
        >
          <Scale className="size-5" aria-hidden />
          {job.filament_used_g !== null ? 'Verbrauch korrigieren' : 'Verbrauch erfassen'}
        </button>
      )}

      {canPurge && (
        <div>
          <button
            type="button"
            className="btn btn-secondary w-full text-red-700 dark:text-red-400"
            onClick={() => setConfirmPurge(true)}
            disabled={!online}
          >
            <Trash2 className="size-5" aria-hidden />
            Dateien jetzt löschen ({formatBytes(liveFiles.reduce((n, f) => n + f.size, 0))})
          </button>
          {purgeDate && (
            <p className="muted mt-1 text-xs">
              Sonst automatisch am {formatDate(purgeDate.toISOString().slice(0, 10))}.
            </p>
          )}
        </div>
      )}

      {/* Neu aufbauen je Öffnen, damit Vorschläge zum aktuellen Stand passen. */}
      {sheet && (
        <StatusSheet key={`${job.id}:${sheet.kind}`} job={job} mode={sheet} onClose={() => setSheet(null)} />
      )}

      <ConfirmDialog
        open={confirmPurge}
        title="Dateien jetzt löschen?"
        message={
          <>
            {liveFiles.length === 1 ? 'Die Datei' : `Alle ${liveFiles.length} Dateien`} von „{job.title}“
            werden endgültig gelöscht. Der Auftrag bleibt mit Verlauf im Archiv.
          </>
        }
        confirmLabel="Dateien löschen"
        pending={purge.isPending}
        onClose={() => setConfirmPurge(false)}
        onConfirm={() =>
          purge.mutate(job.id, {
            onSuccess: (result) => {
              setConfirmPurge(false);
              toast.success(`${result.files} Datei(en) gelöscht, ${formatBytes(result.bytes)} frei.`);
            },
          })
        }
      />
    </section>
  );
}
