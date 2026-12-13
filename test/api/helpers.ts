import { applyD1Migrations, createExecutionContext, reset, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { expect, vi } from 'vitest';
import type { Bindings } from '../../src/worker/env';
import worker from '../../src/worker/index';

export const ORIGIN = 'https://druck.test';

// Der Service Binding INVENTORY aus wrangler.jsonc zeigt in Tests ins Leere: ohne ihn laufen Anfragen an die
// Inventar-App über das abgefangene `fetch` (stubOutbound). Einzelne Tests können einen eigenen mitgeben.
const { INVENTORY: _unbound, ...testEnv } = env;
const baseEnv: Bindings = testEnv;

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

/** Seed-Zugänge (db/seed.sql). */
export const USERS = {
  admin: { id: 1, name: 'Admin', pin: '1234' },
  max: { id: 2, name: 'Max', pin: '1111' },
  lea: { id: 3, name: 'Lea', pin: '2222' },
  tom: { id: 4, name: 'Tom', pin: '3333' },
} as const;

export interface CallInit {
  method?: string;
  /** JSON-Body. */
  body?: unknown;
  /** Roher Body (Datei) mit Content-Type; Content-Length wird gesetzt. */
  raw?: { data: Uint8Array; type: string };
  cookie?: string;
  headers?: Record<string, string>;
  /** Standard: Origin der App (wie ein Browser bei schreibenden Anfragen). `null` = kein Origin-Header. */
  origin?: string | null;
  /** Bearer-Token statt Cookie. */
  token?: string;
  /** Bindings für diesen Request überschreiben (z. B. INVENTORY_URL). */
  env?: Partial<Bindings>;
}

/**
 * Request an den Worker unter Test. Wartet auch auf Hintergrundarbeit (`waitUntil`, z. B. Push), damit sie
 * nicht in den nächsten Test hineinläuft.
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
  if (!match?.[1]) throw new Error(`Kein Session-Cookie: ${header}`);
  return `pq_session=${match[1]}`;
}

export function loginRequest(name: string, pin: string, ip = '203.0.113.7'): Promise<Response> {
  return call('/api/auth/login', {
    method: 'POST',
    body: { name, pin },
    headers: { 'CF-Connecting-IP': ip },
  });
}

/** Meldet einen Seed-Nutzer an und liefert das Cookie. */
export async function loginAs(user: keyof typeof USERS): Promise<string> {
  const res = await loginRequest(USERS[user].name, USERS[user].pin);
  expect(res.status, `Login ${user}`).toBe(200);
  return sessionCookie(res);
}

/** Minimale gültige Dateien für Uploads. */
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
// Ausgehende Anfragen (Inventar-App, Push-Dienste) abfangen
// ---------------------------------------------------------------------------------------------------------

export interface OutboundCall {
  url: string;
  method: string;
  headers: Headers;
  body: Uint8Array;
}

/** Ersetzt `fetch` für ausgehende Anfragen; `vi.unstubAllGlobals()` stellt es wieder her (setup.ts). */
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

export const INVENTORY_ENV = { INVENTORY_URL: 'https://inventar.test' };

export interface FakeItem {
  id: number;
  name: string;
  item_type: string;
  quantity: number;
  price: number | null;
  image_key?: string | null;
  attributes: Record<string, string | number>;
}

/** Inventar-App im Kleinen: Filamentliste, Fotos (immer `SAMPLE.webp`) und `adjust`. */
export function fakeInventory(items: FakeItem[]) {
  return (call: OutboundCall): Response => {
    const url = new URL(call.url);
    if (url.origin !== INVENTORY_ENV.INVENTORY_URL) return new Response('unerwartet', { status: 599 });
    if (call.method === 'GET' && url.pathname === '/api/items') {
      return Response.json({ items: items.filter((i) => i.item_type === url.searchParams.get('type')) });
    }
    const imageKey = url.pathname.startsWith('/api/images/') ? url.pathname.slice(12) : null;
    if (call.method === 'GET' && imageKey && items.some((i) => i.image_key === imageKey)) {
      return new Response(SAMPLE.webp, { headers: { 'Content-Type': 'image/webp' } });
    }
    const adjust = /^\/api\/items\/(\d+)\/adjust$/.exec(url.pathname);
    const item = adjust ? items.find((i) => i.id === Number(adjust[1])) : undefined;
    if (call.method === 'POST' && item) {
      const { delta } = JSON.parse(new TextDecoder().decode(call.body)) as { delta: number };
      item.quantity += delta;
      return Response.json(item);
    }
    return Response.json({ error: { code: 'not_found', message: 'nicht gefunden' } }, { status: 404 });
  };
}
