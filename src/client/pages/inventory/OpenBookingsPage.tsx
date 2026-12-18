// Filament without a spool (/filament-usage, admins): the bookings of the printer bridge that deducted nothing,
// because the slot had no spool or the spool no longer exists, each with the way to assign it to a spool
// afterwards. Reached from the notice in the head of the item list, which is there only while such bookings exist.

import { PackageCheck } from 'lucide-react';
import { useOpenBookings } from '../../api/inventory/queries';
import { EmptyState } from '../../components/EmptyState';
import { OpenBookingList } from '../../components/inventory/OpenBookings';
import { PageHeader } from '../../components/PageHeader';
import { CardSkeletons, ErrorState } from '../../components/QueryState';
import { useT } from '../../i18n';
import { appName } from '../../lib/appConfig';
import { inventoryListUrl } from '../../lib/inventory/routes';

export function OpenBookingsPage() {
  const t = useT();
  const u = t.usage;
  const { data, isPending, isError, error, refetch } = useOpenBookings(true);

  return (
    <div className="mx-auto max-w-2xl pb-24 lg:pb-8">
      <title>{`${u.openTitle} · ${appName()}`}</title>
      <PageHeader title={u.openTitle} back={inventoryListUrl()} />
      <div className="space-y-4 px-3 lg:px-6">
        {isPending ? (
          <CardSkeletons count={2} tall label={u.loading} />
        ) : isError ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : data.length === 0 ? (
          <EmptyState icon={PackageCheck} title={u.openEmptyTitle}>
            {u.openEmptyText}
          </EmptyState>
        ) : (
          <>
            <p className="muted text-sm">{u.openIntro}</p>
            <OpenBookingList bookings={data} />
          </>
        )}
      </div>
    </div>
  );
}
