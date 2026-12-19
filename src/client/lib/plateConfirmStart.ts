// Pure, DOM-free helpers for the job choice of the "Plate is clear" sheet (to-do `plate-confirm-and-start`): which
// queued jobs a person may start together with the confirmation, the order release → confirm with its rollback, and
// what the sheet says when a step fails. The app never starts a print itself: it releases the picked job, then
// confirms the plate, and the bridge's queue runner starts the job.

import type { BridgeJob } from '../../shared/bridge';
import { formatNumber, type Language } from '../../shared/i18n/core';
import type { BridgePrintOutcome } from '../../shared/printer';
import { BridgeError } from '../api/bridge';
import type { Messages } from '../i18n';
import { bridgeActionErrorMessage, jobDurationText, jobWeightText, partitionBridgeJobs } from './bridgeQueue';

/**
 * The jobs the sheet offers to start after the confirmation, in queue order: queued, on hold, pre-flight passed and
 * no cancel asked for. Releasing one runs the release pre-flight again, which may still refuse it.
 */
export function startableJobs(jobs: readonly BridgeJob[]): BridgeJob[] {
  return partitionBridgeJobs(jobs).queued.filter(
    (job) => job.on_hold && job.preflight === 'passed' && !job.cancel_requested,
  );
}

/** The picked job while it is still startable; `null` means "only confirm the plate". */
export function pickedStartJob(startable: readonly BridgeJob[], pickedId: number | null): BridgeJob | null {
  if (pickedId === null) return null;
  return startable.find((job) => job.id === pickedId) ?? null;
}

/** Plate number, estimated time and weight of an option, for one line of facts. */
export function startOptionFacts(
  job: Pick<BridgeJob, 'plate' | 'estimated_time_s' | 'weight_grams'>,
  t: Messages,
  lang: Language,
): string[] {
  return [
    t.printer.plate(formatNumber(job.plate, lang)),
    jobDurationText(job.estimated_time_s, lang),
    jobWeightText(job.weight_grams, lang),
  ].filter((fact): fact is string => fact !== null);
}

// --- Release, then confirm -------------------------------------------------------------------------------------

/** What the release step resolves to when the person cancelled the run-out prompt: nothing released, nothing
 * confirmed. */
export const RELEASE_CANCELLED = Symbol('release cancelled');

export interface ConfirmAndStartSteps {
  /** Resolves `RELEASE_CANCELLED` when the person cancelled the run-out prompt (to-do `release-runout-prompt`). */
  release: (jobId: number) => Promise<unknown>;
  confirm: (outcome: BridgePrintOutcome | undefined) => Promise<unknown>;
  hold: (jobId: number) => Promise<unknown>;
}

export type ConfirmAndStartResult =
  /** Released and confirmed: the bridge starts the job now. */
  | { step: 'started' }
  /** The person cancelled the run-out prompt: the job stays on hold and the plate unconfirmed. */
  | { step: 'cancelled' }
  /** The release was refused (or failed): the plate was not confirmed. */
  | { step: 'release_refused'; error: unknown }
  /**
   * The confirmation failed after the release. The job was put back on hold, or – when that failed too – it stays
   * released (`stillReleased`) and starts at the next confirmation, from wherever it comes.
   */
  | { step: 'confirm_failed'; error: unknown; stillReleased: boolean };

export type ConfirmAndStartFailure = Exclude<
  ConfirmAndStartResult,
  { step: 'started' } | { step: 'cancelled' }
>;

/**
 * Releases the job first and confirms the plate only once the release went through, so that a refusal leaves the
 * plate unconfirmed. When the confirmation fails, the job goes back on hold (best effort): the person released it
 * only together with this confirmation.
 */
export async function confirmPlateAndStart(
  jobId: number,
  outcome: BridgePrintOutcome | undefined,
  steps: ConfirmAndStartSteps,
): Promise<ConfirmAndStartResult> {
  try {
    if ((await steps.release(jobId)) === RELEASE_CANCELLED) return { step: 'cancelled' };
  } catch (error) {
    return { step: 'release_refused', error };
  }
  try {
    await steps.confirm(outcome);
    return { step: 'started' };
  } catch (error) {
    try {
      await steps.hold(jobId);
      return { step: 'confirm_failed', error, stillReleased: false };
    } catch {
      return { step: 'confirm_failed', error, stillReleased: true };
    }
  }
}

// --- What the sheet says after a failed attempt ----------------------------------------------------------------

export interface StartAttemptFailure {
  job: Pick<BridgeJob, 'id' | 'filename'>;
  result: ConfirmAndStartFailure;
}

export interface StartFailureView {
  /** What became of the plate and the job. */
  title: string;
  /** The bridge's own message, or a friendly error title. */
  message: string;
  /** The blockers of the release pre-flight, when it refused the job. */
  blockers: string[];
}

/** Prefix of the `details` paths that carry a refused release's blockers (`preflight.<code>`). */
const PREFLIGHT_DETAIL_PREFIX = 'preflight.';

/**
 * The blockers of a refused release: from the refusal itself (409, each blocker in `details`), else from the job's
 * fresh pre-flight result (the queue is fetched again after every action). Empty for any other refusal, such as a
 * changed filament mapping or a job that is gone.
 */
export function releaseRefusalBlockers(error: unknown, job: BridgeJob | undefined): string[] {
  if (error instanceof BridgeError && Array.isArray(error.details)) {
    const fromDetails = error.details
      .filter((detail) => typeof detail.path === 'string' && detail.path.startsWith(PREFLIGHT_DETAIL_PREFIX))
      .map((detail) => detail.message);
    if (fromDetails.length > 0) return fromDetails;
  }
  if (job?.preflight === 'blocked' && job.preflight_result) {
    return job.preflight_result.blockers.map((blocker) => blocker.message);
  }
  return [];
}

/** The notice of the sheet after a failed attempt, from the latest queue (`jobs`). */
export function startFailureView(
  failure: StartAttemptFailure,
  jobs: readonly BridgeJob[],
  t: Messages,
  appOrigin: string,
): StartFailureView {
  const q = t.bridgeQueue;
  const { job, result } = failure;
  const message = bridgeActionErrorMessage(result.error, t, appOrigin);
  if (result.step === 'release_refused') {
    const current = jobs.find((item) => item.id === job.id);
    return {
      title: q.plateConfirmReleaseRefused(job.filename),
      message,
      blockers: releaseRefusalBlockers(result.error, current),
    };
  }
  return {
    title: result.stillReleased
      ? q.plateConfirmFailedReleased(job.filename)
      : q.plateConfirmFailedHeld(job.filename),
    message,
    blockers: [],
  };
}
