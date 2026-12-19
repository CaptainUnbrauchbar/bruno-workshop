// The printer as the bridge's snapshot shows it (admins; design “Konsole”, screens “Admin: printer”): the job with
// its state or the stage the printer is in, progress, layers and time left, the temperatures, the printer's controls
// (PrinterControls.tsx; a print paused with a plate warning may be let go on, “Ignore issue”), the camera, the AMS
// slots as spools, the external spool, the plate, the firmware and the fans. A value the bridge does not know shows
// as unknown, never as 0. Each slot carries the spool of the app assigned to it (AP-33) and opens the slot sheet
// (assign, link, remove); slot values that are not the printer's now are greyed, with why and since when. The smart
// plug (AP-44, PlugCard.tsx) is the last card; while it is off, "Switch on" stands where the camera would be and
// the job card shows only the last known state. While a job of the queue is at work, its switch "power off after
// the print" stands with the controls.

import { AlertTriangle, DoorClosed, DoorOpen, History, LoaderCircle, Usb } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import type {
  AmsTray,
  AmsUnit,
  BridgePlugStatus,
  BridgeSlot,
  BridgeSlotFreshness,
  ExternalSpool,
  PrinterSnapshot,
  Temperature,
} from '../../../shared/bridge';
import { EXTERNAL_SLOT } from '../../../shared/printer';
import { describeBridgeError, type SlotAddress } from '../../api/bridge';
import { useBridgeActiveJob, useBridgePrinterActions } from '../../api/bridgeQueries';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { rememberedBridgeFlag } from '../../lib/bridgeMemory';
import { bridgeActionErrorMessage, plateTypeLabel, queuePollStopped } from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import { formatClock, formatNumber, formatRelative } from '../../lib/format';
import { describePrintWarning, type PrintWarning } from '../../lib/plateDetection';
import {
  fanRows,
  filamentView,
  finishTime,
  firmwareNote,
  isRunning,
  isWorking,
  layerText,
  PLATE_LIGHT,
  printerStateText,
  remainingText,
  slotName,
  STATE_LIGHT,
  temperatureText,
  unitClimate,
  unitName,
  type Tone,
} from '../../lib/printer';
import { lastKnownText, printerPoweredOff } from '../../lib/plug';
import { powerOffAfterOffered } from '../../lib/powerOffAfter';
import { findSlot, slotLabel, slotsAvailable, staleSlotsText } from '../../lib/slots';
import { toast } from '../../lib/toast';
import { ConfirmDialog } from '../ConfirmDialog';
import { MachineLight } from './MachineLight';
import { PlugCard, PrinterOffPanel } from './PlugCard';
import { PrinterCamera } from './PrinterCamera';
import { PrinterControls } from './PrinterControls';
import { JobPowerOffAfterSwitch, PowerOffAfterNote, PowerOffAfterToggle } from './PowerOffAfterSwitch';
import { SlotSheet } from './SlotSheet';
import { SlotSpoolLine } from './SlotSpoolLine';
import { SpoolSwatch } from './SpoolSwatch';

/** The spools in the slots (`GET /api/slots`); the slot sheet changes them with the view's `BridgeAccess`. */
export interface SlotControl {
  slots: BridgeSlot[] | undefined;
  error: unknown;
  /** Whether the slot values are the printer's now (a newer bridge says so). */
  freshness?: BridgeSlotFreshness;
}

/** What a tile needs of the slot list: its slot (when the bridge lists it) and the opener of the sheet. */
interface SlotLink {
  slots: BridgeSlot[] | undefined;
  onOpen: (slot: SlotAddress) => void;
  /** The slot values are not the printer's now: the tiles are greyed (the line says why and since when). */
  stale: boolean;
}

/** The fill of the progress bar in the tone of the printer's state: mark while it runs, warn paused, ok done, bad
 * failed. */
const BAR_TONE: Record<Tone, string | false> = {
  accent: false,
  warn: 'layer-bar-warn',
  ok: 'layer-bar-ok',
  bad: 'layer-bar-bad',
  ink: 'layer-bar-quiet',
  muted: 'layer-bar-quiet',
};

