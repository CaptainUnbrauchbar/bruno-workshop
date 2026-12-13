// Card eines Auftrags in den Listen. Admins bekommen Schnellaktionen (nächster Status, verschieben).

import { ArrowDown, ArrowUp, ChevronRight, LoaderCircle, MessageSquare, Paperclip, User } from 'lucide-react';
import { memo } from 'react';
import { Link } from 'react-router';
import { formatRelative } from '../../shared/format';
import { NEXT_STATUS_ACTION, STATUS_LABELS, fileUrl, nextStatus } from '../../shared/jobs';
import type { Job, QueueSummary } from '../../shared/schemas';
import { useAdminUpdateJob, useMoveJob } from '../api/queries';
import { cn } from '../lib/cn';
import { positionText } from '../lib/jobs';
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { ApiLabel, DueLabel, PositionBox, PrinterLabel, STATUS_ICONS } from './JobBadges';

interface JobCardProps {
  job: Job;
  queues?: QueueSummary;
  /** Ziel beim Antippen, z. B. `/job/7` oder `/admin/job/7`. */
  to: string;
  selected?: boolean;
  /** Name der Person anzeigen (Admin-Liste). */
  showOwner?: boolean;
  /** Schnellaktionen für Admins. */
  adminActions?: boolean;
  /** Erster/letzter wartender Auftrag (Pfeile deaktivieren). */
  isFirst?: boolean;
  isLast?: boolean;
}

function AdminActions({ job, isFirst, isLast }: { job: Job; isFirst?: boolean; isLast?: boolean }) {
  const update = useAdminUpdateJob();
  const move = useMoveJob();
  const online = useOnline();
  const next = nextStatus(job.status);
  const NextIcon = next ? STATUS_ICONS[next] : null;
  const busy = update.isPending || move.isPending;
  const title = online ? undefined : OFFLINE_HINT;

  return (
    <div className="flex items-center gap-2 border-t border-stone-200 px-3 py-2 dark:border-stone-800">
      {next && NextIcon && (
        <button
          type="button"
          className="btn btn-sm btn-tonal"
          disabled={busy || !online}
          title={title}
          onClick={() =>
            update.mutate(
              { id: job.id, patch: { status: next } },
              { onSuccess: () => toast.success(`„${job.title}“: ${STATUS_LABELS[next]}`) },
            )
          }
        >
          {update.isPending ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden />
          ) : (
            <NextIcon className="size-4" aria-hidden />
          )}
          {NEXT_STATUS_ACTION[job.status]}
        </button>
      )}
      {job.status === 'queued' && (
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            className="btn btn-sm btn-secondary btn-icon"
            aria-label="Einen Platz nach vorn"
            disabled={busy || !online || isFirst}
            title={title}
            onClick={() => move.mutate({ id: job.id, direction: 'up' })}
          >
            <ArrowUp className="size-4" />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-secondary btn-icon"
            aria-label="Einen Platz nach hinten"
            disabled={busy || !online || isLast}
            title={title}
            onClick={() => move.mutate({ id: job.id, direction: 'down' })}
          >
            <ArrowDown className="size-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export const JobCard = memo(function JobCard({
  job,
  queues,
  to,
  selected = false,
  showOwner = false,
  adminActions = false,
  isFirst,
  isLast,
}: JobCardProps) {
  const thumb = job.files.find((f) => f.kind === 'image' && !f.deleted_at);
  const liveFiles = job.files.filter((f) => !f.deleted_at).length;
  const done = job.status === 'done';
  return (
    <article
      className={cn(
        'card flex flex-col overflow-hidden',
        done && 'ring-2 ring-emerald-400/70 dark:ring-emerald-600/70',
        selected && 'ring-2 ring-accent-400 dark:ring-accent-400',
        (job.status === 'picked_up' || job.status === 'rejected') && 'opacity-80',
      )}
      aria-current={selected ? 'true' : undefined}
    >
      <Link to={to} className="flex flex-1 gap-3 p-3 hover:bg-stone-50 dark:hover:bg-stone-800/40">
        <PositionBox job={job} className="size-14" />
        <div className="min-w-0 flex-1">
          <h3 className="line-clamp-2 leading-snug font-semibold break-words hyphens-auto">{job.title}</h3>
          <p className="muted mt-0.5 text-sm">{positionText(job, queues)}</p>
          <div className="muted mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            {showOwner && (
              <span className="inline-flex items-center gap-1 font-semibold text-stone-700 dark:text-stone-300">
                <User className="size-3.5" aria-hidden />
                {job.user_name}
              </span>
            )}
            <PrinterLabel printer={job.printer} />
            {job.via_api && <ApiLabel />}
            {job.quantity > 1 && <span className="font-semibold">× {job.quantity}</span>}
            {liveFiles > 0 && (
              <span className="inline-flex items-center gap-1">
                <Paperclip className="size-3.5" aria-hidden />
                {liveFiles}
              </span>
            )}
            <DueLabel job={job} />
            {job.unread_count > 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-accent-400 px-2 py-0.5 font-semibold text-stone-950">
                <MessageSquare className="size-3.5" aria-hidden />
                {job.unread_count === 1 ? '1 neue Nachricht' : `${job.unread_count} neue Nachrichten`}
              </span>
            ) : (
              job.comment_count > 0 && (
                <span className="inline-flex items-center gap-1">
                  <MessageSquare className="size-3.5" aria-hidden />
                  {job.comment_count}
                </span>
              )
            )}
            <span>{formatRelative(job.created_at)}</span>
          </div>
        </div>
        {/* Der Status steckt schon in der Box links und im Text darunter; rechts nur Foto und Pfeil. */}
        <div className="flex shrink-0 flex-col items-end justify-between gap-2">
          {thumb && (
            <img
              src={fileUrl(thumb)}
              alt=""
              loading="lazy"
              decoding="async"
              className="size-12 rounded-lg bg-stone-200 object-cover dark:bg-stone-800"
            />
          )}
          <ChevronRight className="muted mt-auto size-5" aria-hidden />
        </div>
      </Link>
      {adminActions && <AdminActions job={job} isFirst={isFirst} isLast={isLast} />}
    </article>
  );
});
