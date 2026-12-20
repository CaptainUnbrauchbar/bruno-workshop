// Derived views of the flat location list (tree, paths, subtrees, an item's place) – without extra requests.

import type { Item, Location } from '../../../shared/inventory/schemas';

export interface LocationIndex {
  byId: Map<number, Location>;
  children: Map<number | null, Location[]>;
  /** Chain from the root up to and including `id`. */
  ancestors(id: number): Location[];
  /** `id` itself and all (sub-)sublocations. */
  subtreeIds(id: number): Set<number>;
}

/** Expects the list in tree order, as `GET /api/locations` delivers it. */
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

/** Number of items per location including all sublocations. */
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

/** Where an item lies, for the item card and the detail: its lowest location and that location's note. */
export interface ItemPlace {
  /** The full path from the root ("Workshop › Shelf 2 › Box 4"): the detail, search and tooltips. */
  path: string;
  /** The lowest location's name ("Box 4"). */
  name: string;
  /** The lowest location's note, trimmed, line breaks kept (where the compartment's coordinate stands, `A1`). */
  notes: string | null;
  /** The note's first non-empty line, trimmed: the card has one line for the place. */
  note: string | null;
}

/** Joins the names of a location path (`path` of a location, `location_path` of an item). */
const PATH_SEPARATOR = ' › ';

/**
 * The place of an item; `null` without a location. A location missing from `byId` (people who may only read the
 * inventory get no list of locations; or it has not arrived yet) leaves the last part of the item's path, without
 * a note.
 */
export function itemPlace(
  item: Pick<Item, 'location_id' | 'location_path'>,
  byId: ReadonlyMap<number, Location>,
): ItemPlace | null {
  if (item.location_id === null) return null;
  const location = byId.get(item.location_id);
  if (location) {
    const notes = location.notes?.replace(/\r\n?/g, '\n').trim() || null;
    const note = notes?.split('\n')[0]?.trim() ?? null;
    return { path: item.location_path ?? location.path, name: location.name, notes, note };
  }
  if (item.location_path === null) return null;
  const name = item.location_path.split(PATH_SEPARATOR).at(-1) ?? item.location_path;
  return { path: item.location_path, name, notes: null, note: null };
}

/** Targets for “Move”: all locations except `id` itself and its sublocations. */
export function moveTargets(locations: Location[], id: number): Location[] {
  const excluded = buildLocationIndex(locations).subtreeIds(id);
  return locations.filter((l) => !excluded.has(l.id));
}
