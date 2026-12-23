// Pure, DOM-free helpers for the bridge's print queue and plate clearance (AP-26 + to-do `plate-type-in-app`).
// Kept DOM-free so unit tests cover every mapping, state rule, decision text and polling interval directly.

import type {
  BridgeJob,
  BridgeFilamentTarget,
  BridgeJobFilament,
  BridgeJobSpool,
  BridgePlateStatus,
  BridgePreflightBlocker,
  BridgePreflightResult,
  BridgePrintMapping,
  BridgeQueueDecision,
  BridgeQueueOverview,
  PrinterSnapshot,
} from '../../shared/bridge';
import { formatMinutes } from '../../shared/format';
import { formatNumber, type Language } from '../../shared/i18n/core';
import {
  BRIDGE_FAILURE_REASONS,
  BRIDGE_HOLD_REASONS,
  BRIDGE_JOB_STATUSES,
  BRIDGE_PREFLIGHT_STATES,
  BRIDGE_PRINT_OUTCOMES,
  BRIDGE_WAIT_REASONS,
  FILAMENT_COLOR_HEX,
  PLATE_TYPE_NAMES,
  PLATE_TYPES,
  type BridgeJobStatus,
  type BridgePreflightState,
  type BridgeWaitReason,
  type PlateType,
} from '../../shared/printer';
import { BridgeError, describeBridgeError } from '../api/bridge';
import type { Messages } from '../i18n';
import { isWorking, slotName, type Light } from './printer';

// --- Known values -----------------------------------------------------------------------------------------------
//
// The bridge may add statuses and reasons (`OpenEnum` in shared/bridge.ts): these guards tell the values this app
// knows apart, and everything below shows any other value with a neutral fallback.

function knownValues<T extends string>(values: readonly T[]): (value: string) => value is T {
  const set: ReadonlySet<string> = new Set(values);
  return (value): value is T => set.has(value);
}

export const isKnownJobStatus = knownValues(BRIDGE_JOB_STATUSES);
export const isKnownPreflightState = knownValues(BRIDGE_PREFLIGHT_STATES);
export const isKnownWaitReason = knownValues(BRIDGE_WAIT_REASONS);
const isKnownFailureReason = knownValues(BRIDGE_FAILURE_REASONS);
const isKnownHoldReason = knownValues(BRIDGE_HOLD_REASONS);
const isKnownOutcome = knownValues(BRIDGE_PRINT_OUTCOMES);

// --- Polling ---------------------------------------------------------------------------------------------------

export const QUEUE_POLL_MS = {
  /** Poll every 3 s while the queue tab is visible. */
  visible: 3_000,
  /** Back off when the bridge does not answer or errors transiently. */
  error: 15_000,
} as const;

export interface QueuePollContext {
  visible: boolean;
  error: unknown;
}

/** Milliseconds until the next `GET /api/queue` call, or `false` when hidden or refused. */
export function queuePollInterval({ visible, error }: QueuePollContext): number | false {
  if (!visible) return false;
  if (error) {
    if (error instanceof BridgeError) {
      if (error.kind === 'unauthorized' || error.kind === 'forbidden' || error.status === 404) return false;
    }
    return QUEUE_POLL_MS.error;
  }
  return QUEUE_POLL_MS.visible;
}

/** Polling stopped for good after this error (refused token, no queue API): only a retry by hand asks again. */
export function queuePollStopped(error: unknown): boolean {
  return Boolean(error) && queuePollInterval({ visible: true, error }) === false;
}

// --- Plate types -----------------------------------------------------------------------------------------------

const KNOWN_PLATE_TYPES: ReadonlySet<string> = new Set(PLATE_TYPES);

export function isPlateType(value: string | null | undefined): value is PlateType {
  return typeof value === 'string' && KNOWN_PLATE_TYPES.has(value);
}

/**
 * A build plate by its English original name in every language (`PLATE_TYPE_NAMES`, owner 2026-12-19); "not set"
 * in the app's language; the raw text for a type a newer bridge adds.
 */