/** The word for a value the bridge does not know, in a quieter tone. */
function Unknown({ className }: { className?: string }) {
  const t = useT();
  return <span className={cn('muted', className)}>{t.printer.unknown}</span>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="lbl">{label}</dt>
      <dd className="figure m-0 text-base font-medium sm:whitespace-nowrap lg:text-lg">{children}</dd>
    </div>
  );
}

function TemperatureTile({ label, temp }: { label: string; temp: Temperature | null }) {
  const t = useT();
  const lang = useLanguage();
  const text = temperatureText(temp, t, lang);
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-field bg-sunk px-3 py-2.5 inset-ring inset-ring-line lg:px-3.5 lg:py-3">
      <span className="lbl">{label}</span>
      <span className="figure text-lg leading-tight font-semibold lg:text-xl">
        {text.known ? text.main : <Unknown className="font-sans text-sm" />}{' '}
        {/* On the phone the target goes below the value: three tiles share 360 px. */}
        {text.sub && (
          <span className="muted block text-xs font-normal whitespace-nowrap sm:inline sm:text-[13px]">
            {text.sub}
          </span>
        )}
      </span>
    </div>
  );
}

/** The settings of this device's bridge, for the printer's actions and the slot sheet. */
interface BridgeAccess {
  settings: BridgeSettings;
  revision: number;
}

/**
 * Why a paused print stands still (`print_error`), and for the two plate warnings “Ignore issue”: the printer then
 * goes on with the plate on the bed. Asked behind a confirmation, since the admin may be away from the printer.
 */
