// Shared by the services of the bridge → app channel. No Hono import.

import type { JobStatus } from '../../../shared/jobs';
import { nowIso } from '../common';

/** A timestamp of the bridge in the app's stored form: UTC to the second (fractions cut off). */
export function channelTime(value: string): string {
  return nowIso(new Date(value));
}

/** What the status push needs of a request (`notifyStatus` in services/push.ts). */
export interface PushRequest {
  id: number;
  user_id: number;
  title: string;
  status: JobStatus;
}

/** A status push that an event of the bridge caused: the request as it is now and the line of its history. */
export interface StatusPush {
  request: PushRequest;
  body: string | null;
  /** The event that set this status arrived more than `LATE_EVENT_MS` after it happened: no push. */
  late: boolean;
}
