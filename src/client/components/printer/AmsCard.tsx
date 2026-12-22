// The AMS in the printer view: one card per unit with its slots as spools (slot names A1 … as on the printer, the
// colour also as text, remaining amount, the active slot), the external spool at the foot of the last card, and for
// each slot the spool of the app assigned to it (AP-33), which opens the slot sheet. Slot values that are not the
// printer's now are greyed, with a short marker in the head (`Stand 19:05`); the full line is the marker's title and
// stands in the slot sheet, so nothing in the card moves when the marker comes or goes (owner, 2026-12-19). Spools
// that are the bridge's copy (it cannot reach the app) get a marker of their own in the same place. As on the touch
// panel: a drying unit (AP-46) gets the mark border of a running card, `[drying]` beside its title and the run under
// the head (`PETG 65 °C · 11 h 25 min left`) instead of the unit's temperature; a slot whose spool the AMS reads says
// `[reading]`, and nothing of its filament until the read ends. The slot whose filament ran out during the print says
// what it waits for, or from which slot the printer went on.

import { CloudOff, History, Pencil } from 'lucide-react';
import type { AmsTray, AmsUnit, BridgeRunout, BridgeSlot, ExternalSpool } from '../../../shared/bridge';
import { EXTERNAL_SLOT } from '../../../shared/printer';
import type { SlotAddress } from '../../api/bridge';
import { useLanguage, useT } from '../../i18n';
import { cn } from '../../lib/cn';
import { dryingView, filamentView, slotName, unitClimate, unitName } from '../../lib/printer';
import { runoutSlotHint } from '../../lib/runoutNow';
import { findSlot, slotLabel } from '../../lib/slots';
import { MachineLight } from './MachineLight';
import { SlotSpoolLine } from './SlotSpoolLine';
import { SpoolSwatch } from './SpoolSwatch';

/** What a tile needs of the slot list: its slot (when the bridge lists it) and the opener of the sheet. */
export interface SlotLink {
  slots: BridgeSlot[] | undefined;
  onOpen: (slot: SlotAddress) => void;
  /** The slot values are not the printer's now: the tiles are greyed (the head's marker says since when). */
  stale: boolean;
}

/** The marker of a stale slot list (`staleSlotsMarker`): the short text in the head, the full line for its title. */
export interface StaleMarker {
  short: string;
  full: string;
}

/** An empty AMS slot without a spool of the app has nothing to show or do: no spool line. */
function showsSpoolLine(slot: BridgeSlot): boolean {
  return slot.present !== false || slot.assignment !== null;
}

function TrayTile({
  unitId,
  tray,
  link,
  runout,
}: {
  unitId: number;
  tray: AmsTray;
  link: SlotLink | null;
  runout: BridgeRunout | null;
}) {
  const t = useT();
  const lang = useLanguage();
  const view = filamentView(tray, t, lang);
  const facts = [view.material, view.kind === 'filament' ? view.color : null].filter(Boolean).join(' · ');
  const address = { ams_id: unitId, tray_id: tray.slot };
  const slot = link ? findSlot(link.slots, address) : undefined;
  const ranOut = view.kind === 'filament' ? null : runoutSlotHint(runout, address, t);
  return (
    <li
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-field p-3',
        view.active
          ? 'border-[1.5px] border-mark bg-accent-soft'
          : ranOut?.waits
            ? 'border-[1.5px] border-warn bg-surface'
            : view.kind === 'empty'
              ? 'border border-dashed border-line-strong'
              : 'border border-line bg-surface',
      )}
    >
      <div className="flex min-w-0 items-center gap-3">
        <SpoolSwatch
          color={view.color}
          empty={view.kind !== 'filament'}
          label={view.colorText}
          className="size-10 lg:size-11"
        />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className={cn('lbl font-mono', view.active && 'text-accent-ink')}>
              {view.active
                ? `${slotName(unitId, tray.slot)} · ${t.printer.active}`
                : slotName(unitId, tray.slot)}
            </span>
            {view.kind === 'reading' && (
              <MachineLight light={{ tone: 'accent', live: true }}>{t.printer.slotReadingWord}</MachineLight>
            )}
          </span>
          <span
            className={cn(
              'font-semibold',
              // The read is a sentence, not a name: it wraps on the phone's two columns instead of being cut.
              view.kind === 'reading' ? 'text-sm leading-snug font-medium text-ink-2' : 'truncate',
            )}
          >
            {view.title}
          </span>
          {facts && <span className="figure muted truncate text-xs">{facts}</span>}
          {view.remain && (
            <span
              className={cn(
                'text-xs',
                // A figure in the monospaced face; "remaining unknown" as quiet text.
                tray.remain_percent === null ? 'muted' : 'figure',
                view.low && 'font-medium text-bad',
                !view.low && 'muted',
              )}
            >
              {view.remain}
            </span>
          )}
        </span>
      </div>
      {ranOut && (
        <p
          className={cn(
            'm-0 border-t border-line pt-1.5 text-xs',
            ranOut.waits ? 'font-medium text-warn' : 'muted',
          )}
        >
          {ranOut.text}
        </p>
      )}
      {slot && link && showsSpoolLine(slot) && (
        <SlotSpoolLine slot={slot} label={slotLabel(address, t)} onOpen={() => link.onOpen(address)} />
      )}
    </li>
  );
}

