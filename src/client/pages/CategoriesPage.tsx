// Kategorien verwalten (/categories): Liste nach Art, mit Anzahl Felder und Teile.

import { ChevronRight, Cylinder, Boxes, Plus, Tags } from 'lucide-react';
import { Link } from 'react-router';
import { isProtectedCategory } from '../../shared/categories';
import { formatNumber } from '../../shared/format';
import type { ItemType } from '../../shared/schemas';
import { useCategories, type CategoryEntry } from '../api/queries';
import { EmptyState } from '../components/EmptyState';
import { PageHeader } from '../components/PageHeader';
import { ErrorState } from '../components/QueryState';
import { APP_NAME } from '../lib/appConfig';

function entryType(entry: CategoryEntry): ItemType {
  if (entry.category) return entry.category.item_type;
  return entry.types.has('filament') && !entry.types.has('part') ? 'filament' : 'part';
}

function plural(n: number, one: string, many: string): string {
  return `${formatNumber(n)} ${n === 1 ? one : many}`;
}

function CategoryRow({ entry }: { entry: CategoryEntry }) {
  const { category } = entry;
  const type = entryType(entry);
  const to = category
    ? `/categories/${category.id}`
    : `/categories/new?${new URLSearchParams({ name: entry.name, type }).toString()}`;
  const details = [
    category ? plural(category.fields.length, 'Feld', 'Felder') : 'noch nicht angelegt',
    plural(entry.count, 'Teil', 'Teile'),
    category?.estimate ? 'geschätzt' : null,
    category && category.item_type === 'part' && category.unit !== 'Stk' ? `Einheit ${category.unit}` : null,
  ].filter(Boolean);
  return (
    <li>
      <Link
        to={to}
        className="flex min-h-14 items-center gap-3 px-4 py-2 hover:bg-stone-50 dark:hover:bg-stone-800/40"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">
            {entry.name}
            {isProtectedCategory(entry.name) && (
              <span className="muted ml-2 text-xs font-normal">Standard</span>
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
  const { entries, list } = useCategories();
  const groups = (
    [
      ['part', 'Bauteile', Boxes],
      ['filament', 'Filament', Cylinder],
    ] as const
  ).map(([type, title, icon]) => ({
    type,
    title,
    icon,
    entries: entries.filter((e) => entryType(e) === type),
  }));

  return (
    <div className="mx-auto max-w-2xl">
      <title>{`Kategorien · ${APP_NAME}`}</title>
      <PageHeader
        title="Kategorien"
        subtitle={list.data ? plural(entries.length, 'Kategorie', 'Kategorien') : undefined}
        back="/more"
        actions={
          <Link to="/categories/new" className="btn btn-primary">
            <Plus className="size-5" aria-hidden />
            <span className="max-sm:sr-only">Neue Kategorie</span>
          </Link>
        }
      />
      <div className="space-y-6 px-3 pb-8 lg:px-6">
        <p className="muted px-1 text-sm">
          Eine Kategorie legt fest, welche Felder beim Anlegen eines Teils erscheinen und welche Werte auf der
          Karte stehen.
        </p>
        {list.isPending ? (
          <div className="card h-64 animate-pulse" aria-label="Lade Kategorien …" />
        ) : list.isError && !list.data ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : entries.length === 0 ? (
          <EmptyState icon={Tags} title="Noch keine Kategorien">
            Lege die erste Kategorie an, z. B. „Schrauben“ mit Gewinde und Länge.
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