export function plateTypeLabel(type: string | null | undefined, t: Messages): string {
  if (!type) return t.printer.plateTypeUnset;
  if (isPlateType(type)) return PLATE_TYPE_NAMES[type];
  return type;
}

// --- Slot mapping ----------------------------------------------------------------------------------------------

export type FilamentSlotDisplay =
  | { kind: 'slot'; label: string }
  | { kind: 'external'; label: string }
  | { kind: 'unused'; label: string }
  /** It waits for its chosen spool, while the others have their slots. */
  | { kind: 'open'; label: string }
  | { kind: 'unmapped' };

/** `ams_id` of the external spool holder in `ams_mapping2`; `slot_id` 255 there means the filament is unused. */
const EXTERNAL_AMS_ID = 255;
const UNUSED_SLOT_ID = 255;
/** An AMS HT has unit ids from 128 on and one slot; its `ams_mapping` value is the unit id itself. */
const AMS_HT_FIRST_ID = 128;

function amsSlotDisplay(amsId: number, slotId: number, t: Messages): FilamentSlotDisplay {
  if (amsId >= AMS_HT_FIRST_ID) {
    return { kind: 'slot', label: t.bridgeQueue.slotHt(String(amsId - AMS_HT_FIRST_ID + 1)) };
  }
  return { kind: 'slot', label: slotName(amsId, slotId) };
}

/**
 * Resolves the target slot label for one 1-based filament (`filament.id`) from a job's `print_mapping`, as the
 * bridge builds it (`bruno-bridge`, `src/services/preflight/mapping.ts`):
 *   - `use_ams === false` → external spool (`"Ext"`)
 *   - `ams_mapping2[i]` first: `{ 255, 255 }` → unused, `{ 255, x }` → external, an AMS HT (`ams_id` ≥ 128) →
 *     `"HT1"`, `"HT2"` …, else unit and slot → `"A1"`..`"A4"`, `"B1"`..`"B4"`
 *   - else `ams_mapping[i]`: `-1` → unused, ≥ 128 → AMS HT, ≥ 0 → unit `Math.floor(v / 4)`, slot `v % 4`
 */
export function filamentSlotDisplay(
  filament: Pick<BridgeJobFilament, 'id'>,
  mapping: BridgePrintMapping | null | undefined,
  t: Messages,
): FilamentSlotDisplay {
  if (!mapping) return { kind: 'unmapped' };
  if (!mapping.use_ams) return { kind: 'external', label: t.bridgeQueue.slotExternal };

  const index = filament.id - 1;
  if (index < 0) return { kind: 'unmapped' };

  const pair = mapping.ams_mapping2[index];
  if (pair) {
    if (pair.ams_id === EXTERNAL_AMS_ID) {
      return pair.slot_id === UNUSED_SLOT_ID
        ? { kind: 'unused', label: t.bridgeQueue.slotUnused }
        : { kind: 'external', label: t.bridgeQueue.slotExternal };
    }
    if (pair.ams_id >= 0 && pair.slot_id >= 0) return amsSlotDisplay(pair.ams_id, pair.slot_id, t);
  }

  const value = mapping.ams_mapping[index];
  if (value === undefined) return { kind: 'unmapped' };
  if (value === -1) return { kind: 'unused', label: t.bridgeQueue.slotUnused };
  if (value >= AMS_HT_FIRST_ID) return amsSlotDisplay(value, 0, t);
  if (value >= 0) return amsSlotDisplay(Math.floor(value / 4), value % 4, t);
  return { kind: 'unmapped' };
}

const targetSlotDisplay = (target: BridgeFilamentTarget, t: Messages): FilamentSlotDisplay =>
  target.kind === 'external'
    ? { kind: 'external', label: t.bridgeQueue.slotExternal }
    : amsSlotDisplay(target.unit, target.slot, t);

// --- The spools a person chose (`filament_spools`) ---------------------------------------------------------------

