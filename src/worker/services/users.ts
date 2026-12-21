// User management: logic and SQL. No Hono import.

import type { Msg } from '../../shared/i18n/api';
import type { Language } from '../../shared/i18n/core';
import { ADMIN_PIN_MIN } from '../../shared/jobs';
import {
  DEFAULT_PERMISSIONS,
  canUseApiTokens,
  parsePermissions,
  type Permission,
} from '../../shared/permissions';
import type { Role, SessionUser, User, UserCreate, UserPatch } from '../../shared/schemas';
import { conflict, forbidden, notFound, validationError } from '../lib/errors';
import { hashPin } from '../lib/pin';
import { nowIso } from './common';
import { clearNameLockStatements } from './loginAttempts';
import { createSession, deleteUserSessionsStatement } from './sessions';

/** Granted permissions of `u` as `group_concat` (parsePermissions turns them into a list). */
const PERMISSIONS_COLUMN = `(SELECT group_concat(p.permission) FROM user_permissions p WHERE p.user_id = u.id)
  AS permissions`;

const USER_COLUMNS = `u.id, u.name, u.role, u.active, u.created_at, u.updated_at, u.last_login_at, ${PERMISSIONS_COLUMN},
  (SELECT count(*) FROM jobs j WHERE j.user_id = u.id) AS job_count,
  (SELECT count(*) FROM jobs j WHERE j.user_id = u.id AND j.status IN ('queued', 'printing', 'done')) AS open_job_count`;

type UserRow = Omit<User, 'active' | 'permissions'> & { active: number; permissions: string | null };

function mapUser(row: UserRow): User {
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    permissions: parsePermissions(row.permissions),
    active: row.active === 1,
    created_at: row.created_at,
    updated_at: row.updated_at,
    last_login_at: row.last_login_at,
    job_count: row.job_count,
    open_job_count: row.open_job_count,
  };
}

export async function listUsers(db: D1Database): Promise<User[]> {
  const { results } = await db
    .prepare(`SELECT ${USER_COLUMNS} FROM users u ORDER BY u.active DESC, u.name COLLATE NOCASE`)
    .all<UserRow>();
  return results.map(mapUser);
}

export async function getUser(db: D1Database, id: number): Promise<User> {
  const row = await db
    .prepare(`SELECT ${USER_COLUMNS} FROM users u WHERE u.id = ?`)
    .bind(id)
    .first<UserRow>();
  if (!row) throw notFound((m) => m.errors.userNotFound(id));
  return mapUser(row);
}

export async function countUsers(db: D1Database): Promise<number> {
  const row = await db.prepare('SELECT count(*) AS n FROM users').first<{ n: number }>();
  return row?.n ?? 0;
}

export interface LoginCandidate extends SessionUser {
  active: boolean;
  pin_hash: string;
}

/** For the login: user by name (case-insensitive) including the PIN hash. */
export async function findLoginCandidate(db: D1Database, name: string): Promise<LoginCandidate | null> {
  const row = await db
    .prepare(
      `SELECT u.id, u.name, u.role, u.active, u.pin_hash, ${PERMISSIONS_COLUMN}
       FROM users u WHERE u.name = ? COLLATE NOCASE`,
    )
    .bind(name.trim())
    .first<{
      id: number;
      name: string;
      role: Role;
      active: number;
      pin_hash: string;
      permissions: string | null;
    }>();
  return row ? { ...row, active: row.active === 1, permissions: parsePermissions(row.permissions) } : null;
}

/** The person as the session carries it: id, name, role, permissions. */
export function sessionUser(user: SessionUser): SessionUser {
  return { id: user.id, name: user.name, role: user.role, permissions: user.permissions };
}

/** Replaces the stored permissions of a person (as statements for a batch). */
function setPermissionsStatements(db: D1Database, id: number, permissions: readonly Permission[]) {
  return [
    db.prepare('DELETE FROM user_permissions WHERE user_id = ?').bind(id),
    ...permissions.map((permission) =>
      db.prepare('INSERT INTO user_permissions (user_id, permission) VALUES (?, ?)').bind(id, permission),
    ),
  ];
}

