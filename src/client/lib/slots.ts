// The spools in the AMS slots (AP-33, admins), DOM-free: which slot is which, what a tile shows under the printer's
// values, whether a slot may take a spool now (the bridge's own checks, so that a button can say why not before the
// bridge refuses), the spool picker's filter and order, the progress of an assignment and the K-profile outcome.
// The bridge decides in the end: every refusal it answers is shown as it words it. The grams left on a spool come
// from this app's own inventory where it knows the spool (`withInventoryWeights`), not from the bridge's copy.

import type {
  AmsTray,
  BridgeKProfileResult,
  BridgeSlot,
  BridgeSlotFreshness,
  BridgeSlotList,
  BridgeSpool,
  ExternalSpool,
  PrinterSnapshot,
} from '../../shared/bridge';
import { formatClock, tokenizeSearch } from '../../shared/format';
import { formatNumber, LOCALES, type Language } from '../../shared/i18n/core';
import { AMS_HT_FIRST_ID, EXTERNAL_SLOT, FILAMENT_COLOR_HEX, TRAY_STATE_READY } from '../../shared/printer';
import { BridgeError, type SlotAddress } from '../api/bridge';
import type { Messages } from '../i18n';
import { slotName } from './printer';

export const slotKey = (slot: SlotAddress): string => `${slot.ams_id}/${slot.tray_id}`;

export const isExternalSlot = (slot: SlotAddress): boolean =>
  slot.ams_id === EXTERNAL_SLOT.ams_id && slot.tray_id === EXTERNAL_SLOT.tray_id;

/**
 * The external holder reports a material or a filament ID. It has no sensor, so the printer keeps them until it is
 * reset: without an assignment the slot sheet offers "Clear holder" (the same `DELETE` as removing a spool).
 */
export function holderShowsFilament(slot: BridgeSlot): boolean {
  if (!slot.external && !isExternalSlot(slot)) return false;
  // The bridge's own rule for an empty holder: neither a material nor a filament ID.
  const filled = (value: string | null | undefined) => typeof value === 'string' && value.trim() !== '';
  return filled(slot.reported?.tray_type) || filled(slot.reported?.tray_info_idx);
}

/**
 * The slot sheet's release action: "Remove" for a slot with an assignment – the external holder too, as on an AMS
 * slot (its confirmation says the holder is reset at the printer as well); "Clear holder" for the external holder
 * that shows filament without one; none otherwise.
 */
export function slotReleaseAction(slot: BridgeSlot): 'remove' | 'clearHolder' | null {
  if (slot.assignment) return 'remove';
  return holderShowsFilament(slot) ? 'clearHolder' : null;
}

export function findSlot(
  slots: readonly BridgeSlot[] | undefined,
  address: SlotAddress,
): BridgeSlot | undefined {
  return slots?.find((slot) => slot.ams_id === address.ams_id && slot.tray_id === address.tray_id);
}

/** The list with `slot` in place of the one at its address (appended when the list lacks it). */
export function replaceSlot(slots: readonly BridgeSlot[], slot: BridgeSlot): BridgeSlot[] {
  const key = slotKey(slot);
  let found = false;
  const next = slots.map((old) => {
    if (slotKey(old) !== key) return old;
    found = true;
    return slot;
  });
  return found ? next : [...next, slot];
}

/** "A1", "HT1", or "External" – as the printer view names the positions. */
export function slotLabel(slot: SlotAddress, t: Messages): string {
  if (isExternalSlot(slot)) return t.printer.external;
  if (slot.ams_id >= AMS_HT_FIRST_ID) return t.bridgeQueue.slotHt(String(slot.ams_id - AMS_HT_FIRST_ID + 1));
  return slotName(slot.ams_id, slot.tray_id);
}

/** For every assigned spool the slot it sits in (a spool sits in one slot at most). */
export function slotsBySpool(slots: readonly BridgeSlot[] | undefined): Map<number, BridgeSlot> {
  const map = new Map<number, BridgeSlot>();
  for (const slot of slots ?? []) if (slot.assignment) map.set(slot.assignment.spool_id, slot);
  return map;
}

