// Quick filters (All/Parts/Filaments/Running low) plus category and sorting in the bottom sheet.

import { ArrowUpDown, Check, ChevronDown, Tag, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { ItemType } from '../../../shared/inventory/schemas';
import { useT } from '../../i18n';
import { categoryName } from '../../lib/inventory/categoryName';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import { QUICK_FILTERS, SORT_OPTIONS, type InventoryQuery } from '../../lib/inventory/search';
import { BottomSheet } from '../BottomSheet';

interface FilterChipsProps {
  query: InventoryQuery;
  lowCount: number;
  categories: { name: string; count: number }[];
  /** Kinds of items the person sees: the chips "Parts" and "Filaments" only make sense with both. */
  types: readonly ItemType[];
  onChange: (patch: Partial<InventoryQuery>) => void;
}

function OptionButton({
  selected,
  onClick,
  children,
}: {
  selected: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        'flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-stone-100 dark:hover:bg-stone-800',
        selected && 'font-semibold',
      )}
    >
      <span className="min-w-0 flex-1">{children}</span>
      {selected && <Check className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />}
    </button>
  );
}

const isItemType = (value: string): value is ItemType => value === 'part' || value === 'filament';

export function FilterChips({ query, lowCount, categories, types, onChange }: FilterChipsProps) {
  const t = useT();
  const [sheet, setSheet] = useState<'category' | 'sort' | null>(null);
  const close = () => setSheet(null);
  const pick = (patch: Partial<InventoryQuery>) => {
    onChange(patch);
    close();
  };

  return (
    <>
      <div
        className="scrollbar-none -mx-3 flex gap-2 overflow-x-auto px-3 lg:-mx-6 lg:flex-wrap lg:overflow-visible lg:px-6"
        role="toolbar"
        aria-label={t.filter.label}
      >
        {QUICK_FILTERS.filter((value) => !isItemType(value) || types.length > 1).map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={query.filter === value}
            className={cn('chip', query.filter === value && 'chip-active')}
            onClick={() => onChange({ filter: value })}
          >
            {t.filter.quick[value]}
            {value === 'low' && lowCount > 0 && (
              <span
                className={cn(
                  'rounded-full px-1.5 text-xs font-bold tabular-nums',
                  query.filter === 'low'
                    ? 'bg-stone-950/15'
                    : 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300',
                )}
              >
                {formatNumber(lowCount)}
              </span>
            )}
          </button>
        ))}

        <span className="my-2 w-px shrink-0 bg-stone-300 dark:bg-stone-700" aria-hidden />

        {query.category ? (
          <button
            type="button"
            className="chip chip-active"
            onClick={() => onChange({ category: null })}
            aria-label={t.filter.removeCategory(categoryName(query.category))}
          >
            <Tag className="size-4" aria-hidden />
            {categoryName(query.category)}
            <X className="size-4" aria-hidden />
          </button>
        ) : (
          <button type="button" className="chip" onClick={() => setSheet('category')}>
            <Tag className="size-4" aria-hidden />
            {t.filter.category}
            <ChevronDown className="size-4" aria-hidden />
          </button>
        )}

        <button
          type="button"
          className="chip"
          onClick={() => setSheet('sort')}
          aria-label={t.filter.sortCurrent(t.filter.sortOptions[query.sort])}
        >
          <ArrowUpDown className="size-4" aria-hidden />
          {query.sort === 'name' ? t.filter.sort : t.filter.sortOptions[query.sort]}
        </button>
      </div>

      <BottomSheet open={sheet === 'category'} onClose={close} title={t.filter.byCategory}>
        <div role="radiogroup" aria-label={t.filter.category} className="-mx-2 space-y-0.5">
          <OptionButton selected={query.category === null} onClick={() => pick({ category: null })}>
            {t.filter.allCategories}
          </OptionButton>
          {categories.map((c) => (
            <OptionButton
              key={c.name}
              selected={query.category?.toLowerCase() === c.name.toLowerCase()}
              onClick={() => pick({ category: c.name })}
            >
              {categoryName(c.name)} <span className="muted font-normal">· {formatNumber(c.count)}</span>
            </OptionButton>
          ))}
          {categories.length === 0 && <p className="muted px-3 py-4 text-sm">{t.filter.noCategories}</p>}
        </div>
      </BottomSheet>

      <BottomSheet open={sheet === 'sort'} onClose={close} title={t.filter.sortBy}>
        <div role="radiogroup" aria-label={t.filter.sortOrder} className="-mx-2 space-y-0.5">
          {SORT_OPTIONS.map((option) => (
            <OptionButton
              key={option}
              selected={query.sort === option}
              onClick={() => pick({ sort: option })}
            >
              {t.filter.sortOptions[option]}
            </OptionButton>
          ))}
        </div>
      </BottomSheet>
    </>
  );
}
