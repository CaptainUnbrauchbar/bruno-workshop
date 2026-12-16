// React side of the bridge connection (admins only): the settings of this device, the health check, and the printer
// snapshot behind the printer view and the printer's navigation entry. The query keys hold neither the address nor
// the token.

import { useQuery } from '@tanstack/react-query';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  bridgeSettingsChangedElsewhere,
  bridgeSettingsRevision,
  forgetBridgeSettings,
  loadBridgeSettings,
  saveBridgeSettings,
  subscribeBridgeSettings,
  type BridgeSettings,
} from '../lib/bridge';
import type { PrinterSnapshot } from '../../shared/bridge';
import { printerPollInterval, PRINTER_POLL_MS, statusFromPrinter, type PollPolicy } from '../lib/printer';
import { bridgeApi, bridgeStatus, type BridgeStatus } from './bridge';
import { useCurrentUser } from './queries';

export const bridgeKeys = {
  all: ['bridge'] as const,
  health: (revision: number) => ['bridge', 'health', revision] as const,
  printer: (revision: number) => ['bridge', 'printer', revision] as const,
};

/** How often the status light asks the bridge while the app is open. */
const HEALTH_REFRESH_MS = 60_000;

function subscribe(listener: () => void) {
  const unsubscribe = subscribeBridgeSettings(listener);
  // Another tab of the app saved or removed the settings.
  const onStorage = (event: StorageEvent) => bridgeSettingsChangedElsewhere(event.key);
  window.addEventListener('storage', onStorage);
  return () => {
    unsubscribe();
    window.removeEventListener('storage', onStorage);
  };
}

/** The bridge settings of the signed-in admin on this device; `null` for everybody else and when there are none. */
export function useBridgeSettings() {
  const user = useCurrentUser();
  const revision = useSyncExternalStore(subscribe, bridgeSettingsRevision, () => 0);
  const userId = user?.role === 'admin' ? user.id : null;
  // Read again after every save or removal (`revision`).
  const settings = useMemo(() => (userId === null ? null : loadBridgeSettings(userId)), [userId, revision]);
  const save = useCallback(
    (next: BridgeSettings) => userId !== null && saveBridgeSettings(userId, next),
    [userId],
  );
  return { settings, revision, save, remove: forgetBridgeSettings };
}

/**
 * Health check of the bridge for the status light, every minute while the app is open. The key carries the
 * revision of the settings (a counter), so a change starts a fresh check with the new ones.
 */
export function useBridgeHealth(settings: BridgeSettings | null, revision: number) {
  return useQuery({
    queryKey: bridgeKeys.health(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.health(settings, { signal });
    },
    enabled: settings !== null,
    refetchInterval: HEALTH_REFRESH_MS,
    staleTime: 30_000,
    retry: false,
    // The bridge is not behind the service worker: offline it is simply unreachable.
    networkMode: 'always',
  });
}

function subscribeVisibility(listener: () => void) {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

/** Whether the page is visible (not a hidden tab, not a locked phone). */
function useDocumentVisible(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === 'visible',
    () => true,
  );
}

/** The printer view: every 5 s while visible, every minute in a hidden tab. */
export const PRINTER_PAGE_POLL: PollPolicy = { every: PRINTER_POLL_MS.page, inBackground: true };
/** The navigation entry: every 30 s while visible, not at all in a hidden tab. */
export const PRINTER_NAV_POLL: PollPolicy = { every: PRINTER_POLL_MS.nav, inBackground: false };

/**
 * The printer snapshot of the bridge, polled (no WebSocket yet). Several components may ask with different
 * policies: they share one query, and the fastest decides how often it is fetched. The interval follows the
 * visibility of the page and the last answer (lib/printer.ts, `printerPollInterval`); a failed call keeps the last
 * snapshot in `data`.
 */
export function useBridgePrinter(
  settings: BridgeSettings | null,
  revision: number,
  policy: PollPolicy = PRINTER_PAGE_POLL,
) {
  const visible = useDocumentVisible();
  return useQuery({
    queryKey: bridgeKeys.printer(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.printer(settings, { signal });
    },
    enabled: settings !== null,
    refetchInterval: (query) =>
      printerPollInterval({ visible, snapshot: query.state.data, error: query.state.error }, policy),
    refetchIntervalInBackground: policy.inBackground,
    staleTime: 2_000,
    retry: false,
    networkMode: 'always',
  });
}

/**
 * For the printer's navigation entry: the bridge's status and the latest snapshot. The status comes from the printer
 * snapshot once it has been asked (it is fetched more often and also tells a refused admin token apart), before
 * that from the health check.
 */
export function usePrinterNav(): {
  status: BridgeStatus;
  snapshot: PrinterSnapshot | undefined;
} {
  const { settings, revision } = useBridgeSettings();
  const health = useBridgeHealth(settings, revision);
  const printer = useBridgePrinter(settings, revision, PRINTER_NAV_POLL);
  const configured = settings !== null;
  const status =
    printer.data !== undefined || printer.error
      ? statusFromPrinter(configured, printer.data, printer.error)
      : bridgeStatus(configured, health.data, health.error);
  return { status, snapshot: printer.data };
}