/** The blockers of a chosen spool that cannot be printed from as it is: all of them wait for a person at the AMS. */
const SPOOL_BLOCKERS: ReadonlySet<string> = new Set([
  'spool_not_loaded',
  'spool_in_two_slots',
  'spool_slot_unverified',
  'spool_slot_taken',
]);

/**
 * Where a filament of a job is printed from: by the mapping, and while the job waits for a chosen spool and nothing
 * else (it has no mapping then) by the filament's own state, so that only the missing one is open. As on the panel.
 */
export function jobFilamentSlot(
  filament: Pick<BridgeJobFilament, 'id'>,
  result: BridgePreflightResult | null | undefined,
  t: Messages,
): FilamentSlotDisplay {
  if (!result || result.print_mapping) return filamentSlotDisplay(filament, result?.print_mapping, t);
  const waitsForSpool =
    result.blockers.length > 0 && result.blockers.every(({ code }) => SPOOL_BLOCKERS.has(code));
  const entry = result.filaments?.find(({ filament_id }) => filament_id === filament.id);
  if (!waitsForSpool || !entry) return { kind: 'unmapped' };
  return entry.status === 'mapped' && entry.target
    ? targetSlotDisplay(entry.target, t)
    : { kind: 'open', label: t.bridgeQueue.slotOpen };
}

/** A spool as a person finds it: "PLA Black (F004)". */
const spoolLabel = ({ name, code }: Pick<BridgeJobSpool, 'name' | 'code'>): string =>
  code ? `${name} (${code})` : name;

/** The spool a person chose for a filament; `null` without one and where a slot set by hand comes before it. */
export function chosenSpoolLabel(
  job: Pick<BridgeJob, 'filament_spools' | 'preflight_result'>,
  filament: Pick<BridgeJobFilament, 'id'>,
): string | null {
  const spool = job.filament_spools?.find(({ filament_id }) => filament_id === filament.id);
  const entry = job.preflight_result?.filaments?.find(({ filament_id }) => filament_id === filament.id);
  return spool && entry?.match_kind !== 'manual' ? spoolLabel(spool) : null;
}

/** A loaded spool a person may take for a missing one; `label` is its button. */
export interface SpoolTake {
  filamentId: number;
  spoolId: number;
  label: string;
}

/** The loaded spools of the same kind a blocker offers, only while the job is on hold. None is taken by itself. */
export function spoolTakes(
  job: Pick<BridgeJob, 'status' | 'on_hold'>,
  blocker: BridgePreflightBlocker,
  t: Messages,
): SpoolTake[] {
  const { filament_id: filamentId, substitutes = [] } = blocker;
  if (job.status !== 'QUEUED' || !job.on_hold || filamentId === undefined) return [];
  return substitutes.map((spool) => {
    const slot = targetSlotDisplay(spool.target, t);
    return {
      filamentId,
      spoolId: spool.spool_id,
      label:
        slot.kind === 'slot'
          ? t.bridgeQueue.takeSpool(spoolLabel(spool), slot.label)
          : t.bridgeQueue.takeSpoolExternal(spoolLabel(spool)),
    };
  });
}

// --- Job status, lights & partitioning -------------------------------------------------------------------------

export const ACTIVE_BRIDGE_STATUSES: ReadonlySet<string> = new Set<BridgeJobStatus>([
  'UPLOADING',
  'STARTING',
  'PRINTING',
  'PAUSED',
]);

export const ENDED_BRIDGE_STATUSES: ReadonlySet<string> = new Set<BridgeJobStatus>([
  'COMPLETED',
  'FAILED',
  'CANCELLED',
]);

export const isBridgeJobActive = (status: string): boolean => ACTIVE_BRIDGE_STATUSES.has(status);
export const isBridgeJobEnded = (status: string): boolean => ENDED_BRIDGE_STATUSES.has(status);