function PrintWarningNotice({ warning, settings, revision }: { warning: PrintWarning } & BridgeAccess) {
  const t = useT();
  const w = t.printer.warning;
  const { ignoreWarning, ignoring: pending, controlling } = useBridgePrinterActions(settings, revision);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const ignore = async () => {
    setConfirmOpen(false);
    // One command at a time: a pause, resume or stop of the controls is still waiting for the printer.
    if (controlling) return;
    try {
      await ignoreWarning.mutateAsync();
      toast.success(w.ignored);
    } catch (err) {
      toast.error(bridgeActionErrorMessage(err, t, window.location.origin));
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-field border border-warn/40 bg-warn-soft px-3.5 py-3 text-sm text-ink sm:flex-row sm:items-center sm:justify-between">
      <div role="status" className="flex min-w-0 items-start gap-2.5">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="m-0 break-words">{warning.text}</p>
          <span className="figure text-xs text-ink-2">{warning.codeText}</span>
        </div>
      </div>
      {warning.ignorable && (
        <button
          type="button"
          className="btn btn-secondary min-h-11 shrink-0"
          disabled={pending || controlling}
          onClick={() => setConfirmOpen(true)}
        >
          {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
          {pending ? w.ignoring : w.ignore}
        </button>
      )}
      <ConfirmDialog
        open={confirmOpen}
        title={w.confirmTitle}
        message={w.confirmText}
        confirmLabel={w.confirmSubmit}
        tone="primary"
        onConfirm={() => void ignore()}
        onClose={() => setConfirmOpen(false)}
      />
    </div>
  );
}

/**
 * The job card while the printer has no power: no figures, no controls. Out of reach the bridge keeps the last job
 * (its name and progress) with the state `unknown`: shown only as what it saw last, plainly as such.
 */
function PoweredOffJobCard({ snapshot }: { snapshot: PrinterSnapshot }) {
  const t = useT();
  const lang = useLanguage();
  const lastKnown = lastKnownText(snapshot, t, lang);
  return (
    <section className="card flex flex-col gap-3 p-4 lg:p-6" aria-labelledby="printer-job">
      <MachineLight light={{ tone: 'muted', live: false }}>{t.plug.state.off}</MachineLight>
      <div className="flex flex-col gap-1">
        <h2 id="printer-job" className="text-xl font-semibold">
          {t.plug.printerOffTitle}
        </h2>
        {lastKnown && <p className="muted m-0 text-sm break-words">{lastKnown}</p>}
      </div>
    </section>
  );
}

/**
 * The switch "power off after the print" of the queue's job at work (AP-44), beside the controls: only with a plug
 * and while the printer works – the queue is read for it every 30 s then (`useBridgeActiveJob`). The row keeps its
 * place from the start (a switch that waits while the queue has not answered), so that nothing below it moves under
 * a finger. A print that did not come from the queue gets a muted line instead: the bridge switches off only after
 * its own jobs. A bridge whose jobs lack the field (before the switch) gets no row.
 */
function ActiveJobPowerOff({ settings, revision, enabled }: { enabled: boolean } & BridgeAccess) {
  const t = useT();
  const { data, error } = useBridgeActiveJob(settings, revision, enabled);
  if (!enabled) return null;
  if (data === undefined) {
    // A refusal that no poll cures (token, no queue API): no row – the queue tab says why.
    if (queuePollStopped(error)) return null;
    // Not known yet, or the queue did not answer: the row waits in its place, without a change possible.
    return <PowerOffAfterToggle checked={null} onChange={() => undefined} />;
  }
  const { job } = data;
  if (!job) return <PowerOffAfterNote note={t.plug.powerOffAfterQueueOnly} />;
  if (!powerOffAfterOffered(job, true)) return null;
  return (
    <JobPowerOffAfterSwitch
      job={job}
      settings={settings}
      revision={revision}
      othersReleased={data.othersReleased}
    />
  );
}

function JobCard({
  snapshot,
  settings,
  revision,
  poweredOff,
  plugConfigured,
}: { snapshot: PrinterSnapshot; poweredOff: boolean; plugConfigured: boolean } & BridgeAccess) {
  const t = useT();
  const lang = useLanguage();
  if (poweredOff) return <PoweredOffJobCard snapshot={snapshot} />;
  const { job, state, temperatures } = snapshot;
  const warning = describePrintWarning(snapshot, t);
  const working = isWorking(state);
  const progress = job?.progress_percent ?? null;
  const remaining = remainingText(job, lang);
  const finish = finishTime(snapshot);
  const layers = layerText(job, t, lang);
  const since = working && job?.started_at ? t.printer.since(formatClock(job.started_at)) : null;
  const stateText = printerStateText(snapshot, t, lang);

  return (
    <section className="card flex flex-col gap-5 p-4 lg:p-6" aria-labelledby="printer-job">
      {/* One line whatever the stage (a long one is cut with an ellipsis, its full words in the title): the stages
          change often while preparing, and a wrapping header moves everything below it. */}
      <div className="flex items-center justify-between gap-3">
        <MachineLight light={STATE_LIGHT[state]} className="min-w-0">
          <span className="truncate" title={stateText}>
            {stateText}
          </span>
        </MachineLight>
        {since && <span className="figure muted shrink-0 text-xs">{since}</span>}
      </div>

      {warning && <PrintWarningNotice warning={warning} settings={settings} revision={revision} />}

      {/* One status block with all controls: on the desktop the job left, temperatures and controls right. */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-8">
        <div className="flex min-w-0 flex-col gap-5">
          {job ? (
            <>
              <div className="flex min-w-0 flex-col gap-1.5">
                <h2
                  id="printer-job"
                  className="text-[22px] leading-tight font-semibold break-words lg:text-2xl"
                >
                  {job.name ?? t.printer.jobUnnamed}
                </h2>
                {job.plate !== null && (
                  <span className="muted text-sm">{t.printer.plate(formatNumber(job.plate))}</span>
                )}
              </div>
              <div className="flex flex-wrap items-end gap-x-10 gap-y-4">
                <span
                  className={cn(
                    'figure text-[56px] leading-[0.9] font-semibold lg:text-[64px]',
                    isRunning(state) ? 'text-accent-ink' : 'text-ink',
                  )}
                  role="img"
                  aria-label={`${t.printer.progress}: ${
                    progress === null ? t.printer.unknown : t.printer.percent(formatNumber(progress))
                  }`}
                >
                  {progress === null ? t.printer.dash : formatNumber(progress)}
                  <span className="text-[0.5em]">%</span>
                </span>
                <dl className="m-0 grid w-full grid-cols-3 gap-x-4 gap-y-1 sm:w-auto sm:auto-cols-max sm:grid-flow-col sm:grid-cols-none sm:gap-x-9">
                  {working ? (
                    <>
                      <Fact label={t.printer.remaining}>
                        {remaining ?? <Unknown className="font-sans" />}
                      </Fact>
                      <Fact label={t.printer.finishAt}>
                        {finish ? (
                          t.printer.approx(finish)
                        ) : state === 'paused' ? (
                          <span className="muted">{t.printer.dash}</span>
                        ) : (
                          <Unknown className="font-sans" />
                        )}
                      </Fact>
                    </>
                  ) : (
                    <Fact label={t.printer.started}>
                      {job.started_at ? formatClock(job.started_at) : <Unknown className="font-sans" />}
                    </Fact>
                  )}
                  <Fact label={t.printer.layer}>{layers ?? <Unknown className="font-sans" />}</Fact>
                </dl>
              </div>
              <div
                className={cn('layer-bar h-2', BAR_TONE[STATE_LIGHT[state].tone])}
                style={{ '--p': `${progress ?? 0}%` } as CSSProperties}
                role="progressbar"
                aria-label={t.printer.progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progress ?? undefined}
              >
                <i />
              </div>
            </>
          ) : (
            <div className="flex flex-col gap-1">
              <h2 id="printer-job" className="text-xl font-semibold">
                {t.printer.noJob}
              </h2>
              <p className="muted text-sm">{t.printer.noJobHint}</p>
            </div>
          )}
        </div>

        <div className="flex min-w-0 flex-col gap-5 lg:gap-4">
          <div className="grid grid-cols-3 gap-2 lg:gap-3">
            <TemperatureTile label={t.printer.nozzle} temp={temperatures.nozzle} />
            <TemperatureTile label={t.printer.bed} temp={temperatures.bed} />
            <TemperatureTile label={t.printer.chamber} temp={temperatures.chamber} />
          </div>

          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <PrinterControls snapshot={snapshot} settings={settings} revision={revision} />
            <ActiveJobPowerOff
              settings={settings}
              revision={revision}
              enabled={plugConfigured && snapshot.connection.reachable && working}
            />
            {(snapshot.door_open !== null || snapshot.usb_stick !== null) && (
              <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
                {snapshot.door_open !== null && (
                  <li
                    className={cn('flex items-center gap-2', snapshot.door_open && 'font-medium text-warn')}
                  >
                    {snapshot.door_open ? (
                      <DoorOpen className="size-4" aria-hidden />
                    ) : (
                      <DoorClosed className="size-4 text-muted" aria-hidden />
                    )}
                    {snapshot.door_open ? t.printer.doorOpen : t.printer.doorClosed}
                  </li>
                )}
                {snapshot.usb_stick !== null && (
                  <li
                    className={cn('flex items-center gap-2', !snapshot.usb_stick && 'font-medium text-warn')}
                  >
                    <Usb className={cn('size-4', snapshot.usb_stick && 'text-muted')} aria-hidden />
                    {snapshot.usb_stick ? t.printer.usbIn : t.printer.usbOut}
                  </li>
                )}
              </ul>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function TrayTile({ unitId, tray, link }: { unitId: number; tray: AmsTray; link: SlotLink | null }) {
  const t = useT();
  const lang = useLanguage();
  const view = filamentView(tray, t, lang);
  const facts = [view.material, view.kind === 'filament' ? view.color : null].filter(Boolean).join(' · ');
  const address = { ams_id: unitId, tray_id: tray.slot };
  const slot = link ? findSlot(link.slots, address) : undefined;
  return (
    <li
      className={cn(
        'flex min-w-0 flex-col gap-2 rounded-field p-3',
        view.active
          ? 'border-[1.5px] border-mark bg-accent-soft'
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
          <span className={cn('lbl font-mono', view.active && 'text-accent-ink')}>
            {view.active
              ? `${slotName(unitId, tray.slot)} · ${t.printer.active}`
              : slotName(unitId, tray.slot)}
          </span>
          <span className="truncate font-semibold">{view.title}</span>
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
      {/* An empty slot without a spool has nothing to show or do. */}
      {slot && link && (slot.present !== false || slot.assignment) && (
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
      </div>
      {slot && link && (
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

function AmsCard({
  unit,
  unitCount,
  externalSpool,
  link,
  slotsError,
  stale,
}: {
  unit: AmsUnit | null;
  unitCount: number;
  /** Shown at the foot of the last card. */
  externalSpool?: ExternalSpool | null;
  link: SlotLink | null;
  /** The slot list could not be fetched (shown on the last card, beside the external spool). */
  slotsError?: string | null;
  /** Why the slot values are not the printer's now, and since when (shown on the first card). */
  stale?: string | null;
}) {
  const t = useT();
  const lang = useLanguage();
  const headingId = `printer-ams-${unit?.id ?? 'none'}`;
  return (
    <section className="card flex flex-col gap-4 p-4 lg:p-5" aria-labelledby={headingId}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h2 id={headingId} className="text-[15px] font-semibold">
          {unit ? unitName(unit, unitCount, t) : t.printer.ams}
        </h2>
        {unit && <span className="lbl figure">{unitClimate(unit, t, lang)}</span>}
      </div>
      {stale && (
        <p role="status" className="muted m-0 flex items-start gap-2 text-xs">
          <History className="mt-px size-3.5 shrink-0" aria-hidden />
          {stale}
        </p>
      )}
      {unit ? (
        <ul className={cn('m-0 grid list-none grid-cols-2 gap-2.5 p-0', link?.stale && 'opacity-60')}>
          {unit.trays.map((tray) => (
            <TrayTile key={tray.slot} unitId={unit.id} tray={tray} link={link} />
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

function DetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="lbl self-center">{label}</dt>
      <dd className="m-0 min-w-0 text-sm break-words">{children}</dd>
    </>
  );
}

function DetailsCard({ snapshot }: { snapshot: PrinterSnapshot }) {
  const t = useT();
  const lang = useLanguage();
  const { plate, connection, firmware, ams } = snapshot;
  const firmwareCheck = firmwareNote(firmware.check, t, lang);
  return (
    <section className="card flex flex-col gap-4 p-4 lg:p-5" aria-labelledby="printer-details">
      <h2 id="printer-details" className="text-[15px] font-semibold">
        {t.printer.details}
      </h2>
      <div className="flex flex-col gap-1.5 rounded-field bg-sunk px-3.5 py-3 inset-ring inset-ring-line">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <MachineLight light={PLATE_LIGHT[plate.state]}>{t.printer.plateState[plate.state]}</MachineLight>
          <span className="figure muted text-xs">{t.printer.since(formatRelative(plate.since))}</span>
        </div>
        <p className="muted text-sm">{t.printer.plateHint[plate.state]}</p>
      </div>
      <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5">
        <DetailRow label={t.printer.plateType}>
          {plate.type ? (
            plateTypeLabel(plate.type, t)
          ) : (
            <span className="muted">{t.printer.plateTypeUnset}</span>
          )}
        </DetailRow>
        <DetailRow label={t.printer.firmware}>
          {firmware.printer ? <span className="figure">{firmware.printer}</span> : <Unknown />}
          {firmwareCheck && <span className="muted mt-1 block text-xs">{firmwareCheck}</span>}
        </DetailRow>
        {ams.map((unit) => (
          <DetailRow key={unit.id} label={t.printer.firmwareOf(unitName(unit, ams.length, t))}>
            {unit.firmware ? <span className="figure">{unit.firmware}</span> : <Unknown />}
          </DetailRow>
        ))}
        {fanRows(snapshot.fans, t, lang).map((fan) => (
          <DetailRow key={fan.label} label={fan.label}>
            {fan.value === null ? <Unknown /> : <span className="figure">{fan.value}</span>}
          </DetailRow>
        ))}
        <DetailRow label={t.printer.lastReport}>
          {connection.last_report_at ? (
            <time dateTime={connection.last_report_at} title={formatClock(connection.last_report_at)}>
              {formatRelative(connection.last_report_at)}
            </time>
          ) : (
            <span className="muted">{t.printer.noReport}</span>
          )}
        </DetailRow>
        <DetailRow label={t.printer.source}>{t.printer.sourceName[snapshot.source]}</DetailRow>
        <DetailRow label={t.printer.updated}>
          <time className="figure" dateTime={snapshot.generated_at}>
            {formatClock(snapshot.generated_at)}
          </time>
        </DetailRow>
      </dl>
    </section>
  );
}

/**
 * The whole snapshot, in the owner's order (2026-12-18) on both layouts: the camera on top (centred, at most 960 px
 * on the desktop; a compact box without one), one status block with all controls, the AMS and the details (two
 * columns on the desktop), and last the smart plug.
 */
export function PrinterView({
  snapshot,
  settings,
  revision,
  slotControl,
  plug,
}: {
  snapshot: PrinterSnapshot;
  slotControl?: SlotControl;
  /** The smart plug (AP-44); `undefined` before its first answer and on a bridge without the plug API. */
  plug?: BridgePlugStatus;
} & BridgeAccess) {
  const t = useT();
  // Before the plug's first answer, what this device saw last of this bridge: the status block lays out at once.
  const [rememberedPlug] = useState(() => rememberedBridgeFlag('plug', settings.url));
  const plugConfigured = plug ? plug.configured : rememberedPlug === true;
  const poweredOff = printerPoweredOff(plug, snapshot.connection.reachable);
  const units = snapshot.ams;
  const [openSlot, setOpenSlot] = useState<SlotAddress | null>(null);
  // A bridge without the slot API (404) shows the tiles as before; another failure keeps the last list and says so.
  const available = slotControl !== undefined && slotsAvailable(slotControl.error);
  // The slot values are the last ones known, not the printer's now: greyed, with why and since when.
  const stale = available ? staleSlotsText(slotControl.freshness, t) : null;
  const link: SlotLink | null =
    available && slotControl.slots
      ? { slots: slotControl.slots, onOpen: setOpenSlot, stale: stale !== null }
      : null;
  const slotsError =
    available && slotControl.error
      ? t.slots.unavailable(describeBridgeError(slotControl.error, t, window.location.origin).title)
      : null;
  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      {/* The camera on top (centred on the desktop; a compact box without one). With the plug off the printer-off
          state takes its place, with the hold to switch on. */}
      {poweredOff && plug ? (
        <PrinterOffPanel plug={plug} settings={settings} revision={revision} />
      ) : (
        <PrinterCamera settings={settings} revision={revision} />
      )}
      <JobCard
        snapshot={snapshot}
        settings={settings}
        revision={revision}
        poweredOff={poweredOff}
        plugConfigured={plugConfigured}
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start lg:gap-6">
        <div className="flex min-w-0 flex-col gap-4 lg:gap-6">
          {units.length === 0 ? (
            <AmsCard
              unit={null}
              unitCount={0}
              externalSpool={snapshot.external_spool}
              link={link}
              slotsError={slotsError}
              stale={stale}
            />
          ) : (
            units.map((unit, index) => (
              <AmsCard
                key={unit.id}
                unit={unit}
                unitCount={units.length}
                externalSpool={index === units.length - 1 ? snapshot.external_spool : undefined}
                link={link}
                slotsError={index === units.length - 1 ? slotsError : null}
                stale={index === 0 ? stale : null}
              />
            ))
          )}
        </div>
        <div className="min-w-0">
          <DetailsCard snapshot={snapshot} />
        </div>
      </div>
      {/* Last: a plug state that comes after the snapshot moves nothing. */}
      {plug?.configured && <PlugCard plug={plug} settings={settings} revision={revision} />}
      {slotControl && (
        <SlotSheet
          address={openSlot}
          slots={slotControl.slots}
          stale={stale}
          snapshot={snapshot}
          settings={settings}
          revision={revision}
          onClose={() => setOpenSlot(null)}
        />
      )}
    </div>
  );
}
