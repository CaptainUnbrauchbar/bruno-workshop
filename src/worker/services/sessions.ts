// Sessions in D1: anlegen, prüfen, verlängern, löschen. Kein Hono-Import.

import type { SessionUser } from '../../shared/schemas';
import {
  SESSION_MAX_AGE_SECONDS,
  hashSessionToken,
  looksLikeSessionToken,
  newSessionToken,
} from '../lib/session';
import { isoPlusSeconds, nowIso } from './common';

export interface SessionInfo {
  user: SessionUser;
  tokenHash: string;
  renewedAt: string;
}

/** Legt eine Session an, räumt abgelaufene auf und liefert das Token fürs Cookie. */
export async function createSession(db: D1Database, userId: number, now = new Date()): Promise<string> {
  const token = newSessionToken();
  const tokenHash = await hashSessionToken(token);
  const nowText = nowIso(now);
  await db.batch([
    db.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(nowText),
    db
      .prepare(
        'INSERT INTO sessions (token_hash, user_id, created_at, renewed_at, expires_at) VALUES (?, ?, ?, ?, ?)',
      )
      .bind(tokenHash, userId, nowText, nowText, isoPlusSeconds(now, SESSION_MAX_AGE_SECONDS)),
  ]);
  return token;
}

/** Gültige Session eines aktiven Nutzers oder `null`. */
export async function findSession(
  db: D1Database,
  token: string,
  now = new Date(),
): Promise<SessionInfo | null> {
  if (!looksLikeSessionToken(token)) return null;
  const tokenHash = await hashSessionToken(token);
  const row = await db
    .prepare(
      `SELECT u.id, u.name, u.role, s.renewed_at
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
    )
    .bind(tokenHash, nowIso(now))
    .first<{ id: number; name: string; role: SessionUser['role']; renewed_at: string }>();
  if (!row) return null;
  return { user: { id: row.id, name: row.name, role: row.role }, tokenHash, renewedAt: row.renewed_at };
}

/** Gleitende Verlängerung auf volle Laufzeit. */
export async function renewSession(db: D1Database, tokenHash: string, now = new Date()): Promise<void> {
  await db
    .prepare('UPDATE sessions SET renewed_at = ?, expires_at = ? WHERE token_hash = ?')
    .bind(nowIso(now), isoPlusSeconds(now, SESSION_MAX_AGE_SECONDS), tokenHash)
    .run();
}

export async function deleteSession(db: D1Database, token: string): Promise<void> {
  if (!looksLikeSessionToken(token)) return;
  await db
    .prepare('DELETE FROM sessions WHERE token_hash = ?')
    .bind(await hashSessionToken(token))
    .run();
}

/** Alle Geräte einer Person abmelden, optional außer der aktuellen Session. */
export function deleteUserSessionsStatement(db: D1Database, userId: number, exceptTokenHash?: string) {
  return exceptTokenHash
    ? db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').bind(userId, exceptTokenHash)
    : db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId);
}
