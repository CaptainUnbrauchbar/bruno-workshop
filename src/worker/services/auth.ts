// Login-Sperre: Fehlversuche je IP in einem festen 15-Minuten-Fenster. Kein Hono-Import.

import { nowIso } from './common';

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_SECONDS = 15 * 60;

function windowCutoff(now: Date): string {
  return nowIso(new Date(now.getTime() - LOGIN_WINDOW_SECONDS * 1000));
}

/** Sekunden bis zur Entsperrung, `null` wenn die IP nicht gesperrt ist. */
export async function loginLockout(db: D1Database, ip: string, now = new Date()): Promise<number | null> {
  const row = await db
    .prepare('SELECT failures, window_start FROM login_attempts WHERE ip = ? AND window_start >= ?')
    .bind(ip, windowCutoff(now))
    .first<{ failures: number; window_start: string }>();
  if (!row || row.failures < LOGIN_MAX_FAILURES) return null;
  const unlockAt = Date.parse(row.window_start) + LOGIN_WINDOW_SECONDS * 1000;
  return Math.max(1, Math.ceil((unlockAt - now.getTime()) / 1000));
}

/** Zählt einen Fehlversuch (neues Fenster, wenn das alte abgelaufen ist) und liefert die Anzahl im Fenster. */
export async function recordLoginFailure(db: D1Database, ip: string, now = new Date()): Promise<number> {
  const row = await db
    .prepare(
      `INSERT INTO login_attempts (ip, failures, window_start) VALUES (?1, 1, ?2)
       ON CONFLICT (ip) DO UPDATE SET
         failures = CASE WHEN window_start < ?3 THEN 1 ELSE failures + 1 END,
         window_start = CASE WHEN window_start < ?3 THEN ?2 ELSE window_start END
       RETURNING failures`,
    )
    .bind(ip, nowIso(now), windowCutoff(now))
    .first<{ failures: number }>();
  return row?.failures ?? 1;
}

/** Erfolgreicher Login: Zähler der IP löschen, abgelaufene Einträge aufräumen. */
export async function clearLoginFailures(db: D1Database, ip: string, now = new Date()): Promise<void> {
  await db
    .prepare('DELETE FROM login_attempts WHERE ip = ? OR window_start < ?')
    .bind(ip, windowCutoff(now))
    .run();
}
