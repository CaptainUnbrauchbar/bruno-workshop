// The tests of the bridge's intake call the Worker as the bridge does: with a bridge token and no cookie or Origin.
// Seed (db/seed.sql): request #1 is printing (Max), #2 to #4 wait (Lea, Max, Admin), #5 and #6 are paper requests,
// #7 is picked up, #8 rejected; the spools are items #7 (PETG Black, 930 g) and #8 (PLA Orange, 165 g).
import { env } from 'cloudflare:workers';
import { expect } from 'vitest';
import type { BridgeBookingResult, BridgeEventResult, JobDetail } from '../../../src/shared/bridgeChannel';
import type { ApiTokenKind } from '../../../src/shared/bridgeRules';
import type { ApiTokenCreated, JobEvent } from '../../../src/shared/schemas';
import { call, json, loginAs, type USERS } from '../helpers';

export { call, json, loginAs } from '../helpers';

export async function createToken(
  user: keyof typeof USERS,
  kind: ApiTokenKind = 'personal',
  name = 'Bridge',
): Promise<string> {
  const res = await call('/api/tokens', {
    method: 'POST',
    cookie: await loginAs(user),
    body: { name, kind },
  });
  expect(res.status, `token of ${user}`).toBe(201);
  return (await json<ApiTokenCreated>(res)).token;
}

export const bridgeToken = () => createToken('admin', 'bridge');

/** A call as the bridge makes it. */
export function asBridge(
  token: string,
  path: string,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  return call(path, { ...init, token, origin: null });
}

export const uuid = () => crypto.randomUUID();

export interface EventInput {
  id?: string;
  type: string;
  occurred_at?: string;
  expires_at?: string | null;
  job?: unknown;
  data?: unknown;
}

/** An event of job `jobId` for request `requestId`, as the bridge writes it. */
export function jobEvent(
  type: string,
  requestId: number,
  data?: Record<string, unknown>,
  jobId = 41,
): Required<Pick<EventInput, 'id' | 'type' | 'occurred_at'>> & EventInput {
  return {
    id: uuid(),
    type,
    occurred_at: '2026-12-18T14:03:00Z',
    job: { id: jobId, request_id: requestId, filename: 'bracket.gcode.3mf', plate: 1 },
    ...(data ? { data } : {}),
  };
}

export async function sendEvents(token: string, events: EventInput[]): Promise<BridgeEventResult[]> {
  const res = await asBridge(token, '/api/bridge/events', { method: 'POST', body: { events } });
  expect(res.status, 'POST /api/bridge/events').toBe(200);
  return (await json<{ results: BridgeEventResult[] }>(res)).results;
}

export interface BookingInput {
  id?: string;
  job_id?: number;
  request_id: number | null;
  spool_id: number | null;
  grams: number;
  occurred_at?: string;
  cause?: string;
  share?: number | null;
  filament?: unknown;
  slot?: unknown;
}

export function booking(input: BookingInput) {
  return {
    id: uuid(),
    job_id: 41,
    occurred_at: '2026-12-18T14:03:00Z',
    cause: 'completed',
    ...input,
  };
}

export async function sendBookings(
  token: string,
  bookings: ReturnType<typeof booking>[],
): Promise<BridgeBookingResult[]> {
  const res = await asBridge(token, '/api/bridge/bookings', { method: 'POST', body: { bookings } });
  expect(res.status, 'POST /api/bridge/bookings').toBe(200);
  return (await json<{ results: BridgeBookingResult[] }>(res)).results;
}

/** The request as an admin reads it, with what the bridge reported. */
export async function request(id: number): Promise<JobDetail> {
  const res = await call(`/api/jobs/${id}`, { cookie: await loginAs('admin') });
  expect(res.status, `GET /api/jobs/${id}`).toBe(200);
  return json<JobDetail>(res);
}

export async function history(id: number): Promise<JobEvent[]> {
  const res = await call(`/api/jobs/${id}/events`, { cookie: await loginAs('admin') });
  return (await json<{ events: JobEvent[] }>(res)).events;
}

export const count = async (table: 'bridge_events' | 'bridge_bookings' | 'bridge_jobs' | 'job_events') =>
  (await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? 0;

export interface SpoolState {
  quantity: number;
  bruttogewicht_g: number | null;
}

export async function spool(id: number): Promise<SpoolState | null> {
  const row = await env.DB.prepare(
    `SELECT quantity, json_extract(attributes, '$.bruttogewicht_g') AS bruttogewicht_g FROM items WHERE id = ?`,
  )
    .bind(id)
    .first<SpoolState>();
  return row ?? null;
}
