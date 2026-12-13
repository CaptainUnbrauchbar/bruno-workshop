// Detail eines Auftrags. Mobile: Vollbild. Desktop: rechte Spalte neben der Liste (/job/:id bzw. /admin/job/:id).

import { Archive, ExternalLink, FileQuestion, Link2, Pencil, Trash, User, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { formatEuro } from '../../shared/filaments';
import { describeDue, formatDate, formatDateTime, linkHost } from '../../shared/format';
import {
  CLOSED_STATUSES,
  COLOR_MODE_LABELS,
  PRINTER_LABELS,
  canDeleteJob,
  canEditJob,
  filePurgeDate,
} from '../../shared/jobs';
import type { Job } from '../../shared/schemas';
import { ApiError } from '../api/client';
import { useAllJobs, useCurrentUser, useDeleteJob, useJob, useMyJobs } from '../api/queries';
import { ActivityThread } from '../components/ActivityThread';
import { AdminJobPanel } from '../components/AdminJobPanel';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { Swatch } from '../components/FilamentSelector';
import { FileList } from '../components/FileList';
import { ApiLabel, DueLabel, PositionBox, PrinterLabel, StatusBadge } from '../components/JobBadges';
import { BackButton } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
import { cn } from '../lib/cn';
import { positionSentence } from '../lib/jobs';
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { APP_NAME } from '../lib/appConfig';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="section-title">{title}</h2>
      {children}
    </section>
  );
}

function detailRows(job: Job): { label: string; value: ReactNode }[] {
  const rows: { label: string; value: ReactNode }[] = [
    { label: 'Drucker', value: PRINTER_LABELS[job.printer] },
    { label: job.printer === 'paper' ? 'Kopien' : 'Anzahl', value: job.quantity },
  ];
  if (job.printer === '3d') {
    if (job.material) rows.push({ label: 'Material', value: job.material });
    if (job.color) {
      rows.push({
        label: 'Farbe',
        value: (
          <span className="inline-flex items-center gap-2">
            {job.color_hex && <Swatch hex={job.color_hex} className="size-5" />}
            {job.color}
          </span>
        ),
      });
    }
    if (job.filament_used_g !== null) {
      const cost = job.filament_cost_eur !== null ? ` · ca. ${formatEuro(job.filament_cost_eur)}` : '';
      rows.push({ label: 'Verbrauch', value: `${job.filament_used_g} g${cost}` });
    }
  } else {
    if (job.paper_size) rows.push({ label: 'Format', value: job.paper_size });
    if (job.color_mode) rows.push({ label: 'Druck', value: COLOR_MODE_LABELS[job.color_mode] });
    if (job.duplex !== null) rows.push({ label: 'Beidseitig', value: job.duplex ? 'Ja' : 'Nein' });
  }
  if (job.needed_by) {
    rows.push({
      label: 'Wunschtermin',
      value: (
        <span className="flex flex-col items-end">
          <span>{formatDate(job.needed_by)}</span>
          <span className="muted text-xs font-normal">{describeDue(job.needed_by)}</span>
        </span>
      ),
    });
  }
  return rows;
}

/** Zeitpunkte, die der Verlauf nicht zeigt (Statuswechsel und Nachrichten stehen dort). */
function timeline(job: Job): string[] {
  const entries: string[] = [];
  if (job.updated_at !== job.created_at) entries.push(`Zuletzt geändert ${formatDateTime(job.updated_at)}`);
  return entries;
}

