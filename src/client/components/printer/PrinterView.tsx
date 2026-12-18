// The printer as the bridge's snapshot shows it (admins; design “Konsole”, screens “Admin: printer”): the job with
// progress, layers and time left, the temperatures, the AMS slots as spools, the external spool, the plate and the
// firmware, and a placeholder for the camera. A value the bridge does not know shows as unknown, never as 0. The
// only control so far: a print paused with a plate warning may be let go on (“Ignore issue”).

import { AlertTriangle, DoorClosed, DoorOpen, LoaderCircle, Usb } from 'lucide-react';
import { useState, type CSSProperties, type ReactNode } from 'react';
import type { AmsTray, AmsUnit, ExternalSpool, PrinterSnapshot, Temperature } from '../../../shared/bridge';
import { useBridgePrinterActions } from '../../api/bridgeQueries';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import { bridgeActionErrorMessage, plateTypeLabel } from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import { formatClock, formatNumber, formatRelative } from '../../lib/format';
import { describePrintWarning, type PrintWarning } from '../../lib/plateDetection';
import {
  filamentView,
  finishTime,
  isRunning,
  isWorking,
  layerText,
  PLATE_LIGHT,
  remainingText,
  slotName,
  STATE_LIGHT,
  temperatureText,
  unitClimate,
  unitName,
  type Tone,
} from '../../lib/printer';
import { toast } from '../../lib/toast';
import { ConfirmDialog } from '../ConfirmDialog';
import { MachineLight } from './MachineLight';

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

