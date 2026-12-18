// Web Push: device subscriptions, VAPID keys and notifications about jobs. No Hono import.
// Every message goes out in the recipient's language (account, otherwise the instance default).

import { API_MESSAGES, type ApiMessages } from '../../shared/i18n/api';
import { isLanguage, type Language } from '../../shared/i18n/core';
import { DEFAULT_LANGUAGE } from '../../shared/i18n/instance';
import { statusPushEvent } from '../../shared/pushEvents';
import type { Job, PushSubscriptionInput, PushTestResult, SessionUser } from '../../shared/schemas';
import { generateVapidKeys, sendPush, type PushTarget, type VapidKeys } from '../lib/webpush';
import { nowIso, parseJson } from './common';
import { withPushOn } from './pushPreferences';

const VAPID_SETTING = 'vapid_keys';

function isVapidKeys(value: unknown): value is VapidKeys {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.publicKey === 'string' && typeof v.privateJwk === 'object' && v.privateJwk !== null;
}

/** VAPID keys of the app; created on first need and stored in D1 (no secret to set up). */
export async function getVapidKeys(db: D1Database): Promise<VapidKeys> {
  const read = async () => {
    const row = await db
      .prepare('SELECT value FROM app_settings WHERE key = ?')
      .bind(VAPID_SETTING)
      .first<{ value: string }>();
    const parsed = parseJson(row?.value);
    return isVapidKeys(parsed) ? parsed : null;
  };
  const existing = await read();
  if (existing) return existing;
  const keys = await generateVapidKeys();
  // With simultaneous requests the first entry wins; afterwards everyone reads the same one.
  await db
    .prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING')
    .bind(VAPID_SETTING, JSON.stringify(keys))
    .run();
  return (await read()) ?? keys;
}

