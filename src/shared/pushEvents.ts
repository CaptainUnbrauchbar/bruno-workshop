// The kinds of push a person can get and their switches (AP-40). Pure, no zod and no Workers APIs: the Worker
// decides with it who gets a push, the client draws the switches from it.
//
// Two audiences. The owner of a request hears what happens to it (the status pushes that exist since the start).
// Admins also hear what the printer reports through the bridge (the notices of docs/BRIDGE_APP_CHANNEL.md, section
// 4.3, in the umbrella repo). One happening, one push per person: a friend never gets a notice (the status push
// tells them), and an admin who owns the request gets the machine push in place of the status push the same job
// event would send (`MACHINE_TWIN`).

import type { JobEventType, NoticeType } from './bridgeRules';
import type { JobStatus, Role } from './jobs';

/**
 * Every switch, in the order the settings show them. `request_*`: the status of one's own requests (every person);
 * the rest: what the printer reports (admins).
 */
export const PUSH_EVENTS = [
  'request_printing',
  'request_done',
  'request_other',
  'print_finished',
  'print_paused',
  'hms_error',
] as const;
export type PushEvent = (typeof PUSH_EVENTS)[number];

export type PushAudience = 'owner' | 'admin';

interface PushEventInfo {
  /** `owner`: every person, for their own requests; `admin`: admins only. */
  audience: PushAudience;
  /** Without a switch of the person's own. */
  enabled: boolean;
}

/**
 * The defaults. The status pushes stay on, as they were before the switches came: nobody gets fewer or more of
 * them after the update. The printer's events are on for admins: they did not exist before, they are what an admin
 * has to act on at the machine, and the owner set these defaults in the work package (issue #27 of the umbrella
 * repo); the later ones he wants off by default (print started, first layer, …) come with their events.
 */
export const PUSH_EVENT_INFO: Record<PushEvent, PushEventInfo> = {
  request_printing: { audience: 'owner', enabled: true },
  request_done: { audience: 'owner', enabled: true },
  request_other: { audience: 'owner', enabled: true },
  print_finished: { audience: 'admin', enabled: true },
  print_paused: { audience: 'admin', enabled: true },
  hms_error: { audience: 'admin', enabled: true },
};

export function isPushEvent(value: string): value is PushEvent {
  return (PUSH_EVENTS as readonly string[]).includes(value);
}

/** The switches a person has: admins all of them, everybody else those for their own requests. */
export function pushEventsFor(role: Role): PushEvent[] {
  return PUSH_EVENTS.filter((event) => role === 'admin' || PUSH_EVENT_INFO[event].audience === 'owner');
}

/** Whether a person gets this kind of push: their own switch, else the default; never one not meant for them. */
export function pushEnabled(event: PushEvent, role: Role, stored: boolean | null | undefined): boolean {
  if (!pushEventsFor(role).includes(event)) return false;
  return stored ?? PUSH_EVENT_INFO[event].enabled;
}

/** The switch of a status push: started, finished, and the rest (back in the queue, picked up, rejected). */
export function statusPushEvent(status: JobStatus): PushEvent {
  if (status === 'printing') return 'request_printing';
  if (status === 'done') return 'request_done';
  return 'request_other';
}

/** The switch of a notice of the bridge. A new notice type gets its switch here and its text in the catalogs. */
export const NOTICE_PUSH_EVENT: Record<NoticeType, PushEvent> = {
  print_finished: 'print_finished',
  print_paused: 'print_paused',
  hms_error: 'hms_error',
};

/**
 * The notice that tells the same moment as a job event. The bridge sends both (the job event changes the request,
 * the notice is for the admins), in either order and not always both. An admin who owns the request and has that
 * notice's switch on hears it once: whichever of the two reached the app first sends the push, the other one leaves
 * them out (services/machinePush.ts). More pairs come with the notices of the contract's later events (a failed
 * print, a print started).
 */
export const MACHINE_TWIN: Partial<Record<JobEventType, NoticeType>> = {
  job_completed: 'print_finished',
};

/** The job event a notice is the twin of, if any. */
export function twinJobEvent(notice: NoticeType): JobEventType | undefined {
  return (Object.keys(MACHINE_TWIN) as JobEventType[]).find((type) => MACHINE_TWIN[type] === notice);
}

/** The switches of a person with the defaults filled in, in the order of `PUSH_EVENTS`. */
export function pushPreferences(
  role: Role,
  stored: ReadonlyMap<string, boolean>,
): { event: PushEvent; enabled: boolean; default: boolean }[] {
  return pushEventsFor(role).map((event) => ({
    event,
    enabled: pushEnabled(event, role, stored.get(event)),
    default: PUSH_EVENT_INFO[event].enabled,
  }));
}
