// Login-Sperre (wie in der Inventar-App gehärtet, angepasst an Name + PIN). Kein Hono-Import.
//
// Gezählt wird in festen Fenstern je Schlüssel:
// - `name:<name>`  5 Fehlversuche in 15 Minuten – schützt eine PIN auch gegen Versuche von vielen Adressen,
// - `day:<name>`  20 in 24 Stunden – eine PIN ist kurz, ohne Tagesgrenze ließe sie sich in Tagen durchprobieren,
// - `ip:<adresse>` 10 in 15 Minuten – bremst das Durchprobieren vieler Namen (IPv6 je /64-Netz),
// - `*`           30 in 15 Minuten über alle zusammen – bremst verteilte Angriffe auf viele Namen.
// Ein Versuch wird reserviert, bevor die PIN geprüft wird (eine Anweisung je Schlüssel, also atomar), und bei
// Erfolg zurückgegeben: So kommen auch parallele Anfragen nicht über die Grenze. Unbekannte Namen zählen genauso,
// damit die Antwort nicht verrät, welche Namen es gibt. Gilt für Login und PIN-Wechsel.

import { nowIso } from './common';

export const LOGIN_WINDOW_SECONDS = 15 * 60;
export const DAY_WINDOW_SECONDS = 24 * 60 * 60;
export const MAX_FAILURES_PER_NAME = 5;
export const MAX_FAILURES_PER_NAME_DAY = 20;
export const MAX_FAILURES_PER_IP = 10;
export const MAX_FAILURES_GLOBAL = 30;

export interface AttemptKey {
  key: string;
  max: number;
  windowSeconds: number;
}

const GLOBAL_KEY: AttemptKey = { key: '*', max: MAX_FAILURES_GLOBAL, windowSeconds: LOGIN_WINDOW_SECONDS };

/**
 * Adresse für die Sperre: IPv4 je Adresse, IPv6 je /64-Netz. Ein Anschluss bekommt ein ganzes /64; je voller
 * Adresse gezählt hätte ein Angreifer dort praktisch unbegrenzt viele Versuche.
 */
export function loginRateKey(ip: string): string {
  const address = ip.trim().toLowerCase();
  if (!address.includes(':')) return address;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address);
  if (mapped?.[1]) return mapped[1];

  const [head = '', tail, extra] = address.split('::');
  if (extra !== undefined) return address;
  const headGroups = head === '' ? [] : head.split(':');
  let groups = headGroups;
  if (tail !== undefined) {
    const tailGroups = tail === '' ? [] : tail.split(':');
    // Eine IPv4-Endung (64:ff9b::192.0.2.1) belegt zwei Gruppen.
    const tailLength = tailGroups.length + (tailGroups.at(-1)?.includes('.') ? 1 : 0);
    const zeros = 8 - headGroups.length - tailLength;
    if (zeros < 1) return address;
    groups = [...headGroups, ...Array<string>(zeros).fill('0'), ...tailGroups];
  } else if (groups.length !== 8) return address;

  const prefix = groups.slice(0, 4);
  if (!prefix.every((group) => /^[0-9a-f]{1,4}$/.test(group))) return address;
  return `${prefix.map((group) => group.replace(/^0+(?=.)/, '')).join(':')}::/64`;
}

const normalizeName = (name: string) => name.trim().toLowerCase();

export function attemptKeys(ip: string, name: string): AttemptKey[] {
  const n = normalizeName(name);
  return [
    { key: `name:${n}`, max: MAX_FAILURES_PER_NAME, windowSeconds: LOGIN_WINDOW_SECONDS },
    { key: `day:${n}`, max: MAX_FAILURES_PER_NAME_DAY, windowSeconds: DAY_WINDOW_SECONDS },
    { key: `ip:${loginRateKey(ip)}`, max: MAX_FAILURES_PER_IP, windowSeconds: LOGIN_WINDOW_SECONDS },
  ];
}

const cutoff = (now: Date, windowSeconds: number) => nowIso(new Date(now.getTime() - windowSeconds * 1000));

function secondsLeft(windowStart: string, windowSeconds: number, now: Date): number {
  const unlockAt = Date.parse(windowStart) + windowSeconds * 1000;
  return Math.max(1, Math.ceil((unlockAt - now.getTime()) / 1000));
}

interface AttemptRow {
  failures: number;
  window_start: string;
}

/** Sekunden bis zur Entsperrung, `null` wenn der Schlüssel nicht gesperrt ist. */
async function lockedFor(db: D1Database, k: AttemptKey, now: Date): Promise<number | null> {
  const row = await db
    .prepare('SELECT failures, window_start FROM login_attempts WHERE key = ? AND window_start >= ?')
    .bind(k.key, cutoff(now, k.windowSeconds))
    .first<AttemptRow>();
  return row && row.failures >= k.max ? secondsLeft(row.window_start, k.windowSeconds, now) : null;
}

