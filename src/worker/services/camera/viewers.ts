// Who watches the camera, for the bridge (`camera.viewers`, camera contract 1 section 2.3): the touch panel at the
// printer shows the people, and its display behaves by them. The BridgeHub object keeps only ids and starts, and those
// only while somebody watches and a minute longer; the names are read from D1 at the moment they are sent.

import { CAMERA_TIMING, type ChannelViewer } from '../../../shared/realtimeCamera';

/** Since when each person watches, by user id; `goneAt` once their last lease has ended. */
export type Viewing = Record<string, { since: number; goneAt: number | null }>;

/**
 * The starts after the people with a lease became `watching`. Somebody back within `return_ms` goes on with the start
 * they had – a reload, a reconnect –; after that they are forgotten. `forgetAt`: when the next one is to be forgotten.
 */
export function followViewing(
  before: Viewing,
  watching: readonly number[],
  now: number,
): { viewing: Viewing; forgetAt: number | null } {
  const viewing: Viewing = {};
  for (const [id, { since, goneAt }] of Object.entries(before)) {
    const left = goneAt ?? now;
    if (now - left < CAMERA_TIMING.return_ms) viewing[id] = { since, goneAt: left };
  }
  for (const id of watching) viewing[id] = { since: viewing[id]?.since ?? now, goneAt: null };
  const ends = Object.values(viewing).flatMap(({ goneAt }) =>
    goneAt === null ? [] : [goneAt + CAMERA_TIMING.return_ms],
  );
  return { viewing, forgetAt: ends.length > 0 ? Math.min(...ends) : null };
}

/** The people who watch now, the longest first, as `[id, since]`. */
export function watchingNow(viewing: Viewing): [id: string, since: number][] {
  return Object.entries(viewing)
    .filter(([, { goneAt }]) => goneAt === null)
    .map(([id, { since }]): [string, number] => [id, since])
    .sort((a, b) => a[1] - b[1] || Number(a[0]) - Number(b[0]));
}

export type Person = { name: string | null; admin: boolean };

/** Name and role of these users; somebody deleted meanwhile has no name and is no admin. */
export async function readPeople(db: D1Database, ids: readonly string[]): Promise<Map<string, Person>> {
  const people = new Map<string, Person>(ids.map((id) => [id, { name: null, admin: false }]));
  if (ids.length === 0) return people;
  const { results } = await db
    .prepare(`SELECT id, name, role FROM users WHERE id IN (${ids.map(() => '?').join(', ')})`)
    .bind(...ids.map(Number))
    .all<{ id: number; name: string; role: string }>();
  for (const row of results) people.set(String(row.id), { name: row.name, admin: row.role === 'admin' });
  return people;
}

export function channelViewers(
  watching: readonly [id: string, since: number][],
  people: ReadonlyMap<string, Person>,
): ChannelViewer[] {
  return watching.map(([id, since]) => ({
    id: `user:${id}`,
    name: people.get(id)?.name ?? null,
    admin: people.get(id)?.admin ?? false,
    since: new Date(since).toISOString().replace(/\.\d{3}Z$/, 'Z'),
  }));
}
