// One machine job card in the bridge's print queue (AP-26): authenticated thumbnail, plate & duration/weight
// facts, filament swatches with resolved AMS/external slot labels and the spools chosen for them, pre-flight notes,
// blockers (a missing chosen spool with the loaded ones to take instead) & warnings, and
// state-gated actions (release only, never a direct print start), and the switch "power off after the print" while
// the job has not ended (AP-44, only with a plug).

import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronUp,
  Hourglass,
  Info,
  LoaderCircle,
  RefreshCw,
  XCircle,
} from 'lucide-react';
import { useId, useState, type CSSProperties } from 'react';
import type { BridgeJob } from '../../../shared/bridge';
import { useLanguage, useT } from '../../i18n';
import type { BridgeSettings } from '../../lib/bridge';
import {
  chosenSpoolLabel,
  failureReasonText,
  filamentTargetView,
  holdReasonText,
  isBridgeJobActive,
  jobActions,
  jobDurationText,
  jobFilamentSlot,
  jobStatusView,
  jobWeightText,
  outcomeView,
  plateTypeLabel,
  preflightView,
  printErrorView,
  spoolTakes,
  type SpoolTake,
} from '../../lib/bridgeQueue';
import { cn } from '../../lib/cn';
import { formatNumber } from '../../lib/format';
import { powerOffAfterOffered } from '../../lib/powerOffAfter';
import { BridgeThumbnail } from './BridgeThumbnail';
import { MachineLight } from './MachineLight';
import { JobPowerOffAfterSwitch } from './PowerOffAfterSwitch';

interface BridgeJobCardProps {
  job: BridgeJob;
  queuedCount: number;
  settings: BridgeSettings;
  /** The revision of the bridge settings (the switch "power off after the print" writes into the queue's query). */
  revision: number;
  /** The bridge has a smart plug (`GET /api/plug` → `configured`): only then the switch "power off after the print". */
  plugConfigured: boolean;
  /** Another job is released to follow this one: the switch, while on, says the off is skipped. */
  othersReleased?: boolean;
  busy: boolean;
  /** The bridge's words after it refused a release because its pre-flight changed (the card shows the new job). */
  note?: string | null;
  /** Gets the job object the card was drawn from: its `preflight_fingerprint` goes with the release. */
  onRelease: (job: BridgeJob) => void;
  onHold: (id: number) => void;
  onCancel: (job: BridgeJob) => void;
  onRequeue: (id: number) => void;
  onDelete: (job: BridgeJob) => void;
  onMove: (id: number, to: 'up' | 'down') => void;
  onCheckPreflight: (id: number) => void;
  /** Takes a loaded spool for a chosen one that is in no slot (a queued job). */
  onTakeSpool?: (id: number, take: SpoolTake) => void;
  /**
   * The job is released and its start waits for the plate alone (to-do `release-plate-clearance-prompt`): the card
   * says so in teal and offers the plate check (the plate sheet).
   */
  onCheckPlate?: () => void;
}

