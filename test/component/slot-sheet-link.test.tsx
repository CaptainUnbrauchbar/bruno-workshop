// Linking an original Bambu spool in the slot sheet: only spools without a Bambu spool ID are offered, as on the touch
// panel. One that has an ID keeps it until somebody removes it on the spool's page, and the bridge's refusal (somebody
// was faster) is shown without a way around it.
import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BridgeSlot, BridgeSpool } from '../../src/shared/bridge';
import { BridgeError, bridgeApi } from '../../src/client/api/bridge';
import { inventoryApi } from '../../src/client/api/inventory/client';
import { SlotSheet } from '../../src/client/components/printer/SlotSheet';
import { dismissToast, getToasts } from '../../src/client/lib/toast';
import { CATALOGS, PRINTING, renderApp, REVISION, SETTINGS, settle, useLanguage } from './harness';

const UUID = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';
const spool = (id: number, name: string, uuid: string | null = null): BridgeSpool => ({
  id,
  name,
  material: 'PLA',
  color_name: null,
  color_hex: '#FFFFFF',
  maker: null,
  quantity_g: 500,
  nominal_weight_g: 1000,
  bambu_tray_uuid: uuid,
});
const SLOT: BridgeSlot = {
  ams_id: 0,
  tray_id: 1,
  external: false,
  present: true,
  state: 11,
  in_use: false,
  reported: {
    tray_type: 'PLA',
    tray_info_idx: 'GFA00',
    color_hex: '#FFFFFFFF',
    nozzle_temp_min: 190,
    nozzle_temp_max: 230,
    cali_idx: -1,
    bambu: true,
    tray_uuid: UUID,
  },
  assignment: null,
  spool: null,
  unverified: false,
  unknown_bambu_spool: true,
};

async function openLink(spools: BridgeSpool[], lang: 'en' | 'de' = 'en') {
  useLanguage(lang);
  vi.spyOn(bridgeApi, 'spools').mockResolvedValue({ spools, synced_at: null });
  renderApp(
    <SlotSheet
      address={SLOT}
      slots={[SLOT]}
      snapshot={PRINTING}
      settings={SETTINGS}
      revision={REVISION}
      onClose={() => {}}
    />,
  );
  await settle();
  fireEvent.click(screen.getByRole('button', { name: CATALOGS[lang].slots.actions.link }));
  await settle();
}
const offered = () => screen.queryAllByRole('listitem').map((row) => row.textContent);

beforeEach(() => {
  for (const toast of getToasts()) dismissToast(toast.id);
  vi.spyOn(inventoryApi, 'listItems').mockResolvedValue([]);
  vi.spyOn(bridgeApi, 'slots').mockResolvedValue({ slots: [SLOT] });
});

describe('linking an original Bambu spool', () => {
  it('offers only spools without a Bambu spool ID and says how to link another', async () => {
    await openLink([spool(1, 'White'), spool(2, 'Linked', 'B'.repeat(32))]);
    expect(offered()).toHaveLength(1);
    expect(offered()[0]).toContain('White');
    expect(screen.getByText(/remove its ID on its page first/)).toBeTruthy();
  });

  it.each([
    ['en', 'Every spool has a Bambu spool ID. Remove the ID on the spool’s page first, then link it anew.'],
    [
      'de',
      'Jede Spule hat schon eine Bambu-Spulen-ID. Entferne sie zuerst auf der Seite der Spule, dann verknüpf sie neu.',
    ],
  ] as const)('says why there is none to offer (%s)', async (lang, text) => {
    await openLink([spool(2, 'Linked', 'B'.repeat(32))], lang);
    expect(offered()).toEqual([]);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('shows the bridge’s refusal and never offers to replace an ID', async () => {
    // The bridge's words offer its `replace`, which the app does not have.
    const refusal = 'The spool “White” already has another tag or Bambu spool ID. Confirm to replace it.';
    const link = vi
      .spyOn(bridgeApi, 'linkBambuSpool')
      .mockRejectedValue(
        new BridgeError('http', refusal, 409, 'conflict', [
          { path: 'spools.already_linked', message: refusal },
        ]),
      );
    await openLink([spool(1, 'White')]);
    fireEvent.click(screen.getByRole('button', { name: /White/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    await settle();
    expect(link).toHaveBeenCalledExactlyOnceWith(SETTINGS, 1, UUID);
    const text = /already has another Bambu spool ID\. Remove the ID on its page first/;
    expect(screen.getByText(text)).toBeTruthy();
    expect(getToasts().map(({ message }) => message)).toEqual([expect.stringMatching(text)]);
    expect(document.body.textContent).not.toContain('Confirm');
    expect(screen.queryByRole('button', { name: /replace/i })).toBeNull();
  });
});