function ExternalSpoolRow({ spool, link }: { spool: ExternalSpool | null; link: SlotLink | null }) {
  const t = useT();
  const lang = useLanguage();
  const view = spool ? filamentView(spool, t, lang) : null;
  const slot = link ? findSlot(link.slots, EXTERNAL_SLOT) : undefined;
  // The printer does not sense a spool on the holder, so one can be assigned to an empty one too: its opener then
  // stands at the end of the row instead of under it in a line that would say nothing.
  const inlineOpener = slot !== undefined && link !== null && !showsSpoolLine(slot);
  return (
    <div className={cn('flex flex-col gap-2 border-t border-line pt-3', link?.stale && 'opacity-60')}>
      <div className="flex items-center gap-2.5 text-sm">
        <SpoolSwatch
          color={view?.color ?? null}
          empty={view?.kind !== 'filament'}
          label={view?.colorText ?? t.printer.externalNotReported}
          className="size-6"
        />
        <span className={cn('lbl', view?.active && 'text-accent-ink')}>
          {view?.active ? `${t.printer.external} · ${t.printer.active}` : t.printer.external}
        </span>
        {view === null ? (
          <span className="muted">{t.printer.externalNotReported}</span>
        ) : view.kind === 'filament' ? (
          <span className="min-w-0 truncate">
            <span className="font-medium">{view.title}</span>
            {view.remain && (
              <span className={cn('figure text-xs', view.low ? 'text-bad' : 'muted')}> · {view.remain}</span>
            )}
          </span>
        ) : (
          <span className="muted">{view.kind === 'empty' ? t.printer.noSpool : t.printer.slotUnknown}</span>
        )}
        {inlineOpener && (
          <button
            type="button"
            className="btn btn-ghost btn-sm btn-icon -my-1.5 -mr-1.5 ml-auto shrink-0"
            aria-label={t.slots.openSlot(t.printer.external)}
            title={t.slots.openSlot(t.printer.external)}
            onClick={() => link.onOpen(EXTERNAL_SLOT)}
          >
            <Pencil className="size-4" aria-hidden />
          </button>
        )}
      </div>
      {slot && link && !inlineOpener && (
        <SlotSpoolLine
          slot={slot}
          label={t.printer.external}
          onOpen={() => link.onOpen(EXTERNAL_SLOT)}
          className="pl-[34px]"
        />
      )}
    </div>
  );
}

export function AmsCard({
  unit,
  unitCount,
  externalSpool,
  link,
  slotsError,
  stale,
  spoolsStale,
  runout = null,
}: {
  unit: AmsUnit | null;
  unitCount: number;
  /** Shown at the foot of the last card. */
  externalSpool?: ExternalSpool | null;
  link: SlotLink | null;
  /** The slot list could not be fetched (shown on the last card, beside the external spool). */
  slotsError?: string | null;
  /** The slot values are not the printer's now: the marker in the head (shown on the first card). */
  stale?: StaleMarker | null;
  /** The spools are the bridge's copy (it cannot reach the app): the marker in the head; never with `stale`. */
  spoolsStale?: StaleMarker | null;
  /** The run-out of the print that runs: its slot's tile says what it waits for. */
  runout?: BridgeRunout | null;
}) {
  const t = useT();
  const lang = useLanguage();
  const headingId = `printer-ams-${unit?.id ?? 'none'}`;
  const drying = unit ? dryingView(unit, t, lang) : null;
  const dryingLine = drying ? [drying.setting, drying.left].filter(Boolean).join(' · ') : '';
  const marker = stale ?? spoolsStale ?? null;
  const MarkerIcon = stale ? History : CloudOff;
  return (
    <section
      className={cn(
        'card flex flex-col gap-4 p-4 lg:p-5',
        // A drying unit is live: the mark border of a running card.
        drying && 'inset-ring-[1.5px] inset-ring-mark',
      )}
      aria-labelledby={headingId}
    >
      {/* One line: the title (and `[drying]`) left; the marker and the climate right, the climate cut before the
          line would wrap. */}
      <div className="flex min-w-0 flex-col gap-1.5">
        <div className="flex min-w-0 items-baseline justify-between gap-3">
          <span className="flex shrink-0 items-baseline gap-2.5">
            <h2 id={headingId} className="text-[15px] font-semibold">
              {unit ? unitName(unit, unitCount, t) : t.printer.ams}
            </h2>
            {drying && <MachineLight light={{ tone: 'accent', live: true }}>{t.printer.drying}</MachineLight>}
          </span>
          <span className="flex min-w-0 items-baseline gap-3">
            {marker && (
              <span
                role="status"
                title={marker.full}
                className="lbl figure flex shrink-0 items-center gap-1.5 self-center text-warn"
              >
                <MarkerIcon className="size-3.5 shrink-0" aria-hidden />
                <span aria-hidden>{marker.short}</span>
                <span className="sr-only">{marker.full}</span>
              </span>
            )}
            {unit && <span className="lbl figure truncate">{unitClimate(unit, t, lang)}</span>}
          </span>
        </div>
        {/* The drying run under the head: the filament, the set temperature and the time left. */}
        {dryingLine && <p className="figure m-0 truncate text-[13px] text-accent-ink">{dryingLine}</p>}
      </div>
      {unit ? (
        // Four slots in a row from 1280 px (the card spans the page there), two by two below.
        <ul
          className={cn(
            'm-0 grid list-none grid-cols-2 gap-2.5 p-0 xl:grid-cols-4',
            link?.stale && 'opacity-60',
          )}
        >
          {unit.trays.map((tray) => (
            <TrayTile key={tray.slot} unitId={unit.id} tray={tray} link={link} runout={runout} />
          ))}
        </ul>
      ) : (
        <p className="muted text-sm">{t.printer.noAms}</p>
      )}
      {externalSpool !== undefined && <ExternalSpoolRow spool={externalSpool} link={link} />}
      {slotsError && <p className="muted text-xs">{slotsError}</p>}
    </section>
  );
}
