// The switches per push event and person (AP-40): read and set one's own, and narrow a list of recipients to those
// who want a kind of push. A row of `push_preferences` is a switch the person set; without one the default of
// src/shared/pushEvents.ts applies. No Hono import.

import { pushEnabled, pushEventsFor, pushPreferences, type PushEvent } from '../../shared/pushEvents';
import type { Role } from '../../shared/jobs';
import type { PushPreference, PushPreferencesPatch } from '../../shared/schemas';
import { validationError } from '../lib/errors';
import { nowIso } from './common';

type Person = { id: number; role: Role };

async function storedSwitches(db: D1Database, userId: number): Promise<Map<string, boolean>> {
  const { results } = await db
    .prepare('SELECT event, enabled FROM push_preferences WHERE user_id = ?')
    .bind(userId)
    .all<{ event: string; enabled: number }>();
  return new Map(results.map((row) => [row.event, row.enabled === 1]));
}

/** The switches of a person, the defaults filled in. */
export async function getPushPreferences(db: D1Database, person: Person): Promise<PushPreference[]> {
  return pushPreferences(person.role, await storedSwitches(db, person.id));
}

/** Sets the person's own switches; one they do not have (an admin's, for a friend) refuses the whole change. */
export async function setPushPreferences(
  db: D1Database,
  person: Person,
  patch: PushPreferencesPatch,
): Promise<PushPreference[]> {
  const allowed = pushEventsFor(person.role);
  const entries = Object.entries(patch).filter(
    (entry): entry is [PushEvent, boolean] => typeof entry[1] === 'boolean',
  );
  const foreign = entries.map(([event]) => event).filter((event) => !allowed.includes(event));
  if (foreign.length > 0) {
    const list = foreign.join(', ');
    throw validationError(
      (m) => m.errors.pushEventAdminOnly(list),
      foreign.map((event) => ({ path: event, message: (m) => m.errors.pushEventAdminOnly(event) })),
    );
  }
  const now = nowIso();
  await db.batch(
    entries.map(([event, enabled]) =>
      db
        .prepare(
          `INSERT INTO push_preferences (user_id, event, enabled, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (user_id, event) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
        )
        .bind(person.id, event, enabled ? 1 : 0, now),
    ),
  );
  return getPushPreferences(db, person);
}

/**
 * Of `userIds`, the active people who want this kind of push (their switch, else the default; an admin-only kind
 * never reaches anybody else). The order of `userIds` is kept.
 */
export async function withPushOn(db: D1Database, event: PushEvent, userIds: number[]): Promise<number[]> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return [];
  const { results } = await db
    .prepare(
      `SELECT u.id, u.role, p.enabled FROM users u
       LEFT JOIN push_preferences p ON p.user_id = u.id AND p.event = ?
       WHERE u.active = 1 AND u.id IN (SELECT value FROM json_each(?))`,
    )
    .bind(event, JSON.stringify(ids))
    .all<{ id: number; role: Role; enabled: number | null }>();
  const on = new Set(
    results
      .filter((row) => pushEnabled(event, row.role, row.enabled === null ? null : row.enabled === 1))
      .map((row) => row.id),
  );
  return ids.filter((id) => on.has(id));
}

/** The active admins who want this kind of push. */
export async function adminsWithPushOn(db: D1Database, event: PushEvent): Promise<number[]> {
  const { results } = await db
    .prepare("SELECT id FROM users WHERE role = 'admin' AND active = 1 ORDER BY id")
    .all<{ id: number }>();
  return withPushOn(
    db,
    event,
    results.map((row) => row.id),
  );
}
