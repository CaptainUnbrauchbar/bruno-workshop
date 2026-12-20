import { MapPinPlus, Plus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useItems, useLocations } from '../../api/inventory/queries';
import { EmptyState } from '../../components/EmptyState';
import { LocationSheet } from '../../components/inventory/LocationSheet';
import { LocationTree } from '../../components/inventory/LocationTree';
import { InventoryHeader } from '../../components/inventory/SectionNav';
import { ErrorState } from '../../components/QueryState';
import { subtreeItemCounts } from '../../lib/inventory/locations';
import { useT } from '../../i18n';
import { appName } from '../../lib/appConfig';
import { useBottomPanelHeight } from '../../lib/bottomPanel';

export function LocationsPage() {
  const t = useT();
  const { data: locations, isPending, isError, error, refetch } = useLocations();
  const { data: items = [] } = useItems();
  const [creating, setCreating] = useState(false);
  // Toasts sit above the floating "+" on the phone.
  const panelRef = useRef<HTMLDivElement>(null);
  useBottomPanelHeight(panelRef);
  const totals = useMemo(() => subtreeItemCounts(locations ?? [], items), [locations, items]);
  const withoutLocation = items.filter((i) => i.location_id === null).length;

  return (
    <div>
      <title>{`${t.locationsPage.tab} · ${appName()}`}</title>
      <InventoryHeader subtitle={locations ? t.locationsPage.count(locations.length) : undefined} />
      {/* Creating sits where the parts tab has it: on the phone the "+" floats at the left above the navigation, in
          the place and size of the parts tab's (above its filter chips: 0.5 rem padding, 2.25 rem chips, 0.5 rem
          gap); on the desktop the text button at the start of the page. */}
      <div
        ref={panelRef}
        className="pointer-events-none fixed bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] left-0 z-20 pb-13 pl-3 lg:pointer-events-auto lg:static lg:pb-3 lg:pl-6"
      >
        <button
          type="button"
          className="btn btn-secondary pointer-events-auto max-lg:px-0"
          onClick={() => setCreating(true)}
        >
          <Plus className="size-5 lg:hidden" aria-hidden />
          <span className="max-lg:sr-only">{t.locationsPage.new}</span>
        </button>
      </div>
      {/* On the phone the list ends above the floating "+". */}
      <div className="space-y-3 px-3 pb-28 lg:px-6 lg:pb-6">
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
