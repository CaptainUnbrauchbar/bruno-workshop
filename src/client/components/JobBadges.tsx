// Small building blocks for jobs: status light, printer, wanted-by date, the stub of the queue ticket.

import {
  Ban,
  Bot,
  CalendarClock,
  Check,
  CircleCheck,
  FileText,
  Hourglass,
  PackageCheck,
  type LucideIcon,
} from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import type { JobStatus, Printer as PrinterType } from '../../shared/jobs';
import type { Job, QueueSummary } from '../../shared/schemas';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { Printer3D } from './icons';
import { formatNumber, formatShortDate } from '../lib/format';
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

/** The status as a machine light: dot and word in capitals; the dot pulses while the request prints. */
export function StatusLight({
  status,
  children,
  className,
}: {
  status: JobStatus;
  /** Text instead of the name of the status. */
  children?: ReactNode;
  className?: string;
}) {
  const t = useT();
  return (
    <span className={cn('led', `led-${status}`, status === 'printing' && 'led-live', className)}>
      {children ?? t.api.status[status]}
    </span>
  );
}

const STUB_ICONS: Record<Exclude<JobStatus, 'printing'>, { icon: LucideIcon; tone: string }> = {
  queued: { icon: Hourglass, tone: 'text-ink-2' },
  done: { icon: CircleCheck, tone: 'text-ok' },
  picked_up: { icon: Check, tone: 'text-muted' },
  rejected: { icon: Ban, tone: 'text-bad' },
};

/**
 * Stub of the queue ticket: the place in large figures, the build plate while printing, otherwise the status.
 * With `percent` (the live progress of the print, where the page has it) the plate stands at that height
 * instead of filling in a loop; with `figure` the figure stands below it instead of the word.
 */
export function TicketStub({
  job,
  queues,
  percent,
  figure = false,
  className,
}: {
  job: Job;
  queues?: QueueSummary;
  percent?: number | null;
  figure?: boolean;
  className?: string;
}) {
  const t = useT();
  if (job.status === 'queued' && job.queue_position !== null) {
    const total = queues?.[job.printer].waiting;
    return (
      <div className={cn('ticket-stub', className)}>
        <span className="lbl">{t.jobs.placeShort}</span>
        <span className="place">{String(job.queue_position).padStart(2, '0')}</span>
        {total ? <span className="lbl">{t.jobs.ofTotal(total)}</span> : null}
      </div>
    );
  }
  if (job.status === 'printing') {
    return (
      <div className={cn('ticket-stub gap-1.5', className)}>
        {typeof percent === 'number' ? (
          <div className="plate" style={{ '--p': `${percent}%` } as CSSProperties} aria-hidden>
            <i />
          </div>
        ) : (
          <div className="plate plate-run" aria-hidden>
            <i />
          </div>
        )}
        {figure && typeof percent === 'number' ? (
          <span className="figure text-[15px] leading-none font-bold text-accent-ink">
            {t.requestProgress.percent(formatNumber(percent))}
          </span>
        ) : (
          <span className="lbl text-accent-ink">{t.jobs.stub.printing}</span>
        )}
      </div>
    );
  }
  const { icon: Icon, tone } = STUB_ICONS[job.status];
  return (
    <div className={cn('ticket-stub gap-1.5', tone, className)}>
      <Icon className="size-6" aria-hidden />
      <span className="lbl text-current">{t.jobs.stub[job.status]}</span>
    </div>
  );
}
