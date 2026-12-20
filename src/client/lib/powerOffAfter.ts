// Pure, DOM-free rules of the switch "power off after the print" (AP-44, owner 2026-12-19: no automatic off by idle
// time, a switch per job instead). The bridge keeps the value on the job (`power_off_after`) and switches the plug
// off once a job that has it ends `COMPLETED` and the nozzle has cooled down; the app only shows and sets it.

import type { BridgeJob } from '../../shared/bridge';
import { isBridgeJobActive } from './bridgeQueue';

type PowerOffJob = Pick<BridgeJob, 'status' | 'power_off_after'>;

/**
 * Whether the switch is offered for a job: the bridge has a plug (`configured`), its jobs carry the field (an older
 * bridge: no switch) and the job has not ended – queued (on hold or released) or active, also while it prints. A
 * status a newer bridge added gets no switch, as it gets no actions.
 */
export function powerOffAfterOffered(job: PowerOffJob, plugConfigured: boolean): boolean {
  if (!plugConfigured || typeof job.power_off_after !== 'boolean') return false;
  return job.status === 'QUEUED' || isBridgeJobActive(job.status);
}

/**
 * What a release sends: the person's choice in the sheet, else the job's own value, and nothing (unchanged) when the
 * switch was not shown – the bridge's release body is strict, and an older bridge refuses a field it does not know.
 */
export function releasePowerOffAfter(
  job: PowerOffJob,
  plugConfigured: boolean,
  choice: boolean | null,
): boolean | undefined {
  if (!powerOffAfterOffered(job, plugConfigured)) return undefined;
  return choice ?? job.power_off_after === true;
}

type QueueJob = Pick<BridgeJob, 'id' | 'status' | 'on_hold' | 'queue_position'>;

/** Queue order of a queued job; one without a position counts as last. */
const position = (job: QueueJob): number => job.queue_position ?? Number.MAX_SAFE_INTEGER;

/**
 * Another job is released to follow `job` (queued, not on hold): the bridge skips the off after `job` then, as the
 * queue goes on (owner 2026-12-19: the switch says so while it is on). For the job at work every other released job
 * counts; for a queued job only those behind it in queue order – one ahead of it prints first and is over by the time
 * this one ends.
 */
export function otherJobReleased(jobs: readonly QueueJob[], job: QueueJob): boolean {
  const queued = job.status === 'QUEUED';
  return jobs.some(
    (other) =>
      other.id !== job.id &&
      other.status === 'QUEUED' &&
      !other.on_hold &&
      (!queued || position(other) > position(job)),
  );
}

/** The value a switch shows: the one on its way while the bridge has not answered, else the job's. */
export function powerOffAfterShown(
  job: Pick<BridgeJob, 'id' | 'power_off_after'>,
  pending: { id: number; value: boolean } | undefined,
): boolean {
  if (pending && pending.id === job.id) return pending.value;
  return job.power_off_after === true;
}