// --- Freshness -----------------------------------------------------------------------------------------------

/**
 * What the printer reports for every position, as one string. The live `slots` message comes only when an
 * assignment changes; when this changes (a spool pushed in or pulled out, a slot read, the feeding slot), the slots
 * are fetched again. Empty without a snapshot.
 */
export function traySignature(snapshot: PrinterSnapshot | undefined): string {
  if (!snapshot) return '';
  const part = (key: string, s: AmsTray | ExternalSpool | null) =>
    s ? `${key}:${s.present}:${s.in_use}:${s.material}:${s.color_hex}:${s.bambu_spool}` : `${key}:-`;
  const trays = snapshot.ams.flatMap((unit) =>
    unit.trays.map((tray) => part(`${unit.id}/${tray.slot}`, tray)),
  );
  return [...trays, part('ext', snapshot.external_spool)].join('|');
}

export const SLOTS_POLL_MS = {
  /** No live connection: the slots are asked like the snapshot, a little slower. */
  polling: 10_000,
  /** Live: the `slots` messages and the tray signature keep the list fresh; this only catches the rest. */
  live: 30_000,
  /** The last call failed (the bridge away, the app access off): ask again, without hammering. */
  error: 30_000,
} as const;

/** Milliseconds until the slots are asked again, or `false` (hidden page, no slot API, refused token). */
export function slotsPollInterval(context: {
  visible: boolean;
  live: boolean;
  error: unknown;
}): number | false {
  const { visible, live, error } = context;
  if (!visible) return false;
  if (error) {
    if (!slotsAvailable(error)) return false;
    if (
      error instanceof BridgeError &&
      (error.kind === 'unauthorized' || error.kind === 'forbidden' || error.kind === 'unsupported_version')
    ) {
      return false;
    }
    return SLOTS_POLL_MS.error;
  }
  return live ? SLOTS_POLL_MS.live : SLOTS_POLL_MS.polling;
}

/** `false` for a bridge without the slot API (404 for `GET /api/slots`): the tiles show no spool line then. */
export function slotsAvailable(error: unknown): boolean {
  return !(error instanceof BridgeError && error.status === 404);
}

// --- Slot values that are not the printer's now (`fresh`) ------------------------------------------------------

/** The slot list as the app keeps it: the slots and, from a newer bridge, whether they are the printer's now and
 * whether their spools are the app's or the bridge's copy. */
export function slotListOf(list: BridgeSlotList): BridgeSlotList {
  const { slots, fresh, stale_since, stale_reason, spools_stale, spools_synced_at } = list;
  return {
    slots,
    ...(fresh !== undefined && { fresh }),
    ...(stale_since !== undefined && { stale_since }),
    ...(stale_reason !== undefined && { stale_reason }),
    ...(spools_stale !== undefined && { spools_stale }),
    ...(spools_synced_at !== undefined && { spools_synced_at }),
  };
}

/**
 * The line of a slot list that is not the printer's now (`fresh` `false`): why, by `stale_reason` – waiting for the
 * AMS's state is never "printer unreachable" (the printer reports, only not its slots yet) – and since when the
 * values are those (`stale_since`). `null` while the list is fresh, and from an older bridge (no `fresh`): as before.
 */
export function staleSlotsText(freshness: BridgeSlotFreshness | undefined, t: Messages): string | null {
  if (freshness?.fresh !== false) return null;
  const s = t.slots.stale;
  const reason = freshness.stale_reason;
  const why =
    reason === 'awaiting_slots'
      ? s.awaiting
      : reason === 'printer_unreachable'
        ? s.unreachable
        : reason === 'printer_silent'
          ? s.silent
          : reason === 'no_report'
            ? s.noReport
            : s.other;
  return s.line(why, freshness.stale_since ? formatClock(freshness.stale_since) : null);
}

/**
 * The marker of a stale slot list in the AMS card's head (owner, 2026-12-19): a short `Stand 19:05` that fits the
 * head's line, so nothing below it moves when it comes or goes, and the full line (`staleSlotsText`) for its title,
 * screen readers and the slot sheet. `null` while the list is fresh.
 */
