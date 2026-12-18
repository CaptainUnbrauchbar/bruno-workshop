// Shared by the services of the bridge → app channel. No Hono import.

import type { JobStatus } from '../../../shared/jobs';
import { nowIso } from '../common';

/** A timestamp of the bridge in the app's stored form: UTC to the second (fractions cut off). */
export function channelTime(value: string): string {
  return nowIso(new Date(value));
}

/**
 * The header every call of the bridge carries: its clock at the moment the attempt is sent (the contract,
 * section 2). The app's clock at the arrival minus that time is how far the bridge's clock is behind (negative:
 * ahead).
 */
export const BRIDGE_TIME_HEADER = 'X-Bridge-Time';
/** A difference beyond this is no clock that is off but a mistake: it is not believed. */
export const MAX_CLOCK_OFFSET_MS = 24 * 60 * 60 * 1000;

let offsetWarned = false;

/**
 * Milliseconds to add to a time of the bridge to get the app's time. 0 without the header, with a value that is
 * no timestamp, and with a difference of more than 24 hours – that one is logged, once per running Worker.
 */
export function bridgeClockOffset(header: string | undefined, now: Date): number {
  if (header === undefined) return 0;
  const value = header.trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(value)) return 0;
  const sent = Date.parse(value);
  if (Number.isNaN(sent)) return 0;
  const offset = now.getTime() - sent;
  if (Math.abs(offset) > MAX_CLOCK_OFFSET_MS) {
    if (!offsetWarned) {
      offsetWarned = true;
      console.warn(
        `${BRIDGE_TIME_HEADER} is ${Math.round(offset / 60_000)} min off the app's clock: ignored (more than 24 h)`,
      );
    }
    return 0;
  }
  return offset;
}

/**
 * How long a notice still counts, in milliseconds by the app's clock (0 or less: expired). `expires_at` is the
 * bridge's time: the offset of the call (`bridgeClockOffset`) turns it into the app's, so a bridge clock that is
 * behind does not have every notice answered `expired`, and one that is ahead keeps none past its time.
 */
export function noticeTimeLeftMs(expiresAt: string, now: Date, clockOffsetMs: number): number {
  return Date.parse(expiresAt) + clockOffsetMs - now.getTime();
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
