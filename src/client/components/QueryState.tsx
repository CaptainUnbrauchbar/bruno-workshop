import { CircleAlert } from 'lucide-react';
import { errorMessage } from '../api/client';
import { useT } from '../i18n';
import { cn } from '../lib/cn';

interface CardSkeletonsProps {
  count?: number;
  label?: string;
  /** Taller cards with a row of controls below the text, as in the inventory list. */
  tall?: boolean;
}

export function CardSkeletons({ count = 4, label, tall = false }: CardSkeletonsProps) {
  const t = useT();
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className={cn('card animate-pulse p-3', tall ? 'h-40' : 'h-28')} aria-hidden>
          <div className="flex gap-3">
            <div className="size-14 rounded-xl bg-stone-200 dark:bg-stone-800" />
            <div className="flex-1 space-y-2 pt-1">
              <div className="h-4 w-3/4 rounded bg-stone-200 dark:bg-stone-800" />
              <div className="h-3 w-1/2 rounded bg-stone-200 dark:bg-stone-800" />
            </div>
          </div>
          {tall && <div className="mt-6 h-12 rounded-xl bg-stone-100 dark:bg-stone-800/60" />}
        </div>
      ))}
      <span className="sr-only">{label ?? t.app.loadingJobs}</span>
    </>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const t = useT();
  return (
    <div role="alert" className="flex flex-col items-center px-6 py-14 text-center">
      <CircleAlert className="mb-3 size-10 text-red-600 dark:text-red-400" aria-hidden />
      <h2 className="text-lg font-semibold">{t.common.loadFailed}</h2>
      <p className="muted mt-1 max-w-sm text-sm">{errorMessage(error)}</p>
      {onRetry && (
        <button type="button" className="btn btn-secondary mt-5" onClick={onRetry}>
          {t.common.retry}
        </button>
      )}
    </div>
  );
}