export function staleSlotsMarker(
  freshness: BridgeSlotFreshness | undefined,
  t: Messages,
): { short: string; full: string } | null {
  const full = staleSlotsText(freshness, t);
  if (full === null) return null;
  const since = freshness?.stale_since;
  return { short: t.slots.stale.marker(since ? formatClock(since) : null), full };
}

/**
 * The marker of spools that are the bridge's copy because it cannot reach the app (`spools_stale`; as the touch
 * panel's `amsHeadWord`): a short `spools as of 19:05` for the AMS card's head and the full line for its title. Only
 * while a slot shows a spool (nothing else is from the copy) and the slot list is the printer's now – a stale slot
 * list has its own marker, which wins. `null` otherwise, and from an older bridge (no `spools_stale`).
 */
export function staleSpoolsMarker(
  freshness: BridgeSlotFreshness | undefined,
  slots: readonly BridgeSlot[] | undefined,
  t: Messages,
): { short: string; full: string } | null {
  if (freshness?.spools_stale !== true || freshness.fresh === false) return null;
  if (!slots?.some((slot) => slot.assignment !== null)) return null;
  const s = t.slots.spoolsStale;
  const at = freshness.spools_synced_at ? formatClock(freshness.spools_synced_at) : null;
  return { short: s.marker(at), full: s.line(at) };
}

/** A 503 of an assignment while the bridge waits for the slot values after a connect: a passing hint, no error. */
export function isSlotsAwaitedError(error: unknown): boolean {
  return (
    error instanceof BridgeError && error.status === 503 && error.details[0]?.path === 'slots.awaiting_slots'
  );
}

// --- What a tile shows -----------------------------------------------------------------------------------------

export type SlotHint = 'unverified' | 'unknown_bambu' | 'none';

export interface SlotSpoolView {
  /** The assigned spool from the bridge's copy. */
  spool: BridgeSpool | null;
  /** An assigned spool the copy lacks (deleted in the app, or not synced yet). */
  missingSpoolId: number | null;
  /** The line beside or instead of the spool; `null` for nothing to add (an empty slot). */
  hint: SlotHint | null;
}

export function slotSpoolView(slot: BridgeSlot): SlotSpoolView {
  const spool = slot.spool;
  const missingSpoolId = slot.assignment && !spool ? slot.assignment.spool_id : null;
  let hint: SlotHint | null = null;
  // An empty slot is "unverified" to the bridge until a spool is read; the tile says empty already.
  if (slot.unverified === true && slot.present !== false) hint = 'unverified';
  else if (slot.unknown_bambu_spool) hint = 'unknown_bambu';
  else if (!slot.assignment && slot.present !== false) hint = 'none';
  return { spool, missingSpoolId, hint };
}

/** The facts the printer reports for a slot, as a line of codes (material, colour, filament ID, K profile, Bambu
 * spool); "empty" for an empty AMS slot; `null` when it reports nothing (or nothing worth a line). */
export function reportedFacts(slot: BridgeSlot, t: Messages, lang: Language): string | null {
  const s = t.slots;
  const r = slot.reported;
  if (!r) return null;
  if (!slot.external && slot.present === false) return s.reportedEmpty;
  const k =
    r.cali_idx === null
      ? null
      : r.cali_idx < 0
        ? s.kProfileDefault
        : s.kProfileIndex(formatNumber(r.cali_idx, lang));
  const facts = [
    r.tray_type,
    swatchColor(r.color_hex)?.slice(0, 7) ?? null,
    r.tray_info_idx,
    k,
    r.bambu === true ? s.bambuSpool : null,
  ].filter((fact): fact is string => typeof fact === 'string' && fact !== '');
  return facts.length > 0 ? facts.join(' · ') : null;
}

/** How the assignment came about, in words (a source of a newer bridge with its code). */
export function sourceText(source: string, t: Messages): string {
  return source === 'manual' || source === 'bambu' ? t.slots.source[source] : t.slots.sourceOther(source);
}