/** The settings of this device's bridge, for the printer's actions. */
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
  const { ignoreWarning, ignoring: pending } = useBridgePrinterActions(settings, revision);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const ignore = async () => {
    setConfirmOpen(false);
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
          disabled={pending}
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

function JobCard({ snapshot, settings, revision }: { snapshot: PrinterSnapshot } & BridgeAccess) {
  const t = useT();
  const lang = useLanguage();
  const { job, state, temperatures } = snapshot;
  const warning = describePrintWarning(snapshot, t);
  const working = isWorking(state);
  const progress = job?.progress_percent ?? null;
  const remaining = remainingText(job, lang);
  const finish = finishTime(snapshot);
  const layers = layerText(job, t, lang);
  const since = working && job?.started_at ? t.printer.since(formatClock(job.started_at)) : null;

  return (
    <section className="card flex flex-col gap-5 p-4 lg:p-6" aria-labelledby="printer-job">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <MachineLight light={STATE_LIGHT[state]}>{t.printer.state[state]}</MachineLight>
        {since && <span className="figure muted text-xs">{since}</span>}
      </div>

      {warning && <PrintWarningNotice warning={warning} settings={settings} revision={revision} />}

      {job ? (
        <>
          <div className="flex min-w-0 flex-col gap-1.5">
            <h2 id="printer-job" className="text-[22px] leading-tight font-semibold break-words lg:text-2xl">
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
            <dl className="m-0 grid w-full grid-cols-3 gap-x-4 gap-y-1 sm:w-auto sm:gap-x-9">
              {working ? (
                <>
                  <Fact label={t.printer.remaining}>{remaining ?? <Unknown className="font-sans" />}</Fact>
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

      <div className="grid grid-cols-3 gap-2 lg:gap-3">
        <TemperatureTile label={t.printer.nozzle} temp={temperatures.nozzle} />
        <TemperatureTile label={t.printer.bed} temp={temperatures.bed} />
        <TemperatureTile label={t.printer.chamber} temp={temperatures.chamber} />
      </div>

      <div className="flex flex-col gap-3 border-t border-line pt-4">
        {(snapshot.door_open !== null || snapshot.usb_stick !== null) && (
          <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
            {snapshot.door_open !== null && (
              <li className={cn('flex items-center gap-2', snapshot.door_open && 'font-medium text-warn')}>
                {snapshot.door_open ? (
                  <DoorOpen className="size-4" aria-hidden />
                ) : (
                  <DoorClosed className="size-4 text-muted" aria-hidden />
                )}
                {snapshot.door_open ? t.printer.doorOpen : t.printer.doorClosed}
              </li>
            )}
            {snapshot.usb_stick !== null && (
              <li className={cn('flex items-center gap-2', !snapshot.usb_stick && 'font-medium text-warn')}>
                <Usb className={cn('size-4', snapshot.usb_stick && 'text-muted')} aria-hidden />
                {snapshot.usb_stick ? t.printer.usbIn : t.printer.usbOut}
              </li>
            )}
          </ul>
        )}
        <p className="muted text-xs">{t.printer.controlsLater}</p>
      </div>
    </section>
  );
}

function CameraPlaceholder() {
  const t = useT();
  return (
    <section className="card flex flex-col gap-3 p-4" aria-labelledby="printer-camera">
      <h2 id="printer-camera" className="section-title">
        {t.printer.camera}
      </h2>
      <div className="flex aspect-video w-full items-center justify-center rounded-card bg-[#141416] px-6 text-center text-[13px] font-medium text-[#a3a3a8]">
        {t.printer.cameraLater}
      </div>
    </section>
  );
}

/** The spool in its colour; a colour the bridge does not know is drawn grey and named as unknown. */
function SpoolSwatch({
  color,
  empty,
  label,
  className,
}: {
  color: string | null;
  empty: boolean;
  label: string;
  className?: string;
}) {
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      className={cn('spool', (empty || color === null) && 'spool-empty', className)}
      style={color && !empty ? ({ '--c': color } as CSSProperties) : undefined}
    />
  );
}

function TrayTile({ unitId, tray }: { unitId: number; tray: AmsTray }) {
  const t = useT();
  const lang = useLanguage();
  const view = filamentView(tray, t, lang);
  const facts = [view.material, view.kind === 'filament' ? view.color : null].filter(Boolean).join(' · ');
  return (
    <li
      className={cn(
        'flex min-w-0 items-center gap-3 rounded-field p-3',
        view.active
          ? 'border-[1.5px] border-mark bg-accent-soft'
          : view.kind === 'empty'
            ? 'border border-dashed border-line-strong'
            : 'border border-line bg-surface',
      )}
    >
      <SpoolSwatch
        color={view.color}
        empty={view.kind !== 'filament'}
        label={view.colorText}
        className="size-10 lg:size-11"
      />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className={cn('lbl font-mono', view.active && 'text-accent-ink')}>
          {view.active ? `${slotName(unitId, tray.slot)} · ${t.printer.active}` : slotName(unitId, tray.slot)}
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
    </li>
  );
}

function ExternalSpoolRow({ spool }: { spool: ExternalSpool | null }) {
  const t = useT();
  const lang = useLanguage();
  const view = spool ? filamentView(spool, t, lang) : null;
  return (
    <div className="flex items-center gap-2.5 border-t border-line pt-3 text-sm">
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
  );
}

function AmsCard({
  unit,
  unitCount,
  externalSpool,
}: {
  unit: AmsUnit | null;
  unitCount: number;
  /** Shown at the foot of the last card. */
  externalSpool?: ExternalSpool | null;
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
      {unit ? (
        <ul className="m-0 grid list-none grid-cols-2 gap-2.5 p-0">
          {unit.trays.map((tray) => (
            <TrayTile key={tray.slot} unitId={unit.id} tray={tray} />
          ))}
        </ul>
      ) : (
        <p className="muted text-sm">{t.printer.noAms}</p>
      )}
      {externalSpool !== undefined && <ExternalSpoolRow spool={externalSpool} />}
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
  const { plate, connection, firmware, ams } = snapshot;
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
        </DetailRow>
        {ams.map((unit) => (
          <DetailRow key={unit.id} label={t.printer.firmwareOf(unitName(unit, ams.length, t))}>
            {unit.firmware ? <span className="figure">{unit.firmware}</span> : <Unknown />}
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
 * The whole snapshot. On the desktop two columns as in the design (job and camera, AMS and details); on the phone
 * one column, the camera placeholder last until it shows a picture.
 */
export function PrinterView({ snapshot, settings, revision }: { snapshot: PrinterSnapshot } & BridgeAccess) {
  const units = snapshot.ams;
  return (
    <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:gap-6">
      <div className="contents lg:flex lg:min-w-0 lg:flex-[3] lg:flex-col lg:gap-6">
        <div className="order-1 lg:order-none">
          <JobCard snapshot={snapshot} settings={settings} revision={revision} />
        </div>
        <div className="order-4 lg:order-none">
          <CameraPlaceholder />
        </div>
      </div>
      <div className="contents lg:flex lg:min-w-0 lg:flex-[2] lg:flex-col lg:gap-6">
        <div className="order-2 flex flex-col gap-4 lg:order-none lg:gap-6">
          {units.length === 0 ? (
            <AmsCard unit={null} unitCount={0} externalSpool={snapshot.external_spool} />
          ) : (
            units.map((unit, index) => (
              <AmsCard
                key={unit.id}
                unit={unit}
                unitCount={units.length}
                externalSpool={index === units.length - 1 ? snapshot.external_spool : undefined}
              />
            ))
          )}
        </div>
        <div className="order-3 lg:order-none">
          <DetailsCard snapshot={snapshot} />
        </div>
      </div>
    </div>
  );
}
