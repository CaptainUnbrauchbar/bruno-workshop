// The pushes of a call to POST /api/bridge/events (AP-40): the status pushes the intake found
// (services/bridge/events.ts) and one push per new notice of the printer (print finished, failed, paused, HMS
// error). Each
// kind has its switch per person (services/pushPreferences.ts); the contract is docs/BRIDGE_APP_CHANNEL.md in the
// umbrella repo, sections 4.3 and 4.5. No Hono import.
//
// Who hears what, one push per person for one happening:
// - the owner of a request: the status push, as before (their switches for started, finished, the rest);
// - the admins: the notices, never the owner as such (a friend learns the end of a print from the status push);
// - an admin who owns the request and has the notice's switch on: one push for the end of their own print, from
//   whichever of the two twins (`MACHINE_TWIN`: `job_completed` and `print_finished`) reached the app first. The
//   status push is held back only when the notice is in the same call or came before; a notice that comes after
//   the status push went out leaves that person out. A notice that never comes, or comes expired, holds nothing back.
//   A failed print has no twin: an admin who owns the request gets the status push and `print_failed` both.
// A repeat of an event id sends nothing (the intake answers it as `duplicate`), and neither does a notice past its
// `expires_at` (the intake answers `expired`; the push service drops it once that moment has passed).

import {
  TypedBridgeEventSchema,
  type BridgeEventResult,
  type BridgeNotice,
} from '../../shared/bridgeChannel';
import { NOTICE_TYPES, type JobEventType, type NoticeType } from '../../shared/bridgeRules';
import type { JobStatus } from '../../shared/jobs';
import type { ApiMessages } from '../../shared/i18n/api';
import type { Language } from '../../shared/i18n/core';
import {
  LATE_EVENT_MS,
  MACHINE_TWIN,
  NOTICE_PUSH_EVENT,
  statusPushEvent,
  twinJobEvent,
} from '../../shared/pushEvents';
import { slotCode } from '../../shared/printer';
import { noticeTimeLeftMs, type StatusPush } from './bridge/common';
import type { IdentifiedEvent } from './bridge/events';
import { notifyStatus, notifyUsers, shorten, type PushContext, type PushMessage } from './push';
import { adminsWithPushOn, withPushOn } from './pushPreferences';

/** Where an admin acts on what the printer reports. */
export const PRINTER_PATH = '/admin/printer';

const isNoticeType = (type: string): type is NoticeType => (NOTICE_TYPES as readonly string[]).includes(type);
const isJobEventType = (type: string): type is JobEventType => type.startsWith('job_');

/**
 * The events of a call that the intake took for the first time as notices, and that are not past their time – by
 * the app's clock: `clockOffsetMs` is the call's `bridgeClockOffset`.
 */
export function freshNotices(
  events: readonly IdentifiedEvent[],
  results: readonly BridgeEventResult[],
  now: Date,
  clockOffsetMs = 0,
): BridgeNotice[] {
  const byId = new Map(events.map((event) => [event.id.toLowerCase(), event]));
  return results.flatMap((result) => {
    if (result.result !== 'recorded' || result.duplicate) return [];
    const raw = byId.get(result.id.toLowerCase());
    if (!raw || !isNoticeType(raw.type)) return [];
    const parsed = TypedBridgeEventSchema.safeParse({ ...raw, id: result.id });
    if (!parsed.success) return [];
    const notice = parsed.data as BridgeNotice;
    return noticeTimeLeftMs(notice.expires_at, now, clockOffsetMs) > 0 ? [notice] : [];
  });
}

/** The job event that changed a request's status: its type and its id in the inbox (lower case). */
export interface StatusCause {
  type: JobEventType;
  eventId: string;
}

/** For every request whose status a call changed, the last event that changed it. */
export function statusCauses(
  events: readonly IdentifiedEvent[],
  results: readonly BridgeEventResult[],
): Map<number, StatusCause> {
  const byId = new Map(events.map((event) => [event.id.toLowerCase(), event]));
  const causes = new Map<number, StatusCause>();
  for (const result of results) {
    const eventId = result.id.toLowerCase();
    const type = byId.get(eventId)?.type;
    if (result.duplicate || !result.request?.changed || !type || !isJobEventType(type)) continue;
    causes.set(result.request.id, { type, eventId });
  }
  return causes;
}

/** What names the print in a push: the request (when the app has it) and the file, or the bridge's name. */
export interface NoticeSubject {
  requestTitle: string | null;
}