export const JOB_STATUS_LIGHT: Record<BridgeJobStatus, Light> = {
  QUEUED: { tone: 'ink', live: false },
  UPLOADING: { tone: 'accent', live: true },
  STARTING: { tone: 'accent', live: true },
  PRINTING: { tone: 'accent', live: true },
  PAUSED: { tone: 'warn', live: false },
  COMPLETED: { tone: 'ok', live: false },
  FAILED: { tone: 'bad', live: false },
  CANCELLED: { tone: 'muted', live: false },
};

export const PREFLIGHT_LIGHT: Record<BridgePreflightState, Light> = {
  pending: { tone: 'muted', live: false },
  passed: { tone: 'ok', live: false },
  blocked: { tone: 'bad', live: false },
};

/** Light for a value this app does not know: neutral, never alarming, never live. */
const NEUTRAL_LIGHT: Light = { tone: 'muted', live: false };

export interface StatusView {
  light: Light;
  label: string;
}

/** Status light + label of a job; a status a newer bridge added is shown neutrally with its raw value. */
export function jobStatusView(status: string, t: Messages): StatusView {
  if (isKnownJobStatus(status)) {
    return { light: JOB_STATUS_LIGHT[status], label: t.bridgeQueue.jobStatus[status] };
  }
  return { light: NEUTRAL_LIGHT, label: t.bridgeQueue.jobStatusUnknown(status) };
}

/** Light + label of a job's pre-flight state, with a neutral fallback. */
export function preflightView(state: string, t: Messages): StatusView {
  if (isKnownPreflightState(state)) {
    return { light: PREFLIGHT_LIGHT[state], label: t.bridgeQueue.preflightStatus[state] };
  }
  return { light: NEUTRAL_LIGHT, label: t.bridgeQueue.preflightStatusUnknown };
}

/** Why a job failed, in plain words; `null` when it has no failure reason. */
export function failureReasonText(reason: string | null, t: Messages): string | null {
  if (reason === null) return null;
  return isKnownFailureReason(reason)
    ? t.bridgeQueue.failureReason[reason]
    : t.bridgeQueue.failureReasonUnknown;
}

/** A failed job's printer error as the card shows it (to-do `job-print-error-display`, the panel's variant C). */
export interface PrintErrorView {
  /** The code as the printer's screen writes it: `0300-8014`. */
  code: string;
  /** The printer's text in the language of the request; `null` without one (the code stands alone). */
  message: string | null;
  /** The HMS entries active when the code was last seen, each with its text or `null`. */
  hms: { code: string; message: string | null }[];
}

/**
 * The printer's error a `FAILED` job keeps (`print_error`), or `null`: for any other job, without one, and on a
 * bridge from before it. Blank texts count as none.
 */
export function printErrorView(job: Pick<BridgeJob, 'status' | 'print_error'>): PrintErrorView | null {
  const error = job.print_error;
  if (job.status !== 'FAILED' || !error) return null;
  const text = (value: string | null) => (value && value.trim() ? value.trim() : null);
  return {
    code: `${error.hex.slice(0, 4)}-${error.hex.slice(4)}`,
    message: text(error.message),
    hms: error.hms.map((entry) => ({ code: entry.code, message: text(entry.message) })),
  };
}

/** Why the bridge put a job back on hold, in plain words; `null` when it did not (also on older bridges). */
export function holdReasonText(reason: string | null | undefined, t: Messages): string | null {
  if (reason === null || reason === undefined) return null;
  return isKnownHoldReason(reason) ? t.bridgeQueue.holdReason[reason] : t.bridgeQueue.holdReasonUnknown;
}

/** The recorded outcome of a print; `null` when none was recorded or a newer bridge sends one this app does not know. */
export function outcomeView(outcome: string | null, t: Messages): { good: boolean; text: string } | null {
  if (outcome === null || !isKnownOutcome(outcome)) return null;
  return { good: outcome === 'good', text: t.bridgeQueue.outcome[outcome] };
}

export interface PartitionedBridgeJobs {
  active: BridgeJob | null;
  queued: BridgeJob[];
  ended: BridgeJob[];
}

