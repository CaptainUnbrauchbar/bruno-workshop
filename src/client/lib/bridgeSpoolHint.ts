// The app tells the bridge when a filament spool changed (to-do `spool-copy-stale-weight`). The bridge keeps a copy
// of the app's spools and refreshes it every few minutes; the touch panel and the slots show the copy. So after a
// weighing, an adjustment, an edit, a delete, a booking assigned afterwards or an import, the admin's browser asks
// the bridge set up on this device to refresh its copy now (`POST /api/app-access/refresh`), and the new weight is
// on the panel within a second instead of after the bridge's next periodic refresh.
//
// A hint, not a promise: nothing waits for it and every failure is silent. A change made where no bridge is set up
// (another device, a script with an API token, a phone away from the bridge) reaches the bridge with its periodic
// refresh, as does every change for a bridge from before the route. Changes in quick succession (taps on +/−)
// become one call. The Worker never calls the bridge: it is the browser that already reads the printer.

import type { QueryClient } from '@tanstack/react-query';
import type { AuthStatus } from '../../shared/schemas';
import { bridgeApi } from '../api/bridge';
import { loadBridgeSettings, type BridgeSettings } from './bridge';

/**
 * The query keys this module reads and refreshes: `queryKeys.auth` of api/queries.ts and the prefixes of
 * `bridgeKeys.slots`/`bridgeKeys.spools` of api/bridgeQueries.ts. Spelled out, since both modules import this one
 * (directly or through api/queries.ts): change them together.
 */
export const SPOOL_HINT_KEYS = {
  auth: ['auth'],
  slots: ['bridge', 'slots'],
  spools: ['bridge', 'spools'],
} as const;

/** How long after the last change the bridge is told. */
export const SPOOL_HINT_DELAY_MS = 1_500;

export interface SpoolHintDeps {
  /** The bridge to tell, read when the hint goes out (signed out or no bridge on this device: `null`). */
  settings: () => BridgeSettings | null;
  send: (settings: BridgeSettings) => Promise<unknown>;
  /** After the bridge answered: its copy is fresh now. */
  onSent?: () => void;
  delayMs?: number;
}

export interface SpoolHint {
  /** A spool changed: the bridge is told once no further change came for `delayMs`. */
  changed(): void;
}

export function createSpoolHint({
  settings,
  send,
  onSent,
  delayMs = SPOOL_HINT_DELAY_MS,
}: SpoolHintDeps): SpoolHint {
  let timer: ReturnType<typeof setTimeout> | null = null;
  return {
    changed() {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        const target = settings();
        if (!target) return;
        send(target).then(
          () => onSent?.(),
          () => undefined,
        );
      }, delayMs);
    },
  };
}

const hints = new WeakMap<QueryClient, SpoolHint>();

/** The bridge of the signed-in admin on this device, as the query cache knows them. */
function bridgeOf(qc: QueryClient): BridgeSettings | null {
  const user = qc.getQueryData<AuthStatus>(SPOOL_HINT_KEYS.auth)?.user;
  return user?.role === 'admin' ? loadBridgeSettings(user.id) : null;
}

/** A filament spool changed in this app: tells the bridge set up on this device (see the top of this file). */
export function tellBridgeSpoolsChanged(qc: QueryClient): void {
  let hint = hints.get(qc);
  if (!hint) {
    hint = createSpoolHint({
      settings: () => bridgeOf(qc),
      send: (settings) => bridgeApi.refreshSpools(settings),
      onSent: () => {
        // The slots and the spool picker read the fresh copy.
        void qc.invalidateQueries({ queryKey: SPOOL_HINT_KEYS.slots });
        void qc.invalidateQueries({ queryKey: SPOOL_HINT_KEYS.spools });
      },
    });
    hints.set(qc, hint);
  }
  hint.changed();
}
