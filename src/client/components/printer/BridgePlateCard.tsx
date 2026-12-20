// Plate status, build plate type selector (`plate-type-in-app`), queue decision in plain words, and the
// deliberate "Plate is clear" safety confirmation sheet (AP-26), with the choice of a job to start right after it
// (`plate-confirm-and-start`) and its switch "power off after the print" (AP-44, only with a plug). Right after a
// release while the plate is what the start waits for, the queue opens the sheet as the plate check (to-do
// `release-plate-clearance-prompt`); while a released job waits for the plate, the card has the teal border.

import { AlertTriangle, Check, LoaderCircle, Play, XCircle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  BridgeJob,
  BridgePlateStatus,
  BridgeQueueDecision,
  PrinterSnapshot,
} from '../../../shared/bridge';
import {
  PLATE_TYPE_NAMES,
  PLATE_TYPES,
  type BridgePrintOutcome,
  type PlateType,
} from '../../../shared/printer';
import { useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import {
  canConfirmPlate,
  describeQueueDecision,
  isBridgeJobEnded,
  isPlateType,
  jobStartingAfterClear,
  jobWaitingForPlate,
  plateTypeLabel,
} from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import { formatRelative } from '../../lib/format';
import {
  pickedStartJob,
  startableJobs,
  startFailureView,
  type ConfirmAndStartResult,
  type StartAttemptFailure,
} from '../../lib/plateConfirmStart';
import { otherJobReleased, powerOffAfterOffered, releasePowerOffAfter } from '../../lib/powerOffAfter';
import { PLATE_LIGHT } from '../../lib/printer';
import { BottomSheet } from '../BottomSheet';
import { MachineLight } from './MachineLight';
import { PlateConfirmJobPicker } from './PlateConfirmJobPicker';
import { PlateDetectControl } from './PlateDetectControl';
import { JobPowerOffAfterSwitch, PowerOffAfterToggle } from './PowerOffAfterSwitch';
import { PrinterCamera, usePrinterCameraAvailable } from './PrinterCamera';

/**
 * A request of the queue to open the confirmation sheet; `n` tells two requests apart. `releasedJobId`: right after
 * that job's release (the plate check: it names the job as released, "Later" instead of Cancel); `null`: as the
 * card's own button opens it (a job card's "Check plate").
 */
export interface PlateSheetRequest {
  releasedJobId: number | null;
  n: number;
}

interface BridgePlateCardProps {
  plate: BridgePlateStatus;
  decision: BridgeQueueDecision;
  jobs: readonly BridgeJob[];
  snapshot: PrinterSnapshot | undefined;
  activeJob: BridgeJob | null;
  confirmPending: boolean;
  plateTypePending: boolean;
  onConfirmPlate: (outcome?: BridgePrintOutcome) => Promise<void>;
  onSetPlateType: (type: PlateType | null) => Promise<void>;
  /** A camera scan of the plate runs (`POST /api/plate/detect`). */
  detectPending: boolean;
  onDetectPlate: () => Promise<void>;
  settings: BridgeSettings;
  /** The revision of the bridge settings: the live camera in the confirmation sheet follows the printer query. */
  revision: number;
  /** The bridge has a smart plug: the job that starts gets the switch "power off after the print". */
  plugConfigured: boolean;
  /**
   * Releases `job` (with `powerOffAfter` when the sheet showed its switch), then confirms the plate
   * (`plate-confirm-and-start`); never throws.
   */
  onConfirmAndStart: (
    job: BridgeJob,
    outcome?: BridgePrintOutcome,
    powerOffAfter?: boolean,
  ) => Promise<ConfirmAndStartResult>;
  /** Opens the sheet once per request (`n`); only asks, never confirms anything. */
  sheetRequest?: PlateSheetRequest | null;
  /**
   * Tells whether a dialog of the card is open â€“ the confirmation sheet or the plate scan's confirmation: a release
   * then opens no plate sheet over it.
   */
  onDialogOpenChange?: (open: boolean) => void;
}

export function BridgePlateCard({
  plate,
  decision,
  jobs,
  snapshot,
  activeJob,
  confirmPending,
  plateTypePending,
  onConfirmPlate,
  onSetPlateType,
  detectPending,
  onDetectPlate,
  settings,
  revision,
  plugConfigured,
  onConfirmAndStart,
  sheetRequest = null,
  onDialogOpenChange,
}: BridgePlateCardProps) {
  const t = useT();
  const q = t.bridgeQueue;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [checkedEmpty, setCheckedEmpty] = useState(false);
  const [outcome, setOutcome] = useState<BridgePrintOutcome | ''>('');
  const [pickedJobId, setPickedJobId] = useState<number | null>(null);
  // The switch "power off after the print" for the picked job: `null` until touched (then the job's own value, off
  // for a new job); chosen again with every pick.
  const [powerOffChoice, setPowerOffChoice] = useState<boolean | null>(null);
  const [starting, setStarting] = useState(false);
  const [startFailure, setStartFailure] = useState<StartAttemptFailure | null>(null);
  // Decided when the sheet opens, from what the bridge said before: the frame never appears or vanishes later.
  const cameraAvailable = usePrinterCameraAvailable(settings, revision);
  const [sheetCamera, setSheetCamera] = useState(false);
  const failureRef = useRef<HTMLDivElement>(null);
  // The job whose release opened the sheet (the plate check), `null` when opened otherwise.
  const [releasedJobId, setReleasedJobId] = useState<number | null>(null);
  // The last request of the queue the card answered: one that was there before the card is never answered.
  const [answeredRequest, setAnsweredRequest] = useState<number | null>(sheetRequest?.n ?? null);

  const [detectConfirmOpen, setDetectConfirmOpen] = useState(false);
  useEffect(() => {
    onDialogOpenChange?.(sheetOpen || detectConfirmOpen);
  }, [sheetOpen, detectConfirmOpen, onDialogOpenChange]);

  // The notice of a failed attempt sits at the top of the sheet, which may be scrolled down to the job choice.
  useEffect(() => {
    if (startFailure) failureRef.current?.scrollIntoView({ block: 'nearest' });
  }, [startFailure]);

  const decisionView = describeQueueDecision(decision, jobs, t);
  const confirmState = canConfirmPlate(plate, snapshot, activeJob, t);
  const startsNext = jobStartingAfterClear(decision, jobs);
  const lastJob =
    plate.last_job_id !== null
      ? jobs.find((j) => j.id === plate.last_job_id && isBridgeJobEnded(j.status))
      : null;
  // A job released already starts after the confirmation: then the sheet names it and offers no choice.
  const startable = startsNext ? [] : startableJobs(jobs);
  // A picked job that is no longer startable is dropped, so that it is never picked again behind the person's back.
  if (pickedJobId !== null && !startable.some((job) => job.id === pickedJobId)) setPickedJobId(null);
  const pickedJob = pickedStartJob(startable, pickedJobId);
  const pickJob = (id: number | null) => {
    setPickedJobId(id);
    setPowerOffChoice(null);
  };
  const pickedPowerOff = pickedJob
    ? releasePowerOffAfter(pickedJob, plugConfigured, powerOffChoice)
    : undefined;
  const pending = confirmPending || starting;
  const failureView = startFailure ? startFailureView(startFailure, jobs, t, window.location.origin) : null;

  const openConfirmSheet = (released: number | null = null) => {
    setCheckedEmpty(false);
    setOutcome('');
    pickJob(null);
    setStartFailure(null);
    setSheetCamera(cameraAvailable === true);
    setReleasedJobId(released);
    setSheetOpen(true);
  };
  // A request of the queue opens the sheet once (state from the request, set while rendering: no extra pass).
  if (sheetRequest && sheetRequest.n !== answeredRequest) {
    setAnsweredRequest(sheetRequest.n);
    if (!pending) openConfirmSheet(sheetRequest.releasedJobId);
  }
  // A released job waits for the plate alone: the card is marked teal.
  const waitingJob = jobWaitingForPlate(plate, decision, jobs, snapshot, t);
  const waiting = waitingJob !== null;
  // The plate check after a release closes once its job no longer waits for the plate (confirmed on the panel, held,
  // started, the printer gone); not during the sheet's own confirmation.
  if (sheetOpen && releasedJobId !== null && !pending && waitingJob?.id !== releasedJobId) {
    setSheetOpen(false);
    setReleasedJobId(null);
  }
  const releasedJob = releasedJobId !== null && waitingJob?.id === releasedJobId ? waitingJob : null;

  const handleConfirm = async () => {
    if (!checkedEmpty || pending) return;
    setStartFailure(null);
    if (pickedJob) {
      // Release first, then confirm; across both steps the sheet stays pending and cannot be closed.
      setStarting(true);
      try {
        const result = await onConfirmAndStart(pickedJob, outcome || undefined, pickedPowerOff);
        if (result.step === 'started') {
          setSheetOpen(false);
        } else if (result.step !== 'cancelled') {
          // A cancelled run-out prompt leaves the sheet as it was: the job on hold, the plate unconfirmed.
          setStartFailure({ job: pickedJob, result });
          // The plate is still unconfirmed: a further attempt needs a deliberate choice again.
          pickJob(null);
        }
      } finally {
        setStarting(false);
      }
      return;
    }
    try {
      await onConfirmPlate(outcome || undefined);
      setSheetOpen(false);
    } catch {
      // Error toast is shown by the parent handler; keep the sheet open so the user sees what happened.
    }
  };

  const handlePlateTypeChange = (raw: string) => {
    if (raw === '') {
      void onSetPlateType(null);
      return;
    }
    if (isPlateType(raw)) {
      void onSetPlateType(raw);
    }
  };

  const hasUnknownCurrentType = plate.type !== null && !isPlateType(plate.type);

  return (
    <section
      className={cn(
        'card flex flex-col gap-4 p-4 lg:p-5',
        waiting && 'border-[1.5px] border-mark inset-ring-0',
      )}
      aria-labelledby="bridge-plate-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="bridge-plate-card" className="text-[15px] font-semibold">
          {q.plateCardTitle}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <MachineLight light={PLATE_LIGHT[plate.state]}>{t.printer.plateState[plate.state]}</MachineLight>
          <span className="figure muted text-xs">{t.printer.since(formatRelative(plate.since))}</span>
        </div>
      </div>

      {/* Scheduler decision in plain words */}
      <div className="flex flex-col gap-1 rounded-field bg-sunk px-3.5 py-2.5 inset-ring inset-ring-line">
        <span className="lbl">{q.decisionLabel}</span>
        <div className="flex items-center gap-2 text-sm font-medium text-ink">
          <MachineLight light={decisionView.light} />
          <span className="min-w-0 break-words">{decisionView.text}</span>
        </div>
      </div>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        {/* Plate type on the bed (plate-type-in-app) */}
        <div className="flex min-w-0 flex-1 flex-col gap-1 sm:max-w-xs">
          <label htmlFor="bridge-plate-type" className="lbl flex items-center gap-1.5">
            <span>{q.plateTypeLabel}</span>
            {plateTypePending && <LoaderCircle className="size-3.5 animate-spin text-muted" aria-hidden />}
          </label>
          <select
            id="bridge-plate-type"
            className="input"
            value={plate.type ?? ''}
            disabled={plateTypePending || detectPending}
            onChange={(e) => handlePlateTypeChange(e.target.value)}
          >
            <option value="">{t.printer.plateTypeUnset}</option>
            {PLATE_TYPES.map((pt) => (
              <option key={pt} value={pt}>
                {PLATE_TYPE_NAMES[pt]}
              </option>
            ))}
            {hasUnknownCurrentType && plate.type && (
              <option value={plate.type}>{plateTypeLabel(plate.type, t)}</option>
            )}
          </select>
          <p className="muted text-xs">{q.plateTypeHint}</p>
          <PlateDetectControl
            snapshot={snapshot}
            plate={plate}
            activeJob={activeJob}
            pending={detectPending}
            busy={plateTypePending}
            onDetect={onDetectPlate}
            onConfirmOpenChange={setDetectConfirmOpen}
          />
        </div>

        {/* Deliberate safety gate: "Plate is clear" */}
        <div className="flex flex-col items-stretch gap-1.5 sm:items-end">
          {plate.state === 'clear' ? (
            <div className="flex min-h-11 items-center gap-2 rounded-control bg-ok-soft px-3.5 text-sm font-medium text-ok">
              <Check className="size-4 shrink-0" aria-hidden />
              <span>{q.plateAlreadyClear}</span>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="btn btn-primary min-h-11 w-full sm:w-auto"
                disabled={!confirmState.enabled || pending}
                aria-describedby={
                  !confirmState.enabled && confirmState.reason ? 'bridge-plate-clear-hint' : undefined
                }
                onClick={() => openConfirmSheet()}
              >
                {pending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
                {q.plateClearAction}
              </button>
              {!confirmState.enabled && confirmState.reason && (
                <p id="bridge-plate-clear-hint" className="muted text-xs sm:text-right">
                  {confirmState.reason}
                </p>
              )}
            </>
          )}
        </div>
      </div>

      {/* Deliberate confirmation BottomSheet â€” prevents accidental single-tap clearance */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => !pending && setSheetOpen(false)}
        title={releasedJob ? q.plateCheckTitle : q.plateConfirmTitle}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary flex-1"
              disabled={pending}
              onClick={() => setSheetOpen(false)}
            >
              {releasedJob ? q.plateCheckLater : t.common.cancel}
            </button>
            <button
              type="button"
              className="btn btn-primary flex-1"
              disabled={!checkedEmpty || pending || !confirmState.enabled}
              onClick={() => void handleConfirm()}
            >
              {pending ? t.common.pleaseWait : pickedJob ? q.plateConfirmStartSubmit : q.plateConfirmSubmit}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          {failureView && (
            <div
              ref={failureRef}
              role="alert"
              className="flex items-start gap-2.5 rounded-field border border-bad/40 bg-bad-soft px-3.5 py-3 text-sm text-ink"
            >
              <XCircle className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden />
              <div className="flex min-w-0 flex-col gap-1">
                <p className="m-0 font-medium break-words">{failureView.title}</p>
                <p className="m-0 break-words">{failureView.message}</p>
                {failureView.blockers.length > 0 && (
                  <ul className="m-0 flex list-disc flex-col gap-0.5 pl-4 text-xs">
                    {failureView.blockers.map((blocker, idx) => (
                      <li key={`${idx}-${blocker}`} className="break-words">
                        {blocker}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          <div className="flex items-start gap-2.5 rounded-field border border-warn/40 bg-warn-soft px-3.5 py-3 text-sm text-ink">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <p className="m-0">{q.plateConfirmWarning}</p>
          </div>

          {startsNext && (
            <div className="flex items-start gap-2.5 rounded-field border border-accent/40 bg-accent-soft px-3.5 py-3 text-sm font-medium text-ink">
              <Play className="mt-0.5 size-4 shrink-0 text-accent-ink" aria-hidden />
              <p className="m-0 min-w-0 break-words">
                {releasedJob
                  ? q.plateCheckReleased(releasedJob.filename)
                  : q.plateConfirmStartsNext(startsNext.filename)}
              </p>
            </div>
          )}
          {/* The job released already: its switch changes on the bridge at once. */}
          {startsNext && powerOffAfterOffered(startsNext, plugConfigured) && (
            <JobPowerOffAfterSwitch
              job={startsNext}
              settings={settings}
              revision={revision}
              disabled={pending}
              othersReleased={otherJobReleased(jobs, startsNext)}
            />
          )}

          {/* The live picture of the plate above the check (decided 2026-12-15); nothing without a camera. */}
          {sheetCamera && <PrinterCamera settings={settings} revision={revision} variant="sheet" />}

          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-field border border-line bg-sunk px-3.5 py-2.5 text-sm font-medium text-ink select-none">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-(--accent)"
              checked={checkedEmpty}
              disabled={pending}
              onChange={(e) => setCheckedEmpty(e.target.checked)}
            />
            <span>{q.plateConfirmCheck}</span>
          </label>

          {lastJob && (
            <fieldset className="flex flex-col gap-2 border-0 p-0">
              <legend className="lbl">
                {q.plateConfirmOutcomeLabel} Â·{' '}
                <span className="font-mono text-ink-2">{lastJob.filename}</span>
              </legend>
              <div className="seg grid grid-cols-3 gap-0.5 p-[3px]">
                {(
                  [
                    ['', q.plateConfirmOutcomeSkip],
                    ['good', q.plateConfirmOutcomeGood],
                    ['bad', q.plateConfirmOutcomeBad],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value || 'skip'}
                    type="button"
                    className={cn(
                      'btn btn-sm min-h-11 px-2 text-xs',
                      outcome === value ? 'seg-item-active' : 'seg-item hover:bg-surface/60',
                    )}
                    aria-pressed={outcome === value}
                    disabled={pending}
                    onClick={() => setOutcome(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {startable.length > 0 && (
            <PlateConfirmJobPicker
              jobs={startable}
              pickedId={pickedJob?.id ?? null}
              settings={settings}
              disabled={pending}
              onPick={pickJob}
            />
          )}
          {/* The picked job's switch goes with its release (off unless the job had it on). */}
          {pickedJob && pickedPowerOff !== undefined && (
            <PowerOffAfterToggle
              checked={pickedPowerOff}
              disabled={pending}
              othersReleased={otherJobReleased(jobs, pickedJob)}
              onChange={setPowerOffChoice}
            />
          )}
        </div>
      </BottomSheet>
    </section>
  );
}
