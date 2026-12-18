// API tokens. A personal token (for scripts and AI agents) acts with the rights of its person. Only admins and
// people with the permission `api_tokens` have tokens: taking the permission away deletes them (services/users.ts),
// and a token of a person without it is refused all the same. A bridge token is the printer bridge's own: only an
// admin makes one, it stops working when that person is no longer an admin, and it reaches only what the bridge
// needs (`bridgeTokenAllows` in lib/bridgeScope.ts).
// Only the SHA-256 is stored; the token itself is seen exactly once, when it is created. No Hono import.

import type { ApiTokenKind } from '../../shared/bridgeRules';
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
      `SELECT id, name, kind, prefix, created_at, last_used_at FROM api_tokens WHERE user_id = ? ORDER BY id DESC`,
    )
    .bind(userId)
    .all<ApiToken>();
  return results;
}

export async function createApiToken(
  db: D1Database,
  actor: SessionUser,
  name: string,
  kind: ApiTokenKind = 'personal',
): Promise<ApiTokenCreated> {
  if (!canUseApiTokens(actor)) throw forbidden((m) => m.errors.tokensNotAllowed);
  if (kind === 'bridge' && actor.role !== 'admin') throw forbidden((m) => m.errors.bridgeTokenAdminOnly);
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
      `INSERT INTO api_tokens (user_id, name, kind, token_hash, prefix, created_at) VALUES (?, ?, ?, ?, ?, ?)
       RETURNING id, name, kind, prefix, created_at, last_used_at`,
    )
    .bind(actor.id, name, kind, await hashSessionToken(token), prefix, nowIso())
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

export interface ApiTokenAuth {
  user: SessionUser;
  kind: ApiTokenKind;
}

/**
 * Person and kind for a bearer token (active accounts only) or `null`. A bridge token needs an admin behind it.
 * Remembers the last use (at most hourly).
 */
export async function findApiToken(db: D1Database, token: string): Promise<ApiTokenAuth | null> {
  if (!looksLikeApiToken(token)) return null;
  const row = await db
    .prepare(
      `SELECT t.id AS token_id, t.kind, t.last_used_at, u.id, u.name, u.role,
         (SELECT group_concat(p.permission) FROM user_permissions p WHERE p.user_id = u.id) AS permissions
       FROM api_tokens t JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = ? AND u.active = 1`,
    )
    .bind(await hashSessionToken(token))
    .first<{
      token_id: number;
      kind: ApiTokenKind;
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
  if (row.kind === 'bridge' && user.role !== 'admin') return null;
  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > 60 * 60 * 1000) {
    await db
      .prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?')
      .bind(nowIso(), row.token_id)
      .run();
  }
  return { user, kind: row.kind };
}

/**
 * Person of a personal token or `null`: who a script or agent is (`GET /api/auth/me`). A bridge token is nobody
 * there; it is no sign-in of a person.
 */
export async function findApiTokenUser(db: D1Database, token: string): Promise<SessionUser | null> {
  const found = await findApiToken(db, token);
  return found?.kind === 'personal' ? found.user : null;
}
