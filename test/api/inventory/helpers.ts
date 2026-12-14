// Inventory API tests call the worker as the seed admin, signed in through the printing queue's own login
// (../helpers.ts). All inventory routes live under /api/admin/inventory/.
import { beforeEach } from 'vitest';
import { call, loginAs, resetDatabase, type CallInit } from '../helpers';

export { json } from '../helpers';

let adminCookie: Promise<string> | null = null;

// setup.ts resets the database before every test, and with it the session.
beforeEach(() => {
  adminCookie = null;
});

/** Continue in a fresh database (migrations and seed); the admin signs in again with the next request. */
export async function startOver(): Promise<void> {
  await resetDatabase();
  adminCookie = null;
}

/** Request as the admin. `body` is sent as JSON, `raw` as it is (photos). */
export async function api(path: string, init: Omit<CallInit, 'cookie' | 'token'> = {}): Promise<Response> {
  adminCookie ??= loginAs('admin');
  return call(path, { ...init, cookie: await adminCookie });
}
