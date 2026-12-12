// Persönliche API-Tokens für Skripte und KI-Agenten. Ein Token handelt mit den Rechten seiner Person.
// Gespeichert wird nur der SHA-256; das Token selbst sieht man genau einmal beim Anlegen. Kein Hono-Import.

import type { ApiToken, ApiTokenCreated, SessionUser } from '../../shared/schemas';
import { hashSessionToken, newSessionToken } from '../lib/session';
import { notFound, validationError } from '../lib/errors';
import { nowIso } from './common';

export const API_TOKEN_PREFIX = 'pq_';
const MAX_TOKENS_PER_USER = 10;
const PREFIX_LENGTH = API_TOKEN_PREFIX.length + 5;

/** Plausibilitätsprüfung vor dem DB-Zugriff: pq_ + 43 Zeichen base64url. */
export function looksLikeApiToken(token: string): boolean {
  return /^pq_[A-Za-z0-9_-]{43}$/.test(token);
}

export async function listApiTokens(db: D1Database, userId: number): Promise<ApiToken[]> {
  const { results } = await db
    .prepare(
      `SELECT id, name, prefix, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY id DESC`,
    )
    .bind(userId)
    .all<ApiToken>();
  return results;
}

export async function createApiToken(
  db: D1Database,
  actor: SessionUser,
  name: string,
): Promise<ApiTokenCreated> {
  const count = await db
    .prepare('SELECT count(*) AS n FROM api_tokens WHERE user_id = ?')
    .bind(actor.id)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_TOKENS_PER_USER) {
    throw validationError(`Höchstens ${MAX_TOKENS_PER_USER} Tokens. Lösch erst ein altes.`);
  }
  const token = API_TOKEN_PREFIX + newSessionToken();
  const prefix = token.slice(0, PREFIX_LENGTH);
  const row = await db
    .prepare(
      `INSERT INTO api_tokens (user_id, name, token_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?)
       RETURNING id, name, prefix, created_at, last_used_at`,
    )
    .bind(actor.id, name, await hashSessionToken(token), prefix, nowIso())
    .first<ApiToken>();
  if (!row) throw new Error('INSERT lieferte kein Token');
  return { ...row, token };
}

export async function deleteApiToken(db: D1Database, actor: SessionUser, id: number): Promise<void> {
  const result = await db
    .prepare('DELETE FROM api_tokens WHERE id = ? AND user_id = ?')
    .bind(id, actor.id)
    .run();
  if (!result.meta.changes) throw notFound(`Token #${id} wurde nicht gefunden.`);
}

/** Person zu einem Bearer-Token (nur aktive Zugänge) oder `null`. Merkt sich die letzte Nutzung (höchstens stündlich). */
export async function findApiTokenUser(db: D1Database, token: string): Promise<SessionUser | null> {
  if (!looksLikeApiToken(token)) return null;
  const row = await db
    .prepare(
      `SELECT t.id AS token_id, t.last_used_at, u.id, u.name, u.role
       FROM api_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND u.active = 1`,
    )
    .bind(await hashSessionToken(token))
    .first<{
      token_id: number;
      last_used_at: string | null;
      id: number;
      name: string;
      role: SessionUser['role'];
    }>();
  if (!row) return null;
  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 60 * 60 * 1000) {
    await db
      .prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?')
      .bind(nowIso(), row.token_id)
      .run();
  }
  return { id: row.id, name: row.name, role: row.role };
}
