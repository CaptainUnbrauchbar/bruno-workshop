import { describe, expect, it } from 'vitest';
import { BridgeError, isBridgeSlotList } from '../../../src/client/api/bridge';
import { isSlotsAwaitedError, slotListOf, staleSlotsText } from '../../../src/client/lib/slots';
import { BridgeSlotListSchema, type BridgeSlotList } from '../../../src/shared/bridge';
import { formatClock } from '../../../src/shared/format';
import { DE, EN } from './messages';

const LIST: BridgeSlotList = {
  slots: [
    {
      ams_id: 0,
      tray_id: 0,
      external: false,
      present: true,
      state: 11,
      in_use: false,
      reported: null,
      assignment: null,
      spool: null,
      unknown_bambu_spool: false,
    },
  ],
};
const AS_OF = '2026-12-18T18:42:00.000Z';
const stale = (stale_reason: string | null, stale_since: string | null = AS_OF): BridgeSlotList => ({
  ...LIST,
  fresh: false,
  stale_since,
  stale_reason,
});

describe('slot values that are not the printer’s now (fresh, stale_since, stale_reason)', () => {
  const samples: [string, unknown][] = [
    ['an older bridge: no freshness', LIST],
    ['fresh', { ...LIST, fresh: true, stale_since: null, stale_reason: null }],
    ['awaiting the slots', stale('awaiting_slots')],
    ['no time yet', stale('no_report', null)],
    ['a reason a newer bridge adds', stale('printer_rebooting')],
    ['fresh as text', { ...LIST, fresh: 'no' }],
    ['an empty reason', stale('')],
    ['an empty time', { ...stale('printer_silent'), stale_since: '' }],
  ];
  it.each(samples)('the slot list guard agrees with the zod schema: %s', (_name, sample) => {
    expect(isBridgeSlotList(sample)).toBe(BridgeSlotListSchema.safeParse(sample).success);
  });

  it('says nothing while the slots are fresh, and for an older bridge', () => {
    expect(staleSlotsText(undefined, EN)).toBeNull();
    expect(staleSlotsText(LIST, EN)).toBeNull();
    expect(staleSlotsText({ fresh: true, stale_since: null, stale_reason: null }, EN)).toBeNull();
  });

  it('says why by the reason, and since when, never "unreachable" while the AMS state is awaited', () => {
    const time = formatClock(AS_OF);
    const awaiting = staleSlotsText(stale('awaiting_slots'), EN);
    expect(awaiting).toContain('Waiting for the AMS’s state from the printer');
    expect(awaiting).toContain(`as of ${time}`);
    expect(awaiting).not.toMatch(/reachable/i);
    expect(staleSlotsText(stale('printer_unreachable'), EN)).toMatch(/^Printer not reachable/);
    expect(staleSlotsText(stale('printer_silent'), EN)).toMatch(/^No report from the printer/);
    expect(staleSlotsText(stale('no_report', null), EN)).toBe(
      'Not yet heard from the printer. Assigning waits until the slots are current.',
    );
    expect(staleSlotsText(stale('printer_rebooting'), EN)).toMatch(/^Not the printer’s state right now/);
    expect(staleSlotsText(stale('awaiting_slots'), DE)).toContain(
      `Warte auf den Stand des AMS vom Drucker – die Slots mit Stand ${time}`,
    );
  });

  it('keeps the freshness of a live message and drops its other fields', () => {
    const message = { type: 'slots', event: null, ...stale('awaiting_slots') };
    expect(slotListOf(message)).toEqual(stale('awaiting_slots'));
    expect(slotListOf({ ...LIST })).toEqual(LIST);
  });

  it('takes the 503 of awaited slots for a passing hint, and nothing else', () => {
    const awaited = new BridgeError('http', 'The printer is connected, but …', 503, 'unavailable', [
      { path: 'slots.awaiting_slots', message: 'The printer is connected, but …' },
    ]);
    expect(isSlotsAwaitedError(awaited)).toBe(true);
    expect(isSlotsAwaitedError(new BridgeError('http', 'Printer unknown', 503, 'unavailable'))).toBe(false);
    expect(
      isSlotsAwaitedError(
        new BridgeError('http', 'x', 409, 'conflict', [{ path: 'slots.awaiting_slots', message: 'x' }]),
      ),
    ).toBe(false);
    expect(isSlotsAwaitedError(new Error('x'))).toBe(false);
  });
});