// --- The grams from the app's own inventory ----------------------------------------------------------------------

/** What `withInventoryWeights` needs of an inventory item. */
export interface WeighedItem {
  id: number;
  item_type: string;
  quantity: number;
}

/**
 * The grams left per filament spool of the app's inventory (its `quantity`), by id. The bridge's copy of the spools
 * is refreshed every few minutes, so a spool weighed a moment ago would show its old weight there (to-do
 * `spool-copy-stale-weight`).
 */
export function spoolWeights(items: readonly WeighedItem[] | undefined): ReadonlyMap<number, number> {
  const weights = new Map<number, number>();
  for (const item of items ?? []) if (item.item_type === 'filament') weights.set(item.id, item.quantity);
  return weights;
}

/** The spool with the grams of the inventory where it knows the spool; otherwise the bridge's value. */
export function withInventoryWeight<T extends { id: number; quantity_g: number | null }>(
  spool: T,
  weights: ReadonlyMap<number, number>,
): T {
  const grams = weights.get(spool.id);
  return grams === undefined || grams === spool.quantity_g ? spool : { ...spool, quantity_g: grams };
}

/**
 * The spools in the slots whose grams the bridge says otherwise than the inventory's list here, with the bridge's
 * grams; '' for none. One of the two is older: a new difference is the sign to read the list again.
 */
export function differingWeights(
  slots: readonly BridgeSlot[] | undefined,
  weights: ReadonlyMap<number, number>,
): string {
  return (slots ?? [])
    .flatMap(({ spool }) =>
      spool && (weights.get(spool.id) ?? spool.quantity_g) !== spool.quantity_g
        ? `${spool.id}:${spool.quantity_g}`
        : [],
    )
    .join(' ');
}

/** The slots with the grams of the inventory for their spools; everything else as the bridge says. */
export function withInventoryWeights(
  slots: BridgeSlot[] | undefined,
  weights: ReadonlyMap<number, number>,
): BridgeSlot[] | undefined {
  if (!slots || weights.size === 0) return slots;
  return slots.map((slot) => {
    if (!slot.spool) return slot;
    const spool = withInventoryWeight(slot.spool, weights);
    return spool === slot.spool ? slot : { ...slot, spool };
  });
}

/** "930 g": the grams left on a spool, rounded. */
export function gramsText(spool: Pick<BridgeSpool, 'quantity_g'>, t: Messages, lang: Language): string {
  return t.slots.grams(formatNumber(Math.max(0, Math.round(spool.quantity_g)), lang));
}

/** A CSS colour from a colour of the bridge (`#RRGGBB` or `#RRGGBBAA`, any case), or `null` for anything else. */
export function swatchColor(hex: string | null | undefined): string | null {
  if (!hex) return null;
  const upper = hex.toUpperCase();
  return FILAMENT_COLOR_HEX.test(upper) ? upper : null;
}

// --- May the slot take a spool now? --------------------------------------------------------------------------

/** Why a slot cannot take a spool now; mirrors the bridge's checks (`requireWritableSlot`). */
export type SlotBlock = 'not_reported' | 'feeding' | 'empty' | 'reading';

/** What assigning means for a slot: write a spool into it, or (an original Bambu spool) recognise it. */
export type SlotMode = 'write' | 'bambu';

export function slotMode(slot: BridgeSlot): SlotMode {
  return slot.reported?.bambu === true ? 'bambu' : 'write';
}

/** `null` when the slot may take a spool now. The external holder has no sensor: neither empty nor reading. */
export function slotAssignBlock(slot: BridgeSlot): SlotBlock | null {
  if (!slot.reported) return 'not_reported';
  // An original Bambu spool is never written: the bridge only recognises it by its spool ID.
  if (slot.reported.bambu === true) return slot.reported.tray_uuid ? null : 'reading';
  if (slot.in_use) return 'feeding';
  if (slot.external) return null;
  if (slot.present !== true) return 'empty';
  // Until the tag fields are reported it may still turn out to be a Bambu spool.
  if (slot.state !== TRAY_STATE_READY || slot.reported.bambu === null) return 'reading';
  return null;
}