export function partitionBridgeJobs(jobs: readonly BridgeJob[]): PartitionedBridgeJobs {
  let active: BridgeJob | null = null;
  const queued: BridgeJob[] = [];
  const ended: BridgeJob[] = [];
  for (const job of jobs) {
    if (isBridgeJobActive(job.status)) {
      if (active === null) active = job;
    } else if (job.status === 'QUEUED') {
      queued.push(job);
    } else {
      // Ended jobs, and jobs of a status a newer bridge added (shown neutrally, without actions).
      ended.push(job);
    }
  }
  queued.sort(
    (a, b) => (a.queue_position ?? Number.MAX_SAFE_INTEGER) - (b.queue_position ?? Number.MAX_SAFE_INTEGER),
  );
  return { active, queued, ended };
}

// --- Queue decision --------------------------------------------------------------------------------------------

export interface DecisionView {
  light: Light;
  text: string;
}

const WAIT_LIGHT: Record<BridgeWaitReason, Light> = {
  job_active: { tone: 'accent', live: true },
  printer_offline: { tone: 'bad', live: false },
  printer_busy: { tone: 'warn', live: false },
  plate_unknown: { tone: 'warn', live: false },
  plate_occupied: { tone: 'warn', live: false },
  queue_empty: { tone: 'muted', live: false },
  nothing_released: { tone: 'ink', live: false },
};

/** Turns the bridge's scheduler decision into plain words + status light. */
export function describeQueueDecision(
  decision: BridgeQueueDecision,
  jobs: readonly BridgeJob[],
  t: Messages,
): DecisionView {
  if (decision.action === 'start') {
    const job = jobs.find((item) => item.id === decision.job_id);
    const label = job ? job.filename : `#${decision.job_id}`;
    return {
      light: { tone: 'ok', live: false },
      text: t.bridgeQueue.decisionStart(label),
    };
  }
  if (!isKnownWaitReason(decision.reason)) {
    return { light: NEUTRAL_LIGHT, text: t.bridgeQueue.decisionWaitUnknown };
  }
  return {
    light: WAIT_LIGHT[decision.reason],
    text: t.bridgeQueue.decisionWait[decision.reason],
  };
}

/**
 * The job the bridge's queue runner starts as soon as the plate is confirmed clear: the one the decision names, else
 * the first released queued job whose pre-flight passed (the runner takes the first released job in queue order).
 * `null` when nothing would start. The start pre-flight right before the start may still put it back on hold.
 */
export function jobStartingAfterClear(
  decision: BridgeQueueDecision,
  jobs: readonly BridgeJob[],
): BridgeJob | null {
  if (decision.action === 'start') {
    const named = jobs.find((job) => job.id === decision.job_id && job.status === 'QUEUED');
    if (named) return named;
  }
  const { queued } = partitionBridgeJobs(jobs);
  return queued.find((job) => !job.on_hold && job.preflight === 'passed') ?? null;
}

// --- Plate clearance availability ------------------------------------------------------------------------------

export interface ActionAvailability {
  enabled: boolean;
  /** Shown when disabled (why this action cannot run right now). */
  reason: string | null;
}

/**
 * Whether a person may confirm the plate clear right now, mirroring `bruno-bridge/docs/QUEUE.md`:
 * refused while a job is active, while the printer is printing/preparing/paused, or while the bridge
 * cannot see the printer.
 */
export function canConfirmPlate(
  plate: BridgePlateStatus,
  snapshot: PrinterSnapshot | undefined,
  activeJob: BridgeJob | null,
  t: Messages,
): ActionAvailability {
  if (plate.state === 'clear') {
    return { enabled: false, reason: t.bridgeQueue.plateAlreadyClear };
  }
  if (activeJob !== null) {
    return { enabled: false, reason: t.bridgeQueue.plateBlockedJobActive };
  }
  if (snapshot) {
    if (!snapshot.connection.reachable || snapshot.state === 'unknown') {
      return { enabled: false, reason: t.bridgeQueue.plateBlockedPrinterUnknown };
    }
    if (isWorking(snapshot.state)) {
      return { enabled: false, reason: t.bridgeQueue.plateBlockedPrinterWorking };
    }
  }
  return { enabled: true, reason: null };
}

