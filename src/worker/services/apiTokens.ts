// Personal API tokens for scripts and AI agents. A token acts with the rights of its person. Only admins and people
// with the permission `api_tokens` have tokens: taking the permission away deletes them (services/users.ts), and a
// token of a person without it is refused all the same.
// Only the SHA-256 is stored; the token itself is seen exactly once, when it is created. No Hono import.

import { canUseApiTokens, parsePermissions } from '../../shared/permissions';
import type { ApiToken, ApiTokenCreated, SessionUser } from '../../shared/schemas';
import { hashSessionToken, newSessionToken } from '../lib/session';
import { forbidden, notFound, validationError } from '../lib/errors';
import { nowIso } from './common';

export const API_TOKEN_PREFIX = 'pq_';
const MAX_TOKENS_PER_USER = 10;
const PREFIX_LENGTH = API_TOKEN_PREFIX.length + 5;

/** Plausibility check before the DB access: pq_ + 43 characters base64url. */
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
  if (!canUseApiTokens(actor)) throw forbidden((m) => m.errors.tokensNotAllowed);
  const count = await db
    .prepare('SELECT count(*) AS n FROM api_tokens WHERE user_id = ?')
    .bind(actor.id)
    .first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_TOKENS_PER_USER) {
    throw validationError((m) => m.errors.tooManyTokens(MAX_TOKENS_PER_USER));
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
  if (!result.meta.changes) throw notFound((m) => m.errors.tokenNotFound(id));
}

/** Person for a bearer token (active accounts only) or `null`. Remembers the last use (at most hourly). */
export async function findApiTokenUser(db: D1Database, token: string): Promise<SessionUser | null> {
  if (!looksLikeApiToken(token)) return null;
  const row = await db
    .prepare(
      `SELECT t.id AS token_id, t.last_used_at, u.id, u.name, u.role,
         (SELECT group_concat(p.permission) FROM user_permissions p WHERE p.user_id = u.id) AS permissions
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
      permissions: string | null;
    }>();
  if (!row) return null;
  const user: SessionUser = {
    id: row.id,
    name: row.name,
    role: row.role,
    permissions: parsePermissions(row.permissions),
  };
  if (!canUseApiTokens(user)) return null;
  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 60 * 60 * 1000) {
    await db
      .prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?')
      .bind(nowIso(), row.token_id)
      .run();
  }
  return user;
}
