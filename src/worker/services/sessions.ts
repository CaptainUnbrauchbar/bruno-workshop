// Sessions in D1: create, check, extend, delete. No Hono import.

import { parsePermissions } from '../../shared/permissions';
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

/** Creates a session, cleans up expired ones and returns the token for the cookie. */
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

/** Valid session of an active user or `null`. */
export async function findSession(
  db: D1Database,
  token: string,
  now = new Date(),
): Promise<SessionInfo | null> {
  if (!looksLikeSessionToken(token)) return null;
  const tokenHash = await hashSessionToken(token);
  const row = await db
    .prepare(
      `SELECT u.id, u.name, u.role, s.renewed_at,
         (SELECT group_concat(p.permission) FROM user_permissions p WHERE p.user_id = u.id) AS permissions
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
    )
    .bind(tokenHash, nowIso(now))
    .first<{
      id: number;
      name: string;
      role: SessionUser['role'];
      renewed_at: string;
      permissions: string | null;
    }>();
  if (!row) return null;
  return {
    user: { id: row.id, name: row.name, role: row.role, permissions: parsePermissions(row.permissions) },
    tokenHash,
    renewedAt: row.renewed_at,
  };
}

/** Sliding extension to the full lifetime. */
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

/** Sign out all devices of a person, optionally except the current session. */
export function deleteUserSessionsStatement(db: D1Database, userId: number, exceptTokenHash?: string) {
  return exceptTokenHash
    ? db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').bind(userId, exceptTokenHash)
    : db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId);
}
