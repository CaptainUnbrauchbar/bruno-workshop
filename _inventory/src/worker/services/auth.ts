// Login-Sperre und Passwort. Kein Hono-Import.
//
// Sperre: Fehlversuche in einem festen 15-Minuten-Fenster, je Adresse (IPv6: je /64-Netz) und zusätzlich über
// alle Adressen zusammen (Zeile `*`). Ein Versuch wird gezählt, bevor das Passwort geprüft wird, und bei Erfolg
// zurückgegeben: So kommen auch parallele Anfragen nicht über die Grenze.
//
// Passwort: Ohne Zeile in `app_password` gilt das Secret APP_PASSWORD. Ein in der App gesetztes Passwort liegt
// dort als HMAC mit einem aus SESSION_SECRET abgeleiteten Schlüssel. Ohne das Secret lässt sich der Hash nicht
// durchprobieren; ein langsamer Hash würde das CPU-Limit des Gratis-Tarifs sprengen. Die Zeile gilt nur,
// solange der Fingerabdruck von APP_PASSWORD passt: Ein neues APP_PASSWORD setzt das Passwort zurück.

import { keyedHash, randomToken, secretsMatch } from '../lib/session';
import { nowIso } from './common';

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_GLOBAL_MAX_FAILURES = 20;
export const LOGIN_WINDOW_SECONDS = 15 * 60;

/** Schlüssel der Zeile, die alle Adressen zusammen zählt. */
const GLOBAL_KEY = '*';

// ---------------------------------------------------------------------------------------------------------
// Login-Sperre
// ---------------------------------------------------------------------------------------------------------

/**
 * Schlüssel für die Sperre: IPv4 je Adresse, IPv6 je /64-Netz. Ein Anschluss bekommt ein ganzes /64, je
 * voller Adresse gezählt hätte ein Angreifer dort praktisch unbegrenzt viele Versuche.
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

function windowCutoff(now: Date): string {
  return nowIso(new Date(now.getTime() - LOGIN_WINDOW_SECONDS * 1000));
}

function secondsLeft(windowStart: string, now: Date): number {
  const unlockAt = Date.parse(windowStart) + LOGIN_WINDOW_SECONDS * 1000;
  return Math.max(1, Math.ceil((unlockAt - now.getTime()) / 1000));
}

interface AttemptRow {
  failures: number;
  window_start: string;
}

/** Sekunden bis zur Entsperrung, `null` wenn der Schlüssel nicht gesperrt ist. */
async function lockedFor(db: D1Database, key: string, max: number, now: Date): Promise<number | null> {
  const row = await db
    .prepare('SELECT failures, window_start FROM login_attempts WHERE ip = ? AND window_start >= ?')
    .bind(key, windowCutoff(now))
    .first<AttemptRow>();
  return row && row.failures >= max ? secondsLeft(row.window_start, now) : null;
}

/**
 * Zählt einen Versuch, sofern die Grenze im laufenden Fenster noch nicht erreicht ist (eine Anweisung, also
 * atomar). `null` = gesperrt, nichts gezählt. Ein abgelaufenes Fenster beginnt neu.
 */
async function countAttempt(db: D1Database, key: string, max: number, now: Date): Promise<AttemptRow | null> {
  return db
    .prepare(
      `INSERT INTO login_attempts (ip, failures, window_start) VALUES (?1, 1, ?2)
       ON CONFLICT (ip) DO UPDATE SET
         failures = CASE WHEN window_start < ?3 THEN 1 ELSE failures + 1 END,
         window_start = CASE WHEN window_start < ?3 THEN ?2 ELSE window_start END
       WHERE window_start < ?3 OR failures < ?4
       RETURNING failures, window_start`,
    )
    .bind(key, nowIso(now), windowCutoff(now), max)
    .first<AttemptRow>();
}

export type LoginAttempt =
  /** Das Passwort darf geprüft werden. `remaining`: Versuche danach; `retryAfter`: Sekunden bis das Fenster endet. */
  { allowed: true; remaining: number; retryAfter: number } | { allowed: false; retryAfter: number };

/**
 * Reserviert einen Versuch für `key` (aus `loginRateKey`) und für alle zusammen. War das Passwort richtig,
 * gibt `releaseLoginAttempt` ihn zurück; sonst bleibt er als Fehlversuch stehen.
 */
