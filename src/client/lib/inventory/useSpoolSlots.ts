// The spools in the AMS slots for the inventory pages (to-do inventory-slot-badge): the bridge's slots through the
// printer view's own query, trusted only while fresh (lib/inventory/slotBadges.ts). Empty for everybody who has no
// bridge set up on this device (every non-admin), and whenever the bridge does not answer; nothing waits for it.

import { useEffect, useMemo, useState } from 'react';
import type { BridgeSlot } from '../../../shared/bridge';
import { useBridgeSettings, useBridgeSlots } from '../../api/bridgeQueries';
import { freshSlots, SLOT_BADGE_MAX_AGE_MS, spoolSlots } from './slotBadges';

/** How often the age of the last answer is looked at again while there is one. */
const CLOCK_MS = SLOT_BADGE_MAX_AGE_MS / 3;

/**
 * The current time, updated every `everyMs` while `active` and when the page is shown again, so that an answer that
 * grows old (the bridge stopped answering, the phone was locked) drops its badges.
 */
function useClock(active: boolean, everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, everyMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [active, everyMs]);
  return now;
}

/** For every spool that sits in a slot now, its slot; an empty map when that is not known. */
export function useSpoolSlots(): ReadonlyMap<number, BridgeSlot> {
  const { settings, revision } = useBridgeSettings();
  // No tray signature: the inventory has no printer snapshot; the query polls by itself (`slotsPollInterval`).
  const { data, dataUpdatedAt, errorUpdatedAt } = useBridgeSlots(settings, revision, '');
  const configured = settings !== null;
  const now = useClock(configured && data !== undefined, CLOCK_MS);
  return useMemo(
    () =>
      spoolSlots(
        freshSlots({ configured, data, dataUpdatedAt, errorUpdatedAt }, Math.max(now, dataUpdatedAt)),
      ),
    [configured, data, dataUpdatedAt, errorUpdatedAt, now],
  );
}