/** The bridge's wait reasons that name the plate (`decide()` puts an active job and the printer before them). */
const PLATE_WAIT_REASONS: ReadonlySet<string> = new Set(['plate_occupied', 'plate_unknown']);

/**
 * The released job whose start waits for the plate alone (to-do `release-plate-clearance-prompt`), or `null`: the
 * bridge's own decision waits for the plate (`plate_occupied` or `plate_unknown`: `decide()` names an active job, a
 * printer out of sight or at work before the plate), the job is the one it starts once the plate is confirmed clear
 * (`jobStartingAfterClear`) and released, and the plate may be confirmed right now as the page sees it
 * (`canConfirmPlate` with the live snapshot). Right after its release the plate sheet opens; while it waits its card
 * and the plate card are marked. It only shows: the plate becomes clear through the person's check box and
 * confirmation alone.
 */
export function jobWaitingForPlate(
  plate: BridgePlateStatus,
  decision: BridgeQueueDecision,
  jobs: readonly BridgeJob[],
  snapshot: PrinterSnapshot | undefined,
  t: Messages,
): BridgeJob | null {
  if (decision.action !== 'wait' || !PLATE_WAIT_REASONS.has(decision.reason)) return null;
  const { active } = partitionBridgeJobs(jobs);
  if (!canConfirmPlate(plate, snapshot, active, t).enabled) return null;
  const job = jobStartingAfterClear(decision, jobs);
  return job !== null && !job.on_hold ? job : null;
}

// --- Job actions per state -------------------------------------------------------------------------------------

export interface CancelAvailability extends ActionAvailability {
  /**
   * A cancel was asked for and the printer has not stopped yet: cancelling again sends `stop` to the printer again
   * (the bridge keeps the cancel noted when the stop failed, 503/504).
   */
  resendStop: boolean;
}

export interface JobActionState {
  release: ActionAvailability | null;
  hold: ActionAvailability | null;
  cancel: CancelAvailability | null;
  moveUp: ActionAvailability | null;
  moveDown: ActionAvailability | null;
  requeue: ActionAvailability | null;
  delete: ActionAvailability | null;
  checkPreflight: ActionAvailability | null;
}

/**
 * Whether the bridge offers `POST /api/jobs/{id}/preflight`: it came with `preflight_result` on every job (even
 * `null`), so an older bridge is told apart by the field missing. A 404 of the route means the job is gone, not
 * an older bridge.
 */
export function supportsPreflightCheck(job: BridgeJob): boolean {
  return job.preflight_result !== undefined;
}

