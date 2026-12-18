// The pushes of a call to POST /api/bridge/events (AP-40): the status pushes the intake found
// (services/bridge/events.ts) and one push per new notice of the printer (print finished, paused, HMS error). Each
// kind has its switch per person (services/pushPreferences.ts); the contract is docs/BRIDGE_APP_CHANNEL.md in the
// umbrella repo, sections 4.3 and 4.5. No Hono import.
//
// Who hears what, one push per person for one happening:
// - the owner of a request: the status push, as before (their switches for started, finished, the rest);
// - the admins: the notices, never the owner as such (a friend learns the end of a print from the status push);
// - an admin who owns the request and has the notice's switch on: the notice in place of the status push of the
//   same moment (`MACHINE_TWIN`), so the end of their own print does not ring twice.
// A repeat of an event id sends nothing (the intake answers it as `duplicate`), and neither does a notice past its
// `expires_at` (the intake answers `expired`; the push service drops it once that moment has passed).

import {
  TypedBridgeEventSchema,
  type BridgeEventResult,
  type BridgeNotice,
} from '../../shared/bridgeChannel';
import { NOTICE_TYPES, type JobEventType, type NoticeType } from '../../shared/bridgeRules';
import type { ApiMessages } from '../../shared/i18n/api';
import type { Language } from '../../shared/i18n/core';
import { MACHINE_TWIN, NOTICE_PUSH_EVENT } from '../../shared/pushEvents';
import type { StatusPush } from './bridge/common';
import type { IdentifiedEvent } from './bridge/events';
import { notifyStatus, notifyUsers, type PushContext, type PushMessage } from './push';
import { adminsWithPushOn, withPushOn } from './pushPreferences';

/** Where an admin acts on what the printer reports. */
export const PRINTER_PATH = '/admin/printer';

const isNoticeType = (type: string): type is NoticeType => (NOTICE_TYPES as readonly string[]).includes(type);
const isJobEventType = (type: string): type is JobEventType => type.startsWith('job_');

/** The events of a call that the intake took for the first time as notices, and that are not past their time. */
export function freshNotices(
  events: readonly IdentifiedEvent[],
  results: readonly BridgeEventResult[],
  now: Date,
): BridgeNotice[] {
  const byId = new Map(events.map((event) => [event.id.toLowerCase(), event]));
  return results.flatMap((result) => {
    if (result.result !== 'recorded' || result.duplicate) return [];
    const raw = byId.get(result.id.toLowerCase());
    if (!raw || !isNoticeType(raw.type)) return [];
    const parsed = TypedBridgeEventSchema.safeParse({ ...raw, id: result.id });
    if (!parsed.success) return [];
    const notice = parsed.data as BridgeNotice;
    return Date.parse(notice.expires_at) > now.getTime() ? [notice] : [];
  });
}

/** For every request whose status a call changed, the type of the last event that changed it. */
export function statusCauses(
  events: readonly IdentifiedEvent[],
  results: readonly BridgeEventResult[],
): Map<number, JobEventType> {
  const byId = new Map(events.map((event) => [event.id.toLowerCase(), event]));
  const causes = new Map<number, JobEventType>();
  for (const result of results) {
    const type = byId.get(result.id.toLowerCase())?.type;
    if (result.duplicate || !result.request?.changed || !type || !isJobEventType(type)) continue;
    causes.set(result.request.id, type);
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
  if (subject.requestTitle) parts.push(m.push.machine.request(subject.requestTitle));
  if (notice.job) parts.push(m.push.machine.file(notice.job.filename, notice.job.plate));
  else if (notice.type === 'print_finished' && notice.data?.name) parts.push(notice.data.name);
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
    case 'print_paused': {
      const { cause, print_error: code } = notice.data;
      const error = cause === 'error' && typeof code === 'number' ? t.printError(printErrorCode(code)) : null;
      const lines = [about, [error, t.pausedWaiting].filter(Boolean).join(' ')];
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

/** The push of one notice to the admins whose switch for it is on. */
async function noticePush(ctx: PushContext, notice: BridgeNotice, now: Date): Promise<void> {
  if (!noticeWanted(notice)) return;
  const admins = await adminsWithPushOn(ctx.db, NOTICE_PUSH_EVENT[notice.type]);
  if (admins.length === 0) return;
  const subject = { requestTitle: await requestTitle(ctx.db, notice) };
  const ttl = (Date.parse(notice.expires_at) - now.getTime()) / 1000;
  if (ttl <= 0) return;
  await notifyUsers(ctx, admins, (m, lang) => noticeMessage(notice, subject, m, lang), { ttl });
}

/** The status push of a request, unless its owner is an admin who hears the same moment from a notice. */
async function statusPush(
  ctx: PushContext,
  push: StatusPush,
  cause: JobEventType | undefined,
): Promise<void> {
  const twin = cause ? MACHINE_TWIN[cause] : undefined;
  if (twin && (await withPushOn(ctx.db, twin, [push.request.user_id])).length > 0) return;
  await notifyStatus(ctx, push.request, null, push.body);
}

/** Everything a call to POST /api/bridge/events sends (after the answer, in the background). */
export async function notifyBridgeEvents(
  ctx: PushContext,
  events: readonly IdentifiedEvent[],
  outcome: { results: readonly BridgeEventResult[]; pushes: readonly StatusPush[] },
  now = new Date(),
): Promise<void> {
  const causes = statusCauses(events, outcome.results);
  await Promise.all([
    ...outcome.pushes.map((push) => statusPush(ctx, push, causes.get(push.request.id))),
    ...freshNotices(events, outcome.results, now).map((notice) => noticePush(ctx, notice, now)),
  ]);
}
