import { describe, expect, it } from 'vitest';
import './setup';
import type { OpenBooking, SpoolBooking } from '../../../../src/shared/inventory/usage';
import { i18n } from '../../../../src/client/i18n';
import {
  assignedText,
  bookingFacts,
  bookingTitle,
  gramsText,
  shortfallBefore,
  spoolOptions,
  weighedAfter,
} from '../../../../src/client/lib/inventory/usage';
import { makeItem } from '../../inventory/fixtures';
import { DE, EN } from '../messages';

const base = {
  id: 'a0000000-0000-4000-8000-000000000001',
  occurred_at: '2026-12-18T14:03:00Z',
  cause: 'completed' as const,
  share: 1,
  grams: 23.4,
  request: { id: 1, title: 'Bike phone mount' },
  job: { id: 41, filename: 'bracket.gcode.3mf', plate: 1 },
  slot: { ams_id: 0, tray_id: 2 },
};

const spoolBooking = (overrides: Partial<SpoolBooking> = {}): SpoolBooking => ({
  ...base,
  cost_eur: 0.54,
  remaining_before_g: 930,
  remaining_after_g: 906.6,
  assigned: null,
  deducted: true,
  corrected_g: null,
  ...overrides,
});

const openBooking = (overrides: Partial<OpenBooking> = {}): OpenBooking => ({
  ...base,
  status: 'unassigned',
  missing_spool_id: null,
  material: 'PLA',
  color_hex: '#FFFFFF',
  filament_index: 1,
  ...overrides,
});

describe('a booking in words', () => {
  it('names the request, a deleted one, or a print without one', () => {
    expect(bookingTitle(spoolBooking(), EN)).toBe('Bike phone mount');
    expect(bookingTitle(spoolBooking({ request: { id: 4, title: null } }), EN)).toBe('Request #4 (deleted)');
    expect(bookingTitle(spoolBooking({ request: null }), DE)).toBe('Druck ohne Auftrag');
  });

  it('the file with its plate (from 2 on), how it ended, and the slot as the printer view names it', () => {
    i18n.use('en', EN);
    expect(bookingFacts(spoolBooking(), EN)).toEqual(['bracket.gcode.3mf', 'from A3']);
    const failed = spoolBooking({
      cause: 'failed',
      share: 0.42,
      job: { id: 41, filename: 'bracket.gcode.3mf', plate: 2 },
      slot: { ams_id: 255, tray_id: 254 },
    });
    expect(bookingFacts(failed, EN)).toEqual([
      'bracket.gcode.3mf, plate 2',
      'failed at 42 %',
      'from External',
    ]);
    const unknown = spoolBooking({
      job: { id: 52, filename: null, plate: null },
      slot: null,
      cause: 'cancelled',
      share: null,
    });
    expect(bookingFacts(unknown, EN)).toEqual(['Job #52', 'cancelled']);
  });

  it('grams in the language of the app', () => {
    expect(gramsText(9.5)).toBe('9,5');
    i18n.use('en', EN);
    expect(gramsText(1234.567)).toBe('1,234.57');
  });
});

