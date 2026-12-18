// Plate status, build plate type selector (`plate-type-in-app`), queue decision in plain words, and the
// deliberate "Plate is clear" safety confirmation sheet (AP-26).

import { AlertTriangle, Check, LoaderCircle, Play } from 'lucide-react';
import { useState } from 'react';
import type {
  BridgeJob,
  BridgePlateStatus,
  BridgeQueueDecision,
  PrinterSnapshot,
} from '../../../shared/bridge';
import { PLATE_TYPES, type BridgePrintOutcome, type PlateType } from '../../../shared/printer';
import { useT } from '../../i18n';
import {
  canConfirmPlate,
  describeQueueDecision,
  isBridgeJobEnded,
  isPlateType,
  jobStartingAfterClear,
  plateTypeLabel,
} from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import { formatRelative } from '../../lib/format';
import { PLATE_LIGHT } from '../../lib/printer';
import { BottomSheet } from '../BottomSheet';
import { MachineLight } from './MachineLight';
import { PlateDetectControl } from './PlateDetectControl';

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
}: BridgePlateCardProps) {
  const t = useT();
  const q = t.bridgeQueue;
  const [sheetOpen, setSheetOpen] = useState(false);
  const [checkedEmpty, setCheckedEmpty] = useState(false);
  const [outcome, setOutcome] = useState<BridgePrintOutcome | ''>('');

  const decisionView = describeQueueDecision(decision, jobs, t);
  const confirmState = canConfirmPlate(plate, snapshot, activeJob, t);
  const startsNext = jobStartingAfterClear(decision, jobs);
  const lastJob =
    plate.last_job_id !== null
      ? jobs.find((j) => j.id === plate.last_job_id && isBridgeJobEnded(j.status))
      : null;

  const openConfirmSheet = () => {
    setCheckedEmpty(false);
    setOutcome('');
    setSheetOpen(true);
  };

  const handleConfirm = async () => {
    if (!checkedEmpty || confirmPending) return;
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
    <section className="card flex flex-col gap-4 p-4 lg:p-5" aria-labelledby="bridge-plate-card">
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
                {q.plateTypes[pt]}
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
                disabled={!confirmState.enabled || confirmPending}
                aria-describedby={
                  !confirmState.enabled && confirmState.reason ? 'bridge-plate-clear-hint' : undefined
                }
                onClick={openConfirmSheet}
              >
                {confirmPending && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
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

      {/* Deliberate confirmation BottomSheet — prevents accidental single-tap clearance */}
      <BottomSheet
        open={sheetOpen}
        onClose={() => !confirmPending && setSheetOpen(false)}
        title={q.plateConfirmTitle}
        footer={
          <>
            <button
              type="button"
              className="btn btn-secondary flex-1"
              disabled={confirmPending}
              onClick={() => setSheetOpen(false)}
            >
              {t.common.cancel}
            </button>
            <button
              type="button"
              className="btn btn-primary flex-1"
              disabled={!checkedEmpty || confirmPending}
              onClick={() => void handleConfirm()}
            >
              {confirmPending ? t.common.pleaseWait : q.plateConfirmSubmit}
            </button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-2.5 rounded-field border border-warn/40 bg-warn-soft px-3.5 py-3 text-sm text-ink">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warn" aria-hidden />
            <p className="m-0">{q.plateConfirmWarning}</p>
          </div>

          {startsNext && (
            <div className="flex items-start gap-2.5 rounded-field border border-accent/40 bg-accent-soft px-3.5 py-3 text-sm font-medium text-ink">
              <Play className="mt-0.5 size-4 shrink-0 text-accent-ink" aria-hidden />
              <p className="m-0 min-w-0 break-words">{q.plateConfirmStartsNext(startsNext.filename)}</p>
            </div>
          )}

          <label className="flex min-h-11 cursor-pointer items-center gap-3 rounded-field border border-line bg-sunk px-3.5 py-2.5 text-sm font-medium text-ink select-none">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-(--accent)"
              checked={checkedEmpty}
              onChange={(e) => setCheckedEmpty(e.target.checked)}
            />
            <span>{q.plateConfirmCheck}</span>
          </label>

          {lastJob && (
            <fieldset className="flex flex-col gap-2 border-0 p-0">
              <legend className="lbl">
                {q.plateConfirmOutcomeLabel} ·{' '}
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
                    onClick={() => setOutcome(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
        </div>
      </BottomSheet>
    </section>
  );
}
