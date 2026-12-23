// The printer as the bridge's snapshot shows it (admins; design “Konsole”, screens “Admin: printer”): the job with
// its state or the phase the printer is in and its stage (`[almost done] Purifying the chamber air`; while it prepares
// or finishes a hatched bar instead of figures that mean nothing then), progress, layers and time left, the temperatures, the printer's controls
// (PrinterControls.tsx; a print paused with a plate warning may be let go on, “Ignore issue”), the camera, the AMS
// slots as spools, the external spool, the plate, the firmware and the fans. A value the bridge does not know shows
// as unknown, never as 0. Each slot carries the spool of the app assigned to it (AP-33) and opens the slot sheet
// (assign, link, remove; AmsCard.tsx); slot values that are not the printer's now are greyed, with a marker since
// when. The smart plug (AP-44, PlugCard.tsx) stands beside the details; while it is off, "Switch on" stands where the
// camera would be and the job card shows only the last known state. A print whose filament ran out says so in the job
// card (RunoutNotice.tsx) and in the tile of its slot; the resume waits while the bridge would refuse it. While a job
// of the queue is at work, its switch "power off after the print" stands with the controls.

import { AlertTriangle, DoorClosed, DoorOpen, LoaderCircle, Usb } from 'lucide-react';
import { Fragment, useState, type CSSProperties, type ReactNode } from 'react';
import type {
  BridgePlugStatus,
  BridgeRunout,
  BridgeSlot,
  BridgeSlotFreshness,
  PrinterSnapshot,
} from '../../../shared/bridge';
import { isRunoutCode } from '../../../shared/printer';
import { describeBridgeError, type SlotAddress } from '../../api/bridge';
import { useBridgeActiveJob, useBridgePrinterActions, useBridgeRunout } from '../../api/bridgeQueries';
import { useSpoolWeights } from '../../api/inventory/queries';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { rememberedBridgeFlag } from '../../lib/bridgeMemory';
import { bridgeActionErrorMessage, plateTypeLabel, queuePollStopped } from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import { formatClock, formatNumber, formatRelative } from '../../lib/format';
import { describePrintWarning, type PrintWarning } from '../../lib/plateDetection';
import {
  fanRows,
  finishTime,
  cameraChecks,
  firmwareNote,
  isRunning,
  isWorking,
  layerText,
  phaseView,
  PLATE_LIGHT,
  remainingText,
  STATE_LIGHT,
  unitName,
  type Tone,
} from '../../lib/printer';
import { lastKnownText, printerPoweredOff } from '../../lib/plug';
import { powerOffAfterOffered } from '../../lib/powerOffAfter';
import { runoutIsCurrent, runoutView, runoutWithWeights } from '../../lib/runoutNow';
import { slotsAvailable, staleSlotsMarker, staleSpoolsMarker } from '../../lib/slots';
import { toast } from '../../lib/toast';
import { ConfirmDialog } from '../ConfirmDialog';
import { AmsCard, type SlotLink } from './AmsCard';
import { JobStateLine } from './JobStateLine';
import { MachineLight } from './MachineLight';
import { PlugCard, PrinterOffPanel } from './PlugCard';
import { PrinterCamera } from './PrinterCamera';
import { PrinterControls } from './PrinterControls';
import { PrinterTemperatures } from './PrinterTemperatures';
import { JobPowerOffAfterSwitch, PowerOffAfterNote, PowerOffAfterToggle } from './PowerOffAfterSwitch';
import { RunoutNotice } from './RunoutNotice';
import { SlotSheet } from './SlotSheet';

