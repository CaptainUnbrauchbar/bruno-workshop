// Suche, Filter und Sortierung im Client über die gecachte Gesamtliste (sofort, auch offline).
// Gleiche Regeln wie `GET /api/items?q=`: jedes Wort muss vorkommen; Attribut-Keys zählen nicht.

import { normalizeSearch, tokenizeSearch } from '../../shared/format';
import type { Item } from '../../shared/schemas';

export const QUICK_FILTERS = ['all', 'part', 'filament', 'low'] as const;
export type QuickFilter = (typeof QUICK_FILTERS)[number];

export const SORT_OPTIONS = ['name', 'updated', 'quantity'] as const;
export type SortOption = (typeof SORT_OPTIONS)[number];

export const SORT_LABELS: Record<SortOption, string> = {
  name: 'Name',
  updated: 'Zuletzt geändert',
  quantity: 'Bestand (knapp zuerst)',
};

export interface InventoryQuery {
  q: string;
  filter: QuickFilter;
  category: string | null;
  sort: SortOption;
}

// Suchtext je Item-Objekt nur einmal berechnen. Neue Objekte (nach Änderungen) erhalten neuen Text.
const haystackCache = new WeakMap<Item, string>();

export function itemHaystack(item: Item): string {
  let text = haystackCache.get(item);
  if (text === undefined) {
    const values = Object.values(item.attributes).filter((v) => typeof v !== 'boolean');
    text = normalizeSearch(
      [item.name, item.category, item.notes ?? '', item.location_path ?? '', ...values.map(String)].join(' '),
    );
    haystackCache.set(item, text);
  }
  return text;
}

export function matchesTokens(item: Item, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const haystack = itemHaystack(item);
  return tokens.every((token) => haystack.includes(token));
}

function matchesFilter(item: Item, filter: QuickFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'part':
    case 'filament':
      return item.item_type === filter;
    case 'low':
      return item.is_low;
  }
}

const collator = new Intl.Collator('de', { numeric: true, sensitivity: 'base' });

const LEVEL_RANK = { low: 0, medium: 1, high: 2 } as const;

/** Bestand: „bald leer“ zuerst, dann gezählte Teile nach Menge, dann geschätzte nach Stufe. */
function compareStock(a: Item, b: Item): number {
  if (a.is_low !== b.is_low) return a.is_low ? -1 : 1;
  const aEstimated = a.stock_level !== null;
  const bEstimated = b.stock_level !== null;
  if (aEstimated !== bEstimated) return aEstimated ? 1 : -1;
  if (a.stock_level !== null && b.stock_level !== null)
    return LEVEL_RANK[a.stock_level] - LEVEL_RANK[b.stock_level];
  return a.quantity - b.quantity;
}

export function sortItems(items: Item[], sort: SortOption): Item[] {
  const sorted = [...items];
  switch (sort) {
    case 'name':
      return sorted.sort((a, b) => collator.compare(a.name, b.name) || a.id - b.id);
    case 'updated':
      return sorted.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id);
    case 'quantity':
      return sorted.sort((a, b) => compareStock(a, b) || collator.compare(a.name, b.name));
  }
}

export function filterItems(items: Item[], query: InventoryQuery): Item[] {
  const tokens = tokenizeSearch(query.q);
  const category = query.category?.toLowerCase();
  const result = items.filter(
    (item) =>
      matchesFilter(item, query.filter) &&
      (!category || item.category.toLowerCase() === category) &&
      matchesTokens(item, tokens),
  );
  return sortItems(result, query.sort);
}

// --- URL-Zustand (?q=&f=&cat=&sort=) ----------------------------------------------------------------------

export function parseInventoryQuery(params: URLSearchParams): InventoryQuery {
  const f = params.get('f');
  const sort = params.get('sort');
  return {
    q: params.get('q') ?? '',
    filter: (QUICK_FILTERS as readonly string[]).includes(f ?? '') ? (f as QuickFilter) : 'all',
    category: params.get('cat') || null,
    sort: (SORT_OPTIONS as readonly string[]).includes(sort ?? '') ? (sort as SortOption) : 'name',
  };
}

/** Schreibt nur Abweichungen vom Standard in die URL, damit sie kurz bleibt. */
export function inventoryQueryToParams(query: InventoryQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.filter !== 'all') params.set('f', query.filter);
  if (query.category) params.set('cat', query.category);
  if (query.sort !== 'name') params.set('sort', query.sort);
  return params;
}

export function isDefaultQuery(query: InventoryQuery): boolean {
  return query.q === '' && query.filter === 'all' && query.category === null;
}
