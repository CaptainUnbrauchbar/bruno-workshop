// Removing a spool's NFC tag or Bambu ID on its page, and the edit form that only shows them: tags are linked at the
// touch panel and changed only by removing them here first (the owner's decision of 2026-12-19). The inventory's
// calls are replaced (`vi.spyOn(inventoryApi, …)`); nothing touches the network.
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../src/client/api/client';
import { inventoryApi } from '../../src/client/api/inventory/client';
import { queryKeys } from '../../src/client/api/queries';
import { dismissToast, getToasts } from '../../src/client/lib/toast';
import { ItemDetailPage } from '../../src/client/pages/inventory/ItemDetailPage';
import { ItemFormPage } from '../../src/client/pages/inventory/ItemFormPage';
import type { Item } from '../../src/shared/inventory/schemas';
import type { AuthStatus } from '../../src/shared/schemas';
import { CATEGORIES, makeItem } from '../unit/inventory/fixtures';
import { newQueryClient, settle, useLanguage } from './harness';

const UID = '04A1B2C3D4E5F6';
const AT = '2026-12-01T10:00:00Z';
const TRAY = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';

const spool = (attributes: Item['attributes']): Item =>
  makeItem({
    id: 7,
    name: 'PLA Weiß',
    item_type: 'filament',
    category: 'Filament',
    unit: 'g',
    quantity: 800,
    attributes: { material: 'PLA', farbe_name: 'Weiß', ...attributes },
  });

const ADMIN: AuthStatus = {
  authenticated: true,
  user: { id: 1, name: 'Admin', role: 'admin', permissions: [] },
  setup_required: false,
  language: null,
  default_language: 'en',
};

