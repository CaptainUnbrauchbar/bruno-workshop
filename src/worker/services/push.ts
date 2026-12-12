// Web Push: Abos der Geräte, VAPID-Schlüssel und Benachrichtigungen zu Aufträgen. Kein Hono-Import.

import { STATUS_LABELS, PRINTER_LABELS, type JobStatus } from '../../shared/jobs';
import type { Job, PushSubscriptionInput, PushTestResult, SessionUser } from '../../shared/schemas';
import { generateVapidKeys, sendPush, type PushTarget, type VapidKeys } from '../lib/webpush';
import { nowIso, parseJson } from './common';

const VAPID_SETTING = 'vapid_keys';

function isVapidKeys(value: unknown): value is VapidKeys {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.publicKey === 'string' && typeof v.privateJwk === 'object' && v.privateJwk !== null;
}

/** VAPID-Schlüssel der App; beim ersten Bedarf erzeugt und in D1 gespeichert (kein Secret einzurichten). */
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
  // Bei gleichzeitigen Anfragen gewinnt der erste Eintrag; danach lesen alle denselben.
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
  // Ein Gerät gehört immer der zuletzt angemeldeten Person.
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
  /** Pfad in der App, den ein Tipp auf die Benachrichtigung öffnet. */
  url: string;
  /** Gleicher Tag ersetzt eine ältere Benachrichtigung auf dem Gerät. */
  tag: string;
}

export interface PushContext {
  db: D1Database;
  /** Origin der App, z. B. https://druck.example.workers.dev (VAPID-Kontakt). */
  origin: string;
}

/** VAPID `sub`: Push-Dienste wie Apple verlangen eine https- oder mailto-Adresse. */
function vapidSubject(origin: string): string {
  return origin.startsWith('https://') ? origin : 'mailto:druckwarteschlange@localhost';
}

/** Schickt eine Nachricht an alle Geräte der Personen. Abgelaufene Abos (404/410) werden gelöscht. */
export async function notifyUsers(
  ctx: PushContext,
  userIds: number[],
  message: PushMessage,
): Promise<PushTestResult> {
  const result: PushTestResult = { sent: 0, failed: 0, removed: 0 };
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return result;
  const { results: targets } = await ctx.db
    .prepare(
      `SELECT s.id, s.endpoint, s.p256dh, s.auth FROM push_subscriptions s JOIN users u ON u.id = s.user_id
       WHERE u.active = 1 AND s.user_id IN (SELECT value FROM json_each(?))`,
    )
    .bind(JSON.stringify(ids))
    .all<PushTarget & { id: number }>();
  if (targets.length === 0) return result;

  const keys = await getVapidKeys(ctx.db);
  const payload = JSON.stringify(message);
  const subject = vapidSubject(ctx.origin);
  const now = nowIso();
  await Promise.all(
    targets.map(async (target) => {
      try {
        const status = await sendPush(target, payload, keys, subject, {
          topic: message.tag.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 32),
          ttl: 86_400,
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

const shorten = (text: string, max = 140) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

const jobPath = (job: Job, forAdmin: boolean) => (forAdmin ? `/admin/job/${job.id}` : `/job/${job.id}`);

const STATUS_PUSH_TEXT: Record<JobStatus, string> = {
  queued: 'Wartet wieder in der Warteschlange.',
  printing: 'Wird jetzt gedruckt.',
  done: 'Ist fertig und kann abgeholt werden.',
  picked_up: 'Als abgeholt markiert.',
  rejected: 'Wurde abgelehnt.',
};

/** Neuer Auftrag → alle Admins außer der einreichenden Person. */
export async function notifyNewJob(ctx: PushContext, job: Job): Promise<void> {
  const admins = await adminIds(ctx.db, job.user_id);
  await notifyUsers(ctx, admins, {
    title: `Neuer Auftrag (${PRINTER_LABELS[job.printer]}${job.via_api ? ', per API' : ''})`,
    body: `${job.user_name}: ${shorten(job.title)}`,
    url: jobPath(job, true),
    tag: `job-${job.id}`,
  });
}

/** Statuswechsel → Besitzer, wenn jemand anderes ihn geändert hat. */
export async function notifyStatus(
  ctx: PushContext,
  job: Job,
  actor: SessionUser,
  comment: string | null,
): Promise<void> {
  if (job.user_id === actor.id) return;
  const text = STATUS_PUSH_TEXT[job.status];
  await notifyUsers(ctx, [job.user_id], {
    title: `${STATUS_LABELS[job.status]}: ${shorten(job.title, 60)}`,
    body: comment ? `${text} ${shorten(comment)}` : text,
    url: jobPath(job, false),
    tag: `job-${job.id}`,
  });
}

/** Neue Nachricht → Besitzer und Admins, außer der schreibenden Person. */
export async function notifyComment(
  ctx: PushContext,
  job: Job,
  actor: SessionUser,
  body: string,
): Promise<void> {
  const admins = await adminIds(ctx.db, actor.id);
  const message = (forAdmin: boolean): PushMessage => ({
    title: `${actor.name} zu „${shorten(job.title, 50)}“`,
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