// --- The spool picker ------------------------------------------------------------------------------------------

export interface SpoolChoice {
  spool: BridgeSpool;
  /** The spool's material is the one the printer reports for the slot. */
  sameMaterial: boolean;
  /** The slot the spool sits in now, if any (it moves). */
  inSlot: BridgeSlot | null;
  /** The spool is the one of this slot already. */
  current: boolean;
}

const normalizeMaterial = (value: string | null | undefined) => (value ?? '').trim().toUpperCase();

/** Every word of the query in the name, material, colour, colour code or maker (as the bridge's own search). */
export function spoolMatches(spool: BridgeSpool, query: string): boolean {
  const words = tokenizeSearch(query);
  if (words.length === 0) return true;
  const haystack = [spool.name, spool.material, spool.color_name, spool.color_hex, spool.maker]
    .filter((part): part is string => typeof part === 'string')
    .join(' ')
    .normalize('NFC')
    .toLowerCase();
  return words.every((word) => haystack.includes(word));
}

const collators = new Map<Language, Intl.Collator>();
function collator(lang: Language): Intl.Collator {
  let found = collators.get(lang);
  if (!found) {
    found = new Intl.Collator(LOCALES[lang], { numeric: true, sensitivity: 'base' });
    collators.set(lang, found);
  }
  return found;
}

/**
 * The spools to offer for a slot: those that match the query, the slot's material first, then by name. For an
 * original Bambu spool only the spool with its spool ID (the bridge refuses every other); a spool with a Bambu spool
 * ID only there or on the external holder (the AMS recognises it itself, so the bridge refuses it in another slot).
 */
export function spoolChoices(
  spools: readonly BridgeSpool[],
  slot: BridgeSlot,
  slots: readonly BridgeSlot[] | undefined,
  query: string,
  lang: Language,
): SpoolChoice[] {
  const material = normalizeMaterial(slot.reported?.tray_type);
  const placed = slotsBySpool(slots);
  const uuid = slot.reported?.tray_uuid ?? null;
  return spools
    .filter((spool) =>
      slotMode(slot) === 'bambu'
        ? uuid !== null && spool.bambu_tray_uuid === uuid
        : slot.external || spool.bambu_tray_uuid === null,
    )
    .filter((spool) => spoolMatches(spool, query))
    .map((spool) => {
      const inSlot = placed.get(spool.id) ?? null;
      return {
        spool,
        sameMaterial: material !== '' && normalizeMaterial(spool.material) === material,
        inSlot: inSlot && slotKey(inSlot) !== slotKey(slot) ? inSlot : null,
        current: slot.assignment?.spool_id === spool.id,
      };
    })
    .sort(
      (a, b) =>
        Number(b.sameMaterial) - Number(a.sameMaterial) || collator(lang).compare(a.spool.name, b.spool.name),
    );
}

/**
 * The spools to offer for linking to an unknown Bambu spool: those without a Bambu spool ID first (another one
 * would have to be replaced), the slot's material first, then by name.
 */
export function linkChoices(
  spools: readonly BridgeSpool[],
  slot: BridgeSlot,
  slots: readonly BridgeSlot[] | undefined,
  query: string,
  lang: Language,
): SpoolChoice[] {
  const material = normalizeMaterial(slot.reported?.tray_type);
  const placed = slotsBySpool(slots);
  return spools
    .filter((spool) => spoolMatches(spool, query))
    .map((spool) => ({
      spool,
      sameMaterial: material !== '' && normalizeMaterial(spool.material) === material,
      inSlot: placed.get(spool.id) ?? null,
      current: false,
    }))
    .sort(
      (a, b) =>
        Number(a.spool.bambu_tray_uuid !== null) - Number(b.spool.bambu_tray_uuid !== null) ||
        Number(b.sameMaterial) - Number(a.sameMaterial) ||
        collator(lang).compare(a.spool.name, b.spool.name),
    );
}

