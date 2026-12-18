// Bookings of the printer bridge that deducted nothing (to-do spool-usage-view): the notice in the head of the item
// list, which is there only while such bookings exist, and a booking's card with the way to assign it to a spool.

import { ArrowLeft, Search, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { OpenBooking } from '../../../shared/inventory/usage';
import { useAssignBooking, useItems, useOpenBookingCount, useSpoolUsage } from '../../api/inventory/queries';
import { errorMessage } from '../../api/client';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { formatDateTime, formatNumber } from '../../lib/format';
import { isValidHex } from '../../lib/inventory/attributes';
import { INVENTORY_PATHS } from '../../lib/inventory/routes';
import { useInventoryAccess } from '../../lib/inventory/useInventoryAccess';
import {
  assignedText,
  bookingFacts,
  bookingTitle,
  gramsText,
  spoolOptions,
  weighedAfter,
} from '../../lib/inventory/usage';
import { toast } from '../../lib/toast';
import { BottomSheet } from '../BottomSheet';
import { ColorSwatch } from './ColorSwatch';
import { ItemThumb } from './ItemThumb';

/**
 * In the head of the item list, for admins: how many bookings wait for a spool, as a link to them. Nothing at all
 * while there are none – and it sits in the head's own row, so the list does not move when it comes.
 */
export function OpenBookingsNotice() {
  const t = useT();
  const { canEdit } = useInventoryAccess();
  // A count, not the list: the notice is asked on every visit of the inventory.
  const { data: count } = useOpenBookingCount(canEdit);
  if (!count) return null;
  return (
    <Link to={INVENTORY_PATHS.filamentUsage} className="inline-flex min-h-11 items-center rounded-control">
      <span className="badge bg-warn-soft text-warn">
        <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
        {t.usage.notice(count)}
      </span>
    </Link>
  );
}

/**
 * The confirmation: the grams and the spool. A spool weighed after the print holds those grams already, so then it
 * says so and offers to assign without deducting – or to deduct anyway. The buttons wait for that answer.
 */
function ConfirmStep({
  booking,
  spool,
  pending,
  onBack,
  onAssign,
}: {
  booking: OpenBooking;
  spool: { id: number; name: string };
  pending: boolean;
  onBack: () => void;
  onAssign: (deduct: boolean) => void;
}) {
  const u = useT().usage;
  const { data: usage, isPending: checking } = useSpoolUsage(spool.id, true);
  const grams = gramsText(booking.grams);
  const weighed = usage ? weighedAfter(usage.weighed_at, booking.occurred_at) : false;
  const back = (
    <button type="button" className="btn btn-secondary" onClick={onBack}>
      <ArrowLeft className="size-4" aria-hidden />
      {u.back}
    </button>
  );

  if (weighed && usage?.weighed_at) {
    return (
      <div className="space-y-4">
        <p className="flex gap-2 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
          <span>
            {u.weighedAfter(
              spool.name,
              formatDateTime(usage.weighed_at),
              formatDateTime(booking.occurred_at),
              grams,
            )}
          </span>
        </p>
        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            className="btn btn-primary sm:flex-1"
            disabled={pending}
            onClick={() => onAssign(false)}
          >
            {u.recordOnly}
          </button>
          <button
            type="button"
            className="btn btn-secondary sm:flex-1"
            disabled={pending}
            onClick={() => onAssign(true)}
          >
            {u.deductAnyway}
          </button>
        </div>
        {back}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-sm">{u.confirm(grams, spool.name)}</p>
      {checking && <p className="muted text-xs">{u.checkingSpool}</p>}
      <div className="flex gap-2">
        {back}
        <button
          type="button"
          className="btn btn-primary flex-1"
          disabled={pending || checking}
          onClick={() => onAssign(true)}
        >
          {u.confirmAction}
        </button>
      </div>
    </div>
  );
}

/** The spool picker of a booking, with a confirmation that names the grams and the spool. */
function AssignSheet({ booking, onClose }: { booking: OpenBooking | null; onClose: () => void }) {
  const t = useT();
  const u = t.usage;
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState<{ id: number; name: string } | null>(null);
  const { data: items = [] } = useItems();
  const assign = useAssignBooking();
  const close = () => {
    setPicked(null);
    setQuery('');
    onClose();
  };
  const options = booking ? spoolOptions(items, booking, query) : [];
  const hasSpools = items.some((item) => item.item_type === 'filament');

  const confirm = (deduct: boolean) => {
    if (!booking || !picked) return;
    assign.mutate(
      { id: booking.id, spoolId: picked.id, deduct },
      {
        onSuccess: (result) => {
          toast.success(assignedText(result, picked.name, t));
          close();
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  };

  return (
    <BottomSheet
      open={booking !== null}
      onClose={close}
      title={booking ? u.pickTitle(gramsText(booking.grams)) : ''}
    >
      {picked && booking ? (
        <ConfirmStep
          booking={booking}
          spool={picked}
          pending={assign.isPending}
          onBack={() => setPicked(null)}
          onAssign={confirm}
        />
      ) : (
        <div className="space-y-3">
          <label className="relative block">
            <span className="sr-only">{u.pickSearch}</span>
            <Search className="muted pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
            <input
              type="search"
              className="input pl-9"
              value={query}
              placeholder={u.pickPlaceholder}
              onChange={(event) => setQuery(event.target.value)}
              data-autofocus
            />
          </label>
          {!hasSpools ? (
            <p className="muted px-1 text-sm">{u.pickNoSpools}</p>
          ) : options.length === 0 ? (
            <p className="muted px-1 text-sm">{u.pickNone}</p>
          ) : (
            <ul className="-mx-2 max-h-[50dvh] space-y-0.5 overflow-y-auto">
              {options.map(({ item, sameMaterial }) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="flex min-h-14 w-full items-center gap-3 rounded-field px-2 py-1.5 text-left hover:bg-raised"
                    onClick={() => setPicked({ id: item.id, name: item.name })}
                  >
                    <ItemThumb item={item} className="size-10" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{item.name}</span>
                      <span className="muted block truncate text-xs">
                        {[u.left(formatNumber(item.quantity)), sameMaterial ? u.sameMaterial : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </BottomSheet>
  );
}

/** The bookings without a spool, each with what is known and the way to assign it. */
export function OpenBookingList({ bookings }: { bookings: OpenBooking[] }) {
  const t = useT();
  const u = t.usage;
  const [assigning, setAssigning] = useState<OpenBooking | null>(null);
  return (
    <>
      <ul className="space-y-3">
        {bookings.map((booking) => {
          const color = booking.color_hex && isValidHex(booking.color_hex) ? booking.color_hex : null;
          const filament = [
            booking.material,
            booking.filament_index !== null ? u.filament(formatNumber(booking.filament_index)) : null,
          ]
            .filter(Boolean)
            .join(' · ');
          return (
            <li key={booking.id} className="card space-y-2 p-4">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p className="muted text-xs">{formatDateTime(booking.occurred_at)}</p>
                  <p className="font-medium break-words">{bookingTitle(booking, t)}</p>
                  <p className="muted text-xs break-words">{bookingFacts(booking, t).join(' · ')}</p>
                </div>
                <p className="figure shrink-0 text-lg font-semibold">{gramsText(booking.grams)} g</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="badge bg-warn-soft text-warn">
                  {booking.status === 'unassigned'
                    ? u.status.unassigned
                    : u.status.spool_missing(String(booking.missing_spool_id ?? ''))}
                </span>
                {filament && (
                  <span className={cn('muted inline-flex items-center gap-1.5')}>
                    {color && <ColorSwatch color={color} className="size-4" />}
                    {filament}
                  </span>
                )}
              </div>
              <button
                type="button"
                className="btn btn-secondary w-full sm:w-auto"
                onClick={() => setAssigning(booking)}
              >
                {u.assign}
              </button>
            </li>
          );
        })}
      </ul>
      <AssignSheet booking={assigning} onClose={() => setAssigning(null)} />
    </>
  );
}