export function BridgeJobCard({
  job,
  queuedCount,
  settings,
  revision,
  plugConfigured,
  othersReleased = false,
  busy,
  note = null,
  onRelease,
  onHold,
  onCancel,
  onRequeue,
  onDelete,
  onMove,
  onCheckPreflight,
  onTakeSpool,
  onCheckPlate,
}: BridgeJobCardProps) {
  const t = useT();
  const lang = useLanguage();
  const q = t.bridgeQueue;
  const active = isBridgeJobActive(job.status);
  const actions = jobActions(job, queuedCount, t);
  const preflightResult = job.preflight_result ?? null;
  const status = jobStatusView(job.status, t);
  const preflight = preflightView(job.preflight, t);
  const holdReason = job.status === 'QUEUED' && job.on_hold ? holdReasonText(job.hold_reason, t) : null;
  // A failed job: the printer's code beside the state word, its text (else the bridge's reason) as the red line, and
  // the details (code, text, HMS entries) in a red box behind "Error details" – the panel's variant C.
  const printError = printErrorView(job);
  const failure = printError?.message ?? failureReasonText(job.failure_reason, t);
  const [errorOpen, setErrorOpen] = useState(false);
  const errorBoxId = useId();
  const outcome = outcomeView(job.outcome, t);
  // Quiet notes, such as a chosen spool in another slot: about the print to come, so none for one that runs or ended.
  const notes =
    job.status === 'QUEUED' && preflightResult?.status === 'passed' ? (preflightResult.notes ?? []) : [];

  const duration = jobDurationText(job.estimated_time_s, lang);
  const weight = jobWeightText(job.weight_grams, lang);
  const facts = [
    t.printer.plate(formatNumber(job.plate)),
    duration,
    weight,
    job.plate_type ? plateTypeLabel(job.plate_type, t) : null,
    job.nozzle_diameter !== null ? q.nozzle(formatNumber(job.nozzle_diameter)) : null,
  ].filter(Boolean);

  const releaseDisabledReason =
    actions.release && !actions.release.enabled
      ? preflightResult && preflightResult.blockers.length > 0
        ? q.reasons.preflightBlocked
        : actions.release.reason
      : null;

  const requeueDisabledReason = actions.requeue && !actions.requeue.enabled ? actions.requeue.reason : null;
  const disabledHint =
    releaseDisabledReason ||
    (actions.cancel && !actions.cancel.enabled && actions.cancel.reason) ||
    requeueDisabledReason ||
    null;
  const stopPending = actions.cancel?.resendStop === true;
  const hintId = useId();
  const moveUpHintId = useId();
  const moveDownHintId = useId();
  const releaseDescribedBy = actions.release && !actions.release.enabled && disabledHint ? hintId : undefined;
  const requeueDescribedBy = requeueDisabledReason ? hintId : undefined;
  const cancelDescribedBy =
    actions.cancel && (stopPending || (!actions.cancel.enabled && disabledHint)) ? hintId : undefined;
  const moveUpReason = actions.moveUp && !actions.moveUp.enabled ? actions.moveUp.reason : null;
  const moveDownReason = actions.moveDown && !actions.moveDown.enabled ? actions.moveDown.reason : null;

  return (
    <article
      className={cn(
        'card flex flex-col gap-3 p-3.5 lg:p-4',
        active && 'border-[1.5px] border-mark inset-ring-0',
      )}
      aria-label={job.filename}
    >
      <div className="flex items-start gap-3">
        <div className="flex shrink-0 flex-col items-center gap-1">
          <BridgeThumbnail
            settings={settings}
            job={job}
            alt={job.filename}
            className="size-[72px] sm:size-20"
          />
          {job.queue_position !== null && (
            <span className="figure lbl text-accent-ink">#{formatNumber(job.queue_position)}</span>
          )}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <MachineLight light={status.light}>{status.label}</MachineLight>
            {printError && <span className="figure text-xs font-semibold text-bad">{printError.code}</span>}
            {job.status === 'QUEUED' && (
              <span className={cn('badge', job.on_hold ? 'badge-queued' : 'bg-accent-soft text-accent-ink')}>
                {job.on_hold ? q.holdBadge : q.releasedBadge}
              </span>
            )}
            {job.status === 'QUEUED' && (
              <MachineLight light={preflight.light}>{preflight.label}</MachineLight>
            )}
          </div>

          <h3 className="m-0 text-[15px] leading-snug font-semibold break-words text-ink">{job.filename}</h3>

          {facts.length > 0 && (
            <p className="figure muted m-0 text-xs leading-relaxed">{facts.join(' · ')}</p>
          )}

          {holdReason && <p className="m-0 text-xs font-medium text-warn">{holdReason}</p>}
        </div>
      </div>

      {/* Filaments & mapped slots (A1..A4, B1..B4, Ext, unused) */}
      {job.filaments.length > 0 && (
        <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0" aria-label={q.filamentsLabel}>
          {job.filaments.map((filament) => {
            const slot = jobFilamentSlot(filament, preflightResult, t);
            const grams = jobWeightText(filament.used_grams, lang);
            // What the mapped slot held when the pre-flight read it: "file colour → slot colour".
            const target =
              slot.kind === 'slot' || slot.kind === 'external'
                ? filamentTargetView(filament, preflightResult)
                : null;
            return (
              <li
                key={filament.id}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-control bg-sunk px-2 py-1 text-xs inset-ring inset-ring-line',
                  slot.kind === 'unused' && 'opacity-60',
                )}
              >
                <span
                  className={cn('spool size-4', !filament.color_hex && 'spool-empty')}
                  style={filament.color_hex ? ({ '--c': filament.color_hex } as CSSProperties) : undefined}
                  aria-hidden
                />
                <span className="font-medium text-ink">
                  {chosenSpoolLabel(job, filament) ?? filament.type}
                </span>
                {grams && <span className="figure muted">{grams}</span>}
                {(target || slot.kind === 'open') && (
                  <ArrowRight className="size-3 shrink-0 text-muted" aria-hidden />
                )}
                {(slot.kind === 'slot' || slot.kind === 'external') && (
                  <span
                    className="figure inline-flex items-center gap-1 rounded-xs bg-accent-soft px-1.5 py-0.5 font-semibold text-accent-ink"
                    title={
                      target
                        ? [target.material, target.color ? t.printer.color(target.color) : null]
                            .filter(Boolean)
                            .join(' · ') || undefined
                        : undefined
                    }
                  >
                    {target && (
                      <span
                        className={cn('spool size-3', !target.color && 'spool-empty')}
                        style={target.color ? ({ '--c': target.color } as CSSProperties) : undefined}
                        aria-hidden
                      />
                    )}
                    {target?.material && <span className="font-sans font-medium">{target.material}</span>}
                    {slot.label}
                  </span>
                )}
                {slot.kind === 'unused' && <span className="muted">{slot.label}</span>}
                {slot.kind === 'open' && <span className="font-medium text-warn">{slot.label}</span>}
              </li>
            );
          })}
        </ul>
      )}

      {notes.length > 0 && (
        <ul className="muted m-0 flex list-none flex-col gap-1 p-0 text-xs">
          {notes.map((note, idx) => (
            <li key={`${note.code}-${idx}`} className="flex items-start gap-2">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{note.message}</span>
            </li>
          ))}
        </ul>
      )}

      {/* Detailed pre-flight blockers & warnings from the parallel backend PR (when present) */}
      {preflightResult && preflightResult.blockers.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 rounded-field border border-bad/40 bg-bad-soft px-3 py-2 text-xs text-ink">
          {preflightResult.blockers.map((blocker, idx) => (
            <li key={`${blocker.code}-${idx}`} className="flex items-start gap-2">
              <XCircle className="mt-0.5 size-3.5 shrink-0 text-bad" aria-hidden />
              <span className="flex min-w-0 flex-col items-start gap-2">
                {blocker.message}
                {onTakeSpool &&
                  spoolTakes(job, blocker, t).map((take) => (
                    <button
                      key={take.spoolId}
                      type="button"
                      className="btn btn-secondary btn-sm mb-1 text-left"
                      disabled={busy}
                      onClick={() => onTakeSpool(job.id, take)}
                    >
                      {take.label}
                    </button>
                  ))}
              </span>
            </li>
          ))}
        </ul>
      )}

      {preflightResult && preflightResult.warnings.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-1 rounded-field border border-warn/40 bg-warn-soft px-3 py-2 text-xs text-ink">
          {preflightResult.warnings.map((warning, idx) => (
            <li key={`${warning.code}-${idx}`} className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
              <span>{warning.message}</span>
            </li>
          ))}
        </ul>
      )}

      {/* Failure reason & recorded print outcome */}
      {(failure || outcome) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
          {failure && <span className="font-medium text-bad">{failure}</span>}
          {outcome && (
            <span className={cn('font-medium', outcome.good ? 'text-ok' : 'text-bad')}>{outcome.text}</span>
          )}
        </div>
      )}

      {/* The printer's error in detail: the code with its text, then the HMS entries active at the failure. */}
      {printError && (
        <div className="flex flex-col items-start gap-1.5">
          <button
            type="button"
            className="btn btn-ghost min-h-11 px-2 text-xs"
            aria-expanded={errorOpen}
            aria-controls={errorBoxId}
            onClick={() => setErrorOpen((open) => !open)}
          >
            {errorOpen ? (
              <ChevronUp className="size-4" aria-hidden />
            ) : (
              <ChevronDown className="size-4" aria-hidden />
            )}
            {q.printError.details}
          </button>
          {errorOpen && (
            <ul
              id={errorBoxId}
              aria-label={q.printError.box}
              className="m-0 flex w-full list-none flex-col gap-1.5 rounded-field border border-bad/40 bg-bad-soft px-3 py-2 text-xs text-ink sm:max-w-xl"
            >
              {[
                { code: printError.code, message: printError.message, main: true },
                ...printError.hms.map((entry) => ({
                  code: q.printError.hms(entry.code),
                  message: entry.message,
                  main: false,
                })),
              ].map((entry, idx) => (
                <li
                  key={`${entry.code}-${idx}`}
                  className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5"
                >
                  <span
                    className={cn('figure shrink-0 text-bad', entry.main ? 'font-semibold' : 'font-medium')}
                  >
                    {entry.code}
                  </span>
                  <span className={cn('min-w-0 break-words', !entry.message && 'muted')}>
                    {entry.message ?? q.printError.noText}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* A release the bridge refused because its pre-flight changed: the card shows the job as it is now. */}
      {note && (
        <div
          role="status"
          className="flex items-start gap-2 rounded-field border border-warn/40 bg-warn-soft px-3 py-2 text-xs text-ink"
        >
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warn" aria-hidden />
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="font-medium">{q.releaseChanged}</span>
            <span className="break-words">{note}</span>
          </span>
        </div>
      )}

      {/* Power off after the print: changed on the bridge at once, also while the job prints. */}
      {powerOffAfterOffered(job, plugConfigured) && (
        <JobPowerOffAfterSwitch
          job={job}
          settings={settings}
          revision={revision}
          othersReleased={othersReleased}
          className="sm:max-w-md"
        />
      )}

      {/* Released, the start waits for the plate: the plate check where the finger already is. */}
      {onCheckPlate && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-field border border-accent/40 bg-accent-soft px-3.5 py-2.5 text-sm text-ink"
        >
          <Hourglass className="size-4 shrink-0 text-accent-ink" aria-hidden />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="font-medium">{q.plateWaiting}</span>
            <span className="muted text-xs">{q.plateWaitingHint}</span>
          </span>
          <button type="button" className="btn btn-tonal min-h-11" onClick={onCheckPlate}>
            {q.plateWaitingCheck}
          </button>
        </div>
      )}

      {/* Actions (≥ 44 px touch targets) */}
      <div className="flex flex-col gap-1.5 border-t border-line pt-3">
        <div className="flex flex-wrap items-center gap-2">
          {actions.release && (
            <button
              type="button"
              className="btn btn-tonal min-h-11"
              disabled={!actions.release.enabled || busy}
              aria-describedby={releaseDescribedBy}
              onClick={() => onRelease(job)}
            >
              {busy && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
              {q.actions.release}
            </button>
          )}
          {actions.hold && (
            <button
              type="button"
              className="btn btn-secondary min-h-11"
              disabled={busy}
              onClick={() => onHold(job.id)}
            >
              {q.actions.hold}
            </button>
          )}
          {actions.checkPreflight && (
            <button
              type="button"
              className="btn btn-ghost min-h-11"
              disabled={busy}
              onClick={() => onCheckPreflight(job.id)}
            >
              <RefreshCw className={cn('size-4', busy && 'animate-spin')} aria-hidden />
              {q.actions.checkAgain}
            </button>
          )}
          {actions.cancel && (
            <button
              type="button"
              className="btn btn-danger-line min-h-11"
              disabled={!actions.cancel.enabled || busy}
              aria-describedby={cancelDescribedBy}
              onClick={() => onCancel(job)}
            >
              {stopPending ? q.actions.stopAgain : q.actions.cancel}
            </button>
          )}
          {actions.requeue && (
            <button
              type="button"
              className="btn btn-secondary min-h-11"
              disabled={!actions.requeue.enabled || busy}
              aria-describedby={requeueDescribedBy}
              onClick={() => onRequeue(job.id)}
            >
              {q.actions.requeue}
            </button>
          )}

          {/* Reorder & delete pinned right on wider layouts */}
          {(actions.moveUp || actions.moveDown || actions.delete) && (
            <div className="ml-auto flex items-center gap-1">
              {actions.moveUp && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon min-h-11 min-w-11"
                  disabled={!actions.moveUp.enabled || busy}
                  aria-label={q.actions.moveUp}
                  aria-describedby={moveUpReason ? moveUpHintId : undefined}
                  title={q.actions.moveUp}
                  onClick={() => onMove(job.id, 'up')}
                >
                  <ChevronUp className="size-5" aria-hidden />
                  {moveUpReason && (
                    <span id={moveUpHintId} className="sr-only">
                      {moveUpReason}
                    </span>
                  )}
                </button>
              )}
              {actions.moveDown && (
                <button
                  type="button"
                  className="btn btn-ghost btn-icon min-h-11 min-w-11"
                  disabled={!actions.moveDown.enabled || busy}
                  aria-label={q.actions.moveDown}
                  aria-describedby={moveDownReason ? moveDownHintId : undefined}
                  title={q.actions.moveDown}
                  onClick={() => onMove(job.id, 'down')}
                >
                  <ChevronDown className="size-5" aria-hidden />
                  {moveDownReason && (
                    <span id={moveDownHintId} className="sr-only">
                      {moveDownReason}
                    </span>
                  )}
                </button>
              )}
              {actions.delete && (
                <button
                  type="button"
                  className="btn btn-ghost min-h-11 text-bad hover:bg-bad-soft"
                  disabled={busy}
                  onClick={() => onDelete(job)}
                >
                  {q.actions.delete}
                </button>
              )}
            </div>
          )}
        </div>

        {stopPending ? (
          <p id={hintId} className="m-0 text-xs font-medium text-warn">
            {q.reasons.stopPending}
          </p>
        ) : (
          disabledHint && (
            <p id={hintId} className="muted m-0 text-xs">
              {disabledHint}
            </p>
          )
        )}
      </div>
    </article>
  );
}