/** The spools in the slots (`GET /api/slots`); the slot sheet changes them with the view's `BridgeAccess`. */
export interface SlotControl {
  slots: BridgeSlot[] | undefined;
  error: unknown;
  /** Whether the slot values are the printer's now (a newer bridge says so). */
  freshness?: BridgeSlotFreshness;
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
          {warning.title && <strong className="text-base font-semibold">{warning.title}</strong>}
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
  slots,
  runout,
  onOpenSlot,
}: {
  snapshot: PrinterSnapshot;
  /** The run-out of the print that runs, or `null`. */
  runout: BridgeRunout | null;
  /** Opens a slot's sheet; absent while the bridge has no slots. */
  onOpenSlot?: (slot: SlotAddress) => void;
  poweredOff: boolean;
  plugConfigured: boolean;
  /** The spools in the slots, for the temperature presets. */
  slots?: readonly BridgeSlot[];
} & BridgeAccess) {
  const t = useT();
  const lang = useLanguage();
  if (poweredOff) return <PoweredOffJobCard snapshot={snapshot} />;
  const { job, state } = snapshot;
  const ranOut = runout ? runoutView(runout, t, lang) : null;
  const printWarning = describePrintWarning(snapshot, t);
  // The run-out's own code says nothing the notice does not say.
  const warning = runout?.waiting && isRunoutCode(snapshot.print_error) ? null : printWarning;
  const working = isWorking(state);
  const progress = job?.progress_percent ?? null;
  const remaining = remainingText(job, lang);
  const finish = finishTime(snapshot);
  const layers = layerText(job, t, lang);
  const since = working && job?.started_at ? t.printer.since(formatClock(job.started_at)) : null;
  // While it prepares or finishes the printer's figures mean nothing (64 % during the air purification): the bar
  // stands full and still, hatched – activity, not progress – and the percentage and the time left give way.
  const phase = phaseView(snapshot, t, lang);
  const activity = working && !phase.figures;

  return (
    <section className="card flex flex-col gap-5 p-4 lg:p-6" aria-labelledby="printer-job">
      <JobStateLine
        light={STATE_LIGHT[state]}
        text={ranOut?.word ?? phase.word}
        detail={ranOut?.word ? null : phase.detail}
        since={since}
      />

      {runout && (
        <RunoutNotice runout={runout} settings={settings} revision={revision} onChooseSpool={onOpenSlot} />
      )}
      {warning && <PrintWarningNotice warning={warning} settings={settings} revision={revision} />}

      {/* One status block with all controls in one column (the card stands beside the camera on the desktop): the
          job, the temperatures, the controls. */}
      <div className="grid grid-cols-1 gap-5 lg:gap-6">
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
                {phase.phase === 'finishing' ? (
                  // After the last layer: in place of the percentage, which still says 64 %.
                  <span className="text-[28px] leading-none font-semibold text-accent-ink lg:text-[32px]">
                    {t.printer.layersDone}
                  </span>
                ) : (
                  <span
                    className={cn(
                      'figure text-[56px] leading-[0.9] font-semibold lg:text-[64px]',
                      activity ? 'text-muted' : isRunning(state) ? 'text-accent-ink' : 'text-ink',
                    )}
                    role="img"
                    aria-label={`${t.printer.progress}: ${
                      progress === null || activity
                        ? t.printer.unknown
                        : t.printer.percent(formatNumber(progress))
                    }`}
                  >
                    {progress === null || activity ? t.printer.dash : formatNumber(progress)}
                    <span className="text-[0.5em]">%</span>
                  </span>
                )}
                <dl className="m-0 grid w-full grid-cols-3 gap-x-4 gap-y-1 sm:w-auto sm:auto-cols-max sm:grid-flow-col sm:grid-cols-none sm:gap-x-9">
                  {working ? (
                    <>
                      <Fact label={t.printer.remaining}>
                        {activity ? (
                          <span className="muted">{t.printer.dash}</span>
                        ) : (
                          (remaining ?? <Unknown className="font-sans" />)
                        )}
                      </Fact>
                      <Fact label={t.printer.finishAt}>
                        {finish && !activity ? (
                          t.printer.approx(finish)
                        ) : state === 'paused' || activity ? (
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
                className={cn(
                  'layer-bar h-2',
                  activity ? 'layer-bar-activity' : BAR_TONE[STATE_LIGHT[state].tone],
                )}
                style={{ '--p': `${activity ? 100 : (progress ?? 0)}%` } as CSSProperties}
                role="progressbar"
                aria-label={t.printer.progress}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={activity ? undefined : (progress ?? undefined)}
                aria-valuetext={activity ? phase.word : undefined}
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
          <PrinterTemperatures snapshot={snapshot} settings={settings} revision={revision} slots={slots} />

          <div className="flex flex-col gap-3 border-t border-line pt-4">
            <PrinterControls
              snapshot={snapshot}
              settings={settings}
              revision={revision}
              resumeBlocked={ranOut?.blocked ?? null}
              resumeNext={ranOut?.ready ?? false}
            />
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
  const checks = cameraChecks(snapshot.camera_checks, t);
  return (
    <section className="card flex min-w-0 flex-col gap-4 p-4 lg:p-5" aria-labelledby="printer-details">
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
      <dl
        className={cn(
          'm-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2.5',
          // Two columns of label and value once the card is wide enough (beside the plug from 1536 px).
          '2xl:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)] 2xl:gap-x-6',
        )}
      >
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
        {checks && (
          <DetailRow label={t.printer.cameraChecks.label}>
            {checks.facts.map((fact, index) => (
              <Fragment key={fact.text}>
                {index > 0 && <span className="muted"> · </span>}
                <span className={cn('whitespace-nowrap', fact.warn && 'font-medium text-warn')}>
                  {fact.text}
                </span>
              </Fragment>
            ))}
            {checks.warning && (
              <span className="mt-1 block text-xs font-medium text-warn">{checks.warning}</span>
            )}
          </DetailRow>
        )}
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
 * The whole snapshot (variant C of the overhaul, owner 2026-12-19), in the same order on both layouts: the camera
 * (a compact box without one; the printer-off state with the plug off) and the job card with all controls – side by
 * side in one row of one height from 1280 px –, then the AMS across the width, then the plate and printer details
 * and the smart plug (side by side from 1280 px; a plug state that comes after the snapshot moves nothing above it).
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
  // The slot values are the last ones known, not the printer's now: greyed, with a marker since when.
  const stale = available ? staleSlotsMarker(slotControl.freshness, t) : null;
  // The spools are the bridge's copy (it cannot reach the app): a marker of its own in the same place, never with
  // the one above (that wins), and the slots are not greyed – what the printer reports is current.
  const spoolsStale =
    available && !stale ? staleSpoolsMarker(slotControl.freshness, slotControl.slots, t) : null;
  const link: SlotLink | null =
    available && slotControl.slots
      ? { slots: slotControl.slots, onOpen: setOpenSlot, stale: stale !== null }
      : null;
  const slotsError =
    available && slotControl.error
      ? t.slots.unavailable(describeBridgeError(slotControl.error, t, window.location.origin).title)
      : null;
  const showPlug = plug?.configured === true;
  const lastRunout = useBridgeRunout(settings, revision, isWorking(snapshot.state) && !poweredOff);
  const weights = useSpoolWeights(lastRunout !== null);
  const runout =
    lastRunout && runoutIsCurrent(lastRunout, snapshot.state === 'paused')
      ? runoutWithWeights(lastRunout, weights)
      : null;
  return (
    <div className="flex flex-col gap-4 lg:gap-6">
      <div className="grid grid-cols-1 gap-4 lg:gap-6 xl:grid-cols-[minmax(0,4fr)_minmax(0,3fr)]">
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
          slots={slotControl?.slots}
          runout={runout}
          onOpenSlot={link ? setOpenSlot : undefined}
        />
      </div>
      {units.length === 0 ? (
        <AmsCard
          unit={null}
          unitCount={0}
          externalSpool={snapshot.external_spool}
          link={link}
          slotsError={slotsError}
          stale={stale}
          spoolsStale={spoolsStale}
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
            spoolsStale={index === 0 ? spoolsStale : null}
            runout={runout}
          />
        ))
      )}
      <div
        className={cn(
          'grid grid-cols-1 gap-4 lg:gap-6',
          showPlug && 'xl:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]',
        )}
      >
        <DetailsCard snapshot={snapshot} />
        {showPlug && <PlugCard plug={plug} settings={settings} revision={revision} />}
      </div>
      {slotControl && (
        <SlotSheet
          address={openSlot}
          slots={slotControl.slots}
          stale={stale?.full ?? null}
          snapshot={snapshot}
          settings={settings}
          revision={revision}
          onClose={() => setOpenSlot(null)}
        />
      )}
    </div>
  );
}
