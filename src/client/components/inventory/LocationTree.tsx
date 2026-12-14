// Tree of locations as an indented list with the number of items (including sub-locations).

import { ChevronRight, MapPin } from 'lucide-react';
import { Link } from 'react-router';
import type { Location } from '../../../shared/inventory/schemas';
import { useT } from '../../i18n';

interface LocationTreeProps {
  locations: Location[];
  totals: Map<number, number>;
}

export function LocationTree({ locations, totals }: LocationTreeProps) {
  const t = useT();
  return (
    <ul className="card divide-y divide-stone-200 overflow-hidden dark:divide-stone-800">
      {locations.map((location) => {
        const total = totals.get(location.id) ?? 0;
        return (
          <li key={location.id}>
            <Link
              to={`/location/${location.id}`}
              className="flex min-h-14 items-center gap-3 py-2 pr-3 hover:bg-stone-50 dark:hover:bg-stone-800/40"
              style={{ paddingLeft: `${0.75 + location.depth * 1.5}rem` }}
            >
              <MapPin
                className={
                  location.depth === 0 ? 'size-5 text-accent-600 dark:text-accent-400' : 'muted size-4'
                }
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className={location.depth === 0 ? 'block truncate font-semibold' : 'block truncate'}>
                  {location.name}
                </span>
                {location.notes && <span className="muted block truncate text-xs">{location.notes}</span>}
              </span>
              <span className="muted shrink-0 text-sm tabular-nums">
                {total === location.item_count
                  ? t.locations.itemCount(total)
                  : t.locations.total(t.locations.itemCount(total))}
              </span>
              <ChevronRight className="muted size-5 shrink-0" aria-hidden />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