/** Exact actions allowed by the bridge API for `job`, with reasons on every disabled action. */
export function jobActions(job: BridgeJob, queuedCount: number, t: Messages): JobActionState {
  const none: JobActionState = {
    release: null,
    hold: null,
    cancel: null,
    moveUp: null,
    moveDown: null,
    requeue: null,
    delete: null,
    checkPreflight: null,
  };

  if (isBridgeJobActive(job.status)) {
    // A cancelled upload ends at once; a print being stopped may need the stop again (it failed, or never arrived).
    if (job.cancel_requested && job.status === 'UPLOADING') {
      return {
        ...none,
        cancel: { enabled: false, reason: t.bridgeQueue.reasons.cancelRequested, resendStop: false },
      };
    }
    return { ...none, cancel: { enabled: true, reason: null, resendStop: job.cancel_requested } };
  }

  if (job.status === 'QUEUED') {
    const pos = job.queue_position;
    let releaseReason: string | null = null;
    if (job.preflight === 'pending') releaseReason = t.bridgeQueue.reasons.preflightPending;
    else if (job.preflight === 'blocked') {
      const firstBlocker = job.preflight_result?.blockers[0]?.message;
      releaseReason = firstBlocker ?? t.bridgeQueue.reasons.preflightBlocked;
    }

    return {
      ...none,
      release: job.on_hold ? { enabled: job.preflight === 'passed', reason: releaseReason } : null,
      hold: !job.on_hold ? { enabled: true, reason: null } : null,
      moveUp:
        pos !== null && pos > 1
          ? { enabled: true, reason: null }
          : { enabled: false, reason: t.bridgeQueue.reasons.alreadyFirst },
      moveDown:
        pos !== null && pos < queuedCount
          ? { enabled: true, reason: null }
          : { enabled: false, reason: t.bridgeQueue.reasons.alreadyLast },
      delete: { enabled: true, reason: null },
      checkPreflight: supportsPreflightCheck(job) ? { enabled: true, reason: null } : null,
    };
  }

  // A status a newer bridge added: shown neutrally, no actions (the app cannot know which ones the bridge allows).
  if (!isBridgeJobEnded(job.status)) return none;

  // Ended: COMPLETED, FAILED, CANCELLED. A job whose file the bridge no longer keeps cannot be queued again (the
  // bridge answers 409); `has_file` absent (an older bridge) reads as stored.
  return {
    ...none,
    requeue:
      job.has_file === false
        ? { enabled: false, reason: t.bridgeQueue.reasons.fileGone }
        : { enabled: true, reason: null },
    delete: { enabled: true, reason: null },
  };
}

/**
 * How many ended jobs there are, and how many of them the list leaves out: the bridge lists only the newest ones
 * (`ended_total` counts all). Without `ended_total` (an older bridge, which lists all) the list's length.
 */
export function endedJobsCount(listed: number, total: number | undefined): { total: number; hidden: number } {
  const all = total === undefined ? listed : Math.max(total, listed);
  return { total: all, hidden: all - listed };
}

// --- A release applies to what was seen (`preflight_fingerprint`) ----------------------------------------------

/** Prefix of the `details` paths that carry a refused release's blockers (`preflight.<code>`). */
const PREFLIGHT_DETAIL_PREFIX = 'preflight.';

export type ReleaseRefusal =
  /** The fresh pre-flight no longer stands for what was shown: the job as it is now, and the bridge's words. */
  | { kind: 'changed'; job: BridgeJob; message: string }
  /** The release pre-flight is blocked (its blockers in `details`). */
  | { kind: 'blocked' }
  /** Anything else (a job that is gone, not queued, the bridge away …). */
  | { kind: 'other' };

/**
 * What a refused release means: a 409 that carries `job` – the pre-flight maps the filaments differently, found
 * another spool in a mapped slot or a new warning – is shown at once with that job; a 409 with `preflight.<code>`
 * details stays the blocked case.
 */
export function releaseRefusal(error: unknown): ReleaseRefusal {
  if (!(error instanceof BridgeError) || error.status !== 409) return { kind: 'other' };
  if (error.job) return { kind: 'changed', job: error.job, message: error.message };
  if (error.details.some((detail) => detail.path.startsWith(PREFLIGHT_DETAIL_PREFIX)))
    return { kind: 'blocked' };
  return { kind: 'other' };
}

/** The queue with `job` in place of the one of its id (unchanged when the list does not hold it). */
export function withJob(overview: BridgeQueueOverview, job: BridgeJob): BridgeQueueOverview {
  if (!overview.jobs.some((item) => item.id === job.id)) return overview;
  return { ...overview, jobs: overview.jobs.map((item) => (item.id === job.id ? job : item)) };
}

/** What the mapped slot of a filament held when the pre-flight read it ("file colour → slot colour"). */
export interface FilamentTargetView {
  /** `#RRGGBB(AA)` upper case; `null` when not reported or not a colour. */
  color: string | null;
  /** The slot's material, only when it differs from the file's (the same material says nothing new). */
  material: string | null;
}

/**
 * The slot side of a filament chip, from the pre-flight result's `filaments` (a newer bridge); `null` without it,
 * without a mapped slot, or when the slot reported neither colour nor material.
 */
