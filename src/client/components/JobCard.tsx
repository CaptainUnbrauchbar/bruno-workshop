// A job in the lists: an open one as a queue ticket (stub with the place, status light), a closed one as a plain
// row. Admins get quick actions (next status, moving). The title link covers the whole ticket.

import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  LoaderCircle,
  MessageSquare,
  PackageCheck,
  Paperclip,
  Play,
  User,
  type LucideIcon,
} from 'lucide-react';
import { memo } from 'react';
import { Link } from 'react-router';
import { fileUrl, nextStatus, type JobStatus } from '../../shared/jobs';
import type { Job, QueueSummary } from '../../shared/schemas';
import { useAdminUpdateJob, useMoveJob } from '../api/queries';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { formatRelative } from '../lib/format';
import { displayColor, displayMaterial } from '../lib/jobs';
import { useOnline } from '../lib/online';
import { toast } from '../lib/toast';
import { ApiLabel, DueLabel, PrinterLabel, StatusLight, TicketStub } from './JobBadges';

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

/** Icon of the quick action that leads to this status. */
const NEXT_ICONS: Partial<Record<JobStatus, LucideIcon>> = {
  printing: Play,
  done: Check,
  picked_up: PackageCheck,
};

function AdminActions({ job, isFirst, isLast }: { job: Job; isFirst?: boolean; isLast?: boolean }) {
  const t = useT();
  const update = useAdminUpdateJob();
  const move = useMoveJob();
  const online = useOnline();
  const next = nextStatus(job.status);
  const NextIcon = next ? NEXT_ICONS[next] : null;
  const busy = update.isPending || move.isPending;
  const title = online ? undefined : t.common.offlineHint;

  return (
    // A container: in a narrow card (the split list beside the detail pane) the icon of the main action goes first,
    // then the arrows wrap below it; the main action never shrinks into its own text.
    <div className="@container relative flex flex-wrap items-center gap-2 border-t border-line px-3 py-2">
      {next && NextIcon && (
        <button
          type="button"
          className="btn btn-sm btn-tonal max-w-full shrink-0"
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
            <LoaderCircle className="size-4 shrink-0 animate-spin @max-[134px]:hidden" aria-hidden />
          ) : (
            <NextIcon className="size-4 shrink-0 @max-[134px]:hidden" aria-hidden />
          )}
          <span className="truncate">{t.jobs.nextAction[job.status]}</span>
        </button>
      )}
      {job.status === 'queued' && (
        <div className="ml-auto flex shrink-0 gap-2">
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
  const material =
    job.printer === '3d'
      ? [job.material && displayMaterial(job.material, t), job.color && displayColor(job.color, t)]
          .filter(Boolean)
          .join(' · ')
      : '';

  if (job.status === 'picked_up' || job.status === 'rejected') {
    return (
      <article className={cn('card overflow-hidden', selected && 'ring-2 ring-mark')}>
        <Link
          to={to}
          aria-current={selected ? 'true' : undefined}
          className="flex min-h-15 items-center gap-3 px-4 py-2.5 hover:bg-raised"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="truncate font-medium">{job.title}</span>
            <StatusLight status={job.status} />
          </span>
          {showOwner && <span className="muted shrink-0 text-sm">{job.user_name}</span>}
          <span className="figure muted shrink-0 text-xs">{formatRelative(job.status_changed_at)}</span>
          <ChevronRight className="muted size-5 shrink-0" aria-hidden />
        </Link>
      </article>
    );
  }

  return (
    <article
      className={cn(
        'ticket relative transition-colors hover:border-line-strong has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-focus',
        // The live card: a mark border and an accent-soft column.
        job.status === 'printing' && 'ticket-live hover:border-mark',
        selected && 'ring-2 ring-mark',
      )}
    >
      <TicketStub job={job} queues={queues} />
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex flex-1 gap-3 py-3 pr-3 pl-3.5">
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <StatusLight status={job.status} />
            <h3 className="line-clamp-2 leading-snug font-semibold break-words hyphens-auto">
              <Link
                to={to}
                aria-current={selected ? 'true' : undefined}
                className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
              >
                {job.title}
              </Link>
            </h3>
            <div className="muted flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
              {showOwner && (
                <span className="inline-flex items-center gap-1 font-semibold text-ink-2">
                  <User className="size-3.5" aria-hidden />
                  {job.user_name}
                </span>
              )}
              <PrinterLabel printer={job.printer} />
              {material && <span>{material}</span>}
              {job.via_api && <ApiLabel />}
              {job.quantity > 1 && <span className="figure font-semibold">× {job.quantity}</span>}
              {liveFiles > 0 && (
                <span className="inline-flex items-center gap-1">
                  <Paperclip className="size-3.5" aria-hidden />
                  {liveFiles}
                </span>
              )}
              <DueLabel job={job} />
              {job.unread_count > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-control bg-accent-soft px-2 py-0.5 font-semibold text-accent-ink">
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
          <div className="flex shrink-0 flex-col items-end justify-between gap-2">
            {thumb && (
              <img
                src={fileUrl(thumb)}
                alt=""
                loading="lazy"
                decoding="async"
                className="size-12 rounded-lg bg-sunk object-cover"
              />
            )}
            <ChevronRight className="muted mt-auto size-5" aria-hidden />
          </div>
        </div>
        {adminActions && <AdminActions job={job} isFirst={isFirst} isLast={isLast} />}
      </div>
    </article>
  );
});
