// Detail of a job. Mobile: full screen. Desktop: right-hand column next to the list (/job/:id or
// /admin/job/:id).

import { Archive, ExternalLink, FileQuestion, Link2, User, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { CLOSED_STATUSES, canDeleteJob, canEditJob, filePurgeDate } from '../../shared/jobs';
import { canSliceOwn } from '../../shared/permissions';
import type { Job } from '../../shared/schemas';
import { sliceableFormat } from '../../shared/slicing';
import { ApiError } from '../api/client';
import { useBridgeHealth, useBridgeSettings } from '../api/bridgeQueries';
import { useAllJobs, useCurrentUser, useDeleteJob, useJob, useMyJobs } from '../api/queries';
import { useRequestProgress } from '../api/requestQueries';
import { useSlicingProfiles } from '../api/slicingQueries';
import { useSlicingCatalog } from '../api/userSlicing';
import { ActivityThread } from '../components/ActivityThread';
import { RequestCamera } from '../components/camera/RequestCamera';
import { AdminJobPanel } from '../components/AdminJobPanel';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { Swatch } from '../components/FilamentSelector';
import { FileList, isSliceableModel } from '../components/FileList';
import { AdminSlicedCard, OwnerSlicingCard } from '../components/RequestSlicingCard';
import { MachineRecords } from '../components/MachineRecords';
import { ApiLabel, DueLabel, PrinterLabel, StatusLight, TicketStub } from '../components/JobBadges';
import { BackButton } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
import { useT, type Messages } from '../i18n';
import { appName } from '../lib/appConfig';
import { cn } from '../lib/cn';
import { formatDate, formatDateTime, formatEuro, linkHost } from '../lib/format';
import { describeDue, displayColor, displayMaterial, positionSentence } from '../lib/jobs';
import { useOnline } from '../lib/online';
import { toast } from '../lib/toast';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="section-title">{title}</h2>
      {children}
    </section>
  );
}

function detailRows(job: Job, t: Messages): { label: string; value: ReactNode }[] {
  const rows: { label: string; value: ReactNode }[] = [
    { label: t.detail.printer, value: t.api.printer[job.printer] },
    { label: job.printer === 'paper' ? t.detail.copies : t.detail.quantity, value: job.quantity },
  ];
  if (job.printer === '3d') {
    if (job.material) rows.push({ label: t.detail.material, value: displayMaterial(job.material, t) });
    if (job.color) {
      rows.push({
        label: t.detail.color,
        value: (
          <span className="inline-flex items-center gap-2">
            {job.color_hex && <Swatch hex={job.color_hex} className="size-5" />}
            {displayColor(job.color, t)}
          </span>
        ),
      });
    }
    if (job.filament_used_g !== null) {
      const cost = job.filament_cost_eur !== null ? formatEuro(job.filament_cost_eur) : null;
      rows.push({ label: t.detail.usage, value: t.detail.usageValue(job.filament_used_g, cost) });
    }
  } else {
    if (job.paper_size) rows.push({ label: t.detail.paperSize, value: job.paper_size });
    if (job.color_mode) rows.push({ label: t.detail.colorMode, value: t.api.colorMode[job.color_mode] });
    if (job.duplex !== null)
      rows.push({ label: t.detail.duplex, value: job.duplex ? t.detail.yes : t.detail.no });
  }
  if (job.needed_by) {
    rows.push({
      label: t.detail.neededBy,
      value: (
        <span className="flex flex-col items-end">
          <span>{formatDate(job.needed_by)}</span>
          <span className="muted text-xs font-normal">{describeDue(job.needed_by, t)}</span>
        </span>
      ),
    });
  }
  return rows;
}

/** Points in time the history does not show (status changes and messages are listed there). */
function timeline(job: Job, t: Messages): string[] {
  const entries: string[] = [];
  if (job.updated_at !== job.created_at) entries.push(t.detail.lastChanged(formatDateTime(job.updated_at)));
  return entries;
}

