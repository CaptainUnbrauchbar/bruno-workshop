// Abgeleitete Sichten auf die flache Ortsliste (Baum, Pfade, Unterbäume) – ohne extra Requests.

import type { Item, Location } from '../../../shared/inventory/schemas';

export interface LocationIndex {
  byId: Map<number, Location>;
  children: Map<number | null, Location[]>;
  /** Kette von der Wurzel bis einschließlich `id`. */
  ancestors(id: number): Location[];
  /** `id` selbst und alle (Unter-)Unterorte. */
  subtreeIds(id: number): Set<number>;
}

/** Erwartet die Liste in Baumreihenfolge, wie `GET /api/locations` sie liefert. */
export function buildLocationIndex(locations: Location[]): LocationIndex {
  const byId = new Map(locations.map((l) => [l.id, l]));
  const children = new Map<number | null, Location[]>();
  for (const location of locations) {
    const list = children.get(location.parent_id) ?? [];
    list.push(location);
    children.set(location.parent_id, list);
  }

  return {
    byId,
    children,
    ancestors(id) {
      const chain: Location[] = [];
      const seen = new Set<number>();
      let current = byId.get(id);
      while (current && !seen.has(current.id)) {
        seen.add(current.id);
        chain.unshift(current);
        current = current.parent_id === null ? undefined : byId.get(current.parent_id);
      }
      return chain;
    },
    subtreeIds(id) {
      const result = new Set<number>([id]);
      const stack = [id];
      while (stack.length > 0) {
        const next = stack.pop();
        if (next === undefined) break;
        for (const child of children.get(next) ?? []) {
          if (!result.has(child.id)) {
            result.add(child.id);
            stack.push(child.id);
          }
        }
      }
      return result;
    },
  };
}

/** Anzahl Teile je Ort inklusive aller Unterorte. */
export function subtreeItemCounts(locations: Location[], items: Item[]): Map<number, number> {
  const index = buildLocationIndex(locations);
  const direct = new Map<number, number>();
  for (const item of items) {
    if (item.location_id !== null) direct.set(item.location_id, (direct.get(item.location_id) ?? 0) + 1);
  }
  const totals = new Map<number, number>();
  for (const location of locations) {
    let sum = 0;
    for (const id of index.subtreeIds(location.id)) sum += direct.get(id) ?? 0;
    totals.set(location.id, sum);
  }
  return totals;
}

/** Ziele für „Verschieben“: alle Orte außer `id` selbst und seinen Unterorten. */
export function moveTargets(locations: Location[], id: number): Location[] {
  const excluded = buildLocationIndex(locations).subtreeIds(id);
  return locations.filter((l) => !excluded.has(l.id));
}
