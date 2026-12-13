// API-Tokens für Skripte und KI-Agenten. Ein Token darf alles, was die App darf, außer Tokens verwalten und das
// Passwort ändern (`requireSession`). Gespeichert wird nur der SHA-256; das Token selbst sieht man genau einmal
// beim Anlegen. Kein Hono-Import.

import type { ApiToken, ApiTokenCreated } from '../../shared/schemas';
import { notFound, validationError } from '../lib/errors';
import { randomToken, sha256Base64Url } from '../lib/session';
import { MAX_API_TOKENS } from '../../shared/limits';
import { nowIso } from './common';

export const API_TOKEN_PREFIX = 'inv_';
export { MAX_API_TOKENS } from '../../shared/limits';
const PREFIX_LENGTH = API_TOKEN_PREFIX.length + 5;
const LAST_USED_INTERVAL_MS = 60 * 60 * 1000;

/** Plausibilitätsprüfung vor dem DB-Zugriff: inv_ + 43 Zeichen base64url. */
export function looksLikeApiToken(token: string): boolean {
  return /^inv_[A-Za-z0-9_-]{43}$/.test(token);
}

export async function listApiTokens(db: D1Database): Promise<ApiToken[]> {
  const { results } = await db
    .prepare('SELECT id, name, prefix, created_at, last_used_at FROM api_tokens ORDER BY id DESC')
    .all<ApiToken>();
  return results;
}

export async function createApiToken(db: D1Database, name: string): Promise<ApiTokenCreated> {
  const count = await db.prepare('SELECT count(*) AS n FROM api_tokens').first<{ n: number }>();
  if ((count?.n ?? 0) >= MAX_API_TOKENS) {
    throw validationError((m) => m.tooManyTokens);
  }
  const token = API_TOKEN_PREFIX + randomToken(32);
  const row = await db
    .prepare(
      `INSERT INTO api_tokens (name, token_hash, prefix, created_at) VALUES (?, ?, ?, ?)
       RETURNING id, name, prefix, created_at, last_used_at`,
    )
    .bind(name, await sha256Base64Url(token), token.slice(0, PREFIX_LENGTH), nowIso())
    .first<ApiToken>();
  if (!row) throw new Error('INSERT lieferte kein Token');
  return { ...row, token };
}

export async function deleteApiToken(db: D1Database, id: number): Promise<void> {
  const result = await db.prepare('DELETE FROM api_tokens WHERE id = ?').bind(id).run();
  if (!result.meta.changes) throw notFound((m) => m.tokenNotFound(id));
}

/** Gilt das Bearer-Token? Merkt sich die letzte Nutzung (höchstens stündlich). */
export async function verifyApiToken(db: D1Database, token: string): Promise<boolean> {
  if (!looksLikeApiToken(token)) return false;
  const row = await db
    .prepare('SELECT id, last_used_at FROM api_tokens WHERE token_hash = ?')
    .bind(await sha256Base64Url(token))
    .first<{ id: number; last_used_at: string | null }>();
  if (!row) return false;
  if (!row.last_used_at || Date.now() - Date.parse(row.last_used_at) > LAST_USED_INTERVAL_MS) {
    await db.prepare('UPDATE api_tokens SET last_used_at = ? WHERE id = ?').bind(nowIso(), row.id).run();
  }
  return true;
}
