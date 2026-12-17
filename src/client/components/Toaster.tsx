// Toasts at the bottom (on a phone above the search bar and the tab bar, on the desktop bottom right).

import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { useT } from '../i18n';
import { cn } from '../lib/cn';
import {
  dismissToast,
  getToasts,
  pauseToasts,
  resumeToasts,
  subscribeToasts,
  type Toast,
} from '../lib/toast';

const icons = { info: Info, success: CircleCheck, error: CircleAlert } as const;

function ToastView({ toast }: { toast: Toast }) {
  const t = useT();
  const Icon = icons[toast.tone];
  return (
    <div
      className={cn(
        'pointer-events-auto flex min-h-12 items-center gap-2 rounded-card py-1.5 pr-1.5 pl-3.5 text-sm shadow-pop',
        toast.tone === 'error'
          ? 'bg-(--bad-fill) text-white'
          : 'bg-stone-900 text-stone-50 dark:bg-stone-100 dark:text-stone-900',
      )}
    >
      <Icon className="size-5 shrink-0 opacity-80" aria-hidden />
      <p className="min-w-0 flex-1 py-1.5">{toast.message}</p>
      {toast.action && (
        <button
          type="button"
          className="btn btn-sm shrink-0 font-semibold text-accent-300 hover:bg-white/10 dark:text-accent-700 dark:hover:bg-black/5"
          onClick={() => {
            dismissToast(toast.id);
            toast.action?.onClick();
          }}
        >
          {toast.action.label}
        </button>
      )}
      <button
        type="button"
        className="btn btn-sm btn-icon shrink-0 opacity-70 hover:opacity-100"
        onClick={() => dismissToast(toast.id)}
        aria-label={t.common.dismissMessage}
      >
        <X className="size-4" />
      </button>
    </div>
  );
}

export function Toaster() {
  const toasts = useSyncExternalStore(subscribeToasts, getToasts);
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+var(--bottom-panel,0px)+0.5rem)] z-50 flex flex-col items-center gap-2 px-3 lg:inset-x-auto lg:right-6 lg:bottom-6 lg:w-96 lg:items-stretch lg:px-0"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className="w-full max-w-md"
          onPointerEnter={pauseToasts}
          onPointerLeave={resumeToasts}
          onFocus={pauseToasts}
          onBlur={resumeToasts}
        >
          <ToastView toast={t} />
        </div>
      ))}
    </div>
  );
}
