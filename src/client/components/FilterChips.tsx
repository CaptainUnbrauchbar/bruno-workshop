// Schnellfilter (Alle/Bauteile/Filamente/Bald leer) plus Kategorie und Sortierung im Bottom-Sheet.

import { ArrowUpDown, Check, ChevronDown, Tag, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { formatNumber } from '../../shared/format';
import { cn } from '../lib/cn';
import { SORT_LABELS, SORT_OPTIONS, type InventoryQuery, type QuickFilter } from '../lib/search';
import { BottomSheet } from './BottomSheet';

const QUICK: { value: QuickFilter; label: string }[] = [
  { value: 'all', label: 'Alle' },
  { value: 'part', label: 'Bauteile' },
  { value: 'filament', label: 'Filamente' },
  { value: 'low', label: 'Bald leer' },
];

interface FilterChipsProps {
  query: InventoryQuery;
  lowCount: number;
  categories: { name: string; count: number }[];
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

export function FilterChips({ query, lowCount, categories, onChange }: FilterChipsProps) {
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
        aria-label="Filter"
      >
        {QUICK.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={query.filter === value}
            className={cn('chip', query.filter === value && 'chip-active')}
            onClick={() => onChange({ filter: value })}
          >
            {label}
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
            aria-label={`Kategorie ${query.category} entfernen`}
          >
            <Tag className="size-4" aria-hidden />
            {query.category}
            <X className="size-4" aria-hidden />
          </button>
        ) : (
          <button type="button" className="chip" onClick={() => setSheet('category')}>
            <Tag className="size-4" aria-hidden />
            Kategorie
            <ChevronDown className="size-4" aria-hidden />
          </button>
        )}

        <button
          type="button"
          className="chip"
          onClick={() => setSheet('sort')}
          aria-label={`Sortierung: ${SORT_LABELS[query.sort]}`}
        >
          <ArrowUpDown className="size-4" aria-hidden />
          {query.sort === 'name' ? 'Sortieren' : SORT_LABELS[query.sort]}
        </button>
      </div>

      <BottomSheet open={sheet === 'category'} onClose={close} title="Nach Kategorie filtern">
        <div role="radiogroup" aria-label="Kategorie" className="-mx-2 space-y-0.5">
          <OptionButton selected={query.category === null} onClick={() => pick({ category: null })}>
            Alle Kategorien
          </OptionButton>
          {categories.map((c) => (
            <OptionButton
              key={c.name}
              selected={query.category?.toLowerCase() === c.name.toLowerCase()}
              onClick={() => pick({ category: c.name })}
            >
              {c.name} <span className="muted font-normal">· {formatNumber(c.count)}</span>
            </OptionButton>
          ))}
          {categories.length === 0 && <p className="muted px-3 py-4 text-sm">Noch keine Kategorien.</p>}
        </div>
      </BottomSheet>

      <BottomSheet open={sheet === 'sort'} onClose={close} title="Sortieren nach">
        <div role="radiogroup" aria-label="Sortierung" className="-mx-2 space-y-0.5">
          {SORT_OPTIONS.map((option) => (
            <OptionButton
              key={option}
              selected={query.sort === option}
              onClick={() => pick({ sort: option })}
            >
              {SORT_LABELS[option]}
            </OptionButton>
          ))}
        </div>
      </BottomSheet>
    </>
  );
}
