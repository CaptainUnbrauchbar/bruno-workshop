// Length of both queues at a glance.

import { PRINTERS } from '../../shared/jobs';
import type { QueueSummary } from '../../shared/schemas';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import { PRINTER_ICONS, StatusLight } from './JobBadges';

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
          <div key={printer} className="card flex min-w-0 flex-col gap-2.5 p-3.5">
            <span className="lbl inline-flex items-center gap-1.5">
              <Icon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{t.api.printer[printer]}</span>
            </span>
            {stats ? (
              <>
                <StatusLight status={stats.printing > 0 ? 'printing' : 'done'}>
                  {stats.printing > 0 ? t.queueCards.printing(stats.printing) : t.queueCards.idle}
                </StatusLight>
                <span className="figure text-[13px] text-ink-2">
                  {stats.waiting} {t.queueCards.waiting(stats.waiting)}
                </span>
              </>
            ) : (
              <span className="muted text-sm">…</span>
            )}
          </div>
        );
      })}
    </div>
  );
}
