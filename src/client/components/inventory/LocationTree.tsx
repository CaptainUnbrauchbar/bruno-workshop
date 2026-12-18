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
  // One card per top-level place with everything below it; on the desktop the cards stand in columns.
  const groups: (typeof locations)[] = [];
  for (const location of locations) {
    if (location.depth === 0 || groups.length === 0) groups.push([]);
    groups[groups.length - 1]?.push(location);
  }
  return (
    <div className="grid items-start gap-3 lg:grid-cols-2 2xl:grid-cols-3">
      {groups.map((group) => (
        <ul key={group[0]?.id} className="card divide-y divide-line overflow-hidden">
          {group.map((location) => {
            const total = totals.get(location.id) ?? 0;
            return (
              <li key={location.id}>
                <Link
                  to={`/location/${location.id}`}
                  className="flex min-h-14 items-center gap-3 py-2 pr-3 hover:bg-raised"
                  style={{ paddingLeft: `${0.75 + location.depth * 1.5}rem` }}
                >
                  <MapPin
                    className={location.depth === 0 ? 'size-5 text-accent-ink' : 'muted size-4'}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span
                      className={location.depth === 0 ? 'block truncate font-semibold' : 'block truncate'}
                    >
                      <span className="figure code-text muted mr-1.5 text-xs font-normal">
                        {location.code}
                      </span>
                      {location.name}
                    </span>
                    {location.notes && <span className="muted block truncate text-xs">{location.notes}</span>}
                  </span>
                  <span className="figure muted shrink-0 text-xs">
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
      ))}
    </div>
  );
}
