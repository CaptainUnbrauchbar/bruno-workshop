// Addresses of the inventory section. The list lives at
// /inventory; every other page keeps the path it had in the former inventory app (≤ 1.0.0), because printed QR labels
// contain /item/:id and /location/:id. DOM-free: the route table (App.tsx), the navigation and the rule "admins
// only" (lib/access.ts) all read this list, so a page added here is protected without further ado.

export const INVENTORY_PATHS = {
  list: '/inventory',
  itemNew: '/item/new',
  item: '/item/:id',
  itemEdit: '/item/:id/edit',
  locations: '/locations',
  location: '/location/:id',
  scan: '/scan',
  labels: '/print-labels',
  categories: '/categories',
  categoryNew: '/categories/new',
  category: '/categories/:id',
  /** Bookings of the printer bridge that wait for a spool. */
  filamentUsage: '/filament-usage',
} as const;

/** Import & restore of the inventory: a page of "More", for admins. */
export const TRANSFER_PATH = '/more/data-transfer';

const firstSegment = (path: string): string => path.split('/')[1] ?? '';

/** First path segments of the section: `inventory`, `item`, `locations`, `location`, `scan`, … */
export const INVENTORY_SEGMENTS: ReadonlySet<string> = new Set(
  Object.values(INVENTORY_PATHS).map(firstSegment),
);

/** Whether an address belongs to the inventory section (decides the active entry of the main navigation). */
export function isInventoryPath(pathname: string): boolean {
  return INVENTORY_SEGMENTS.has(firstSegment(pathname));
}

// Search and filters of the list as they were last used, so that the navigation entry leads back to them.
let lastSearch = '';

export function rememberInventorySearch(search: string): void {
  lastSearch = search;
}

/** Address of the list with the search and filters last used in this session. */
export function inventoryListUrl(): string {
  return `${INVENTORY_PATHS.list}${lastSearch}`;
}