export async function reserveLoginAttempt(
  db: D1Database,
  key: string,
  now = new Date(),
): Promise<LoginAttempt> {
  // Erst lesen: Solange alle gesperrt sind, schreibt eine Anfrage nichts in die DB.
  const globalLock = await lockedFor(db, GLOBAL_KEY, LOGIN_GLOBAL_MAX_FAILURES, now);
  if (globalLock !== null) return { allowed: false, retryAfter: globalLock };

  const own = await countAttempt(db, key, LOGIN_MAX_FAILURES, now);
  if (!own) {
    const retryAfter = (await lockedFor(db, key, LOGIN_MAX_FAILURES, now)) ?? LOGIN_WINDOW_SECONDS;
    return { allowed: false, retryAfter };
  }
  const all = await countAttempt(db, GLOBAL_KEY, LOGIN_GLOBAL_MAX_FAILURES, now);
  if (!all) {
    // Zwischen Lesen und Zählen hat jemand anderes die globale Grenze erreicht: eigenen Versuch zurückgeben.
    await db
      .prepare('UPDATE login_attempts SET failures = failures - 1 WHERE ip = ? AND failures > 0')
      .bind(key)
      .run();
    const retryAfter =
      (await lockedFor(db, GLOBAL_KEY, LOGIN_GLOBAL_MAX_FAILURES, now)) ?? LOGIN_WINDOW_SECONDS;
    return { allowed: false, retryAfter };
  }
  return {
    allowed: true,
    remaining: LOGIN_MAX_FAILURES - own.failures,
    retryAfter: secondsLeft(own.window_start, now),
  };
}

/**
 * Richtiges Passwort: Zähler der Adresse löschen, den reservierten Versuch aus dem globalen Zähler nehmen
 * und abgelaufene Einträge aufräumen.
 */
export async function releaseLoginAttempt(db: D1Database, key: string, now = new Date()): Promise<void> {
  await db.batch([
    db
      .prepare('UPDATE login_attempts SET failures = failures - 1 WHERE ip = ? AND failures > 0')
      .bind(GLOBAL_KEY),
    db.prepare('DELETE FROM login_attempts WHERE ip = ? OR window_start < ?').bind(key, windowCutoff(now)),
  ]);
}

// ---------------------------------------------------------------------------------------------------------
// Passwort
// ---------------------------------------------------------------------------------------------------------

export interface AuthSecrets {
  /** Secret APP_PASSWORD: Startwert und Rücksetzweg. */
  appPassword: string;
  sessionSecret: string;
}

const HASH_PURPOSE = 'password-hash-v1';
const FINGERPRINT_PURPOSE = 'app-password-fingerprint-v1';

interface StoredPassword {
  password_hash: string;
  salt: string;
  version: string;
  env_fingerprint: string;
}

const hashPassword = (secrets: AuthSecrets, salt: string, password: string) =>
  keyedHash(secrets.sessionSecret, HASH_PURPOSE, `${salt}:${password}`);

/** Das in der App gesetzte Passwort, sofern es noch zum aktuellen APP_PASSWORD gehört. */
async function loadPassword(
  db: D1Database,
  secrets: AuthSecrets,
): Promise<{ fingerprint: string; stored: StoredPassword | null }> {
  const [fingerprint, row] = await Promise.all([
    keyedHash(secrets.sessionSecret, FINGERPRINT_PURPOSE, secrets.appPassword),
    db
      .prepare('SELECT password_hash, salt, version, env_fingerprint FROM app_password WHERE id = 1')
      .first<StoredPassword>(),
  ]);
  return { fingerprint, stored: row && row.env_fingerprint === fingerprint ? row : null };
}

/**
 * Version des gültigen Passworts. Steht in jeder Session; ändert sie sich (neues Passwort in der App, neues
 * APP_PASSWORD), sind alle älteren Sessions ungültig.
 */
export async function passwordVersion(db: D1Database, secrets: AuthSecrets): Promise<string> {
  const { fingerprint, stored } = await loadPassword(db, secrets);
  return stored ? stored.version : fingerprint;
}

/** Prüft das Passwort zeitkonstant. Liefert die Version des gültigen Passworts oder `null`. */
export async function verifyPassword(
  db: D1Database,
  secrets: AuthSecrets,
  given: string,
): Promise<string | null> {
  const { fingerprint, stored } = await loadPassword(db, secrets);
  if (!stored) return (await secretsMatch(given, secrets.appPassword)) ? fingerprint : null;
  const hash = await hashPassword(secrets, stored.salt, given);
  return (await secretsMatch(hash, stored.password_hash)) ? stored.version : null;
}

/** Setzt ein neues Passwort und liefert dessen Version. Das alte hat der Aufrufer vorher geprüft. */
export async function storePassword(
  db: D1Database,
  secrets: AuthSecrets,
  password: string,
  now = new Date(),
): Promise<string> {
  const salt = randomToken();
  const version = crypto.randomUUID();
  const [hash, fingerprint] = await Promise.all([
    hashPassword(secrets, salt, password),
    keyedHash(secrets.sessionSecret, FINGERPRINT_PURPOSE, secrets.appPassword),
  ]);
  await db
    .prepare(
      `INSERT INTO app_password (id, password_hash, salt, version, env_fingerprint, updated_at)
       VALUES (1, ?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (id) DO UPDATE SET
         password_hash = excluded.password_hash, salt = excluded.salt, version = excluded.version,
         env_fingerprint = excluded.env_fingerprint, updated_at = excluded.updated_at`,
    )
    .bind(hash, salt, version, fingerprint, nowIso(now))
    .run();
  return version;
}