function renderAt(path: string, item: Item, auth: AuthStatus = ADMIN) {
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
  vi.spyOn(inventoryApi, 'spoolUsage').mockResolvedValue({
    spool_id: item.id,
    total_g: 0,
    count: 0,
    weighed_at: null,
    bookings: [],
  });
  const queryClient = newQueryClient();
  queryClient.setQueryData(queryKeys.auth, auth);
  const page = (element: ReactElement) => (
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/item/:id" element={element} />
          <Route path="/item/:id/edit" element={<ItemFormPage mode="edit" />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  return { ...render(page(<ItemDetailPage />)), queryClient };
}

const removeTag = () => screen.queryByRole('button', { name: 'Remove NFC tag' });
const removeTray = () => screen.queryByRole('button', { name: 'Remove Bambu ID' });
const toasts = () => getToasts().map((toast) => [toast.tone, toast.message]);

beforeEach(() => {
  for (const toast of getToasts()) dismissToast(toast.id);
});

describe('removing a spool’s tag on its page', () => {
  it('offers "Remove NFC tag" only for a spool with a tag, "Remove Bambu ID" only with a Bambu ID', async () => {
    renderAt('/item/7', spool({ nfc_uid: UID }));
    await screen.findAllByText('PLA Weiß');
    expect(removeTag()).toBeTruthy();
    expect(removeTray()).toBeNull();
  });

  it('offers neither for a spool without a tag', async () => {
    renderAt('/item/7', spool({}));
    await screen.findAllByText('PLA Weiß');
    expect(removeTag()).toBeNull();
    expect(removeTray()).toBeNull();
  });

  it('offers nothing to someone who may only read the inventory', async () => {
    const reader: AuthStatus = {
      ...ADMIN,
      user: { id: 2, name: 'Reader', role: 'user', permissions: ['inventory.filament'] },
    };
    renderAt('/item/7', spool({ nfc_uid: UID, bambu_tray_uuid: TRAY }), reader);
    await screen.findAllByText('PLA Weiß');
    expect(screen.getByText(UID)).toBeTruthy();
    expect(removeTag()).toBeNull();
    expect(removeTray()).toBeNull();
  });

  it('asks first, then removes the tag only if it is still the one shown', async () => {
    const set = vi.spyOn(inventoryApi, 'setSpoolFields').mockResolvedValue(spool({ bambu_tray_uuid: TRAY }));
    renderAt('/item/7', spool({ nfc_uid: UID, bambu_tray_uuid: TRAY }));
    await screen.findAllByText('PLA Weiß');
    fireEvent.click(removeTag() as HTMLElement);
    const dialog = screen.getByRole('dialog', { name: 'Remove NFC tag?' });
    expect(dialog.textContent).toContain(`Tag ${UID} will be detached from this spool`);
    expect(set).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await settle();
    expect(set).toHaveBeenCalledWith(7, { nfc_uid: null, if_current: { nfc_uid: UID } });
    expect(toasts()).toContainEqual(['success', 'NFC tag removed.']);
    expect(removeTag()).toBeNull();
    expect(removeTray()).toBeTruthy();
  });

  it('removes a Bambu ID the same way', async () => {
    const set = vi.spyOn(inventoryApi, 'setSpoolFields').mockResolvedValue(spool({}));
    renderAt('/item/7', spool({ bambu_tray_uuid: TRAY }));
    await screen.findAllByText('PLA Weiß');
    fireEvent.click(removeTray() as HTMLElement);
    const dialog = screen.getByRole('dialog', { name: 'Remove Bambu ID?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }));
    await settle();
    expect(set).toHaveBeenCalledWith(7, { bambu_tray_uuid: null, if_current: { bambu_tray_uuid: TRAY } });
    expect(toasts()).toContainEqual(['success', 'Bambu ID removed.']);
  });

  it('says so when the tag changed meanwhile (409 precondition_failed) and reads the spool again', async () => {
    vi.spyOn(inventoryApi, 'setSpoolFields').mockRejectedValue(
      new ApiError('Precondition failed', 409, 'precondition_failed'),
    );
    const { queryClient } = renderAt('/item/7', spool({ nfc_uid: UID }));
    await screen.findAllByText('PLA Weiß');
    const reads = vi.mocked(inventoryApi.listItems).mock.calls.length;
    fireEvent.click(removeTag() as HTMLElement);
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Remove NFC tag?' })).getByRole('button', { name: 'Remove' }),
    );
    await settle();
    expect(toasts()).toContainEqual(['error', expect.stringMatching(/changed in the meantime/)]);
    expect(vi.mocked(inventoryApi.listItems).mock.calls.length).toBeGreaterThan(reads);
    expect(queryClient.isMutating()).toBe(0);
  });

  it('speaks German', async () => {
    useLanguage('de');
    renderAt('/item/7', spool({ nfc_uid: UID, bambu_tray_uuid: TRAY }));
    await screen.findAllByText('PLA Weiß');
    expect(screen.getByRole('button', { name: 'Bambu-ID entfernen' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'NFC-Tag entfernen' }));
    const dialog = screen.getByRole('dialog', { name: 'NFC-Tag entfernen?' });
    expect(dialog.textContent).toContain(
      `Der Tag ${UID} wird von dieser Spule gelöst. Danach kannst du ihn am Touch-Panel einer anderen Spule zuordnen.`,
    );
    expect(within(dialog).getByRole('button', { name: 'Entfernen' })).toBeTruthy();
  });
});

describe('the edit form shows the tag, but nobody types it', () => {
  it('the NFC tag and the Bambu ID are read-only, the filament ID stays editable', async () => {
    renderAt('/item/7/edit', spool({ nfc_uid: UID }));
    await settle();
    const nfc = (await screen.findByLabelText('NFC tag UID')) as HTMLInputElement;
    const tray = screen.getByLabelText('Bambu spool ID') as HTMLInputElement;
    const filamentId = screen.getByLabelText('Bambu filament ID') as HTMLInputElement;
    expect(nfc.readOnly).toBe(true);
    expect(nfc.value).toBe(UID);
    expect(tray.readOnly).toBe(true);
    expect(tray.value).toBe('');
    expect(tray.placeholder).toBe('Not linked');
    expect(filamentId.readOnly).toBe(false);
    expect(screen.getAllByText(/To change it, remove it on the spool’s page first/)).toHaveLength(2);
  });

  it('in German', async () => {
    useLanguage('de');
    renderAt('/item/7/edit', spool({}));
    await settle();
    const nfc = (await screen.findByLabelText('NFC-Tag-UID')) as HTMLInputElement;
    expect(nfc.readOnly).toBe(true);
    expect(nfc.placeholder).toBe('Nicht verknüpft');
    expect(screen.getByText(/Zum Ändern entfernst du ihn zuerst auf der Seite der Spule/)).toBeTruthy();
  });
});
