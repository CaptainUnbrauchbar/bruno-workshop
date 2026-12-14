// Notices at the top edge: “New version available” (service worker) and “Offline”.

import { RefreshCw, WifiOff, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { useT } from '../i18n';
import { useOnline } from '../lib/online';

const HOUR = 60 * 60 * 1000;

export function UpdatePrompt() {
  const t = useT();
  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_url, registration) {
      // If the app stays open for long (installed PWA), check for updates every hour.
      if (registration) window.setInterval(() => void registration.update(), HOUR);
    },
  });

  if (!needRefresh) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-3 top-3 z-50 flex items-center gap-3 rounded-2xl bg-stone-900 py-2 pr-2 pl-4 text-white shadow-lg lg:right-6 lg:left-auto lg:w-96 print:hidden dark:bg-stone-100 dark:text-stone-900"
    >
      <span className="min-w-0 flex-1 text-sm font-medium">{t.app.updateAvailable}</span>
      <button
        type="button"
        className="btn btn-sm bg-accent-400 text-stone-950 hover:bg-accent-300"
        onClick={() => void updateServiceWorker(true)}
      >
        <RefreshCw className="size-4" aria-hidden />
        {t.app.updateReload}
      </button>
      <button
        type="button"
        className="btn btn-icon btn-ghost text-inherit"
        onClick={() => setNeedRefresh(false)}
        aria-label={t.common.later}
      >
        <X className="size-5" />
      </button>
    </div>
  );
}

export function OfflineBanner() {
  const t = useT();
  const online = useOnline();
  if (online) return null;
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-2 bg-stone-800 px-4 py-2 text-center text-sm text-white print:hidden dark:bg-stone-200 dark:text-stone-900"
    >
      <WifiOff className="size-4 shrink-0" aria-hidden />
      {t.app.offlineBanner}
    </div>
  );
}
