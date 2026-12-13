// Inventarliste mit Suche und Filtern. Auf dem Handy liegen Suche und Filter unten im Daumenbereich;
// am Desktop stehen Liste und Detail (Kind-Route /item/:id) nebeneinander.

import { PackageSearch, Plus, SearchX } from 'lucide-react';
import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { Link, Outlet, useLocation, useMatch, useSearchParams } from 'react-router';
import { formatNumber } from '../../shared/format';
import { useCategories, useItems } from '../api/queries';
import { rememberInventorySearch } from '../components/AppShell';
import { EmptyState } from '../components/EmptyState';
import { FilterChips } from '../components/FilterChips';
import { ItemCard } from '../components/ItemCard';
import { PageHeader } from '../components/PageHeader';
import { CardSkeletons, ErrorState } from '../components/QueryState';
import { SearchBar } from '../components/SearchBar';
import { cn } from '../lib/cn';
import {
  filterItems,
  inventoryQueryToParams,
  isDefaultQuery,
  parseInventoryQuery,
  type InventoryQuery,
} from '../lib/search';
import { APP_NAME, INVENTORY_TITLE } from '../lib/appConfig';

/** Hält `--bottom-panel` auf der Höhe des unteren Suchbereichs, damit Toasts und FAB darüber liegen. */
function useBottomPanelHeight(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const root = document.documentElement;
    const update = () => {
      const fixed = getComputedStyle(element).position === 'fixed';
      root.style.setProperty('--bottom-panel', fixed ? `${element.offsetHeight}px` : '0px');
    };
    const observer = new ResizeObserver(update);
    observer.observe(element);
    window.addEventListener('resize', update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', update);
      root.style.removeProperty('--bottom-panel');
    };
  }, [ref]);
}

export function InventoryPage() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const detail = useMatch('/item/:id');
  const selectedId = detail?.params.id;
  const { data: items, isPending, isError, error, refetch } = useItems();
  const { entries } = useCategories();
  const categories = useMemo(() => entries.filter((e) => e.count > 0), [entries]);
  const panelRef = useRef<HTMLDivElement>(null);
  useBottomPanelHeight(panelRef);

  const query = parseInventoryQuery(params);
  const { q, filter, category, sort } = query;
  const filtered = useMemo(
    () => (items ? filterItems(items, { q, filter, category, sort }) : []),
    [items, q, filter, category, sort],
  );
  const lowCount = useMemo(() => items?.filter((i) => i.is_low).length ?? 0, [items]);

  useEffect(() => rememberInventorySearch(location.search), [location.search]);

  const update = (patch: Partial<InventoryQuery>) => {
    setParams(inventoryQueryToParams({ ...query, ...patch }), { replace: true, preventScrollReset: true });
  };

  const total = items?.length ?? 0;
  const subtitle = isPending
    ? 'Lade …'
    : isDefaultQuery(query)
      ? `${formatNumber(total)} ${total === 1 ? 'Teil' : 'Teile'}`
      : `${formatNumber(filtered.length)} von ${formatNumber(total)}`;

  let content: ReactNode;
  if (isPending) content = <CardSkeletons />;
  else if (isError) content = <ErrorState error={error} onRetry={() => void refetch()} />;
  else if (total === 0)
    content = (
      <div className="col-span-full">
        <EmptyState
          icon={PackageSearch}
          title="Noch keine Teile"
          action={
            <Link to="/item/new" className="btn btn-primary">
              <Plus className="size-5" aria-hidden />
              Erstes Teil anlegen
            </Link>
          }
        >
          Lege Schrauben, Filamente und alles andere an, um den Überblick zu behalten.
        </EmptyState>
      </div>
    );
  else if (filtered.length === 0)
    content = (
      <div className="col-span-full">
        <EmptyState
          icon={SearchX}
          title="Nichts gefunden"
          action={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => update({ q: '', filter: 'all', category: null })}
            >
              Filter zurücksetzen
            </button>
          }
        >
          {q ? <>Kein Teil passt zu „{q}“.</> : 'Kein Teil passt zu den gewählten Filtern.'}
        </EmptyState>
      </div>
    );
  else
    content = filtered.map((item) => (
      <ItemCard
        key={item.id}
        item={item}
        selected={selectedId === String(item.id)}
        search={location.search}
      />
    ));

  return (
    <div className="lg:flex lg:items-start">
      <section className={cn('min-w-0 flex-1', detail && 'hidden lg:block')} aria-label={INVENTORY_TITLE}>
        <title>{`${INVENTORY_TITLE} · ${APP_NAME}`}</title>
        <div className="lg:sticky lg:top-0 lg:z-20 lg:bg-stone-100/90 lg:pb-3 lg:backdrop-blur-md dark:lg:bg-stone-950/90">
          <PageHeader title={INVENTORY_TITLE} subtitle={subtitle} sticky={false} />
          <div
            ref={panelRef}
            className={cn(
              'fixed inset-x-0 bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-20 space-y-2 border-t border-stone-200 bg-stone-100/95 px-3 pt-2.5 pb-2 backdrop-blur-md dark:border-stone-800 dark:bg-stone-950/95',
              'lg:static lg:border-0 lg:bg-transparent lg:px-6 lg:pt-0 lg:pb-0 lg:backdrop-blur-none dark:lg:bg-transparent',
              detail && 'hidden lg:block',
            )}
          >
            <SearchBar value={q} onChange={(value) => update({ q: value })} />
            <FilterChips query={query} lowCount={lowCount} categories={categories} onChange={update} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 px-3 pt-1 pb-40 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] lg:px-6 lg:pb-8">
          {content}
        </div>

        <Link
          to="/item/new"
          className="btn btn-primary btn-icon fixed right-4 bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom)+var(--bottom-panel,0px)+0.75rem)] z-20 size-14 rounded-2xl shadow-lg lg:hidden"
          aria-label="Neues Teil anlegen"
        >
          <Plus className="size-7" />
        </Link>
      </section>

      {detail && (
        <aside className="lg:sticky lg:top-0 lg:h-dvh lg:w-[30rem] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-stone-200 lg:bg-white dark:lg:border-stone-800 dark:lg:bg-stone-900">
          <Outlet />
        </aside>
      )}
    </div>
  );
}
