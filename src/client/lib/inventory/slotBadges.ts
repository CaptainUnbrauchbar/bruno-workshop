// Which AMS slot a spool of the inventory sits in (to-do inventory-slot-badge), DOM-free. The bridge keeps the
// assignments; the app's server never asks it. The admin's browser does, with the same client and query as the
// printer view (`useBridgeSlots`), and the inventory joins the answer with its items by id: a slot's
// `assignment.spool_id` is the id of the filament item.
//
// No bridge set up, no admin, the bridge away, an old bridge without the slot API: no badge and no error. A badge is
// shown only while the slots are fresh, so that an answer from minutes ago never looks like the state of now.

import type { BridgeSlot, BridgeSlotList } from '../../../shared/bridge';
import type { Item } from '../../../shared/inventory/schemas';
import type { Messages } from '../../i18n';
import { isExternalSlot, slotLabel, slotsBySpool, sourceText } from '../slots';

/**
 * The slots are shown as fact for this long after the bridge's last answer. The query is asked every 10 s without
 * the live connection and every 30 s with it (lib/slots.ts `SLOTS_POLL_MS`), so a fresh answer always comes in time;
 * a bridge that stops answering drops the badges at its first failed answer, or at the latest after this.
 */
export const SLOT_BADGE_MAX_AGE_MS = 45_000;

/** What the badges need of the slots query (`useQuery` of `useBridgeSlots`). */
export interface SlotsQueryState {
  /** A bridge is set up on this device for the signed-in admin (`useBridgeSettings`); never for anybody else. */
  configured: boolean;
  data: BridgeSlotList | undefined;
  /** When the last answer came, 0 for never. */
  dataUpdatedAt: number;
  /** When the last request failed, 0 for never. */
  errorUpdatedAt: number;
}

/**
 * The slots to show at `now`, or `null` when there are none to trust: no bridge set up (a cached answer outlives the
 * settings), never answered, failed since, or too old.
 */
export function freshSlots(state: SlotsQueryState, now: number): readonly BridgeSlot[] | null {
  if (!state.configured || !state.data || state.dataUpdatedAt === 0) return null;
  if (state.errorUpdatedAt > state.dataUpdatedAt) return null;
  if (now - state.dataUpdatedAt > SLOT_BADGE_MAX_AGE_MS) return null;
  return state.data.slots;
}

/**
 * For every spool that sits in a slot, its slot: the assigned ones, except in a slot the printer reports empty (the
 * spool was pulled out and the bridge has not ended the assignment yet).
 */
export function spoolSlots(slots: readonly BridgeSlot[] | null): Map<number, BridgeSlot> {
  if (!slots) return new Map();
  return slotsBySpool(slots.filter((slot) => slot.present !== false));
}

type ItemKey = Pick<Item, 'id' | 'item_type'>;

/** The slot of an item, or `null`: only filament sits in a slot. */
export function itemSlot(item: ItemKey, bySpool: ReadonlyMap<number, BridgeSlot>): BridgeSlot | null {
  return item.item_type === 'filament' ? (bySpool.get(item.id) ?? null) : null;
}

/** A slot badge's text: `label` on the badge, `name` as the printer view names the slot (title, screen reader). */
export interface SlotBadgeText {
  label: string;
  name: string;
}

/**
 * The text of the badge of `slot`: the slot as the printer view and the panel name it (`slotLabel`: `A1`, `B2`,
 * `HT1`, `External`), on the badge itself the external holder as `Ext`, as the queue's filament chips write it, so
 * that the badge leaves a phone-wide card's location line room.
 */
export function slotBadgeText(slot: BridgeSlot, t: Messages): SlotBadgeText {
  const name = slotLabel(slot, t);
  return { label: isExternalSlot(slot) ? t.bridgeQueue.slotExternal : name, name };
}

/** The join of the list: the badge of every item of `items` that sits in a slot, keyed by item id. */
export function slotBadges(
  items: readonly ItemKey[] | undefined,
  bySpool: ReadonlyMap<number, BridgeSlot>,
  t: Messages,
): Map<number, SlotBadgeText> {
  const badges = new Map<number, SlotBadgeText>();
  if (bySpool.size === 0) return badges;
  for (const item of items ?? []) {
    const slot = itemSlot(item, bySpool);
    if (slot) badges.set(item.id, slotBadgeText(slot, t));
  }
  return badges;
}

/**
 * The detail page's line beside the badge: since when the spool sits in the slot and how it came there, the time
 * first, as it is the part a phone-wide line keeps. `relative` formats the time (`formatRelative`). Whether the AMS
 * has read the spool yet stays in the printer view's slot sheet, which can explain it.
 */
export function slotDetailText(slot: BridgeSlot, t: Messages, relative: (iso: string) => string): string {
  if (!slot.assignment) return '';
  return [
    t.slots.assignedSince(relative(slot.assignment.assigned_at)),
    sourceText(slot.assignment.source, t),
  ].join(' · ');
}
