// The grams in the printer view's slots come from the app's own inventory. A page that stays open learns of a weighing
// on another device from the bridge: its copy is told at once, and grams that differ from the list here are the sign to
// read the list again – once, as the bridge's copy may be the older one.
import { screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { BridgeSlot } from '../../src/shared/bridge';
import { inventoryApi } from '../../src/client/api/inventory/client';
import { useSpoolWeights } from '../../src/client/api/inventory/queries';
import { withInventoryWeights } from '../../src/client/lib/slots';
import { renderApp, settle, useLanguage } from './harness';

const slot = (grams: number): BridgeSlot =>
  ({
    ams_id: 0,
    tray_id: 1,
    spool: { id: 7, name: 'PLA White', quantity_g: grams },
  }) as unknown as BridgeSlot;

function Grams({ bridge }: { bridge: number }) {
  const slots = [slot(bridge)];
  const weights = useSpoolWeights(true, slots);
  return <p>{withInventoryWeights(slots, weights)![0]!.spool!.quantity_g} g</p>;
}

let inInventory = 766;
const listItems = vi.fn();
beforeEach(() => {
  useLanguage('en');
  inInventory = 766;
  listItems.mockReset();
  vi.spyOn(inventoryApi, 'listItems').mockImplementation(() => {
    listItems();
    return Promise.resolve([{ id: 7, item_type: 'filament', quantity: inInventory }] as never);
  });
});

it('shows a weighing on another device as soon as the bridge knows of it', async () => {
  const { rerenderApp } = renderApp(<Grams bridge={766} />);
  await settle();
  expect(screen.getByText('766 g')).toBeTruthy();
  expect(listItems).toHaveBeenCalledTimes(1);

  inInventory = 427;
  rerenderApp(<Grams bridge={427} />);
  await settle();
  expect(screen.getByText('427 g')).toBeTruthy();
  expect(listItems).toHaveBeenCalledTimes(2);
});

it('keeps its own grams when the bridge’s copy is the older one, and does not ask on and on', async () => {
  const { rerenderApp } = renderApp(<Grams bridge={900} />);
  await settle();
  for (let poll = 0; poll < 4; poll += 1) {
    rerenderApp(<Grams bridge={900} />);
    await settle();
  }
  expect(screen.getByText('766 g')).toBeTruthy();
  expect(listItems).toHaveBeenCalledTimes(2);
});
