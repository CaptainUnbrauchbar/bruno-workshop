import { MapPinPlus, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useItems, useLocations } from '../../api/inventory/queries';
import { EmptyState } from '../../components/EmptyState';
import { LocationSheet } from '../../components/inventory/LocationSheet';
import { LocationTree } from '../../components/inventory/LocationTree';
import { InventoryHeader } from '../../components/inventory/SectionNav';
import { ErrorState } from '../../components/QueryState';
import { subtreeItemCounts } from '../../lib/inventory/locations';
import { useT } from '../../i18n';
import { appName } from '../../lib/appConfig';

export function LocationsPage() {
  const t = useT();
  const { data: locations, isPending, isError, error, refetch } = useLocations();
  const { data: items = [] } = useItems();
  const [creating, setCreating] = useState(false);
  const totals = useMemo(() => subtreeItemCounts(locations ?? [], items), [locations, items]);
  const withoutLocation = items.filter((i) => i.location_id === null).length;

  return (
    <div>
      <title>{`${t.locationsPage.tab} · ${appName()}`}</title>
      <InventoryHeader subtitle={locations ? t.locationsPage.count(locations.length) : undefined} />
      {/* Creating heads the list, a wide button on the phone and the desktop alike, in the same states and at the
          same offset (pt-1) as on the items tab: only above entries (no locations yet: the empty state offers it). */}
      <div className="space-y-3 px-3 pt-1 pb-6 lg:px-6">
        {!isPending && !isError && locations.length > 0 && (
          <button type="button" className="btn btn-secondary w-full" onClick={() => setCreating(true)}>
            <Plus className="size-5" aria-hidden />
            {t.locationsPage.new}
          </button>
        )}
        {isPending ? (
          <div className="card h-48 animate-pulse" aria-label={t.locationsPage.loading} />
        ) : isError ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : locations.length === 0 ? (
          <EmptyState
            icon={MapPinPlus}
            title={t.locationsPage.emptyTitle}
            action={
              <button type="button" className="btn btn-secondary" onClick={() => setCreating(true)}>
                {t.locationsPage.emptyAction}
              </button>
            }
          >
            {t.locationsPage.emptyText}
          </EmptyState>
        ) : (
          <LocationTree locations={locations} totals={totals} />
        )}
        {withoutLocation > 0 && (
          <p className="muted px-1 text-sm">{t.locationsPage.withoutLocation(withoutLocation)}</p>
        )}
      </div>
      <LocationSheet mode="create" open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
