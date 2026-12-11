// Zugriffsschutz. Die App wird hier direkt mit eigenem Env aufgerufen (Standard-Tests laufen mit AUTH_DISABLED).
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { AuthStatus, ErrorResponse } from '../../src/shared/schemas';
import app from '../../src/worker/index';
import { createSessionToken } from '../../src/worker/lib/session';
import { json } from './helpers';

const PASSWORD = 'werkstatt-1234';
const TOKEN = 'agent-token-abc';
const ORIGIN = 'https://inventar.test';

// Leerer String = nicht gesetzt (so liefert Wrangler fehlende Variablen).
type TestEnv = typeof env;
const protectedEnv: TestEnv = { ...env, AUTH_DISABLED: '', APP_PASSWORD: PASSWORD, API_TOKEN: TOKEN };

async function call(
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
  testEnv: TestEnv = protectedEnv,
): Promise<Response> {
  const headers = new Headers(init.headers);
  let body: string | undefined;
  if (init.body !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.body);
  }
  const ctx = createExecutionContext();
  const res = await app.fetch(
    new Request(`${ORIGIN}${path}`, { method: init.method ?? 'GET', headers, body }),
    testEnv,
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return res;
}

const login = (password: string, ip = '203.0.113.7') =>
  call('/api/auth/login', { method: 'POST', body: { password }, headers: { 'CF-Connecting-IP': ip } });

function sessionCookie(res: Response): string {
  const header = res.headers.get('Set-Cookie') ?? '';
  const match = /inv_session=([^;]+)/.exec(header);
  if (!match?.[1]) throw new Error(`Kein Session-Cookie: ${header}`);
  return `inv_session=${match[1]}`;
}