export function JobDetailPage() {
  const t = useT();
  const params = useParams();
  const id = Number(params.id);
  const user = useCurrentUser();
  const isAdmin = user?.role === 'admin';
  const {
    data: job,
    isPending,
    isError,
    error,
    refetch,
    isFetching,
    isPlaceholderData,
    dataUpdatedAt,
  } = useJob(id);
  const { data: mine } = useMyJobs();
  const { data: all } = useAllJobs(isAdmin);
  // The live progress of its print; the hook also loads the request again when something of it changed
  // (api/requestQueries.ts).
  const progress = useRequestProgress(job);
  // The lists are refreshed every 30 s: when they show another status than this page, the request moved (the
  // printer started it, the admin set it) – load it again.
  const listedStatus = (all ?? mine)?.jobs.find((j) => j.id === id)?.status;
  const shownStatus = job?.status;
  useEffect(() => {
    if (listedStatus !== undefined && shownStatus !== undefined && listedStatus !== shownStatus) {
      void refetch();
    }
    // Deliberately only on a change of either status: a list that is older than the page must not loop.
  }, [listedStatus, shownStatus]);
  // A request taken from a list or returned by a change comes without what the printer reported: load it, once
  // for that state of the data (a call that fails is not repeated here).
  const withoutMachine = job !== undefined && job.printer === '3d' && job.machine === undefined;
  const askedFor = useRef(0);
  useEffect(() => {
    if (withoutMachine && !isPlaceholderData && !isFetching && askedFor.current !== dataUpdatedAt) {
      askedFor.current = dataUpdatedAt;
      void refetch();
    }
  }, [withoutMachine, isPlaceholderData, isFetching, dataUpdatedAt]);
  const location = useLocation();
  const navigate = useNavigate();
  const remove = useDeleteJob();
  const online = useOnline();
  const [confirmDelete, setConfirmDelete] = useState(false);
  // "Print now" on each model of a 3D request (AP-61): for an admin whose bridge on this device can slice.
  const bridge = useBridgeSettings();
  const bridgeHealth = useBridgeHealth(bridge.settings, bridge.revision);
  const sliceable = isAdmin && job?.printer === '3d' && bridgeHealth.data?.slicing === true;
  // Slicing for users: the owner with slicing.own slices their own waiting 3D request in the app.
  const slicesOwn =
    !isAdmin && !!user && job?.user_id === user.id && canSliceOwn(user) && job.printer === '3d';
  // Only a 3MF project needs the question whether the bridge slices it.
  const hasProject = job?.files.some((f) => !f.deleted_at && sliceableFormat(f.filename) === '3mf') === true;
  const profiles = useSlicingProfiles(bridge.settings, bridge.revision, sliceable && hasProject);
  const catalog = useSlicingCatalog(slicesOwn && job?.status === 'queued' && hasProject);
  const formats = (sliceable ? profiles.data : catalog.data)?.model_formats;
  // Back to the list the detail was opened from (the admin filters stay in the URL).
  const listUrl = location.pathname.startsWith('/admin') ? `/admin${location.search}` : '/';
  const queues = all?.queues ?? mine?.queues;

  const header = (title?: string) => (
    <header className="sticky top-0 z-10 flex min-h-14 items-center gap-1 bg-stone-100/90 px-2 backdrop-blur-md lg:bg-surface/90 dark:bg-stone-950/90">
      <BackButton fallback={listUrl} className="lg:hidden" />
      <p className="muted min-w-0 flex-1 truncate pl-1 text-sm">{title}</p>
      <Link to={listUrl} className="btn btn-ghost btn-icon hidden lg:inline-flex" aria-label={t.detail.close}>
        <X className="size-5" />
      </Link>
    </header>
  );

  if (isPending) return header(t.common.loading);
  if (isError && !job) {
    return (
      <>
        {header()}
        {error instanceof ApiError && error.status === 404 ? (
          <EmptyState
            icon={FileQuestion}
            title={t.detail.notFound(params.id)}
            action={
              <Link to={listUrl} className="btn btn-secondary">
                {t.detail.toList}
              </Link>
            }
          >
            {t.detail.notFoundText}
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
  const withdraw = isOwner && job.status === 'queued';
  const deleteLabel = withdraw ? t.detail.withdraw : t.common.delete;
  const archived = CLOSED_STATUSES.includes(job.status);
  const purgeDate = filePurgeDate(job);
  const ownSliceable =
    slicesOwn && job.status === 'queued' ? job.files.filter((f) => isSliceableModel(f, formats)) : [];

  return (
    <article className="pb-8">
      <title>{`${job.title} · ${appName()}`}</title>
      {header(`#${job.id} · ${t.api.printer[job.printer]}`)}

      <div className="space-y-5 px-4 pt-2 lg:px-6">
        <div className={cn('ticket', job.status === 'done' && 'border-ok/60')}>
          <TicketStub
            job={job}
            queues={queues}
            percent={
              progress?.phase === 'printing' || progress?.phase === 'paused' ? progress.percent : undefined
            }
            className="w-24 [&_.place]:text-[42px]"
          />
          <div className="flex min-w-0 flex-1 flex-col gap-2 p-4">
            <StatusLight status={job.status} />
            <h1 className="text-[1.375rem] leading-tight font-semibold break-words hyphens-auto">
              {job.title}
            </h1>
            <div className="muted flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
              {!isOwner && (
                <span className="inline-flex items-center gap-1">
                  <User className="size-3.5" aria-hidden />
                  {t.detail.by} <span className="font-semibold text-ink-2">{job.user_name}</span>
                </span>
              )}
              <PrinterLabel printer={job.printer} />
              {job.via_api && <ApiLabel />}
              <DueLabel job={job} />
            </div>
            <p className="text-[15px] font-medium">{positionSentence(job, queues, t, isOwner)}</p>
          </div>
        </div>

        {/* The live camera for the owner with camera.own while the request prints and shortly after: above the card,
            which then shows the colour of the filament too. */}
        <RequestCamera job={job} user={user} progress={progress} />

        {slicesOwn && <OwnerSlicingCard requestId={job.id} sliceable={ownSliceable} />}
        {isAdmin && job.printer === '3d' && <AdminSlicedCard requestId={job.id} ownerId={job.user_id} />}

        {isAdmin && (
          <AdminJobPanel
            job={job}
            isFirst={job.queue_position === 1}
            isLast={job.queue_position !== null && job.queue_position === lastPosition}
          />
        )}

        <Section title={t.detail.description}>
          <p className="card p-4 break-words whitespace-pre-wrap">{job.description}</p>
        </Section>

        <Section title={t.detail.details}>
          <dl className="card divide-y divide-stone-200 dark:divide-stone-800">
            {detailRows(job, t).map((row) => (
              <div key={row.label} className="flex min-h-11 items-center justify-between gap-4 px-4 py-2">
                <dt className="muted text-sm">{row.label}</dt>
                <dd className="text-right font-medium">{row.value}</dd>
              </div>
            ))}
          </dl>
        </Section>

        {job.links.length > 0 && (
          <Section title={t.detail.links}>
            <ul className="card divide-y divide-stone-200 dark:divide-stone-800">
              {job.links.map((link) => (
                <li key={link.url}>
                  <a
                    href={link.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-12 items-center gap-3 px-4 py-2 hover:bg-stone-50 dark:hover:bg-stone-800/40"
                  >
                    <Link2 className="size-5 shrink-0 text-accent-ink" aria-hidden />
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

        <Section title={t.detail.files(job.files.length)}>
          {job.files.length > 0 ? (
            <FileList
              files={job.files}
              color={job.color_hex}
              printNow={
                sliceable
                  ? (file) => `/admin/job/${job.id}/slice/${file.id}`
                  : ownSliceable.length > 0
                    ? (file) => `/job/${job.id}/slice/${file.id}`
                    : null
              }
              formats={formats}
              actionLabel={sliceable ? undefined : t.userSlicing.slice}
              slicedHint={
                sliceable
                  ? t.slicing.alreadySliced
                  : slicesOwn && job.status === 'queued'
                    ? t.userSlicing.alreadySliced
                    : undefined
              }
            />
          ) : (
            <p className="muted card p-4 text-sm">{t.detail.noFiles}</p>
          )}
          {purgeDate && job.files.some((f) => !f.deleted_at) && (
            <p className="muted flex items-center gap-1.5 text-xs">
              <Archive className="size-3.5 shrink-0" aria-hidden />
              {t.detail.purgeNote(formatDate(purgeDate.toISOString().slice(0, 10)))}
            </p>
          )}
        </Section>

        {isAdmin && job.printer === '3d' && <MachineRecords jobId={job.id} machine={job.machine} />}

        <ActivityThread job={job} user={user} />

        {(editable || deletable) && (
          <div className="grid grid-cols-2 gap-2">
            {editable && (
              <Link
                to={`/job/${job.id}/edit`}
                className={cn('btn btn-secondary', !deletable && 'col-span-2')}
              >
                {t.detail.edit}
              </Link>
            )}
            {deletable && (
              <button
                type="button"
                className={cn('btn btn-secondary text-bad', !editable && 'col-span-2')}
                onClick={() => setConfirmDelete(true)}
                disabled={!online}
                title={online ? undefined : t.common.offlineHint}
              >
                {deleteLabel}
              </button>
            )}
          </div>
        )}
        {isOwner && !editable && job.status !== 'picked_up' && job.status !== 'rejected' && (
          <p className="muted text-sm">{t.detail.lockedHint}</p>
        )}

        <ul className="muted space-y-0.5 text-xs">
          {timeline(job, t).map((entry) => (
            <li key={entry}>{entry}</li>
          ))}
        </ul>
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title={withdraw ? t.detail.withdrawTitle : t.detail.deleteTitle}
        message={t.detail.deleteText({ title: job.title, withdraw, files: job.files.length, archived })}
        confirmLabel={deleteLabel}
        pending={remove.isPending}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() =>
          remove.mutate(job.id, {
            onSuccess: () => {
              setConfirmDelete(false);
              toast.success(withdraw ? t.detail.withdrawn(job.title) : t.detail.deleted(job.title));
              void navigate(listUrl, { replace: true });
            },
          })
        }
      />
    </article>
  );
}
