// Ortsdetail: Pfad, Unterorte, Teile (optional inkl. Unterorte), Anlegen/Bearbeiten/Löschen.

import { ChevronRight, MapPinOff, MapPinPlus, Pencil, Plus, Printer, Trash } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatNumber } from '../../shared/format';
import { useDeleteLocation, useItems, useLocationIndex, useLocations } from '../api/queries';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { EmptyState } from '../components/EmptyState';
import { ItemCard } from '../components/ItemCard';
import { LocationSheet } from '../components/LocationSheet';
import { PageHeader } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
import { toast } from '../lib/toast';
import { OFFLINE_HINT, useOnline } from '../lib/online';
import { sortItems } from '../lib/search';
import { APP_NAME } from '../lib/appConfig';

export function LocationDetailPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const { isPending, isError, error, refetch } = useLocations();
  const { data: items = [] } = useItems();
  const index = useLocationIndex();
  const remove = useDeleteLocation();
  const [recursive, setRecursive] = useState(false);
  const [sheet, setSheet] = useState<'edit' | 'child' | 'delete' | null>(null);
  const online = useOnline();
  const close = () => setSheet(null);

  const location = index.byId.get(id);
  const children = index.children.get(id) ?? [];
  const ancestors = location ? index.ancestors(id).slice(0, -1) : [];

  const shownItems = useMemo(() => {
    const ids = recursive ? index.subtreeIds(id) : new Set([id]);
    return sortItems(
      items.filter((i) => i.location_id !== null && ids.has(i.location_id)),
      'name',
    );
  }, [items, index, id, recursive]);

  if (isPending) return <PageHeader title="Lagerort" back="/locations" />;
  if (isError)
    return (
      <>
        <PageHeader title="Lagerort" back="/locations" />
        <ErrorState error={error} onRetry={() => void refetch()} />
      </>
    );
  if (!location) {
    return (
      <>
        <PageHeader title="Lagerort" back="/locations" />
        <EmptyState
          icon={MapPinOff}
          title={`Ort #${id} nicht gefunden`}
          action={
            <Link to="/locations" className="btn btn-secondary">
              Alle Orte
            </Link>
          }
        />
      </>
    );
  }

  const directItems = items.filter((i) => i.location_id === id).length;
  const deletable = children.length === 0 && directItems === 0;

  return (
    <div className="mx-auto max-w-5xl">
      <title>{`${location.name} · ${APP_NAME}`}</title>
      <PageHeader
        title={location.name}
        back="/locations"
        actions={
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => setSheet('edit')}
            aria-label="Ort bearbeiten"
          >
            <Pencil className="size-5" />
          </button>
        }
      />

      <div className="space-y-5 px-3 pb-8 lg:px-6">
        {(ancestors.length > 0 || location.notes) && (
          <div className="space-y-1">
            {ancestors.length > 0 && (
              <nav aria-label="Pfad" className="muted flex flex-wrap items-center gap-1 text-sm">
                {ancestors.map((a) => (
                  <span key={a.id} className="flex items-center gap-1">
                    <Link to={`/location/${a.id}`} className="hover:underline">
                      {a.name}
                    </Link>
                    <ChevronRight className="size-4" aria-hidden />
                  </span>
                ))}
                <span className="font-medium text-stone-700 dark:text-stone-300">{location.name}</span>
              </nav>
            )}
            {location.notes && <p className="text-stone-700 dark:text-stone-300">{location.notes}</p>}
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Link to={`/item/new?location=${location.id}`} className="btn btn-primary">
            <Plus className="size-5" aria-hidden />
            Teil hier anlegen
          </Link>
          <button type="button" className="btn btn-secondary" onClick={() => setSheet('child')}>
            <MapPinPlus className="size-5" aria-hidden />
            Unterort
          </button>
          <Link to={`/print-labels?locations=${location.id}`} className="btn btn-secondary">
            <Printer className="size-5" aria-hidden />
            Etikett
          </Link>
          <button
            type="button"
            className="btn btn-secondary text-red-700 dark:text-red-400"
            onClick={() => setSheet('delete')}
            disabled={!online}
            title={online ? undefined : OFFLINE_HINT}
          >
            <Trash className="size-5" aria-hidden />
            Löschen
          </button>
        </div>

        {children.length > 0 && (
          <section aria-labelledby="children-heading">
            <h2
              id="children-heading"
              className="mb-2 text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400"
            >
              Unterorte
            </h2>
            <ul className="card divide-y divide-stone-200 overflow-hidden dark:divide-stone-800">
              {children.map((child) => (
                <li key={child.id}>
                  <Link
                    to={`/location/${child.id}`}
                    className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-stone-50 dark:hover:bg-stone-800/40"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{child.name}</span>
                      {child.notes && <span className="muted block truncate text-xs">{child.notes}</span>}
                    </span>
                    <span className="muted text-sm tabular-nums">
                      {child.item_count === 1 ? '1 Teil' : `${formatNumber(child.item_count)} Teile`}
                    </span>
                    <ChevronRight className="muted size-5" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        <section aria-labelledby="items-heading">
          <div className="mb-2 flex items-center justify-between gap-3">
            <h2
              id="items-heading"
              className="text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400"
            >
              Teile · {formatNumber(shownItems.length)}
            </h2>
            {children.length > 0 && (
              <label className="flex min-h-12 cursor-pointer items-center gap-2 text-sm font-medium">
                <input
                  type="checkbox"
                  className="size-5 accent-accent-500"
                  checked={recursive}
                  onChange={(e) => setRecursive(e.target.checked)}
                />
                inkl. Unterorte
              </label>
            )}
          </div>
          {shownItems.length === 0 ? (
            <p className="card muted p-4 text-sm">
              {recursive || children.length === 0
                ? 'Hier liegen keine Teile.'
                : 'Direkt hier liegen keine Teile.'}
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fill,minmax(20rem,1fr))]">
              {shownItems.map((item) => (
                <ItemCard key={item.id} item={item} />
              ))}
            </div>
          )}
        </section>
      </div>

      <LocationSheet mode="edit" location={location} open={sheet === 'edit'} onClose={close} />
      <LocationSheet mode="create" parentId={location.id} open={sheet === 'child'} onClose={close} />
      {deletable ? (
        <ConfirmDialog
          open={sheet === 'delete'}
          title="Ort löschen?"
          message={<>„{location.name}“ wird gelöscht.</>}
          confirmLabel="Löschen"
          pending={remove.isPending}
          onClose={close}
          onConfirm={() =>
            remove.mutate(location.id, {
              onSuccess: () => {
                close();
                toast.success(`„${location.name}“ gelöscht.`);
                void navigate(location.parent_id ? `/location/${location.parent_id}` : '/locations', {
                  replace: true,
                });
              },
            })
          }
        />
      ) : (
        <ConfirmDialog
          open={sheet === 'delete'}
          title="Ort ist nicht leer"
          tone="primary"
          message={
            <>
              „{location.name}“ enthält noch{' '}
              {[
                children.length > 0 &&
                  (children.length === 1 ? '1 Unterort' : `${children.length} Unterorte`),
                directItems > 0 && (directItems === 1 ? '1 Teil' : `${directItems} Teile`),
              ]
                .filter(Boolean)
                .join(' und ')}
              . Verschiebe oder lösche sie zuerst.
            </>
          }
          confirmLabel="Verstanden"
          onClose={close}
          onConfirm={close}
        />
      )}
    </div>
  );
}
