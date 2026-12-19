// Search, filter and sorting in the client over the cached full list (instant, also offline).
// Same rules as `GET /api/items?q=`: every word must occur; attribute keys do not count.

import { normalizeCode } from '../../../shared/inventory/codes';
import { normalizeSearch, tokenizeSearch } from '../../../shared/inventory/format';
import type { Item } from '../../../shared/inventory/schemas';
import { compareText } from '../format';

export const QUICK_FILTERS = ['all', 'part', 'filament', 'tool', 'low'] as const;
export type QuickFilter = (typeof QUICK_FILTERS)[number];

export const SORT_OPTIONS = ['name', 'updated', 'quantity'] as const;
export type SortOption = (typeof SORT_OPTIONS)[number];

export interface InventoryQuery {
  q: string;
  filter: QuickFilter;
  category: string | null;
  sort: SortOption;
}

// Compute the search text per item object only once. New objects (after changes) get a new text.
const haystackCache = new WeakMap<Item, string>();

export function itemHaystack(item: Item): string {
  let text = haystackCache.get(item);
  if (text === undefined) {
    const values = Object.values(item.attributes).filter((v) => typeof v !== 'boolean');
    text = normalizeSearch(
      [
        item.code,
        item.name,
        item.category,
        item.notes ?? '',
        item.location_path ?? '',
        ...values.map(String),
      ].join(' '),
    );
    haystackCache.set(item, text);
  }
  return text;
}

export function matchesTokens(item: Item, tokens: string[]): boolean {
  if (tokens.length === 0) return true;
  const haystack = itemHaystack(item);
  // A code finds its entry also without the leading zeros (`t42` → `T042`).
  return tokens.every((token) => haystack.includes(token) || normalizeCode(token) === item.code);
}

function matchesFilter(item: Item, filter: QuickFilter): boolean {
  switch (filter) {
    case 'all':
      return true;
    case 'part':
    case 'filament':
    case 'tool':
      return item.item_type === filter;
    case 'low':
      return item.is_low;
  }
}

const LEVEL_RANK = { low: 0, medium: 1, high: 2 } as const;

/** Stock: “almost empty” first, then counted parts by quantity, then estimated ones by level. */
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
      return sorted.sort((a, b) => compareText(a.name, b.name) || a.id - b.id);
    case 'updated':
      return sorted.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.id - a.id);
    case 'quantity':
      return sorted.sort((a, b) => compareStock(a, b) || compareText(a.name, b.name));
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

// --- URL state (?q=&f=&cat=&sort=) ----------------------------------------------------------------------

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

/** Writes only deviations from the default into the URL so that it stays short. */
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
