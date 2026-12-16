// React side of the bridge connection (admins only): the settings of this device and the health check behind the
// status light. The query keys hold neither the address nor the token.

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
import { bridgeApi, bridgeStatus, type BridgeStatus } from './bridge';
import { useCurrentUser } from './queries';

export const bridgeKeys = {
  all: ['bridge'] as const,
  health: (revision: number) => ['bridge', 'health', revision] as const,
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

/** Status light: connected, not set up, token refused, unreachable, or checking. */
export function useBridgeStatus(): { status: BridgeStatus; settings: BridgeSettings | null } {
  const { settings, revision } = useBridgeSettings();
  const health = useBridgeHealth(settings, revision);
  return { status: bridgeStatus(settings !== null, health.data, health.error), settings };
}
