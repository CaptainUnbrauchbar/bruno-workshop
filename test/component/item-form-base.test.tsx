// The edit form of an item compares what the person typed with the item as it was when the form opened. The list
// of items is read again while the form is open (the window gets the focus back, another change refreshes it), and
// what others wrote meanwhile – a tag linked at the touch panel, a booking or a weighing, an adjustment – must
// survive a save that did not touch those fields. The inventory's calls are replaced; nothing touches the network.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { inventoryApi } from '../../src/client/api/inventory/client';
import { inventoryKeys } from '../../src/client/api/inventory/queries';
import { queryKeys } from '../../src/client/api/queries';
import { ItemFormPage } from '../../src/client/pages/inventory/ItemFormPage';
import type { Item, ItemPatch } from '../../src/shared/inventory/schemas';
import type { AuthStatus } from '../../src/shared/schemas';
import { CATEGORIES, makeItem } from '../unit/inventory/fixtures';
import { newQueryClient, settle } from './harness';

const AT = '2026-12-01T10:00:00Z';
const UID = '04A1B2C3D4E5F6';

const ADMIN: AuthStatus = {
  authenticated: true,
  user: { id: 1, name: 'Admin', role: 'admin', permissions: [] },
  setup_required: false,
  language: null,
  default_language: 'en',
};

const spool = (quantity: number, attributes: Item['attributes'] = {}): Item =>
  makeItem({
    id: 7,
    name: 'PLA Weiß',
    item_type: 'filament',
    category: 'Filament',
    unit: 'g',
    quantity,
    attributes: {
      material: 'PLA',
      farbe_name: 'Weiß',
      leergewicht_g: 200,
      bruttogewicht_g: 200 + quantity,
      ...attributes,
    },
  });

const part = (quantity: number): Item =>
  makeItem({ id: 9, name: 'M3 nut', category: 'Sonstiges', unit: 'pcs', quantity });

/** Opens the edit form of `item`, then lets the list bring `later` (what others wrote meanwhile). */
async function editWhileChanged(item: Item, later: Item): Promise<ItemPatch> {
  vi.spyOn(inventoryApi, 'listItems').mockResolvedValue([item]);
  vi.spyOn(inventoryApi, 'listCategories').mockResolvedValue(
    CATEGORIES.map((c, i) => ({
      ...c,
      id: i + 1,
      slicer_preset: null,
      item_count: 0,
      created_at: AT,
      updated_at: AT,
    })),
  );
  vi.spyOn(inventoryApi, 'listLocations').mockResolvedValue([]);
  const update = vi.spyOn(inventoryApi, 'updateItem').mockResolvedValue(later);
  const queryClient = newQueryClient();
  queryClient.setQueryData(queryKeys.auth, ADMIN);
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[`/item/${item.id}/edit`]}>
        <Routes>
          <Route path="/item/:id/edit" element={<ItemFormPage mode="edit" />} />
          <Route path="/item/:id" element={<p>detail</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await settle();
  await screen.findByRole('button', { name: 'Save' });
  // The list is read again while the form is open.
  act(() => queryClient.setQueryData(inventoryKeys.items, [later]));
  await settle();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await settle();
  expect(update).toHaveBeenCalledTimes(1);
  return update.mock.calls[0]?.[1] as ItemPatch;
}

describe('the edit form keeps what others wrote while it was open', () => {
  it('a tag linked at the touch panel meanwhile is not removed', async () => {
    const patch = await editWhileChanged(spool(800), spool(800, { nfc_uid: UID }));
    expect(patch.attributes).not.toHaveProperty('nfc_uid');
  });

  it('a booking meanwhile is not undone by the gross weight the form was opened with', async () => {
    const patch = await editWhileChanged(spool(800), spool(750));
    expect(patch.attributes).not.toHaveProperty('bruttogewicht_g');
    expect(patch).not.toHaveProperty('quantity');
  });

  it('an adjustment of a counted part meanwhile is not undone by the quantity the form was opened with', async () => {
    const patch = await editWhileChanged(part(10), part(8));
    expect(patch).not.toHaveProperty('quantity');
  });
});
