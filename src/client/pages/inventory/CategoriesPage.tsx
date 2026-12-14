// Manage categories (/categories): a list by type, with the number of fields and items.

import { ChevronRight, Cylinder, Boxes, Plus, Tags } from 'lucide-react';
import { Link } from 'react-router';
import { DEFAULT_UNITS, isProtectedCategory } from '../../../shared/inventory/categories';
import type { ItemType } from '../../../shared/inventory/schemas';
import { useCategories, type CategoryEntry } from '../../api/inventory/queries';
import { EmptyState } from '../../components/EmptyState';
import { SectionNav } from '../../components/inventory/SectionNav';
import { PageHeader } from '../../components/PageHeader';
import { ErrorState } from '../../components/QueryState';
import { useT } from '../../i18n';
import { appName } from '../../lib/appConfig';
import { categoryName } from '../../lib/inventory/categoryName';

function entryType(entry: CategoryEntry): ItemType {
  if (entry.category) return entry.category.item_type;
  return entry.types.has('filament') && !entry.types.has('part') ? 'filament' : 'part';
}

const DEFAULT_UNIT_VALUES: readonly string[] = Object.values(DEFAULT_UNITS);

function CategoryRow({ entry }: { entry: CategoryEntry }) {
  const t = useT();
  const { category } = entry;
  const type = entryType(entry);
  const to = category
    ? `/categories/${category.id}`
    : `/categories/new?${new URLSearchParams({ name: entry.name, type }).toString()}`;
  const details = [
    category ? t.categories.fields(category.fields.length) : t.categories.notCreated,
    t.locations.itemCount(entry.count),
    category?.estimate ? t.categories.estimated : null,
    category && category.item_type === 'part' && !DEFAULT_UNIT_VALUES.includes(category.unit)
      ? t.categories.unit(category.unit)
      : null,
  ].filter(Boolean);
  return (
    <li>
      <Link
        to={to}
        className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-stone-50 dark:hover:bg-stone-800/40"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {categoryName(entry.name)}
            {isProtectedCategory(entry.name) && (
              <span className="muted ml-2 text-xs font-normal">{t.categories.builtin}</span>
            )}
          </span>
          <span className="muted block truncate text-xs">{details.join(' · ')}</span>
        </span>
        <ChevronRight className="muted size-5 shrink-0" aria-hidden />
      </Link>
    </li>
  );
}

export function CategoriesPage() {
  const t = useT();
  const { entries, list } = useCategories();
  const groups = (
    [
      ['part', t.categories.parts, Boxes],
      ['filament', t.categories.filament, Cylinder],
    ] as const
  ).map(([type, title, icon]) => ({
    type,
    title,
    icon,
    entries: entries.filter((e) => entryType(e) === type),
  }));

  return (
    <div className="mx-auto max-w-2xl">
      <title>{`${t.categories.title} · ${appName()}`}</title>
      <PageHeader
        title={t.categories.title}
        subtitle={list.data ? t.categories.count(entries.length) : undefined}
        actions={
          <Link to="/categories/new" className="btn btn-primary">
            <Plus className="size-5" aria-hidden />
            <span className="max-sm:sr-only">{t.categories.new}</span>
          </Link>
        }
      />
      <SectionNav className="mb-4" />
      <div className="space-y-6 px-3 pb-8 lg:px-6">
        <p className="muted px-1 text-sm">{t.categories.intro}</p>
        {list.isPending ? (
          <div className="card h-64 animate-pulse" aria-label={t.categories.loading} />
        ) : list.isError && !list.data ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : entries.length === 0 ? (
          <EmptyState icon={Tags} title={t.categories.emptyTitle}>
            {t.categories.emptyText}
          </EmptyState>
        ) : (
          groups
            .filter((g) => g.entries.length > 0)
            .map(({ type, title, icon: Icon, entries: groupEntries }) => (
              <section key={type} className="space-y-2" aria-labelledby={`categories-${type}`}>
                <h2
                  id={`categories-${type}`}
                  className="flex items-center gap-2 px-1 text-sm font-semibold tracking-wide text-stone-500 uppercase dark:text-stone-400"
                >
                  <Icon className="size-4" aria-hidden />
                  {title}
                </h2>
                <ul className="card divide-y divide-stone-200 overflow-hidden dark:divide-stone-800">
                  {groupEntries.map((entry) => (
                    <CategoryRow key={entry.name} entry={entry} />
                  ))}
                </ul>
              </section>
            ))
        )}
      </div>
    </div>
  );
}
