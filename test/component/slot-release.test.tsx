// Removing the external holder's spool: the bridge also resets the holder at the printer (up to about 10 s), and a
// printer that still shows its filament or could not be reached is said by the mutation itself – also when the slot
// sheet was closed during the wait. The bridge's call is replaced.
import { act, fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bridgeApi } from '../../src/client/api/bridge';
import { useBridgeSlotActions } from '../../src/client/api/bridgeQueries';
import { dismissToast, getToasts } from '../../src/client/lib/toast';
import type { BridgeSlotReleaseResult } from '../../src/shared/bridge';
import { CATALOGS, renderApp, REVISION, SETTINGS, settle } from './harness';

const HOLDER = { ams_id: 255, tray_id: 254 };

const released = (status: string | null): BridgeSlotReleaseResult => ({
  ...HOLDER,
  external: true,
  present: null,
  state: null,
  in_use: false,
  reported: null,
  assignment: null,
  spool: null,
  unknown_bambu_spool: false,
  printer_reset: status === null ? null : { status, at: null },
});

function Remove() {
  const { release } = useBridgeSlotActions(SETTINGS, REVISION);
  return (
    <button type="button" onClick={() => release.mutate(HOLDER)}>
      remove
    </button>
  );
}

const toastTexts = () => getToasts().map((toast) => toast.message);

beforeEach(() => {
  for (const toast of getToasts()) dismissToast(toast.id);
  vi.spyOn(bridgeApi, 'slots').mockResolvedValue({ slots: [] });
});

describe('removing the external holder’s spool', () => {
  it.each([
    ['not_confirmed', CATALOGS.en.slots.removedNotCleared],
    ['not_sent', CATALOGS.en.slots.removedNotSent],
  ])('says %s even when the sheet closed during the wait', async (status, text) => {
    let answer: (result: BridgeSlotReleaseResult) => void = () => undefined;
    vi.spyOn(bridgeApi, 'releaseSlot').mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { unmount, queryClient } = renderApp(<Remove />);
    fireEvent.click(screen.getByRole('button', { name: 'remove' }));
    await settle();
    // The person closes the sheet while the bridge waits for the printer; the mutation lives on in the client.
    unmount();
    act(() => answer(released(status)));
    await settle();
    expect(toastTexts()).toEqual([text]);
    queryClient.clear();
  });

  it('shows nothing of its own for a holder the printer shows empty, nor for an older bridge', async () => {
    for (const status of ['cleared', 'already_empty', null]) {
      vi.spyOn(bridgeApi, 'releaseSlot').mockResolvedValue(released(status));
      const { unmount } = renderApp(<Remove />);
      fireEvent.click(screen.getByRole('button', { name: 'remove' }));
      await settle();
      unmount();
    }
    expect(toastTexts()).toEqual([]);
  });
});