export function JobDetailPage() {
  const params = useParams();
  const id = Number(params.id);
  const user = useCurrentUser();
  const isAdmin = user?.role === 'admin';
  const { data: job, isPending, isError, error, refetch } = useJob(id);
  const { data: mine } = useMyJobs();
  const { data: all } = useAllJobs(isAdmin);
  const location = useLocation();
  const navigate = useNavigate();
  const remove = useDeleteJob();
  const online = useOnline();
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Zurück zur Liste, aus der das Detail geöffnet wurde (Admin-Filter bleiben in der URL erhalten).
  const listUrl = location.pathname.startsWith('/admin') ? `/admin${location.search}` : '/';
  const queues = all?.queues ?? mine?.queues;

  const header = (title?: string) => (
    <header className="sticky top-0 z-10 flex min-h-14 items-center gap-1 bg-stone-100/90 px-2 backdrop-blur-md lg:bg-white/90 dark:bg-stone-950/90 dark:lg:bg-stone-900/90">
      <BackButton fallback={listUrl} className="lg:hidden" />
      <p className="muted min-w-0 flex-1 truncate pl-1 text-sm">{title}</p>
      <Link
        to={listUrl}
        className="btn btn-ghost btn-icon hidden lg:inline-flex"
        aria-label="Detail schließen"
      >
        <X className="size-5" />
      </Link>
    </header>
  );

  if (isPending) return header('Lade …');
  if (isError && !job) {
    return (
      <>
        {header()}
        {error instanceof ApiError && error.status === 404 ? (
          <EmptyState
            icon={FileQuestion}
            title={`Auftrag #${params.id} nicht gefunden`}
            action={
              <Link to={listUrl} className="btn btn-secondary">
                Zur Liste
              </Link>
            }
          >
            Vielleicht wurde er zurückgezogen oder gelöscht.
          </EmptyState>
        ) : (
          <ErrorState error={error} onRetry={() => void refetch()} />
        )}
      </>
    );
  }
  if (!job || !user) return header();

  const isOwner = job.user_id === user.id;
  const editable = canEditJob(user, job);
  const deletable = canDeleteJob(user, job);
  const queuedSamePrinter = (all?.jobs ?? [])
    .filter((j) => j.status === 'queued' && j.printer === job.printer)
    .map((j) => j.queue_position ?? 0);
  const lastPosition = queuedSamePrinter.length > 0 ? Math.max(...queuedSamePrinter) : job.queue_position;
  const deleteLabel = isOwner && job.status === 'queued' ? 'Zurückziehen' : 'Löschen';
  const archived = CLOSED_STATUSES.includes(job.status);
  const purgeDate = filePurgeDate(job);

  return (
    <article className="pb-8">
      <title>{`${job.title} · ${APP_NAME}`}</title>
      {header(`#${job.id} · ${PRINTER_LABELS[job.printer]}`)}

      <div className="space-y-5 px-4 pt-2 lg:px-6">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={job.status} />
            <span className="muted text-sm">
              <PrinterLabel printer={job.printer} />
            </span>
            {job.via_api && (
              <span className="muted text-sm">
                <ApiLabel />
              </span>
            )}
            <span className="muted text-sm">
              <DueLabel job={job} />
            </span>
          </div>
          <h1 className="mt-2 text-xl leading-tight font-bold break-words hyphens-auto sm:text-2xl">
            {job.title}
          </h1>
          {!isOwner && (
            <p className="muted mt-1 flex items-center gap-1 text-sm">
              <User className="size-4" aria-hidden />
              von <span className="font-semibold text-stone-700 dark:text-stone-300">{job.user_name}</span>
            </p>
          )}
        </div>

        <div
          className={cn(
            'card flex items-center gap-3 p-3',
            job.status === 'done' && 'ring-2 ring-emerald-400/70 dark:ring-emerald-600/70',
          )}
        >
          <PositionBox job={job} className="size-14" />
          <p className="font-medium">{positionSentence(job, queues, isOwner)}</p>
        </div>

        {isAdmin && (
          <AdminJobPanel
            job={job}
            isFirst={job.queue_position === 1}
            isLast={job.queue_position !== null && job.queue_position === lastPosition}
          />
        )}

        <Section title="Beschreibung">
          <p className="card p-4 break-words whitespace-pre-wrap">{job.description}</p>
        </Section>

        <Section title="Details">
          <dl className="card divide-y divide-stone-200 dark:divide-stone-800">
            {detailRows(job).map((row) => (
              <div key={row.label} className="flex min-h-11 items-center justify-between gap-4 px-4 py-2">
                <dt className="muted text-sm">{row.label}</dt>
                <dd className="text-right font-medium">{row.value}</dd>
              </div>
            ))}
          </dl>
        </Section>

        {job.links.length > 0 && (
          <Section title="Links">
            <ul className="card divide-y divide-stone-200 dark:divide-stone-800">
              {job.links.map((link) => (
                <li key={link.url}>
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-12 items-center gap-3 px-4 py-2 hover:bg-stone-50 dark:hover:bg-stone-800/40"
                  >
                    <Link2 className="size-5 shrink-0 text-accent-600 dark:text-accent-400" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{link.label ?? linkHost(link.url)}</span>
                      <span className="muted block truncate text-xs">{link.url}</span>
                    </span>
                    <ExternalLink className="muted size-4 shrink-0" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section title={`Dateien${job.files.length > 0 ? ` (${job.files.length})` : ''}`}>
          {job.files.length > 0 ? (
            <FileList files={job.files} color={job.color_hex} />
          ) : (
            <p className="muted card p-4 text-sm">Keine Dateien angehängt.</p>
          )}
          {purgeDate && job.files.some((f) => !f.deleted_at) && (
            <p className="muted flex items-center gap-1.5 text-xs">
              <Archive className="size-3.5 shrink-0" aria-hidden />
              Die Dateien werden am {formatDate(purgeDate.toISOString().slice(0, 10))} gelöscht, der Auftrag
              bleibt im Archiv.
            </p>
          )}
        </Section>

        <ActivityThread job={job} user={user} />

        {(editable || deletable) && (
          <div className="grid grid-cols-2 gap-2">
            {editable && (
              <Link
                to={`/job/${job.id}/edit`}
                className={cn('btn btn-secondary', !deletable && 'col-span-2')}
              >
                <Pencil className="size-5" aria-hidden />
                Bearbeiten
              </Link>
            )}
            {deletable && (
              <button
                type="button"
                className={cn('btn btn-secondary text-red-700 dark:text-red-400', !editable && 'col-span-2')}
                onClick={() => setConfirmDelete(true)}
                disabled={!online}
                title={online ? undefined : OFFLINE_HINT}
              >
                <Trash className="size-5" aria-hidden />
                {deleteLabel}
              </button>
            )}
          </div>
        )}
        {isOwner && !editable && job.status !== 'picked_up' && job.status !== 'rejected' && (
          <p className="muted text-sm">
            Der Auftrag wartet nicht mehr und lässt sich deshalb nicht mehr ändern. Wenn sich etwas ändern
            soll, schreib dem Admin im Verlauf.
          </p>
        )}

        <ul className="muted space-y-0.5 text-xs">
          {timeline(job).map((entry) => (
            <li key={entry}>{entry}</li>
          ))}
        </ul>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={deleteLabel === 'Zurückziehen' ? 'Auftrag zurückziehen?' : 'Auftrag löschen?'}
        message={
          <>
            „{job.title}“ wird{deleteLabel === 'Zurückziehen' ? ' aus der Warteschlange genommen und' : ''}{' '}
            endgültig gelöscht
            {job.files.length === 1
              ? ', samt der angehängten Datei'
              : job.files.length > 1
                ? ', samt aller Dateien'
                : ''}{' '}
            und Verlauf.
            {archived &&
              ' Er verschwindet auch aus dem Archiv. Um nur Speicher freizugeben, lösch besser die Dateien.'}
          </>
        }
        confirmLabel={deleteLabel}
        pending={remove.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          remove.mutate(job.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              toast.success(
                `„${job.title}“ ${deleteLabel === 'Zurückziehen' ? 'zurückgezogen' : 'gelöscht'}.`,
              );
              void navigate(listUrl, { replace: true });
            },
          })
        }
      />
    </article>
  );
}
