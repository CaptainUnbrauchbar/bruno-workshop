import { describe, expect, it } from 'vitest';
import { canOpen, isAdminPath } from '../../../src/client/lib/access';
import {
  INVENTORY_PATHS,
  TRANSFER_PATH,
  inventoryListUrl,
  isInventoryPath,
  rememberInventorySearch,
} from '../../../src/client/lib/inventory/routes';

/** A real address for a route pattern. */
const address = (pattern: string) => pattern.replace(':id', '12');

const FRIEND_PAGES = ['/', '/job/5', '/job/new', '/job/5/edit', '/more', '/login', '/nowhere'];
const QUEUE_ADMIN_PAGES = ['/admin', '/admin/job/5', '/admin/users'];

describe('admins only (one rule for the client)', () => {
  it('the list lives at /inventory, every other page keeps the path it had in the former inventory app', () => {
    expect(INVENTORY_PATHS).toEqual({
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
    });
  });

  it('refuses every inventory address to a signed-in non-admin', () => {
    for (const pattern of Object.values(INVENTORY_PATHS)) {
      const path = address(pattern);
      expect(isAdminPath(path), path).toBe(true);
      expect(canOpen('user', path), path).toBe(false);
      expect(canOpen('admin', path), path).toBe(true);
    }
  });

  it('refuses what a printed QR label or a typed address looks like, with query and trailing slash', () => {
    for (const path of ['/item/1', '/item/1/', '/location/3', '/inventory/', '/item/1/edit', '/item/new']) {
      expect(canOpen('user', path), path).toBe(false);
    }
  });

  it('refuses the data transfer and the queue administration as well', () => {
    for (const path of [TRANSFER_PATH, `${TRANSFER_PATH}/`, ...QUEUE_ADMIN_PAGES]) {
      expect(canOpen('user', path), path).toBe(false);
      expect(canOpen('admin', path), path).toBe(true);
    }
  });

  it('leaves the pages of friends alone', () => {
    for (const path of FRIEND_PAGES) {
      expect(isAdminPath(path), path).toBe(false);
      expect(canOpen('user', path), path).toBe(true);
    }
  });

  it('matches whole path segments, not prefixes of a word', () => {
    for (const path of ['/items', '/scanner', '/administration', '/more/data-transfers', '/inventory-x']) {
      expect(isAdminPath(path), path).toBe(false);
    }
  });
});

describe('inventory section in the navigation', () => {
  it('knows its own pages', () => {
    for (const pattern of Object.values(INVENTORY_PATHS)) {
      expect(isInventoryPath(address(pattern)), pattern).toBe(true);
    }
    for (const path of [...FRIEND_PAGES, ...QUEUE_ADMIN_PAGES, TRANSFER_PATH]) {
      expect(isInventoryPath(path), path).toBe(false);
    }
  });

  it('leads back to the search and filters last used', () => {
    expect(inventoryListUrl()).toBe('/inventory');
    rememberInventorySearch('?q=m3&filter=low');
    expect(inventoryListUrl()).toBe('/inventory?q=m3&filter=low');
    rememberInventorySearch('');
    expect(inventoryListUrl()).toBe('/inventory');
  });
});
