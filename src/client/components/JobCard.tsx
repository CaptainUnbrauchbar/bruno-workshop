// Card of a job in the lists. Admins get quick actions (next status, moving).

import { ArrowDown, ArrowUp, ChevronRight, LoaderCircle, MessageSquare, Paperclip, User } from 'lucide-react';
import { memo } from 'react';
import { Link } from 'react-router';
import { fileUrl, nextStatus } from '../../shared/jobs';
import type { Job, QueueSummary } from '../../shared/schemas';
import { useAdminUpdateJob, useMoveJob } from '../api/queries';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { formatRelative } from '../lib/format';
import { positionText } from '../lib/jobs';
import { useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { ApiLabel, DueLabel, PositionBox, PrinterLabel, STATUS_ICONS } from './JobBadges';

interface JobCardProps {
  job: Job;
  queues?: QueueSummary;
  /** Target on a tap, for example `/job/7` or `/admin/job/7`. */
  to: string;
  selected?: boolean;
  /** Show the name of the person (admin list). */
  showOwner?: boolean;
  /** Quick actions for admins. */
  adminActions?: boolean;
  /** First/last waiting job (disables the arrows). */
  isFirst?: boolean;
  isLast?: boolean;
}

function AdminActions({ job, isFirst, isLast }: { job: Job; isFirst?: boolean; isLast?: boolean }) {
  const t = useT();
  const update = useAdminUpdateJob();
  const move = useMoveJob();
  const online = useOnline();
  const next = nextStatus(job.status);
  const NextIcon = next ? STATUS_ICONS[next] : null;
  const busy = update.isPending || move.isPending;
  const title = online ? undefined : t.common.offlineHint;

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
              { onSuccess: () => toast.success(t.jobs.statusToast(job.title, t.api.status[next])) },
            )
          }
        >
          {update.isPending ? (
            <LoaderCircle className="size-4 animate-spin" aria-hidden />
          ) : (
            <NextIcon className="size-4" aria-hidden />
          )}
          {t.jobs.nextAction[job.status]}
        </button>
      )}
      {job.status === 'queued' && (
        <div className="ml-auto flex gap-2">
          <button
            type="button"
            className="btn btn-sm btn-secondary btn-icon"
            aria-label={t.jobs.moveUp}
            disabled={busy || !online || isFirst}
            title={title}
            onClick={() => move.mutate({ id: job.id, direction: 'up' })}
          >
            <ArrowUp className="size-4" />
          </button>
          <button
            type="button"
            className="btn btn-sm btn-secondary btn-icon"
            aria-label={t.jobs.moveDown}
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
  const t = useT();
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
          <p className="muted mt-0.5 text-sm">{positionText(job, queues, t)}</p>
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
                {t.jobs.newMessages(job.unread_count)}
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
        {/* The status is already in the left box and the text below; the right has only photo and arrow. */}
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
