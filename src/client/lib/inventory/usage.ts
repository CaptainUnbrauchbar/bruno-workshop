// The filament bookings of the printer bridge in the inventory (to-do spool-usage-view), DOM-free: how a booking is
// named and described, whether a spool ran short, and the spools to offer for a booking without one.

import { tokenizeSearch } from '../../../shared/format';
import type { Item } from '../../../shared/inventory/schemas';
import type { BookingAssignResult, OpenBooking, SpoolBooking } from '../../../shared/inventory/usage';
import type { Messages } from '../../i18n';
import { compareText, formatNumber } from '../format';
import { slotLabel } from '../slots';

type Booking = SpoolBooking | OpenBooking;

/** "9.5" – grams as the lists show them (at most two decimals). */
export const gramsText = (grams: number): string => formatNumber(Math.round(grams * 100) / 100);

/** The line that names the print: the request, or that it had none. */
export function bookingTitle(booking: Booking, t: Messages): string {
  const { request } = booking;
  if (!request) return t.usage.noRequest;
  return request.title ?? t.usage.deletedRequest(String(request.id));
}

/** What else is known of the print: the file (or the bridge's job), how it ended, the slot. */
export function bookingFacts(booking: Booking, t: Messages): string[] {
  const u = t.usage;
  const facts: string[] = [];
  const { job } = booking;
  facts.push(job.filename ? u.file(job.filename, job.plate) : u.job(String(job.id)));
  if (booking.cause !== 'completed') {
    const percent = booking.share !== null ? formatNumber(Math.round(booking.share * 100)) : null;
    facts.push(u.cause[booking.cause](percent));
  }
  if (booking.slot) facts.push(u.slot(slotLabel(booking.slot, t)));
  return facts;
}

/** A booking that took more than the spool had: it went to 0, not below; the grams it had then. */
export function shortfallBefore(booking: Pick<SpoolBooking, 'grams' | 'remaining_before_g'>): number | null {
  const before = booking.remaining_before_g;
  return before !== null && before < booking.grams ? before : null;
}

const normalized = (value: unknown) => (typeof value === 'string' ? value.trim().toUpperCase() : '');

export interface SpoolOption {
  item: Item;
  sameMaterial: boolean;
}

/**
 * The spools to offer for a booking: the filament items that match every word of the search (name, material,
 * colour, maker), the booking's material first, then by name.
 */
export function spoolOptions(items: readonly Item[], booking: OpenBooking, query: string): SpoolOption[] {
  const words = tokenizeSearch(query);
  const material = normalized(booking.material);
  return items
    .filter((item) => item.item_type === 'filament')
    .filter((item) => {
      if (words.length === 0) return true;
      const a = item.attributes;
      const haystack = [item.name, a.material, a.farbe_name, a.farbe_hex, a.hersteller]
        .filter((part): part is string => typeof part === 'string')
        .join(' ')
        .toLowerCase();
      return words.every((word) => haystack.includes(word));
    })
    .map((item) => ({
      item,
      sameMaterial: material !== '' && normalized(item.attributes.material) === material,
    }))
    .sort((a, b) => Number(b.sameMaterial) - Number(a.sameMaterial) || compareText(a.item.name, b.item.name));
}

/**
 * Whether the spool was weighed after the print of a booking: the weighing holds what the print took, so deducting
 * the booking as well would count those grams twice. Both times are ISO strings in UTC to the second.
 */
export function weighedAfter(weighedAt: string | null, occurredAt: string): boolean {
  return weighedAt !== null && Date.parse(weighedAt) > Date.parse(occurredAt);
}

/** The toast after an assignment: what was taken off, that the spool ran out on the way, or that nothing was. */
export function assignedText(result: BookingAssignResult, spoolName: string, t: Messages): string {
  if (!result.deducted) return t.usage.recorded(spoolName);
  const short = shortfallBefore({ grams: result.grams, remaining_before_g: result.remaining_before_g });
  return short !== null
    ? t.usage.assignedShort(gramsText(short), spoolName)
    : t.usage.assigned(gramsText(result.grams), spoolName);
}
