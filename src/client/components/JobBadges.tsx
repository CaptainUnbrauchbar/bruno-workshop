// Small building blocks for jobs: status, printer, wanted-by date, place in the queue.

import {
  Ban,
  Bot,
  CalendarClock,
  Check,
  FileText,
  Hourglass,
  PackageCheck,
  type LucideIcon,
} from 'lucide-react';
import type { JobStatus, Printer as PrinterType } from '../../shared/jobs';
import type { Job } from '../../shared/schemas';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { Printer3D } from './icons';
import { formatShortDate } from '../lib/format';
import { describeDue, dueTone } from '../lib/jobs';

export const STATUS_ICONS: Record<JobStatus, LucideIcon> = {
  queued: Hourglass,
  printing: Printer3D,
  done: PackageCheck,
  picked_up: Check,
  rejected: Ban,
};

// The 3D printer is the main device; paper printing is secondary and gets a plain document, never a printer.
export const PRINTER_ICONS: Record<PrinterType, LucideIcon> = { '3d': Printer3D, paper: FileText };

export function StatusBadge({ status, className }: { status: JobStatus; className?: string }) {
  const t = useT();
  const Icon = STATUS_ICONS[status];
  return (
    <span className={cn('badge', `badge-${status}`, className)}>
      <Icon className={cn('size-3.5', status === 'printing' && 'animate-pulse')} aria-hidden />
      {t.api.status[status]}
    </span>
  );
}

export function PrinterLabel({ printer, className }: { printer: PrinterType; className?: string }) {
  const t = useT();
  const Icon = PRINTER_ICONS[printer];
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {t.api.printer[printer]}
    </span>
  );
}

/** Submitted with an API token (lower priority in the queue). */
export function ApiLabel({ className }: { className?: string }) {
  const t = useT();
  return (
    <span className={cn('inline-flex items-center gap-1', className)} title={t.jobs.viaApiTitle}>
      <Bot className="size-3.5 shrink-0" aria-hidden />
      {t.jobs.viaApi}
    </span>
  );
}

export function DueLabel({ job, long = false }: { job: Pick<Job, 'needed_by' | 'status'>; long?: boolean }) {
  const t = useT();
  if (!job.needed_by) return null;
  const tone = dueTone(job);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1',
        tone === 'overdue' && 'font-semibold text-bad',
        tone === 'soon' && 'font-semibold text-warn',
      )}
    >
      <CalendarClock className="size-3.5 shrink-0" aria-hidden />
      {t.jobs.dueBy(formatShortDate(job.needed_by))}
      {long && tone && <span className="font-normal">({describeDue(job.needed_by, t)})</span>}
    </span>
  );
}

/** Large box on the left of the card: place in the queue or the status icon. */
export function PositionBox({ job, className }: { job: Job; className?: string }) {
  const t = useT();
  const base = 'flex shrink-0 flex-col items-center justify-center rounded-xl text-center';
  if (job.status === 'queued' && job.queue_position !== null) {
    return (
      <div className={cn(base, 'bg-accent-soft text-accent-ink', className)}>
        <span className="text-[0.65rem] leading-none font-semibold tracking-wide uppercase opacity-70">
          {t.jobs.placeShort}
        </span>
        <span className="text-2xl leading-tight font-bold tabular-nums">{job.queue_position}</span>
      </div>
    );
  }
  const Icon = STATUS_ICONS[job.status];
  return (
    <div className={cn(base, `badge-${job.status}`, className)} aria-hidden>
      <Icon className={cn('size-6', job.status === 'printing' && 'animate-pulse')} />
    </div>
  );
}
