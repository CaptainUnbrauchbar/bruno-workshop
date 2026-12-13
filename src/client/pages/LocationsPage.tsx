import { MapPinPlus, Plus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { formatNumber } from '../../shared/format';
import { useItems, useLocations } from '../api/queries';
import { EmptyState } from '../components/EmptyState';
import { LocationSheet } from '../components/LocationSheet';
import { LocationTree } from '../components/LocationTree';
import { PageHeader } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
import { subtreeItemCounts } from '../lib/locations';
import { APP_NAME } from '../lib/appConfig';

export function LocationsPage() {
  const { data: locations, isPending, isError, error, refetch } = useLocations();
  const { data: items = [] } = useItems();
  const [creating, setCreating] = useState(false);
  const totals = useMemo(() => subtreeItemCounts(locations ?? [], items), [locations, items]);
  const withoutLocation = items.filter((i) => i.location_id === null).length;

  return (
    <div className="mx-auto max-w-3xl">
      <title>{`Orte · ${APP_NAME}`}</title>
      <PageHeader
        title="Lagerorte"
        subtitle={locations ? `${formatNumber(locations.length)} Orte` : undefined}
        actions={
          <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
            <Plus className="size-5" aria-hidden />
            <span className="max-sm:sr-only">Neuer Ort</span>
          </button>
        }
      />
      <div className="space-y-3 px-3 pb-6 lg:px-6">
        {isPending ? (
          <div className="card h-48 animate-pulse" aria-label="Lade Orte …" />
        ) : isError ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : locations.length === 0 ? (
          <EmptyState
            icon={MapPinPlus}
            title="Noch keine Lagerorte"
            action={
              <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                Ersten Ort anlegen
              </button>
            }
          >
            Lege Regale, Kisten und Fächer an – Orte lassen sich beliebig verschachteln.
          </EmptyState>
        ) : (
          <LocationTree locations={locations} totals={totals} />
        )}
        {withoutLocation > 0 && (
          <p className="muted px-1 text-sm">
            {withoutLocation === 1 ? '1 Teil hat' : `${formatNumber(withoutLocation)} Teile haben`} keinen
            Lagerort.
          </p>
        )}
      </div>
      <LocationSheet mode="create" open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
