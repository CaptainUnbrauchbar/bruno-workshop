// Länge beider Warteschlangen auf einen Blick.

import { PRINTERS } from '../../shared/jobs';
import type { QueueSummary } from '../../shared/schemas';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { PRINTER_ICONS } from './JobBadges';

export function QueueSummaryCards({
  queues,
  className,
}: {
  queues: QueueSummary | undefined;
  className?: string;
}) {
  const t = useT();
  return (
    <div className={cn('grid grid-cols-2 gap-3', className)}>
      {PRINTERS.map((printer) => {
        const Icon = PRINTER_ICONS[printer];
        const stats = queues?.[printer];
        return (
          <div key={printer} className="card flex items-center gap-3 p-3">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-stone-100 dark:bg-stone-800">
              <Icon className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="muted truncate text-xs font-medium">{t.api.printer[printer]}</p>
              {stats ? (
                <>
                  <p className="leading-tight font-bold">
                    <span className="text-xl tabular-nums">{stats.waiting}</span>{' '}
                    <span className="text-sm">{t.queueCards.waiting(stats.waiting)}</span>
                  </p>
                  <p className="muted text-xs">
                    {stats.printing > 0 ? t.queueCards.printing(stats.printing) : t.queueCards.idle}
                  </p>
                </>
              ) : (
                <p className="muted text-sm">…</p>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