export function filamentTargetView(
  filament: Pick<BridgeJobFilament, 'id' | 'type'>,
  result: BridgePreflightResult | null | undefined,
): FilamentTargetView | null {
  const entry = result?.filaments?.find((item) => item.filament_id === filament.id);
  if (!entry) return null;
  const hex = entry.target_color_hex?.toUpperCase() ?? null;
  const color = hex !== null && FILAMENT_COLOR_HEX.test(hex) ? hex : null;
  const reported = entry.target_material?.trim() || null;
  const material =
    reported !== null && reported.toUpperCase() !== filament.type.trim().toUpperCase() ? reported : null;
  if (color === null && reported === null) return null;
  return { color, material };
}

// --- Cancel ----------------------------------------------------------------------------------------------------

export interface CancelDialogTexts {
  title: string;
  text: string;
  submit: string;
}

/**
 * What the cancel dialog says: an upload is only cancelled (nothing was printed); a starting, printing or paused job
 * is stopped on the printer right away; a stop that was asked for already is sent again.
 */
export function cancelDialogTexts(
  job: Pick<BridgeJob, 'filename' | 'status' | 'cancel_requested'>,
  t: Messages,
) {
  const c = t.bridgeQueue.confirmCancel;
  if (job.status === 'UPLOADING') {
    return { title: c.uploadTitle, text: c.uploadText(job.filename), submit: c.uploadSubmit };
  }
  if (job.cancel_requested) {
    return { title: c.againTitle, text: c.againText(job.filename), submit: c.againSubmit };
  }
  return { title: c.printTitle, text: c.printText(job.filename), submit: c.printSubmit };
}

/** The toast after a cancel: the job ended already (an upload), or the stop was sent and the printer must confirm. */
export function cancelToast(result: Pick<BridgeJob, 'status'>, t: Messages): string {
  return result.status === 'CANCELLED' ? t.bridgeQueue.toasts.cancelled : t.bridgeQueue.toasts.stopSent;
}

// --- Busy jobs -------------------------------------------------------------------------------------------------

/**
 * The ids of the jobs with a request on the way, after one starts (`busy`) or ends. Per job, so that the end of an
 * action on job B never enables the buttons of job A while A's request still runs.
 */
export function withBusyJob(busy: ReadonlySet<number>, id: number, running: boolean): ReadonlySet<number> {
  if (busy.has(id) === running) return busy;
  const next = new Set(busy);
  if (running) next.add(id);
  else next.delete(id);
  return next;
}

// --- Formatting & error helpers --------------------------------------------------------------------------------

/** Estimated seconds → "45 min" / "1 h 20 min", or `null` when unknown. */
export function jobDurationText(seconds: number | null, lang: Language): string | null {
  if (seconds === null) return null;
  if (seconds === 0) return formatMinutes(0, lang);
  return formatMinutes(Math.max(1, Math.round(seconds / 60)), lang);
}

/** Grams → "26 g" / "12.5 g" (or "12,5 g" in DE), or `null` when unknown. */
export function jobWeightText(grams: number | null, lang: Language): string | null {
  if (grams === null) return null;
  const rounded = grams >= 10 ? Math.round(grams) : Math.round(grams * 10) / 10;
  return `${formatNumber(rounded, lang)} g`;
}

/** Shows the bridge's own localized error message for HTTP/API refusals (e.g. 409), or a friendly error title. */
export function bridgeActionErrorMessage(error: unknown, t: Messages, appOrigin: string): string {
  if (error instanceof BridgeError) {
    // The bridge's words offer to confirm a replacement, which the app does not have.
    if (error.details.some(({ path }) => path === 'spools.already_linked')) return t.slots.alreadyLinked;
    if (
      (error.kind === 'http' || error.kind === 'forbidden' || error.kind === 'unauthorized') &&
      error.message
    ) {
      return error.message;
    }
    return describeBridgeError(error, t, appOrigin).title;
  }
  return t.bridge.errors.unknown;
}
