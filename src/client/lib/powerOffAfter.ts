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

/**
 * Another job is released and waits (queued, not on hold): the bridge skips the off after `jobId` then, as the queue
 * goes on (owner 2026-12-19: the switch says so while it is on).
 */
export function otherJobReleased(
  jobs: readonly Pick<BridgeJob, 'id' | 'status' | 'on_hold'>[],
  jobId: number,
): boolean {
  return jobs.some((job) => job.id !== jobId && job.status === 'QUEUED' && !job.on_hold);
}

/** The value a switch shows: the one on its way while the bridge has not answered, else the job's. */
export function powerOffAfterShown(
  job: Pick<BridgeJob, 'id' | 'power_off_after'>,
  pending: { id: number; value: boolean } | undefined,
): boolean {
  if (pending && pending.id === job.id) return pending.value;
  return job.power_off_after === true;
}
