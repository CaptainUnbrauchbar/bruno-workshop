import { applyD1Migrations, createExecutionContext, reset, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, vi } from 'vitest';
import type { Bindings } from '../../src/worker/env';
import worker from '../../src/worker/index';

export const ORIGIN = 'https://druck.test';

const baseEnv: Bindings = env;

/**
 * Empties the database and the buckets, applies the migrations and loads the seed (db/seed.sql). setup.ts does
 * this before every test; a test calls it itself to continue in a fresh database.
 */
export async function resetDatabase(): Promise<void> {
  await reset();
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const statements = env.TEST_SEED.flatMap((m) => m.queries).map((sql) => env.DB.prepare(sql));
  await env.DB.batch(statements);
}

/** Seed accounts (db/seed.sql). */
export const USERS = {
  admin: { id: 1, name: 'Admin', pin: '1234' },
  max: { id: 2, name: 'Max', pin: '1111' },
  lea: { id: 3, name: 'Lea', pin: '2222' },
  tom: { id: 4, name: 'Tom', pin: '3333' },
} as const;

export interface CallInit {
  method?: string;
  /** JSON body. */
  body?: unknown;
  /** Raw body (a file) with a Content-Type; Content-Length is set. */
  raw?: { data: Uint8Array; type: string };
  cookie?: string;
  headers?: Record<string, string>;
  /** Default: the origin of the app (as a browser sends it with writing requests). `null` = no Origin header. */
  origin?: string | null;
  /** Bearer token instead of the cookie. */
  token?: string;
  /** Override bindings for this request (e.g. PUBLIC_BASE_URL). */
  env?: Partial<Bindings>;
}

/**
 * Request to the Worker under test. Also waits for background work (`waitUntil`, e.g. push), so that it does
 * not run into the next test.
 */
export async function call(path: string, init: CallInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  let body: BodyInit | undefined;
  if (init.raw) {
    headers.set('Content-Type', init.raw.type);
    headers.set('Content-Length', String(init.raw.data.byteLength));
    body = init.raw.data;
  } else if (init.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.body);
  }
  if (init.cookie) headers.set('Cookie', init.cookie);
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  const origin = init.origin === undefined ? ORIGIN : init.origin;
  if (origin !== null) headers.set('Origin', origin);
  const ctx = createExecutionContext();
  const res = await worker.fetch(
    new Request(`${ORIGIN}${path}`, { method: init.method ?? 'GET', headers, body }),
    init.env ? { ...baseEnv, ...init.env } : baseEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

export async function json<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

export function sessionCookie(res: Response): string {
  const header = res.headers.get('Set-Cookie') ?? '';
  const match = /pq_session=([^;]+)/.exec(header);
  if (!match?.[1]) throw new Error(`No session cookie: ${header}`);
  return `pq_session=${match[1]}`;
}

export function loginRequest(name: string, pin: string, ip = '203.0.113.7'): Promise<Response> {
  return call('/api/auth/login', {
    method: 'POST',
    body: { name, pin },
    headers: { 'CF-Connecting-IP': ip },
  });
}

/** Signs in a seed user and returns the cookie. */
export async function loginAs(user: keyof typeof USERS): Promise<string> {
  const res = await loginRequest(USERS[user].name, USERS[user].pin);
  expect(res.status, `Login ${user}`).toBe(200);
  return sessionCookie(res);
}

/** Minimal valid files for uploads. */
export const SAMPLE = {
  stl: new TextEncoder().encode('solid test\nendsolid test\n'),
  webp: new Uint8Array([
    0x52, 0x49, 0x46, 0x46, 0x1a, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20, 1, 2,
  ]),
  jpg: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]),
  pdf: new TextEncoder().encode('%PDF-1.7\n%âãÏÓ\n1 0 obj\n<<>>\nendobj\n'),
};

export function upload(
  jobId: number,
  cookie: string,
  kind: 'model' | 'image' | 'document',
  name: string,
  data: Uint8Array,
  type = 'application/octet-stream',
) {
  return call(`/api/jobs/${jobId}/files?kind=${kind}&name=${encodeURIComponent(name)}`, {
    method: 'PUT',
    cookie,
    raw: { data, type },
  });
}

// ---------------------------------------------------------------------------------------------------------
// Intercept outgoing requests (push services)
// ---------------------------------------------------------------------------------------------------------

export interface OutboundCall {
  url: string;
  method: string;
  headers: Headers;
  body: Uint8Array;
}

/** Replaces `fetch` for outgoing requests; `vi.unstubAllGlobals()` restores it (setup.ts). */
export function stubOutbound(handler: (call: OutboundCall) => Response | Promise<Response>): OutboundCall[] {
  const calls: OutboundCall[] = [];
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init);
    const outbound: OutboundCall = {
      url: request.url,
      method: request.method,
      headers: request.headers,
      body: new Uint8Array(await request.arrayBuffer()),
    };
    calls.push(outbound);
    return handler(outbound);
  });
  return calls;
}