/** "“Benchy” · bracket.gcode.3mf, plate 2", the file alone, the name of a print without a job, or `null`. */
function subjectText(notice: BridgeNotice, subject: NoticeSubject, m: ApiMessages): string | null {
  const parts: string[] = [];
  // Shortened as the status push shortens it, so a lock screen shows the same.
  if (subject.requestTitle) parts.push(m.push.machine.request(shorten(subject.requestTitle, 60)));
  if (notice.job) parts.push(m.push.machine.file(notice.job.filename, notice.job.plate));
  else if (notice.type === 'print_finished' && notice.data?.name) parts.push(notice.data.name);
  else if (notice.type === 'print_failed' && notice.data.name) parts.push(notice.data.name);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** The printer's error code as Bambu writes it: `0300-400C`. */
export function printErrorCode(code: number): string {
  const hex = (code >>> 0).toString(16).toUpperCase().padStart(8, '0');
  return `${hex.slice(0, 4)}-${hex.slice(4)}`;
}

/**
 * The tag: a newer push about the same print replaces the older one on the device. A request's pushes all share
 * `job-{id}` (as its status pushes and messages do); a job without a request has its own; a print without a job
 * shares one tag for the printer.
 */
export function noticeTag(notice: BridgeNotice): string {
  if (notice.job?.request_id) return `job-${notice.job.request_id}`;
  if (notice.job) return `print-${notice.job.id}`;
  return 'printer';
}

/** Whether a notice becomes a push at all: not a pause a person made (they know). */
export const noticeWanted = (notice: BridgeNotice): boolean =>
  !(notice.type === 'print_paused' && notice.data.cause === 'user');

/** The push of a notice in one language. */
export function noticeMessage(
  notice: BridgeNotice,
  subject: NoticeSubject,
  m: ApiMessages,
  lang: Language,
): PushMessage {
  const t = m.push.machine;
  const about = subjectText(notice, subject, m);
  const base = { url: PRINTER_PATH, tag: noticeTag(notice) };
  switch (notice.type) {
    case 'print_finished':
      return { ...base, title: t.finishedTitle, body: about ?? t.finishedNothing };
    case 'print_failed': {
      // The printer's text in the recipient's language on a line of its own, the code beside what to do; without a
      // text "Error 0300-8014." before it.
      const { reason, print_error: code, message } = notice.data;
      const codeText = typeof code === 'number' && code > 0 ? printErrorCode(code) : null;
      const text = message?.[lang]?.trim();
      const lines = text
        ? [about, text, [codeText, t.failedCheck].filter(Boolean).join(' · ')]
        : [about, [codeText ? t.printError(codeText) : null, t.failedCheck].filter(Boolean).join(' ')];
      return { ...base, title: t.failedTitle[reason], body: lines.filter(Boolean).join('\n') };
    }
    case 'print_paused': {
      const { cause, print_error: code, message, runout } = notice.data;
      if (cause === 'filament_runout' && runout) {
        // Which slot and spool, how far the print is and what to do: the code and its text say nothing more.
        const slot = slotCode(runout.slot);
        const name = subject.requestTitle ? shorten(subject.requestTitle, 60) : notice.job?.filename;
        const waiting = t.runoutWaiting(name ?? t.runoutPrint, String(Math.round(runout.percent)));
        return {
          ...base,
          title: t.runoutTitle([slot ?? t.runoutExternal, runout.spool?.name].filter(Boolean).join(' · ')),
          body: `${waiting} ${slot === null ? t.runoutNextExternal : t.runoutNext}`,
        };
      }
      const codeText = typeof code === 'number' && code > 0 ? printErrorCode(code) : null;
      // The bridge's own text of the error in the recipient's language on a line of its own, the code beside the
      // wait as a detail; without a text "Error 0300-400C." as before.
      const text = message?.[lang]?.trim();
      const lines = text
        ? [about, text, [codeText, t.pausedWaiting].filter(Boolean).join(' · ')]
        : [
            about,
            [cause === 'error' && codeText ? t.printError(codeText) : null, t.pausedWaiting]
              .filter(Boolean)
              .join(' '),
          ];
      const title = t.pausedTitle[cause === 'user' ? 'unknown' : cause];
      return { ...base, title, body: lines.filter(Boolean).join('\n') };
    }
    case 'hms_error': {
      const text = notice.data.message?.[lang] ?? t.hmsNoText;
      const facts = [about, notice.data.code].filter(Boolean).join(' · ');
      return { ...base, title: t.hmsTitle, body: `${text}\n${facts}` };
    }
  }
}

async function requestTitle(db: D1Database, notice: BridgeNotice): Promise<string | null> {
  const id = notice.job?.request_id;
  if (!id) return null;
  const row = await db.prepare('SELECT title FROM jobs WHERE id = ?').bind(id).first<{ title: string }>();
  return row?.title ?? null;
}

// Which of two twins reached the app first: the inbox's own order (`rowid`, the order the rows were written in;
// `received_at` has whole seconds and ties). The pushes of a call run after its rows are written, so each side sees
// the other when it came first; both orders below are strict, so exactly one side sends.

/**
 * Whether the twin notice of a status change reached the admins no later than the change: a notice of type `twin`
 * for the same request and machine job, recorded before the job event or in the same call (`callNotices`, the
 * call's fresh notices, which it pushes itself). The intake stores a notice only when it is fresh, and pushes it then.
 */
async function twinNoticeCame(
  db: D1Database,
  causeId: string,
  twin: NoticeType,
  callNotices: readonly string[],
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT 1 AS found FROM bridge_events c
       JOIN bridge_events n ON n.type = ? AND n.result = 'recorded' AND n.request_id = c.request_id
                           AND n.job_id = c.job_id
                           AND (n.rowid < c.rowid OR n.id IN (SELECT value FROM json_each(?)))
       WHERE c.id = ? LIMIT 1`,
    )
    .bind(twin, JSON.stringify(callNotices), causeId)
    .first();
  return row !== null;
}

/**
 * The owner of the request a notice is about, when the status push of its twin job event has told them already:
 * the job event came before the notice, in an earlier call, changed the request's status and was not late (a late
 * one pushes nothing, `lateBy`), and the owner's switch for that status push is on. `null` otherwise. The other side of `twinNoticeCame`: of the two orders, exactly one
 * sends the push, so the person gets it once and never not at all.
 */
async function ownerToldBefore(
  db: D1Database,
  notice: BridgeNotice,
  callEvents: readonly string[],
  clockOffsetMs: number,
): Promise<number | null> {
  const twin = twinJobEvent(notice.type);
  if (!twin || !notice.job?.request_id) return null;
  const row = await db
    .prepare(
      `SELECT j.user_id, c.status_after FROM bridge_events n
       JOIN bridge_events c ON c.type = ? AND c.result = 'applied' AND c.request_id = n.request_id
                           AND c.job_id = n.job_id AND c.rowid < n.rowid
                           AND c.id NOT IN (SELECT value FROM json_each(?))
                           AND c.status_after IS NOT c.status_before
                           AND (julianday(c.received_at) - julianday(c.occurred_at)) * 86400000 - ? <= ?
       JOIN jobs j ON j.id = n.request_id
       WHERE n.id = ? LIMIT 1`,
    )
    .bind(twin, JSON.stringify(callEvents), clockOffsetMs, LATE_EVENT_MS, notice.id)
    .first<{ user_id: number; status_after: JobStatus | null }>();
  if (!row?.status_after) return null;
  const told = await withPushOn(db, statusPushEvent(row.status_after), [row.user_id]);
  return told.length > 0 ? row.user_id : null;
}

/** The push of one notice to the admins whose switch for it is on. `callEvents`: the ids of the call's events. */
async function noticePush(
  ctx: PushContext,
  notice: BridgeNotice,
  callEvents: readonly string[],
  now: Date,
  clockOffsetMs: number,
): Promise<void> {
  if (!noticeWanted(notice)) return;
  const told = await ownerToldBefore(ctx.db, notice, callEvents, clockOffsetMs);
  const admins = (await adminsWithPushOn(ctx.db, NOTICE_PUSH_EVENT[notice.type])).filter((id) => id !== told);
  if (admins.length === 0) return;
  const subject = { requestTitle: await requestTitle(ctx.db, notice) };
  const ttl = noticeTimeLeftMs(notice.expires_at, now, clockOffsetMs) / 1000;
  if (ttl <= 0) return;
  await notifyUsers(ctx, admins, (m, lang) => noticeMessage(notice, subject, m, lang), { ttl });
}

/**
 * The status push of a request, unless its owner is an admin who heard the same moment from its twin notice
 * already: one with their switch on, in the same call or before (`twinNoticeCame`).
 */
async function statusPush(
  ctx: PushContext,
  push: StatusPush,
  cause: StatusCause | undefined,
  callNotices: readonly string[],
): Promise<void> {
  const twin = cause ? MACHINE_TWIN[cause.type] : undefined;
  if (
    cause &&
    twin &&
    (await withPushOn(ctx.db, NOTICE_PUSH_EVENT[twin], [push.request.user_id])).length > 0 &&
    (await twinNoticeCame(ctx.db, cause.eventId, twin, callNotices))
  ) {
    return;
  }
  await notifyStatus(ctx, push.request, null, push.body);
}

/**
 * Everything a call to POST /api/bridge/events sends (after the answer, in the background). A status set by a job
 * event that arrived more than an hour after it happened sends nothing (`late`, `lateBy` in shared/pushEvents.ts):
 * the outbox of a bridge that was offline delivers yesterday's prints, which nobody wants to hear about now. The
 * notices are judged by their own `expires_at`, by the app's clock. `clockOffsetMs`: how far the bridge's clock is
 * behind the app's.
 */
export async function notifyBridgeEvents(
  ctx: PushContext,
  events: readonly IdentifiedEvent[],
  outcome: { results: readonly BridgeEventResult[]; pushes: readonly StatusPush[] },
  now = new Date(),
  clockOffsetMs = 0,
): Promise<void> {
  const causes = statusCauses(events, outcome.results);
  const notices = freshNotices(events, outcome.results, now, clockOffsetMs);
  const noticeIds = notices.map((notice) => notice.id.toLowerCase());
  const eventIds = events.map((event) => event.id.toLowerCase());
  await Promise.all([
    ...outcome.pushes
      .filter((push) => !push.late)
      .map((push) => statusPush(ctx, push, causes.get(push.request.id), noticeIds)),
    ...notices.map((notice) => noticePush(ctx, notice, eventIds, now, clockOffsetMs)),
  ]);
}