export async function getPinHash(db: D1Database, id: number): Promise<string> {
  const row = await db
    .prepare('SELECT pin_hash FROM users WHERE id = ?')
    .bind(id)
    .first<{ pin_hash: string }>();
  if (!row) throw notFound((m) => m.errors.userNotFound(id));
  return row.pin_hash;
}

/** Language chosen in the account; `null` = instance default. */
export async function getUserLanguage(db: D1Database, id: number): Promise<Language | null> {
  const row = await db
    .prepare('SELECT language FROM users WHERE id = ?')
    .bind(id)
    .first<{ language: Language | null }>();
  return row?.language ?? null;
}

export async function setUserLanguage(db: D1Database, id: number, language: Language | null): Promise<void> {
  await db.prepare('UPDATE users SET language = ? WHERE id = ?').bind(language, id).run();
}

export async function touchLastLogin(db: D1Database, id: number): Promise<void> {
  await db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(nowIso(), id).run();
}

async function assertNameFree(db: D1Database, name: string, exceptId?: number): Promise<void> {
  const row = await db
    .prepare('SELECT id FROM users WHERE name = ? COLLATE NOCASE')
    .bind(name)
    .first<{ id: number }>();
  if (row && row.id !== exceptId) {
    throw conflict((m) => m.errors.nameTaken(name));
  }
}

/**
 * Admins reach the inventory and every request, so their PIN (or password) needs ADMIN_PIN_MIN characters; friends
 * keep the short one. Checked wherever an admin's PIN is set, never at sign-in: an admin who still has a shorter
 * one gets in and can change it.
 */
function assertAdminPin(pin: string, path: string): void {
  if (pin.length >= ADMIN_PIN_MIN) return;
  const message: Msg = (m) => m.validation.admin_pin_too_short;
  throw validationError(message, [{ path, message }]);
}

export async function createUser(db: D1Database, input: UserCreate): Promise<User> {
  if (input.role === 'admin') assertAdminPin(input.pin, 'pin');
  await assertNameFree(db, input.name);
  const now = nowIso();
  const row = await db
    .prepare(
      `INSERT INTO users (name, pin_hash, role, active, created_at, updated_at)
       VALUES (?, ?, ?, 1, ?, ?) RETURNING id`,
    )
    .bind(input.name, await hashPin(input.pin), input.role, now, now)
    .first<{ id: number }>();
  if (!row) throw new Error('INSERT lieferte keine ID');
  // Admins have all of them anyway; everybody else gets the defaults unless the request names the permissions.
  const permissions = input.role === 'admin' ? [] : (input.permissions ?? DEFAULT_PERMISSIONS);
  if (permissions.length > 0) await db.batch(setPermissionsStatements(db, row.id, permissions));
  return getUser(db, row.id);
}

async function otherActiveAdmins(db: D1Database, id: number): Promise<number> {
  const row = await db
    .prepare("SELECT count(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id <> ?")
    .bind(id)
    .first<{ n: number }>();
  return row?.n ?? 0;
}

/**
 * Changes name, PIN, role or active status. Protection: nobody locks themselves out, one admin always remains.
 * `actorTokenHash`: the admin's current session; it is kept when they change their own PIN.
 */
