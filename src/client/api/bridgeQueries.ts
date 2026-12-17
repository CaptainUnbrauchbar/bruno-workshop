// React side of the bridge connection (admins only): the settings of this device, the health check, and the printer
// snapshot behind the printer view and the printer's navigation entry. The query keys hold neither the address nor
// the token.

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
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
import { startPrinterLive, type LiveState } from '../lib/printerLive';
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

// --- The live connection (WebSocket) --------------------------------------------------------------------------

// One connection at most (the printer view opens it). Its state is shared, so that the printer's navigation entry,
// which asks the same query, stops polling while the socket delivers.
let liveState: LiveState = 'off';
const liveListeners = new Set<() => void>();

function setLiveState(next: LiveState) {
  if (next === liveState) return;
  liveState = next;
  liveListeners.forEach((listener) => listener());
}

function subscribeLive(listener: () => void) {
  liveListeners.add(listener);
  return () => {
    liveListeners.delete(listener);
  };
}

/** The state of the live connection: `live` while it delivers, everything else means polling. */
export function usePrinterLiveState(): LiveState {
  return useSyncExternalStore(
    subscribeLive,
    () => liveState,
    () => 'off',
  );
}

/**
 * Keeps the live connection of the printer view (lib/printerLive.ts) open while the page is visible: every snapshot
 * it delivers goes into the query of `useBridgePrinter`, which polls only while the connection is not `live`. A
 * hidden page closes it and opens a new one (with a new ticket) when shown again.
 */
export function useBridgePrinterLive(settings: BridgeSettings | null, revision: number): LiveState {
  const queryClient = useQueryClient();
  const visible = useDocumentVisible();
  useEffect(() => {
    if (settings === null || !visible) return;
    let previous: LiveState = 'off';
    const live = startPrinterLive({
      url: settings.url,
      fetchTicket: async (signal) => (await bridgeApi.liveTicket(settings, { signal })).ticket,
      onSnapshot: (snapshot) => queryClient.setQueryData(bridgeKeys.printer(revision), snapshot),
      onState: (state) => {
        setLiveState(state);
        // The socket was the data path: ask once now instead of waiting for the next poll. After a refused token
        // or a snapshot this app cannot read the call shows the same error as always.
        if (previous === 'live' || state === 'stopped') {
          void queryClient.invalidateQueries({ queryKey: bridgeKeys.printer(revision) });
        }
        previous = state;
      },
    });
    return () => {
      live.stop();
      setLiveState('off');
    };
  }, [settings, revision, visible, queryClient]);
  return usePrinterLiveState();
}

/** The printer view: every 5 s while visible, every minute in a hidden tab. */
export const PRINTER_PAGE_POLL: PollPolicy = { every: PRINTER_POLL_MS.page, inBackground: true };
/** The navigation entry: every 30 s while visible, not at all in a hidden tab. */
export const PRINTER_NAV_POLL: PollPolicy = { every: PRINTER_POLL_MS.nav, inBackground: false };

/**
 * The printer snapshot of the bridge, polled (the live connection of `useBridgePrinterLive` replaces it while it works). Several components may ask with different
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
  const live = usePrinterLiveState() === 'live';
  return useQuery({
    queryKey: bridgeKeys.printer(revision),
    queryFn: ({ signal }) => {
      if (!settings) throw new Error('bridge not configured');
      return bridgeApi.printer(settings, { signal });
    },
    enabled: settings !== null,
    // The socket delivers while it is live: polling is the fallback only.
    refetchInterval: (query) =>
      live
        ? false
        : printerPollInterval({ visible, snapshot: query.state.data, error: query.state.error }, policy),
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
