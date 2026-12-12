// Online-Status des Browsers als React-Hook. Schreib-Aktionen sind offline deaktiviert.

import { useSyncExternalStore } from 'react';

function subscribe(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

export function useOnline(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
}

/** Tooltip/Erklärung für deaktivierte Schreib-Buttons. */
export const OFFLINE_HINT = 'Offline – Änderungen brauchen eine Verbindung.';