describe('Zugriffsschutz', () => {
  it('ohne Anmeldung 401, auch für Bilder und OpenAPI', async () => {
    for (const path of ['/api/items', '/api/locations', '/api/openapi.json', '/api/images/items/1/x.webp']) {
      const res = await call(path);
      expect(res.status, path).toBe(401);
      expect((await json<ErrorResponse>(res)).error.code).toBe('unauthorized');
    }
  });

  it('fail closed: ohne APP_PASSWORD 503 (auch mit Bearer-Token)', async () => {
    const noPassword = { ...protectedEnv, APP_PASSWORD: '' };
    const res = await call('/api/items', { headers: { Authorization: `Bearer ${TOKEN}` } }, noPassword);
    expect(res.status).toBe(503);
    const body = await json<ErrorResponse>(res);
    expect(body.error.code).toBe('not_configured');
    expect(body.error.message).toContain('APP_PASSWORD');
    expect((await login(PASSWORD)).status).toBe(204); // protectedEnv: Login funktioniert
    const loginWithout = await call(
      '/api/auth/login',
      { method: 'POST', body: { password: 'x' } },
      noPassword,
    );
    expect(loginWithout.status).toBe(503);
  });

  it('AUTH_DISABLED=true lässt alles durch', async () => {
    const res = await call('/api/items', {}, { ...protectedEnv, AUTH_DISABLED: 'true' });
    expect(res.status).toBe(200);
  });

  it('Bearer-Token funktioniert, falsches Token nicht', async () => {
    const ok = await call('/api/items', { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(ok.status).toBe(200);
    const wrong = await call('/api/items', { headers: { Authorization: 'Bearer falsch' } });
    expect(wrong.status).toBe(401);
    expect((await json<ErrorResponse>(wrong)).error.message).toBe('API-Token ist ungültig.');
  });

  it('Bearer: schreiben ohne Origin und ohne Content-Type (curl) ist erlaubt', async () => {
    const res = await call('/api/items/8', {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${TOKEN}` },
    });
    expect(res.status).toBe(204);
  });
});

describe('Login und Session', () => {
  it('richtiges Passwort setzt ein sicheres Session-Cookie, das den Zugriff erlaubt', async () => {
    const res = await login(PASSWORD);
    expect(res.status).toBe(204);
    const header = res.headers.get('Set-Cookie') ?? '';
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/Secure/);
    expect(header).toMatch(/SameSite=Lax/);
    expect(header).toMatch(/Max-Age=15552000/);
    const items = await call('/api/items', { headers: { Cookie: sessionCookie(res) } });
    expect(items.status).toBe(200);
  });

  it('manipuliertes oder abgelaufenes Cookie wird abgelehnt', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    const [body = '', signature = ''] = cookie.slice('inv_session='.length).split('.');
    // Erstes Signaturzeichen ändern (das letzte trägt bei Base64url nur Füllbits).
    const badSignature = `inv_session=${body}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
    expect((await call('/api/items', { headers: { Cookie: badSignature } })).status).toBe(401);
    // Nutzdaten mit späterem Ablauf, aber alter Signatur.
    const forged = btoa(JSON.stringify({ iat: 0, exp: 9_999_999_999 })).replace(/=+$/, '');
    const badPayload = `inv_session=${forged}.${signature}`;
    expect((await call('/api/items', { headers: { Cookie: badPayload } })).status).toBe(401);

    const old = Math.floor(Date.now() / 1000) - 181 * 24 * 60 * 60;
    const expired = `inv_session=${await createSessionToken(PASSWORD, old)}`;
    expect((await call('/api/items', { headers: { Cookie: expired } })).status).toBe(401);
  });

  it('eigene Geräte bleiben angemeldet: Session älter als ein Tag wird verlängert', async () => {
    const twoDaysAgo = Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60;
    const old = `inv_session=${await createSessionToken(PASSWORD, twoDaysAgo)}`;
    const res = await call('/api/items', { headers: { Cookie: old } });
    expect(res.status).toBe(200);
    const renewed = sessionCookie(res);
    expect(renewed).not.toBe(old);
    expect(res.headers.get('Set-Cookie')).toMatch(/Max-Age=15552000/);
    expect((await call('/api/items', { headers: { Cookie: renewed } })).status).toBe(200);

    // Frische Session: kein neues Cookie bei jeder Anfrage.
    const fresh = sessionCookie(await login(PASSWORD));
    const again = await call('/api/items', { headers: { Cookie: fresh } });
    expect(again.headers.get('Set-Cookie')).toBeNull();
  });

  it('neues Passwort macht alte Sessions ungültig', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    const res = await call(
      '/api/items',
      { headers: { Cookie: cookie } },
      { ...protectedEnv, APP_PASSWORD: 'neu-5678' },
    );
    expect(res.status).toBe(401);
  });

  it('falsches Passwort: 401 mit verbleibenden Versuchen, beim 5. Fehlversuch 429', async () => {
    for (let i = 1; i <= 4; i++) {
      const res = await login('falsch');
      expect(res.status).toBe(401);
      expect((await json<ErrorResponse>(res)).error.message).toContain(`Noch ${5 - i}`);
    }
    const fifth = await login('falsch');
    expect(fifth.status).toBe(429);
    expect(Number(fifth.headers.get('Retry-After'))).toBeGreaterThan(14 * 60);
    expect((await json<ErrorResponse>(fifth)).error.code).toBe('rate_limited');

    // Gesperrt: auch das richtige Passwort wird nicht mehr geprüft. Andere IPs sind nicht betroffen.
    expect((await login(PASSWORD)).status).toBe(429);
    expect((await login(PASSWORD, '198.51.100.1')).status).toBe(204);
  });

  it('Sperre endet nach 15 Minuten, erfolgreicher Login setzt den Zähler zurück', async () => {
    const ip = '203.0.113.9';
    for (let i = 0; i < 5; i++) await login('falsch', ip);
    expect((await login(PASSWORD, ip)).status).toBe(429);
    const past = new Date(Date.now() - 16 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    await env.DB.prepare('UPDATE login_attempts SET window_start = ? WHERE ip = ?').bind(past, ip).run();
    expect((await login(PASSWORD, ip)).status).toBe(204);
    const row = await env.DB.prepare('SELECT * FROM login_attempts WHERE ip = ?').bind(ip).first();
    expect(row).toBeNull();
  });

  it('leeres Passwort ist ein Validierungsfehler', async () => {
    const res = await login('');
    expect(res.status).toBe(400);
  });

  it('Logout löscht das Cookie', async () => {
    const res = await call('/api/auth/logout', { method: 'POST' });
    expect(res.status).toBe(204);
    expect(res.headers.get('Set-Cookie')).toMatch(/inv_session=;.*Max-Age=0/);
  });
});

describe('CSRF-Schutz für Cookie-Sessions', () => {
  it('Formular-Request von fremder Herkunft → 403, gleiche Herkunft ok', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    const foreign = await call('/api/items/8', {
      method: 'DELETE',
      headers: { Cookie: cookie, Origin: 'https://boese.example', 'Content-Type': 'text/plain' },
    });
    expect(foreign.status).toBe(403);
    expect((await json<ErrorResponse>(foreign)).error.code).toBe('forbidden');

    const same = await call('/api/items/8', {
      method: 'DELETE',
      headers: { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' },
    });
    expect(same.status).toBe(204);
  });

  it('JSON-Requests mit Cookie funktionieren (Browser schickt Origin der App)', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    const res = await call('/api/items/1/adjust', {
      method: 'POST',
      body: { delta: -1 },
      headers: { Cookie: cookie, Origin: ORIGIN },
    });
    expect(res.status).toBe(200);
  });
});

describe('GET /api/auth/me', () => {
  it('ohne Anmeldung erreichbar und zeigt den Status', async () => {
    const anon = await json<AuthStatus>(await call('/api/auth/me'));
    expect(anon).toEqual({
      authenticated: false,
      auth_required: true,
      password_configured: true,
      public_base_url: null,
    });
    const cookie = sessionCookie(await login(PASSWORD));
    const me = await json<AuthStatus>(await call('/api/auth/me', { headers: { Cookie: cookie } }));
    expect(me.authenticated).toBe(true);
  });

  it('liefert PUBLIC_BASE_URL ohne abschließenden Schrägstrich', async () => {
    const res = await call(
      '/api/auth/me',
      {},
      { ...protectedEnv, PUBLIC_BASE_URL: 'https://lager.example.de/' },
    );
    expect((await json<AuthStatus>(res)).public_base_url).toBe('https://lager.example.de');
  });

  it('zeigt fehlendes Passwort und abgeschaltete Anmeldung', async () => {
    const res = await call('/api/auth/me', {}, { ...protectedEnv, APP_PASSWORD: '' });
    expect(await json<AuthStatus>(res)).toMatchObject({ authenticated: false, password_configured: false });
    const disabled = await call('/api/auth/me', {}, { ...protectedEnv, AUTH_DISABLED: 'true' });
    expect(await json<AuthStatus>(disabled)).toMatchObject({ authenticated: true, auth_required: false });
  });
});