/** A refused link because the spool already has another Bambu spool ID: it may be sent again with `replace`. */
export function isAlreadyLinked(error: unknown): boolean {
  return (
    error instanceof BridgeError &&
    error.status === 409 &&
    error.details.some((detail) => detail.path === 'spools.already_linked')
  );
}

// --- Progress and outcome of an assignment ---------------------------------------------------------------------

/** The snapshot's view of a position (an AMS tray or the external spool). */
export function snapshotTray(
  snapshot: PrinterSnapshot | undefined,
  slot: SlotAddress,
): AmsTray | ExternalSpool | null {
  if (!snapshot) return null;
  if (isExternalSlot(slot)) return snapshot.external_spool;
  const unit = snapshot.ams.find((u) => u.id === slot.ams_id);
  return unit?.trays.find((tray) => tray.slot === slot.tray_id) ?? null;
}

/**
 * Whether the printer reports the spool's values in the slot: the material and (when the spool has one) the colour
 * by RGB. The live snapshot shows it a moment before the bridge answers – that is the printer's confirmation of the
 * write. A slot that showed these values already before cannot tell; the answer of the bridge decides then.
 */
export function showsSpool(tray: AmsTray | ExternalSpool | null, spool: BridgeSpool): boolean {
  if (!tray || tray.present === false) return false;
  if (normalizeMaterial(tray.material) !== normalizeMaterial(spool.material)) return false;
  const want = swatchColor(spool.color_hex)?.slice(0, 7);
  if (!want) return true;
  return swatchColor(tray.color_hex)?.slice(0, 7) === want;
}

export type StepState = 'waiting' | 'running' | 'done' | 'failed';

export interface AssignProgress {
  /** Write the values into the slot and the printer reports them. */
  write: StepState;
  /** Select the K profile (after the write). */
  kProfile: StepState;
}

/**
 * The two steps of an assignment from what the app can see: the request runs (`finished` false), the snapshot
 * showed the spool's values (`confirmed`), the answer came (`finished`) or the bridge refused (`failed`).
 */
export function assignProgress(state: {
  confirmed: boolean;
  finished: boolean;
  failed: boolean;
}): AssignProgress {
  const { confirmed, finished, failed } = state;
  if (failed) {
    return confirmed ? { write: 'done', kProfile: 'failed' } : { write: 'failed', kProfile: 'waiting' };
  }
  if (finished) return { write: 'done', kProfile: 'done' };
  return confirmed ? { write: 'done', kProfile: 'running' } : { write: 'running', kProfile: 'waiting' };
}

export type OutcomeTone = 'ok' | 'warn' | 'muted';

export interface KProfileOutcome {
  tone: OutcomeTone;
  /** One line: which K profile the slot uses now. */
  text: string;
  /** Why, when it is not the one profile of the filament. */
  detail: string | null;
}

/** What the K-profile step came to (`null`: an original Bambu spool, whose slot is never written). */
export function kProfileOutcome(
  result: BridgeKProfileResult | null,
  filamentId: string | null,
  t: Messages,
  lang: Language,
): KProfileOutcome {
  const s = t.slots;
  if (result === null) return { tone: 'ok', text: s.kBambu, detail: null };
  const name =
    result.name ?? (result.cali_idx !== null ? s.kIndex(formatNumber(result.cali_idx, lang)) : s.kUnnamed);
  switch (result.status) {
    case 'set':
      return { tone: 'ok', text: s.kSet(name), detail: null };
    case 'unchanged':
      return { tone: 'ok', text: s.kUnchanged(name), detail: null };
    case 'default':
      return {
        tone: 'muted',
        text: s.kDefault,
        detail:
          result.reason === 'ambiguous'
            ? s.kAmbiguous(filamentId ?? s.kNoFilamentId)
            : result.reason === 'none'
              ? s.kNone(filamentId ?? s.kNoFilamentId)
              : null,
      };
    case 'failed':
      return { tone: 'warn', text: s.kFailed, detail: s.kFailedHint };
    default:
      return { tone: 'muted', text: s.kOther(result.status), detail: null };
  }
}