/**
 * Zählt einen Versuch, sofern die Grenze im laufenden Fenster noch nicht erreicht ist (eine Anweisung, also
 * atomar). `null` = gesperrt, nichts gezählt. Ein abgelaufenes Fenster beginnt neu.
 */
function countAttempt(db: D1Database, k: AttemptKey, now: Date): Promise<AttemptRow | null> {
  return db
    .prepare(
      `INSERT INTO login_attempts (key, failures, window_start) VALUES (?1, 1, ?2)
       ON CONFLICT (key) DO UPDATE SET
         failures = CASE WHEN window_start < ?3 THEN 1 ELSE failures + 1 END,
         window_start = CASE WHEN window_start < ?3 THEN ?2 ELSE window_start END
       WHERE window_start < ?3 OR failures < ?4
       RETURNING failures, window_start`,
    )
    .bind(k.key, nowIso(now), cutoff(now, k.windowSeconds), k.max)
    .first<AttemptRow>();
}

function giveBack(db: D1Database, keys: AttemptKey[]): Promise<unknown> {
  if (keys.length === 0) return Promise.resolve();
  const statement = db.prepare(
    'UPDATE login_attempts SET failures = failures - 1 WHERE key = ? AND failures > 0',
  );
  return db.batch(keys.map((k) => statement.bind(k.key)));
}

export type LoginAttempt =
  /** Die PIN darf geprüft werden. `remaining`: Versuche danach; `retryAfter`: Sekunden bis zur Entsperrung danach. */
  { allowed: true; remaining: number; retryAfter: number } | { allowed: false; retryAfter: number };

/**
 * Reserviert einen Versuch für alle Schlüssel und den globalen Zähler. Stimmt die PIN, gibt
 * `releaseLoginAttempt` ihn zurück; sonst bleibt er als Fehlversuch stehen.
 */
export async function reserveLoginAttempt(
  db: D1Database,
  keys: AttemptKey[],
  now = new Date(),
): Promise<LoginAttempt> {
  // Erst lesen: Solange alle gesperrt sind, schreibt eine Anfrage nichts in die DB.
  const globalLock = await lockedFor(db, GLOBAL_KEY, now);
  if (globalLock !== null) return { allowed: false, retryAfter: globalLock };

  const counted: AttemptKey[] = [];
  let tightest: { remaining: number; retryAfter: number } | null = null;
  for (const k of [...keys, GLOBAL_KEY]) {
    const row = await countAttempt(db, k, now);
    if (!row) {
      // Dieser Schlüssel ist gesperrt: die schon gezählten Versuche zurückgeben.
      await giveBack(db, counted);
      return { allowed: false, retryAfter: (await lockedFor(db, k, now)) ?? k.windowSeconds };
    }
    counted.push(k);
    const remaining = k.max - row.failures;
    if (!tightest || remaining < tightest.remaining) {
      tightest = { remaining, retryAfter: secondsLeft(row.window_start, k.windowSeconds, now) };
    }
  }
  return { allowed: true, remaining: tightest?.remaining ?? 0, retryAfter: tightest?.retryAfter ?? 0 };
}

/**
 * Richtige PIN: Zähler des Namens löschen, den reservierten Versuch von Adresse und globalem Zähler
 * zurücknehmen (ein eigener Zugang hebt die Sperre einer Adresse nicht auf) und Abgelaufenes aufräumen.
 */
export async function releaseLoginAttempt(
  db: D1Database,
  keys: AttemptKey[],
  now = new Date(),
): Promise<void> {
  const shared = [...keys.filter((k) => k.key.startsWith('ip:')), GLOBAL_KEY];
  const statement = db.prepare(
    'UPDATE login_attempts SET failures = failures - 1 WHERE key = ? AND failures > 0',
  );
  await db.batch([
    ...shared.map((k) => statement.bind(k.key)),
    ...keys
      .filter((k) => !k.key.startsWith('ip:'))
      .map((k) => db.prepare('DELETE FROM login_attempts WHERE key = ?').bind(k.key)),
    db.prepare('DELETE FROM login_attempts WHERE window_start < ?').bind(cutoff(now, DAY_WINDOW_SECONDS)),
  ]);
}

/** Admin hat eine neue PIN vergeben: Sperren des Namens aufheben. */
export function clearNameLockStatements(db: D1Database, ...names: string[]): D1PreparedStatement[] {
  const statement = db.prepare('DELETE FROM login_attempts WHERE key = ? OR key = ?');
  return [...new Set(names.map(normalizeName))].map((n) => statement.bind(`name:${n}`, `day:${n}`));
}

/** „15 Minuten“, „1 Minute“, ab 90 Minuten in Stunden. */
export function waitText(seconds: number): string {
  const m = Math.ceil(seconds / 60);
  if (m >= 90) {
    const h = Math.round(m / 60);
    return h === 1 ? '1 Stunde' : `${h} Stunden`;
  }
  return m === 1 ? '1 Minute' : `${m} Minuten`;
}
