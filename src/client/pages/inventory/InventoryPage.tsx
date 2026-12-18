// Inventory list with search and filters. On the phone, search and filters sit at the bottom within thumb
// reach; on the desktop, list and detail (child route /item/:id) stand side by side.
// The list lives at /inventory; the detail is at /item/:id, because printed QR labels contain that path.
// People with an inventory permission see the same list, read-only: no tabs of the section, no "new item", no quick
// actions, and only the kinds of items granted to them (the API filters).

import { PackageSearch, Plus, SearchX } from 'lucide-react';
import { useEffect, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { Link, Outlet, useLocation, useMatch, useSearchParams } from 'react-router';
import { useCategories, useItems } from '../../api/inventory/queries';
import { EmptyState } from '../../components/EmptyState';
import { FilterChips } from '../../components/inventory/FilterChips';
import { ItemCard } from '../../components/inventory/ItemCard';
import { OpenBookingsNotice } from '../../components/inventory/OpenBookings';
import { InventoryHeader } from '../../components/inventory/SectionNav';
import { CardSkeletons, ErrorState } from '../../components/QueryState';
import { SearchBar } from '../../components/SearchBar';
import { cn } from '../../lib/cn';
import { INVENTORY_PATHS, rememberInventorySearch } from '../../lib/inventory/routes';
import { useInventoryAccess } from '../../lib/inventory/useInventoryAccess';
import { slotBadges } from '../../lib/inventory/slotBadges';
import { useSpoolSlots } from '../../lib/inventory/useSpoolSlots';
import {
  filterItems,
  inventoryQueryToParams,
  isDefaultQuery,
  parseInventoryQuery,
  type InventoryQuery,
} from '../../lib/inventory/search';
import { useT } from '../../i18n';
import { appName, inventoryTitle } from '../../lib/appConfig';
import { formatNumber } from '../../lib/format';

/** Keeps `--bottom-panel` at the height of the bottom search area, so toasts sit above it. */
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
  const t = useT();
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const detail = useMatch(INVENTORY_PATHS.item);
  const selectedId = detail?.params.id;
  const { data: items, isPending, isError, error, refetch } = useItems();
  const { entries } = useCategories();
  const { canEdit, types } = useInventoryAccess();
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
  // The AMS slots from the bridge (admins with a bridge on this device); the list never waits for them.
  const { bySpool } = useSpoolSlots();
  const badges = useMemo(() => slotBadges(items, bySpool, t), [items, bySpool, t]);

  useEffect(() => rememberInventorySearch(location.search), [location.search]);

  const update = (patch: Partial<InventoryQuery>) => {
    setParams(inventoryQueryToParams({ ...query, ...patch }), { replace: true, preventScrollReset: true });
  };

  const total = items?.length ?? 0;
  const subtitle = isPending
    ? t.common.loading
    : isDefaultQuery(query)
      ? t.locations.itemCount(total)
      : t.inventory.filtered(formatNumber(filtered.length), formatNumber(total));

  let content: ReactNode;
  if (isPending) content = <CardSkeletons count={6} tall label={t.inventory.loading} />;
  else if (isError) content = <ErrorState error={error} onRetry={() => void refetch()} />;
  else if (total === 0)
    content = (
      <div className="col-span-full">
        <EmptyState
          icon={PackageSearch}
          title={t.inventory.emptyTitle}
          action={
            canEdit && (
              <Link to={INVENTORY_PATHS.itemNew} className="btn btn-secondary">
                {t.inventory.emptyAction}
              </Link>
            )
          }
        >
          {canEdit ? t.inventory.emptyText : t.inventory.emptyTextReadOnly}
        </EmptyState>
      </div>
    );
  else if (filtered.length === 0)
    content = (
      <div className="col-span-full">
        <EmptyState
          icon={SearchX}
          title={t.inventory.noMatchTitle}
          action={
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => update({ q: '', filter: 'all', category: null })}
            >
              {t.inventory.resetFilters}
            </button>
          }
        >
          {q ? t.inventory.noMatchQuery(q) : t.inventory.noMatchFilters}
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
        readOnly={!canEdit}
        slot={badges.get(item.id) ?? null}
      />
    ));

  return (
    <div className="lg:flex lg:items-start">
      <section className={cn('min-w-0 flex-1', detail && 'hidden lg:block')} aria-label={inventoryTitle()}>
        <title>{`${inventoryTitle()} · ${appName()}`}</title>
        <div className="lg:sticky lg:top-0 lg:z-20 lg:bg-ground/90 lg:pb-3 lg:backdrop-blur-md">
          <InventoryHeader
            subtitle={subtitle}
            sticky={false}
            nav={canEdit}
            actions={canEdit ? <OpenBookingsNotice /> : undefined}
          />
          <div
            ref={panelRef}
            className={cn(
              'fixed inset-x-0 bottom-[calc(var(--spacing-nav)+env(safe-area-inset-bottom))] z-20 space-y-2 border-t border-stone-200 bg-stone-100/95 px-3 pt-2.5 pb-2 backdrop-blur-md dark:border-stone-800 dark:bg-stone-950/95',
              'lg:static lg:border-0 lg:bg-transparent lg:px-6 lg:pt-0 lg:pb-0 lg:backdrop-blur-none dark:lg:bg-transparent',
              detail && 'hidden lg:block',
            )}
          >
            {/* Creating sits with the search, where the list is worked on, at its start like the create buttons
                of the other pages; on the phone as an icon. */}
            <div className="flex gap-2">
              {canEdit && (
                <Link to={INVENTORY_PATHS.itemNew} className="btn btn-secondary shrink-0 max-lg:px-0">
                  <Plus className="size-5 lg:hidden" aria-hidden />
                  <span className="max-lg:sr-only">{t.nav.newItem}</span>
                </Link>
              )}
              <SearchBar
                value={q}
                onChange={(value) => update({ q: value })}
                placeholder={t.inventory.searchPlaceholder}
                label={t.inventory.searchLabel}
                className="min-w-0 flex-1"
              />
            </div>
            <FilterChips
              query={query}
              lowCount={lowCount}
              categories={categories}
              types={types}
              onChange={update}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 px-3 pt-1 pb-40 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fill,minmax(20rem,1fr))] lg:px-6 lg:pb-8">
          {content}
        </div>
      </section>

      {detail && (
        <aside className="lg:sticky lg:top-0 lg:h-dvh lg:w-[30rem] lg:shrink-0 lg:overflow-y-auto lg:border-l lg:border-stone-200 lg:bg-white dark:lg:border-stone-800 dark:lg:bg-stone-900">
          <Outlet />
        </aside>
      )}
    </div>
  );
}
