// Choosing the location in the item form: search over paths, “No location” and “Create a new location”.

import { Check, ChevronRight, MapPin, Plus, Search } from 'lucide-react';
import { useMemo, useState } from 'react';
import { tokenizeSearch, normalizeSearch } from '../../../shared/inventory/format';
import { useLocations } from '../../api/inventory/queries';
import { useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { BottomSheet } from '../BottomSheet';
import { LocationSheet } from './LocationSheet';

interface LocationPickerProps {
  id?: string;
  value: number | null;
  onChange: (locationId: number | null) => void;
}

export function LocationPicker({ id, value, onChange }: LocationPickerProps) {
  const t = useT();
  const { data: locations = [] } = useLocations();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const selected = locations.find((l) => l.id === value);

  const filtered = useMemo(() => {
    const tokens = tokenizeSearch(query);
    if (tokens.length === 0) return locations;
    return locations.filter((l) => {
      const path = normalizeSearch(l.path);
      return tokens.every((t) => path.includes(t));
    });
  }, [locations, query]);

  const pick = (locationId: number | null) => {
    onChange(locationId);
    setOpen(false);
    setQuery('');
  };

  return (
    <>
      <button
        id={id}
        type="button"
        className="input flex items-center gap-2 text-left"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
      >
        <MapPin className="muted size-5 shrink-0" aria-hidden />
        <span className={cn('min-w-0 flex-1 truncate', !selected && 'muted')}>
          {selected ? selected.path : t.item.noLocation}
        </span>
        <ChevronRight className="muted size-5 shrink-0" aria-hidden />
      </button>

      <BottomSheet open={open && !creating} onClose={() => setOpen(false)} title={t.locations.choose}>
        <div className="sticky top-0 z-10 -mx-5 bg-white px-5 pb-3 dark:bg-stone-900">
          <div className="relative">
            <Search
              className="muted pointer-events-none absolute top-1/2 left-3.5 size-5 -translate-y-1/2"
              aria-hidden
            />
            <input
              type="search"
              className="input pl-11"
              placeholder={t.locations.search}
              aria-label={t.locations.search}
              autoComplete="off"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
        </div>
        <ul className="-mx-2 space-y-0.5" role="listbox" aria-label={t.locations.listLabel}>
          {query.trim() === '' && (
            <li role="option" aria-selected={value === null}>
              <button
                type="button"
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-stone-100 dark:hover:bg-stone-800"
                onClick={() => pick(null)}
              >
                <span className="muted flex-1 italic">{t.item.noLocation}</span>
                {value === null && (
                  <Check className="size-5 text-accent-600 dark:text-accent-400" aria-hidden />
                )}
              </button>
            </li>
          )}
          {filtered.map((l) => (
            <li key={l.id} role="option" aria-selected={value === l.id}>
              <button
                type="button"
                className="flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-stone-100 dark:hover:bg-stone-800"
                style={query.trim() === '' ? { paddingLeft: `${0.75 + l.depth * 1.25}rem` } : undefined}
                onClick={() => pick(l.id)}
              >
                <span className="min-w-0 flex-1">
                  <span className={cn('block truncate', value === l.id && 'font-semibold')}>{l.name}</span>
                  {query.trim() !== '' && l.depth > 0 && (
                    <span className="muted block truncate text-xs">{l.path}</span>
                  )}
                </span>
                {value === l.id && (
                  <Check className="size-5 shrink-0 text-accent-600 dark:text-accent-400" aria-hidden />
                )}
              </button>
            </li>
          ))}
          {filtered.length === 0 && <li className="muted px-3 py-4 text-sm">{t.locations.noMatch(query)}</li>}
        </ul>
        <button type="button" className="btn btn-secondary mt-3 w-full" onClick={() => setCreating(true)}>
          <Plus className="size-5" aria-hidden />
          {query.trim() ? t.locations.createNamed(query.trim()) : t.locations.create}
        </button>
      </BottomSheet>

      <LocationSheet
        mode="create"
        open={creating}
        initialName={query.trim()}
        parentId={null}
        onClose={() => setCreating(false)}
        onSaved={(location) => {
          setCreating(false);
          pick(location.id);
        }}
      />
    </>
  );
}
