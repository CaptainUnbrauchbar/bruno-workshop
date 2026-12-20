// Loading and unloading an AMS slot from its slot sheet (AP-42, to-do `extended-control-ui`, the owner's variant A):
// unload when the printer feeds from this slot, else load it into the empty extruder. Both ask first and say the
// nozzle temperature and how long it takes; the bridge answers once the change has begun, the snapshot shows it
// running (`[wechselt]`) and its end. Disabled with the reason when it cannot go now (client/lib/extendedControl.ts);
// none for the external holder, whose filament is loaded and pulled out by hand. Admin only.

import { LoaderCircle } from 'lucide-react';
import { useState } from 'react';
import type { BridgeSlot, PrinterSnapshot } from '../../../shared/bridge';
import { formatNumber } from '../../../shared/i18n/core';
import { useBridgeExtendedControls, useBridgePrinterControls } from '../../api/bridgeQueries';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { bridgeActionErrorMessage } from '../../lib/bridgeQueue';
import { extendedControlState, slotFeed } from '../../lib/extendedControl';
import { slotLabel } from '../../lib/slots';
import { toast } from '../../lib/toast';
import { ConfirmDialog } from '../ConfirmDialog';
import { ExtendedGateLine } from './PrinterTemperatures';

export function SlotFeedSection({
  slot,
  snapshot,
  settings,
  revision,
}: {
  slot: BridgeSlot;
  snapshot: PrinterSnapshot;
  settings: BridgeSettings;
  revision: number;
}) {
  const t = useT();
  const f = t.extendedControl.feed;
  const lang = useLanguage();
  const controls = useBridgePrinterControls(settings, revision);
  const commands = useBridgeExtendedControls(settings, revision);
  const [asking, setAsking] = useState(false);
  const state = extendedControlState(snapshot, {
    bridgeAnswers: controls.bridgeAnswers,
    busy: controls.busy,
  });
  const feed = slotFeed(snapshot, slot, state);
  if (!feed) return null;

  const label = slotLabel(slot, t);
  const name = slot.spool?.name ?? slot.reported?.tray_type ?? f.filamentOf(label);
  const temperature = feed.temperature === null ? null : formatNumber(feed.temperature, lang);
  const pending = feed.action === 'load' ? commands.load.isPending : commands.unload.isPending;

  const run = async () => {
    setAsking(false);
    try {
      if (feed.action === 'load') {
        await commands.load.mutateAsync({ ams_id: slot.ams_id, tray_id: slot.tray_id });
        toast.success(t.extendedControl.toasts.load(label));
      } else {
        await commands.unload.mutateAsync();
        toast.success(t.extendedControl.toasts.unload(label));
      }
    } catch (err) {
      toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
    }
  };

  const note = feed.block
    ? f.blocks[feed.block]
    : temperature === null
      ? null
      : feed.action === 'load'
        ? f.loadNote(temperature)
        : f.unloadNote(temperature);

  return (
    <section className="flex flex-col gap-2 border-t border-line pt-4" aria-label={f.title}>
      <h3 className="lbl">{f.title}</h3>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <span className="muted min-w-0 flex-1 text-sm">{note}</span>
        <button
          type="button"
          className={`btn shrink-0 ${feed.action === 'load' ? 'btn-tonal' : 'btn-secondary'}`}
          disabled={!feed.enabled || pending}
          onClick={() => setAsking(true)}
        >
          {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
          {feed.action === 'load' ? f.load(label) : f.unload(label)}
        </button>
      </div>
      <ExtendedGateLine state={state} feed />
      <ConfirmDialog
        open={asking}
        title={feed.action === 'load' ? f.confirmLoadTitle(label) : f.confirmUnloadTitle(label)}
        message={
          feed.action === 'load'
            ? f.confirmLoadText(name, temperature ?? '–')
            : f.confirmUnloadText(name, temperature ?? '–')
        }
        confirmLabel={feed.action === 'load' ? f.load(label) : f.unload(label)}
        tone="primary"
        onConfirm={() => void run()}
        onClose={() => setAsking(false)}
      />
    </section>
  );
}