export async function updateUser(
  db: D1Database,
  actor: SessionUser,
  id: number,
  patch: UserPatch,
  actorTokenHash?: string,
): Promise<User> {
  const existing = await getUser(db, id);
  if (Object.keys(patch).length === 0) return existing;

  const losesAdmin =
    existing.role === 'admin' &&
    existing.active &&
    ((patch.role !== undefined && patch.role !== 'admin') || patch.active === false);
  if (losesAdmin) {
    if (actor.id === id) throw forbidden((m) => m.errors.cannotRemoveOwnAdmin);
    if ((await otherActiveAdmins(db, id)) === 0) {
      throw validationError((m) => m.errors.needOneAdmin);
    }
  }
  if (patch.active === false && actor.id === id) {
    throw forbidden((m) => m.errors.cannotDeactivateSelf);
  }
  if (patch.name !== undefined && patch.name.toLowerCase() !== existing.name.toLowerCase()) {
    await assertNameFree(db, patch.name, id);
  }
  if ((patch.role ?? existing.role) === 'admin') {
    if (patch.pin !== undefined) assertAdminPin(patch.pin, 'pin');
    else if (existing.role !== 'admin') {
      // The length of the current PIN is unknown (only its hash is stored): a new admin gets a new one.
      const message: Msg = (m) => m.errors.adminPinRequired;
      throw validationError(message, [{ path: 'pin', message }]);
    }
  }

  const pinHash = patch.pin !== undefined ? await hashPin(patch.pin) : null;
  const update = db
    .prepare(
      `UPDATE users SET name = ?, pin_hash = coalesce(?, pin_hash), role = ?, active = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      patch.name ?? existing.name,
      pinHash,
      patch.role ?? existing.role,
      (patch.active ?? existing.active) ? 1 : 0,
      nowIso(),
      id,
    );
  // New PIN, deactivation or role change: sign out all devices (with one's own PIN the current session is kept).
  const logout =
    patch.pin !== undefined ||
    patch.active === false ||
    (patch.role !== undefined && patch.role !== existing.role);
  const keep = actor.id === id ? actorTokenHash : undefined;
  // Without the permission (any more), the person's API tokens go: a token must not outlive the right to make one.
  const after = { role: patch.role ?? existing.role, permissions: patch.permissions ?? existing.permissions };
  await db.batch([
    update,
    ...(patch.permissions !== undefined ? setPermissionsStatements(db, id, patch.permissions) : []),
    ...(canUseApiTokens(after) ? [] : [db.prepare('DELETE FROM api_tokens WHERE user_id = ?').bind(id)]),
    // A bridge token is an admin's to make and to hold: it goes with the role.
    ...(after.role === 'admin'
      ? []
      : [db.prepare("DELETE FROM api_tokens WHERE user_id = ? AND kind = 'bridge'").bind(id)]),
    ...(logout ? [deleteUserSessionsStatement(db, id, keep)] : []),
    // A new PIN from an admin lifts a login lockout of the name (e.g. after an attack or forgetting).
    ...(patch.pin !== undefined
      ? clearNameLockStatements(db, existing.name, patch.name ?? existing.name)
      : []),
  ]);
  return getUser(db, id);
}

/**
 * Change one's own PIN (the current PIN has been checked beforehand). Ends all sessions of the person and returns the token
 * of a new session for this device.
 */
export async function changeOwnPin(db: D1Database, user: SessionUser, newPin: string): Promise<string> {
  if (user.role === 'admin') assertAdminPin(newPin, 'new_pin');
  const { id } = user;
  await db.batch([
    db
      .prepare('UPDATE users SET pin_hash = ?, updated_at = ? WHERE id = ?')
      .bind(await hashPin(newPin), nowIso(), id),
    deleteUserSessionsStatement(db, id),
  ]);
  return createSession(db, id);
}

/**
 * Deletes a person with all jobs and sessions. Returns the R2 keys of the files so that the caller can
 * remove them.
 */
export async function deleteUser(db: D1Database, actor: SessionUser, id: number): Promise<string[]> {
  const existing = await getUser(db, id);
  if (actor.id === id) throw forbidden((m) => m.errors.cannotDeleteSelf);
  if (existing.role === 'admin' && existing.active && (await otherActiveAdmins(db, id)) === 0) {
    throw validationError((m) => m.errors.needOneAdmin);
  }
  const { results } = await db
    .prepare('SELECT f.r2_key FROM job_files f JOIN jobs j ON j.id = f.job_id WHERE j.user_id = ?')
    .bind(id)
    .all<{ r2_key: string }>();
  await db.batch([
    db.prepare('DELETE FROM job_files WHERE job_id IN (SELECT id FROM jobs WHERE user_id = ?)').bind(id),
    db.prepare('DELETE FROM jobs WHERE user_id = ?').bind(id),
    deleteUserSessionsStatement(db, id),
    db.prepare('DELETE FROM user_permissions WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ]);
  return results.map((r) => r.r2_key);
}
