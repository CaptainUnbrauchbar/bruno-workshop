// The create buttons of the inventory's first two tabs: a wide button heads the list in the same states on both
// (only above entries: neither while loading, nor on an error, nor in the empty state, which offers creating
// itself), and it opens the item form or the location sheet. The API calls are replaced.
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { queryKeys } from '../../src/client/api/queries';
import { inventoryApi } from '../../src/client/api/inventory/client';
import { INVENTORY_PATHS } from '../../src/client/lib/inventory/routes';
import { InventoryPage } from '../../src/client/pages/inventory/InventoryPage';
import { LocationsPage } from '../../src/client/pages/inventory/LocationsPage';
import type { Item, Location } from '../../src/shared/inventory/schemas';
import type { AuthStatus } from '../../src/shared/schemas';
import { makeItem, makeLocation } from '../unit/inventory/fixtures';
import { newQueryClient, settle } from './harness';

const ADMIN: AuthStatus = {
  authenticated: true,
  setup_required: false,
  language: 'en',
  default_language: 'en',
  user: {
    id: 1,
    name: 'Admin',
    role: 'admin',
    permissions: [],
    active: true,
    created_at: '2026-12-01T10:00:00Z',
    updated_at: '2026-12-01T10:00:00Z',
    last_login_at: null,
    job_count: 0,
    open_job_count: 0,
  },
} as AuthStatus;

const ITEMS: Item[] = [makeItem({ id: 1, name: 'Ball bearing' }), makeItem({ id: 2, name: 'Shaft collar' })];
const LOCATIONS: Location[] = [makeLocation({ id: 1, name: 'Workshop shelf' })];

function mockApi({ items = ITEMS, locations = LOCATIONS }: { items?: Item[]; locations?: Location[] } = {}) {
  vi.spyOn(inventoryApi, 'listItems').mockResolvedValue(items);
  vi.spyOn(inventoryApi, 'listLocations').mockResolvedValue(locations);
  vi.spyOn(inventoryApi, 'listCategories').mockResolvedValue([]);
  vi.spyOn(inventoryApi, 'openBookingCount').mockResolvedValue(0);
}

function renderAt(path: string) {
  const queryClient = newQueryClient();
  queryClient.setQueryData(queryKeys.auth, ADMIN);
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={INVENTORY_PATHS.list} element={<InventoryPage />} />
          <Route path={INVENTORY_PATHS.locations} element={<LocationsPage />} />
          <Route path={INVENTORY_PATHS.itemNew} element={<p>item form</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const newItem = () => screen.queryByRole('link', { name: 'New item' });
const newLocation = () => screen.queryAllByRole('button', { name: 'New location' });

describe('the create button of the items tab', () => {
  it('heads a list with entries and opens the item form', async () => {
    mockApi();
    renderAt(INVENTORY_PATHS.list);
    await settle();
    const link = newItem();
    expect(link).not.toBeNull();
    fireEvent.click(link as HTMLElement);
    await screen.findByText('item form');
  });

  it('is not there while loading, nor in the empty state', async () => {
    mockApi({ items: [] });
    vi.spyOn(inventoryApi, 'listItems').mockReturnValue(new Promise(() => undefined));
    renderAt(INVENTORY_PATHS.list);
    expect(newItem()).toBeNull();

    vi.restoreAllMocks();
    mockApi({ items: [] });
    renderAt(INVENTORY_PATHS.list);
    await settle();
    expect(newItem()).toBeNull();
  });
});

describe('the create button of the locations tab', () => {
  it('heads a list with entries and opens the location sheet', async () => {
    mockApi();
    renderAt(INVENTORY_PATHS.locations);
    await settle();
    const [button] = newLocation();
    expect(button).toBeDefined();
    fireEvent.click(button as HTMLElement);
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('is not there while loading, nor in the empty state', async () => {
    mockApi();
    vi.spyOn(inventoryApi, 'listLocations').mockReturnValue(new Promise(() => undefined));
    renderAt(INVENTORY_PATHS.locations);
    expect(newLocation()).toEqual([]);

    vi.restoreAllMocks();
    mockApi({ locations: [] });
    renderAt(INVENTORY_PATHS.locations);
    await settle();
    expect(newLocation()).toEqual([]);
  });
});
