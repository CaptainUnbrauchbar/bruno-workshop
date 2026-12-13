// Kleine Bausteine für Aufträge: Status, Drucker, Wunschtermin, Platz in der Warteschlange.

import {
  Ban,
  Bot,
  Box,
  CalendarClock,
  Check,
  Hourglass,
  PackageCheck,
  Printer,
  type LucideIcon,
} from 'lucide-react';
import { describeDue, formatShortDate } from '../../shared/format';
import {
  PRINTER_LABELS,
  STATUS_LABELS,
  type JobStatus,
  type Printer as PrinterType,
} from '../../shared/jobs';
import type { Job } from '../../shared/schemas';
import { cn } from '../lib/cn';
import { dueTone } from '../lib/jobs';

export const STATUS_ICONS: Record<JobStatus, LucideIcon> = {
  queued: Hourglass,
  printing: Printer,
  done: PackageCheck,
  picked_up: Check,
  rejected: Ban,
};

export const PRINTER_ICONS: Record<PrinterType, LucideIcon> = { '3d': Box, paper: Printer };

export function StatusBadge({ status, className }: { status: JobStatus; className?: string }) {
  const Icon = STATUS_ICONS[status];
  return (
    <span className={cn('badge', `badge-${status}`, className)}>
      <Icon className={cn('size-3.5', status === 'printing' && 'animate-pulse')} aria-hidden />
      {STATUS_LABELS[status]}
    </span>
  );
}

export function PrinterLabel({ printer, className }: { printer: PrinterType; className?: string }) {
  const Icon = PRINTER_ICONS[printer];
  return (
    <span className={cn('inline-flex items-center gap-1', className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {PRINTER_LABELS[printer]}
    </span>
  );
}

/** Über ein API-Token eingereicht (nachrangig in der Warteschlange). */
export function ApiLabel({ className }: { className?: string }) {
  return (
    <span
      className={cn('inline-flex items-center gap-1', className)}
      title="Über die API eingereicht – Aufträge aus der App haben Vorrang"
    >
      <Bot className="size-3.5 shrink-0" aria-hidden />
      per API
    </span>
  );
}

export function DueLabel({ job, long = false }: { job: Pick<Job, 'needed_by' | 'status'>; long?: boolean }) {
  if (!job.needed_by) return null;
  const tone = dueTone(job);
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1',
        tone === 'overdue' && 'font-semibold text-red-700 dark:text-red-400',
        tone === 'soon' && 'font-semibold text-amber-700 dark:text-amber-400',
      )}
    >
      <CalendarClock className="size-3.5 shrink-0" aria-hidden />
      bis {formatShortDate(job.needed_by)}
      {long && tone && <span className="font-normal">({describeDue(job.needed_by)})</span>}
    </span>
  );
}

/** Großes Kästchen links in der Card: Platz in der Schlange oder Status-Symbol. */
export function PositionBox({ job, className }: { job: Job; className?: string }) {
  const base = 'flex shrink-0 flex-col items-center justify-center rounded-xl text-center';
  if (job.status === 'queued' && job.queue_position !== null) {
    return (
      <div
        className={cn(
          base,
          'bg-accent-100 text-accent-900 dark:bg-accent-950 dark:text-accent-200',
          className,
        )}
      >
        <span className="text-[0.65rem] leading-none font-semibold tracking-wide uppercase opacity-70">
          Platz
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