describe('a spool that ran short', () => {
  it('only when it had less than the booking took', () => {
    expect(shortfallBefore({ grams: 200, remaining_before_g: 165 })).toBe(165);
    expect(shortfallBefore({ grams: 20, remaining_before_g: 165 })).toBeNull();
    expect(shortfallBefore({ grams: 20, remaining_before_g: null })).toBeNull();
  });

  it('the toast says what was taken off, or that the spool is at 0 now', () => {
    i18n.use('en', EN);
    const result = {
      spool_id: 8,
      grams: 30,
      remaining_before_g: 165,
      remaining_after_g: 135,
      cost_eur: null,
      deducted: true,
    };
    expect(assignedText(result, 'PLA Orange', EN)).toBe('30 g taken off “PLA Orange”.');
    expect(assignedText({ ...result, grams: 200, remaining_after_g: 0 }, 'PLA Orange', EN)).toBe(
      '“PLA Orange” had only 165 g left: it is at 0 g now.',
    );
    // Recorded without deducting: no grams, also when there were fewer left than booked.
    const recorded = { ...result, grams: 200, remaining_after_g: 165, deducted: false };
    expect(assignedText(recorded, 'PLA Orange', EN)).toBe('Assigned to “PLA Orange” without deducting.');
    i18n.use('de', DE);
    expect(assignedText(recorded, 'PLA Orange', DE)).toBe('„PLA Orange“ zugeordnet, ohne abzuziehen.');
  });

  it('a spool weighed after the print holds its grams already; one weighed before or never does not', () => {
    const printed = '2026-12-18T14:03:00Z';
    expect(weighedAfter('2026-12-18T14:03:01Z', printed)).toBe(true);
    expect(weighedAfter('2026-12-19T08:00:00Z', printed)).toBe(true);
    expect(weighedAfter(printed, printed)).toBe(false);
    expect(weighedAfter('2026-12-18T09:00:00Z', printed)).toBe(false);
    expect(weighedAfter(null, printed)).toBe(false);
  });

  it('the confirm step names both times and the grams it would count twice, in both languages', () => {
    i18n.use('en', EN);
    expect(EN.usage.weighedAfter('PETG Black', '19-12-2026, 08:00', '18-12-2026, 15:03', '30')).toBe(
      '“PETG Black” was weighed on 19-12-2026, 08:00, after this print (18-12-2026, 15:03). That weighing ' +
        'already counts what the print took – deducting the 30 g now would count them twice.',
    );
    expect([EN.usage.recordOnly, EN.usage.deductAnyway]).toEqual([
      'Assign without deducting',
      'Deduct anyway',
    ]);
    i18n.use('de', DE);
    expect(DE.usage.weighedAfter('PETG Black', '19.12.2026, 08:00', '18.12.2026, 15:03', '30')).toBe(
      '„PETG Black“ wurde am 19.12.2026, 08:00 gewogen, nach diesem Druck (18.12.2026, 15:03). Diese Wägung ' +
        'enthält schon, was der Druck verbraucht hat – die 30 g jetzt abzuziehen, würde sie doppelt zählen.',
    );
    expect([DE.usage.recordOnly, DE.usage.deductAnyway]).toEqual([
      'Zuordnen, ohne abzuziehen',
      'Trotzdem abziehen',
    ]);
  });
});

describe('the spools to offer', () => {
  const items = [
    makeItem({
      id: 7,
      name: 'PETG Black',
      item_type: 'filament',
      attributes: { material: 'PETG', farbe_name: 'Black' },
    }),
    makeItem({
      id: 8,
      name: 'PLA Orange',
      item_type: 'filament',
      attributes: { material: 'PLA', farbe_name: 'Orange' },
    }),
    makeItem({
      id: 9,
      name: 'ASA White',
      item_type: 'filament',
      attributes: { material: 'ASA', hersteller: 'Polymaker' },
    }),
    makeItem({ id: 1, name: 'PLA screw', item_type: 'part', attributes: { material: 'PLA' } }),
  ];

  it('filament only, the booking’s material first, then by name', () => {
    expect(spoolOptions(items, openBooking(), '').map((o) => [o.item.id, o.sameMaterial])).toEqual([
      [8, true],
      [9, false],
      [7, false],
    ]);
  });

  it('every word of the search in name, material, colour or maker', () => {
    expect(spoolOptions(items, openBooking(), 'polymaker').map((o) => o.item.id)).toEqual([9]);
    expect(spoolOptions(items, openBooking({ material: null }), 'black petg').map((o) => o.item.id)).toEqual([
      7,
    ]);
    expect(spoolOptions(items, openBooking(), 'nylon')).toEqual([]);
  });
});
