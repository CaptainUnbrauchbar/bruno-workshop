import { describe, expect, it } from 'vitest';
import './setup';
import {
  freshSlots,
  itemSlot,
  SLOT_BADGE_MAX_AGE_MS,
  slotBadges,
  slotDetailText,
  spoolSlots,
  type SlotsQueryState,
} from '../../../../src/client/lib/inventory/slotBadges';
import { slotLabel } from '../../../../src/client/lib/slots';
import type { BridgeSlot } from '../../../../src/shared/bridge';
import { makeItem } from '../../inventory/fixtures';
import { DE, EN } from '../messages';

const slot = (overrides: Partial<BridgeSlot> = {}): BridgeSlot => ({
  ams_id: 0,
  tray_id: 0,
  external: false,
  present: true,
  state: 11,
  in_use: false,
  reported: {
    tray_type: 'PLA',
    tray_info_idx: 'GFL99',
    color_hex: '#FFAA00FF',
    nozzle_temp_min: 190,
    nozzle_temp_max: 230,
    cali_idx: -1,
    bambu: false,
    tray_uuid: null,
  },
  assignment: null,
  spool: null,
  unverified: false,
  unknown_bambu_spool: false,
  ...overrides,
});

const assigned = (spoolId: number, overrides: Partial<BridgeSlot> = {}): BridgeSlot =>
  slot({
    assignment: { spool_id: spoolId, source: 'manual', assigned_at: '2026-12-18T10:00:00Z', cali_idx: 0 },
    ...overrides,
  });

const A1 = assigned(7);
const A3 = assigned(9, { tray_id: 2 });
const B2 = assigned(11, { ams_id: 1, tray_id: 1 });
const EXTERNAL = assigned(12, { ams_id: 255, tray_id: 254, external: true, present: null, state: null });
const HT = assigned(13, { ams_id: 128, tray_id: 0 });
const EMPTY_A2 = slot({ tray_id: 1, present: false, state: 10, reported: null });

const NOW = Date.parse('2026-12-18T12:00:00Z');
const state = (overrides: Partial<SlotsQueryState> = {}): SlotsQueryState => ({
  configured: true,
  data: { slots: [A1, A3] },
  dataUpdatedAt: NOW - 5_000,
  errorUpdatedAt: 0,
  ...overrides,
});

describe('freshSlots', () => {
  it('gives the slots of a recent answer', () => {
    expect(freshSlots(state(), NOW)).toEqual([A1, A3]);
  });

  it('gives nothing before the first answer (no bridge, not an admin, still asking)', () => {
    expect(freshSlots(state({ data: undefined, dataUpdatedAt: 0 }), NOW)).toBeNull();
  });

  it('gives nothing without a bridge set up on this device, even with an answer in the cache', () => {
    expect(freshSlots(state({ configured: false }), NOW)).toBeNull();
  });

  it('gives nothing once the bridge stopped answering (a failure after the last answer)', () => {
    expect(freshSlots(state({ errorUpdatedAt: NOW - 1_000 }), NOW)).toBeNull();
    // A failure before the last answer is over.
    expect(freshSlots(state({ errorUpdatedAt: NOW - 60_000 }), NOW)).toEqual([A1, A3]);
  });

  it('gives nothing when the answer is too old to be shown as fact', () => {
    const at = NOW - SLOT_BADGE_MAX_AGE_MS;
    expect(freshSlots(state({ dataUpdatedAt: at }), NOW)).toEqual([A1, A3]);
    expect(freshSlots(state({ dataUpdatedAt: at - 1 }), NOW)).toBeNull();
  });

  it('outlasts one missed poll in either mode', () => {
    // Polled every 10 s without the live connection and every 30 s with it (lib/slots.ts).
    expect(SLOT_BADGE_MAX_AGE_MS).toBeGreaterThan(30_000);
  });
});

describe('spoolSlots', () => {
  it('maps every assigned spool to its slot', () => {
    const map = spoolSlots([A1, A3, slot({ tray_id: 3 }), EXTERNAL]);
    expect([...map.keys()].sort((a, b) => a - b)).toEqual([7, 9, 12]);
    expect(map.get(9)).toBe(A3);
  });

  it('leaves out a slot the printer reports empty, but not the external holder that cannot tell', () => {
    const pulledOut = assigned(8, { tray_id: 1, present: false, state: 10 });
    const map = spoolSlots([pulledOut, EXTERNAL]);
    expect(map.has(8)).toBe(false);
    expect(map.get(12)).toBe(EXTERNAL);
  });

  it('is empty without slots', () => {
    expect(spoolSlots(null).size).toBe(0);
    expect(spoolSlots([EMPTY_A2]).size).toBe(0);
  });
});

describe('slotBadges (the join)', () => {
  const spool = (id: number) => makeItem({ id, name: `Spool ${id}`, item_type: 'filament', unit: 'g' });
  const spool7 = spool(7);
  const spool9 = spool(9);
  const spool10 = spool(10);
  const part11 = makeItem({ id: 11, name: 'M3 nut' });
  const bySpool = spoolSlots([A1, A3, B2, EXTERNAL, HT]);

  it('marks the filament items whose id is assigned, named as the printer view names the slot', () => {
    const badges = slotBadges([spool7, spool9, spool10], bySpool, DE);
    expect(Object.fromEntries(badges)).toEqual({
      7: { label: 'A1', name: 'A1' },
      9: { label: 'A3', name: 'A3' },
    });
    expect(badges.get(7)?.name).toBe(slotLabel(A1, DE));
  });

  it('never marks an item that is not filament, even with an assigned id', () => {
    expect(slotBadges([part11], bySpool, DE).size).toBe(0);
    expect(itemSlot(part11, bySpool)).toBeNull();
    expect(itemSlot(spool9, bySpool)).toBe(A3);
  });

  it('names a second AMS, the AMS HT and the external holder, on the badge as `Ext`', () => {
    const items = [11, 12, 13].map(spool);
    expect(Object.fromEntries(slotBadges(items, bySpool, EN))).toEqual({
      11: { label: 'B2', name: 'B2' },
      12: { label: 'Ext', name: 'External' },
      13: { label: 'HT1', name: 'HT1' },
    });
    expect(slotBadges(items, bySpool, DE).get(12)).toEqual({ label: 'Ext', name: 'Extern' });
  });

  it('is empty without items or without slots', () => {
    expect(slotBadges(undefined, bySpool, DE).size).toBe(0);
    expect(slotBadges([spool7], new Map(), DE).size).toBe(0);
  });
});

describe('slotDetailText', () => {
  const relative = (iso: string) => `<${iso}>`;

  it('says since when the spool sits in the slot and how it came there', () => {
    expect(slotDetailText(A1, EN, relative)).toBe('since <2026-12-18T10:00:00Z> · assigned by hand');
    const bambu = assigned(7, {
      assignment: { spool_id: 7, source: 'bambu', assigned_at: '2026-12-18T10:00:00Z', cali_idx: null },
    });
    expect(slotDetailText(bambu, DE, relative)).toBe(
      'seit <2026-12-18T10:00:00Z> · an der Bambu-Spulen-ID erkannt',
    );
  });

  it('names a source of a newer bridge by its code; whether the AMS read it stays in the printer view', () => {
    const other = assigned(7, {
      assignment: { spool_id: 7, source: 'nfc', assigned_at: '2026-12-18T10:00:00Z', cali_idx: null },
      unverified: true,
    });
    expect(slotDetailText(other, EN, relative)).toBe('since <2026-12-18T10:00:00Z> · source nfc');
  });
});
