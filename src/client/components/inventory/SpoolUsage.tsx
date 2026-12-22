// What prints took from a spool (to-do spool-usage-view), on the spool's page for admins: the bookings of the
// printer bridge, newest first, with their sum. It says plainly that weighings and changes by hand are not in it.

import { Link } from 'react-router';
import { useSpoolUsage } from '../../api/inventory/queries';
import { useT } from '../../i18n';
import { formatDateTime, formatNumber } from '../../lib/format';
import { bookingFacts, bookingTitle, gramsText, shortfallBefore } from '../../lib/inventory/usage';

export function SpoolUsageSection({ spoolId }: { spoolId: number }) {
  const t = useT();
  const u = t.usage;
  const { data, isPending, isError } = useSpoolUsage(spoolId, true);

  return (
    <section aria-labelledby="usage-heading">
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h2 id="usage-heading" className="section-title px-0">
          {u.title}
        </h2>
        {data && data.count > 0 && (
          <span className="muted figure text-sm">{u.summary(gramsText(data.total_g), data.count)}</span>
        )}
      </div>
      <div className="card divide-y divide-stone-200 dark:divide-stone-800">
        {isPending ? (
          <p className="muted px-4 py-3 text-sm">{u.loading}</p>
        ) : isError ? (
          <p className="muted px-4 py-3 text-sm">{u.loadFailed}</p>
        ) : data.bookings.length === 0 ? (
          <p className="muted px-4 py-3 text-sm">{u.empty}</p>
        ) : (
          <ul className="divide-y divide-stone-200 dark:divide-stone-800">
            {data.bookings.map((booking) => {
              const short = booking.deducted ? shortfallBefore(booking) : null;
              const extra = [
                ...bookingFacts(booking, t),
                ...(short !== null ? [u.shortfall(gramsText(short))] : []),
                ...(booking.corrected_g !== null
                  ? [t.runoutNow.corrected(gramsText(booking.corrected_g))]
                  : []),
                ...(booking.assigned ? [u.assignedBy(booking.assigned.by)] : []),
                ...(booking.deducted ? [] : [u.notDeducted]),
              ];
              return (
                <li key={booking.id} className="flex items-start gap-3 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="muted text-xs">{formatDateTime(booking.occurred_at)}</p>
                    <p className="text-sm font-medium break-words">
                      {booking.request?.title ? (
                        <Link to={`/admin/job/${booking.request.id}`} className="hover:underline">
                          {bookingTitle(booking, t)}
                        </Link>
                      ) : (
                        bookingTitle(booking, t)
                      )}
                    </p>
                    <p className="muted text-xs break-words">{extra.join(' · ')}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="figure text-sm font-semibold">
                      {booking.deducted ? '−' : ''}
                      {gramsText(booking.grams)} g
                    </p>
                    {booking.deducted &&
                      booking.remaining_before_g !== null &&
                      booking.remaining_after_g !== null && (
                        <p className="muted figure text-xs">
                          {u.weights(
                            formatNumber(booking.remaining_before_g),
                            formatNumber(booking.remaining_after_g),
                          )}
                        </p>
                      )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {data && data.count > data.bookings.length && (
          <p className="muted px-4 py-2 text-xs">
            {u.more(formatNumber(data.bookings.length), formatNumber(data.count))}
          </p>
        )}
        <p className="muted px-4 py-2 text-xs">{u.note}</p>
      </div>
    </section>
  );
}