export async function saveSubscription(
  db: D1Database,
  userId: number,
  sub: PushSubscriptionInput,
): Promise<void> {
  // A device always belongs to the person who signed in last.
  await db
    .prepare(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth`,
    )
    .bind(userId, sub.endpoint, sub.keys.p256dh, sub.keys.auth, nowIso())
    .run();
}

export async function deleteSubscription(db: D1Database, userId: number, endpoint: string): Promise<void> {
  await db
    .prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?')
    .bind(userId, endpoint)
    .run();
}

export async function countSubscriptions(db: D1Database, userId: number): Promise<number> {
  const row = await db
    .prepare('SELECT count(*) AS n FROM push_subscriptions WHERE user_id = ?')
    .bind(userId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

// ---------------------------------------------------------------------------------------------------------
// Versand
// ---------------------------------------------------------------------------------------------------------

export interface PushMessage {
  title: string;
  body: string;
  /** Path in the app that a tap on the notification opens. */
  url: string;
  /** The same tag replaces an older notification on the device. */
  tag: string;
}

export interface PushContext {
  db: D1Database;
  /** Origin of the app, e.g. https://druck.example.workers.dev (VAPID contact). */
  origin: string;
}

/** VAPID `sub`: push services such as Apple require an https or mailto address. */
function vapidSubject(origin: string): string {
  return origin.startsWith('https://') ? origin : 'mailto:druckwarteschlange@localhost';
}

/** Message in one language; `notifyUsers` builds it once per language of the recipients. */
export type PushText = (m: ApiMessages, lang: Language) => PushMessage;

/** How long the push service keeps a message for a device that is offline, unless a caller says less. */
const PUSH_TTL_SECONDS = 86_400;

/**
 * Sends a message to all devices of the people. Expired subscriptions (404/410) are deleted. `ttl`: seconds the push
 * service may hold it for an offline device (a notice of the printer is worth nothing after its `expires_at`).
 */
export async function notifyUsers(
  ctx: PushContext,
  userIds: number[],
  text: PushText,
  options: { ttl?: number } = {},
): Promise<PushTestResult> {
  const result: PushTestResult = { sent: 0, failed: 0, removed: 0 };
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return result;
  const { results: targets } = await ctx.db
    .prepare(
      `SELECT s.id, s.endpoint, s.p256dh, s.auth, u.language FROM push_subscriptions s
       JOIN users u ON u.id = s.user_id
       WHERE u.active = 1 AND s.user_id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .all<PushTarget & { id: number; language: string | null }>();
  if (targets.length === 0) return result;

  const keys = await getVapidKeys(ctx.db);
  const payloads = new Map<Language, string>();
  const payloadFor = (language: string | null): string => {
    const lang = isLanguage(language) ? language : DEFAULT_LANGUAGE;
    let payload = payloads.get(lang);
    if (!payload) {
      payload = JSON.stringify({ ...text(API_MESSAGES[lang], lang), lang });
      payloads.set(lang, payload);
    }
    return payload;
  };
  // The tag (replacing older notifications) does not depend on the language.
  const topic = text(API_MESSAGES[DEFAULT_LANGUAGE], DEFAULT_LANGUAGE)
    .tag.replace(/[^A-Za-z0-9_-]/g, '')
    .slice(0, 32);
  const subject = vapidSubject(ctx.origin);
  const now = nowIso();
  await Promise.all(
    targets.map(async (target) => {
      const payload = payloadFor(target.language);
      try {
        const status = await sendPush(target, payload, keys, subject, {
          topic,
          ttl: Math.max(0, Math.min(PUSH_TTL_SECONDS, Math.floor(options.ttl ?? PUSH_TTL_SECONDS))),
        });
        if (status >= 200 && status < 300) {
          result.sent++;
          await ctx.db
            .prepare('UPDATE push_subscriptions SET last_success_at = ? WHERE id = ?')
            .bind(now, target.id)
            .run();
        } else if (status === 404 || status === 410) {
          result.removed++;
          await ctx.db.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(target.id).run();
        } else {
          result.failed++;
          console.warn(`Push an ${new URL(target.endpoint).host} abgelehnt: HTTP ${status}`);
        }
      } catch (err) {
        result.failed++;
        console.warn('Push fehlgeschlagen', err);
      }
    }),
  );
  return result;
}

async function adminIds(db: D1Database, except: number): Promise<number[]> {
  const { results } = await db
    .prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1 AND id <> ?")
    .bind(except)
    .all<{ id: number }>();
  return results.map((r) => r.id);
}

/** A text cut to `max` characters with an ellipsis; a title in a push's title line to 60. */
export const shorten = (text: string, max = 140) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const jobPath = (job: Pick<Job, 'id'>, forAdmin: boolean) =>
  forAdmin ? `/admin/job/${job.id}` : `/job/${job.id}`;

/** New job → all admins except the submitting person. */
export async function notifyNewJob(ctx: PushContext, job: Job): Promise<void> {
  const admins = await adminIds(ctx.db, job.user_id);
  await notifyUsers(ctx, admins, (m) => ({
    title: m.push.newJob(m.printer[job.printer], job.via_api),
    body: `${job.user_name}: ${shorten(job.title)}`,
    url: jobPath(job, true),
    tag: `job-${job.id}`,
  }));
}

/**
 * Status change → the owner, if someone else changed it and the owner's switch for it is on (`statusPushEvent`:
 * started, finished, the rest). `actor` `null`: nobody did, the printer bridge reported it (services/bridge/events.ts);
 * the owner then hears of it also when it is their own token (services/machinePush.ts decides for an admin).
 */
export async function notifyStatus(
  ctx: PushContext,
  job: Pick<Job, 'id' | 'user_id' | 'status' | 'title'>,
  actor: Pick<SessionUser, 'id'> | null,
  comment: string | null,
): Promise<void> {
  if (job.user_id === actor?.id) return;
  const recipients = await withPushOn(ctx.db, statusPushEvent(job.status), [job.user_id]);
  if (recipients.length === 0) return;
  await notifyUsers(ctx, recipients, (m) => {
    const text = m.push.statusText[job.status];
    return {
      title: `${m.status[job.status]}: ${shorten(job.title, 60)}`,
      body: comment ? `${text} ${shorten(comment)}` : text,
      url: jobPath(job, false),
      tag: `job-${job.id}`,
    };
  });
}

/** New message → owner and admins, except the writing person. */
export async function notifyComment(
  ctx: PushContext,
  job: Job,
  actor: SessionUser,
  body: string,
): Promise<void> {
  const admins = await adminIds(ctx.db, actor.id);
  const message =
    (forAdmin: boolean): PushText =>
    (m) => ({
      title: m.push.comment(actor.name, shorten(job.title, 50)),
      body: shorten(body),
      url: jobPath(job, forAdmin),
      tag: `job-${job.id}`,
    });
  const ownerIsRecipient = job.user_id !== actor.id && !admins.includes(job.user_id);
  await Promise.all([
    ownerIsRecipient ? notifyUsers(ctx, [job.user_id], message(false)) : Promise.resolve(),
    notifyUsers(ctx, admins, message(true)),
  ]);
}
