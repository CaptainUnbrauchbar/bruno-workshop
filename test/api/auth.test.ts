// Zugriffsschutz. Die App wird hier direkt mit eigenem Env aufgerufen (Standard-Tests laufen mit AUTH_DISABLED).
import { createExecutionContext, waitOnExecutionContext } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { ApiToken, ApiTokenCreated, AuthStatus, ErrorResponse } from '../../src/shared/schemas';
import type { Bindings } from '../../src/worker/env';
import app from '../../src/worker/index';
import { createSessionToken } from '../../src/worker/lib/session';
import { loginRateKey, passwordVersion } from '../../src/worker/services/auth';
import { json } from './helpers';

const PASSWORD = 'werkstatt-1234';
const NEW_PASSWORD = 'neues-passwort-5678';
/** Früheres Secret API_TOKEN, gilt übergangsweise weiter. */
const TOKEN = 'agent-token-abc';
const SECRET = 'test-session-secret-0123456789-abcdefghij';
const ORIGIN = 'https://inventar.test';

// Leerer String = nicht gesetzt (so liefert Wrangler fehlende Variablen).
type TestEnv = Bindings;
const protectedEnv: TestEnv = {
  ...env,
  AUTH_DISABLED: '',
  APP_PASSWORD: PASSWORD,
  API_TOKEN: TOKEN,
  SESSION_SECRET: SECRET,
};

/** Gültiges Session-Token für das aktuelle Passwort, ausgestellt zu `nowSeconds`. */
const sessionToken = async (nowSeconds?: number) =>
  createSessionToken(
    SECRET,
    await passwordVersion(env.DB, { appPassword: PASSWORD, sessionSecret: SECRET }),
    nowSeconds,
  );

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

const login = (password: string, ip = '203.0.113.7', testEnv: TestEnv = protectedEnv) =>
  call(
    '/api/auth/login',
    { method: 'POST', body: { password }, headers: { 'CF-Connecting-IP': ip } },
    testEnv,
  );

const changePassword = (cookie: string, current_password: string, new_password: string) =>
  call('/api/auth/password', {
    method: 'POST',
    body: { current_password, new_password },
    headers: { Cookie: cookie, Origin: ORIGIN, 'CF-Connecting-IP': '203.0.113.7', 'Accept-Language': 'de' },
  });

const attempts = (key: string) =>
  env.DB.prepare('SELECT failures FROM login_attempts WHERE ip = ?').bind(key).first<{ failures: number }>();

/** Verschiebt das Fenster eines Zählers in die Vergangenheit: Die Sperre ist abgelaufen. */
async function expireWindow(key: string): Promise<void> {
  const past = new Date(Date.now() - 16 * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');
  await env.DB.prepare('UPDATE login_attempts SET window_start = ? WHERE ip = ?').bind(past, key).run();
}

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

  it('fail closed: ohne oder mit zu kurzem SESSION_SECRET 503', async () => {
    for (const secret of ['', 'zu-kurz']) {
      const weak = { ...protectedEnv, SESSION_SECRET: secret };
      const res = await call('/api/items', { headers: { Authorization: `Bearer ${TOKEN}` } }, weak);
      expect(res.status, secret).toBe(503);
      expect((await json<ErrorResponse>(res)).error.message).toContain('SESSION_SECRET');
      expect((await login(PASSWORD, '203.0.113.7', weak)).status).toBe(503);
      const me = await json<AuthStatus>(await call('/api/auth/me', {}, weak));
      expect(me).toMatchObject({ authenticated: false, password_configured: false });
    }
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
    expect((await json<ErrorResponse>(wrong)).error.message).toBe(
      'The API token is invalid or has been revoked.',
    );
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
    const expired = `inv_session=${await sessionToken(old)}`;
    expect((await call('/api/items', { headers: { Cookie: expired } })).status).toBe(401);
    // Gegenprobe: Dasselbe Token mit aktuellem Zeitpunkt gilt.
    const current = `inv_session=${await sessionToken()}`;
    expect((await call('/api/items', { headers: { Cookie: current } })).status).toBe(200);
  });

  it('Cookie, das mit dem Passwort statt mit SESSION_SECRET signiert ist, wird abgelehnt', async () => {
    // So ließ sich früher jede PIN an der Login-Sperre vorbei prüfen.
    const version = await passwordVersion(env.DB, { appPassword: PASSWORD, sessionSecret: SECRET });
    const forged = `inv_session=${await createSessionToken(PASSWORD, version)}`;
    expect((await call('/api/items', { headers: { Cookie: forged } })).status).toBe(401);
    const me = await json<AuthStatus>(await call('/api/auth/me', { headers: { Cookie: forged } }));
    expect(me.authenticated).toBe(false);
  });

  it('neues SESSION_SECRET macht alte Sessions ungültig', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    const rotated = { ...protectedEnv, SESSION_SECRET: 'ein-anderes-secret-0123456789-abcdefghij' };
    expect((await call('/api/items', { headers: { Cookie: cookie } }, rotated)).status).toBe(401);
  });

  it('eigene Geräte bleiben angemeldet: Session älter als ein Tag wird verlängert', async () => {
    const twoDaysAgo = Math.floor(Date.now() / 1000) - 2 * 24 * 60 * 60;
    const old = `inv_session=${await sessionToken(twoDaysAgo)}`;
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
      expect((await json<ErrorResponse>(res)).error.message).toContain(`${5 - i} attempt`);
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
    await expireWindow(ip);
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

describe('Login-Sperre gegen Umgehung', () => {
  it('IPv6 zählt je /64-Netz, nicht je Adresse', async () => {
    for (let i = 1; i <= 4; i++) expect((await login('falsch', `2001:db8:1:2::${i}`)).status).toBe(401);
    expect((await login('falsch', '2001:db8:1:2:aaaa:bbbb:cccc:dddd')).status).toBe(429);
    expect((await login(PASSWORD, '2001:0db8:0001:0002::99')).status).toBe(429);
    // Anderes /64: nicht betroffen.
    expect((await login(PASSWORD, '2001:db8:1:3::1')).status).toBe(204);
  });

  it('loginRateKey: IPv4 unverändert, IPv6 auf das /64 gekürzt', () => {
    expect(loginRateKey('203.0.113.7')).toBe('203.0.113.7');
    expect(loginRateKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(loginRateKey('2001:DB8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(loginRateKey('2001:0db8:0001:0002::1')).toBe('2001:db8:1:2::/64');
    expect(loginRateKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(loginRateKey('::1')).toBe('0:0:0:0::/64');
    expect(loginRateKey('64:ff9b::192.0.2.1')).toBe('64:ff9b:0:0::/64');
    expect(loginRateKey('local')).toBe('local');
    expect(loginRateKey('kein:ipv6')).toBe('kein:ipv6');
  });

  it('parallele Anfragen kommen nicht über 5 Versuche', async () => {
    const ip = '203.0.113.20';
    const results = await Promise.all(Array.from({ length: 12 }, () => login('falsch', ip)));
    const statuses = results.map((res) => res.status);
    // Vier Mal „falsch, noch N Versuche“, der fünfte gezählte Versuch und alle weiteren: 429.
    expect(statuses.filter((status) => status === 401)).toHaveLength(4);
    expect(statuses.filter((status) => status === 429)).toHaveLength(8);
    expect((await attempts(ip))?.failures).toBe(5);
    expect((await attempts('*'))?.failures).toBe(5);
  });

  it('global: 20 Fehlversuche über viele Adressen sperren neue Anmeldungen, Sessions laufen weiter', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    for (let i = 1; i <= 20; i++) expect((await login('falsch', `198.51.100.${i}`)).status).toBe(401);

    const blocked = await login(PASSWORD, '192.0.2.50');
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(14 * 60);
    // Die gesperrte Anfrage hat nichts gezählt.
    expect(await attempts('192.0.2.50')).toBeNull();
    expect((await attempts('*'))?.failures).toBe(20);
    expect((await call('/api/items', { headers: { Cookie: cookie } })).status).toBe(200);

    await expireWindow('*');
    expect((await login(PASSWORD, '192.0.2.50')).status).toBe(204);
  });

  it('erfolgreiche Anmeldungen verbrauchen nichts vom globalen Zähler', async () => {
    for (let i = 1; i <= 25; i++) expect((await login(PASSWORD, `198.51.100.${i}`)).status).toBe(204);
    expect((await attempts('*'))?.failures).toBe(0);
  });
});

describe('Passwort ändern', () => {
  it('braucht eine Anmeldung', async () => {
    const res = await call('/api/auth/password', {
      method: 'POST',
      body: { current_password: PASSWORD, new_password: NEW_PASSWORD },
    });
    expect(res.status).toBe(401);
  });

  it('neues Passwort gilt sofort, andere Geräte sind abgemeldet, dieses bleibt angemeldet', async () => {
    const here = sessionCookie(await login(PASSWORD));
    const other = sessionCookie(await login(PASSWORD));
    const res = await changePassword(here, PASSWORD, NEW_PASSWORD);
    expect(res.status).toBe(204);
    expect(res.headers.get('Set-Cookie')).toMatch(/HttpOnly/);
    const renewed = sessionCookie(res);

    expect((await call('/api/items', { headers: { Cookie: renewed } })).status).toBe(200);
    expect((await call('/api/items', { headers: { Cookie: other } })).status).toBe(401);
    expect((await call('/api/items', { headers: { Cookie: here } })).status).toBe(401);
    expect((await login(PASSWORD)).status).toBe(401);
    expect((await login(NEW_PASSWORD)).status).toBe(204);

    // Ein zweiter Wechsel ersetzt die Zeile.
    expect((await changePassword(renewed, NEW_PASSWORD, 'noch-ein-passwort')).status).toBe(204);
    expect((await login(NEW_PASSWORD)).status).toBe(401);
    expect((await login('noch-ein-passwort')).status).toBe(204);
    const rows = await env.DB.prepare('SELECT count(*) AS n FROM app_password').first<{ n: number }>();
    expect(rows?.n).toBe(1);
  });

  it('speichert kein Klartext-Passwort und taucht nicht im Export auf', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    expect((await changePassword(cookie, PASSWORD, NEW_PASSWORD)).status).toBe(204);
    const row = await env.DB.prepare('SELECT * FROM app_password').first<Record<string, unknown>>();
    expect(JSON.stringify(row)).not.toContain(NEW_PASSWORD);
    expect(JSON.stringify(row)).not.toContain(PASSWORD);
    const exported = await call('/api/export', { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(exported.status).toBe(200);
    expect(await exported.text()).not.toMatch(/password|salt/);
  });

  it('falsches aktuelles Passwort: 400 am Feld, beim 5. Fehlversuch 429', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    for (let i = 1; i <= 4; i++) {
      const res = await changePassword(cookie, 'falsch', NEW_PASSWORD);
      expect(res.status).toBe(400);
      const body = await json<ErrorResponse>(res);
      expect(body.error.details?.[0]?.path).toBe('current_password');
      expect(body.error.message).toContain(`Noch ${5 - i}`);
    }
    const fifth = await changePassword(cookie, 'falsch', NEW_PASSWORD);
    expect(fifth.status).toBe(429);
    expect(Number(fifth.headers.get('Retry-After'))).toBeGreaterThan(14 * 60);
    // Gesperrt: auch mit richtigem Passwort, und das alte gilt weiter.
    expect((await changePassword(cookie, PASSWORD, NEW_PASSWORD)).status).toBe(429);
    expect((await login(NEW_PASSWORD, '198.51.100.1')).status).toBe(401);
    expect((await login(PASSWORD, '198.51.100.2')).status).toBe(204);
  });

  it('zu kurzes oder unverändertes neues Passwort: 400', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    const short = await changePassword(cookie, PASSWORD, '1234567');
    expect(short.status).toBe(400);
    expect((await json<ErrorResponse>(short)).error.details?.[0]?.path).toBe('new_password');
    const same = await changePassword(cookie, PASSWORD, PASSWORD);
    expect(same.status).toBe(400);
    expect((await json<ErrorResponse>(same)).error.details?.[0]?.path).toBe('new_password');
    expect((await login(PASSWORD)).status).toBe(204);
  });

  it('zurücksetzen: ein neues APP_PASSWORD ersetzt das in der App gesetzte Passwort', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    expect((await changePassword(cookie, PASSWORD, NEW_PASSWORD)).status).toBe(204);

    const reset = { ...protectedEnv, APP_PASSWORD: 'zurueckgesetzt-9999' };
    expect((await login(NEW_PASSWORD, '198.51.100.1', reset)).status).toBe(401);
    expect((await login(PASSWORD, '198.51.100.2', reset)).status).toBe(401);
    const res = await login('zurueckgesetzt-9999', '198.51.100.3', reset);
    expect(res.status).toBe(204);
    expect((await call('/api/items', { headers: { Cookie: sessionCookie(res) } }, reset)).status).toBe(200);
  });

  it('nach einem neuen SESSION_SECRET gilt wieder APP_PASSWORD', async () => {
    const cookie = sessionCookie(await login(PASSWORD));
    expect((await changePassword(cookie, PASSWORD, NEW_PASSWORD)).status).toBe(204);

    const rotated = { ...protectedEnv, SESSION_SECRET: 'ein-anderes-secret-0123456789-abcdefghij' };
    expect((await login(NEW_PASSWORD, '198.51.100.1', rotated)).status).toBe(401);
    expect((await login(PASSWORD, '198.51.100.2', rotated)).status).toBe(204);
  });

  it('mit AUTH_DISABLED gibt es nichts zu ändern: 409', async () => {
    const res = await call(
      '/api/auth/password',
      { method: 'POST', body: { current_password: PASSWORD, new_password: NEW_PASSWORD } },
      { ...protectedEnv, AUTH_DISABLED: 'true' },
    );
    expect(res.status).toBe(409);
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
      language: null,
      default_language: 'en',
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

  it('Sprache des Kontos: setzen und zurücksetzen nur mit Session', async () => {
    const headers = { Cookie: sessionCookie(await login(PASSWORD)), Origin: ORIGIN };
    const patch = (language: unknown, h: Record<string, string> = headers) =>
      call('/api/auth/me', { method: 'PATCH', body: { language }, headers: h });

    const set = await patch('de');
    expect(set.status).toBe(200);
    expect(await json<AuthStatus>(set)).toMatchObject({
      authenticated: true,
      language: 'de',
      default_language: 'en',
    });
    expect((await json<AuthStatus>(await call('/api/auth/me', { headers }))).language).toBe('de');
    expect((await json<AuthStatus>(await call('/api/auth/me'))).language).toBeNull(); // ohne Anmeldung

    expect((await json<AuthStatus>(await patch(null))).language).toBeNull();
    expect((await patch('fr')).status).toBe(400);
    expect((await patch('de', { Origin: ORIGIN })).status).toBe(401);
    expect((await patch('de', { Authorization: `Bearer ${TOKEN}` })).status).toBe(403);
  });
});

describe('API-Tokens aus der App', () => {
  const session = async () => sessionCookie(await login(PASSWORD));
  const withCookie = (cookie: string) => ({ Cookie: cookie, Origin: ORIGIN });
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

  async function createToken(cookie: string, name = 'Claude'): Promise<ApiTokenCreated> {
    const res = await call('/api/tokens', { method: 'POST', body: { name }, headers: withCookie(cookie) });
    expect(res.status).toBe(201);
    return json<ApiTokenCreated>(res);
  }

  it('anlegen: Token nur einmal sichtbar, gespeichert nur als Hash', async () => {
    const cookie = await session();
    const created = await createToken(cookie);
    expect(created.token).toMatch(/^inv_[A-Za-z0-9_-]{43}$/);
    expect(created.prefix).toBe(created.token.slice(0, 9));
    expect(created).toMatchObject({ name: 'Claude', last_used_at: null });

    const { tokens } = await json<{ tokens: ApiToken[] }>(
      await call('/api/tokens', { headers: withCookie(cookie) }),
    );
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).not.toHaveProperty('token');

    const row = await env.DB.prepare('SELECT token_hash FROM api_tokens').first<{ token_hash: string }>();
    expect(row?.token_hash).not.toContain(created.token.slice(4));
  });

  it('Bearer: lesen und schreiben ohne Cookie, Origin und Content-Type; letzte Nutzung wird vermerkt', async () => {
    const cookie = await session();
    const { token } = await createToken(cookie);
    expect((await call('/api/items', { headers: bearer(token) })).status).toBe(200);
    expect((await call('/api/items/8', { method: 'DELETE', headers: bearer(token) })).status).toBe(204);
    const me = await json<AuthStatus>(await call('/api/auth/me', { headers: bearer(token) }));
    expect(me.authenticated).toBe(true);

    const { tokens } = await json<{ tokens: ApiToken[] }>(
      await call('/api/tokens', { headers: withCookie(cookie) }),
    );
    expect(tokens[0]?.last_used_at).toBeTruthy();
  });

  it('widerrufen: danach 401; unbekanntes Token 404', async () => {
    const cookie = await session();
    const created = await createToken(cookie);
    const del = await call(`/api/tokens/${created.id}`, { method: 'DELETE', headers: withCookie(cookie) });
    expect(del.status).toBe(204);
    const after = await call('/api/items', { headers: bearer(created.token) });
    expect(after.status).toBe(401);
    expect((await json<ErrorResponse>(after)).error.message).toBe(
      'The API token is invalid or has been revoked.',
    );
    const missing = await call(`/api/tokens/${created.id}`, {
      method: 'DELETE',
      headers: withCookie(cookie),
    });
    expect(missing.status).toBe(404);
  });

  it('Tokens verwalten und Passwort ändern nur mit Session, nicht per Token', async () => {
    const { token } = await createToken(await session());
    for (const auth of [bearer(token), bearer(TOKEN)]) {
      const requests: [string, { method?: string; body?: unknown }][] = [
        ['/api/tokens', {}],
        ['/api/tokens', { method: 'POST', body: { name: 'Noch eins' } }],
        ['/api/tokens/1', { method: 'DELETE' }],
        [
          '/api/auth/password',
          { method: 'POST', body: { current_password: PASSWORD, new_password: NEW_PASSWORD } },
        ],
      ];
      for (const [path, init] of requests) {
        const res = await call(path, { ...init, headers: auth });
        expect(res.status, `${init.method ?? 'GET'} ${path}`).toBe(403);
        expect((await json<ErrorResponse>(res)).error.code).toBe('forbidden');
      }
    }
    expect(await passwordVersion(env.DB, { appPassword: PASSWORD, sessionSecret: SECRET })).toBeTruthy();
  });

  it('lokal mit AUTH_DISABLED lassen sich Tokens verwalten', async () => {
    const res = await call('/api/tokens', {}, { ...protectedEnv, AUTH_DISABLED: 'true' });
    expect(res.status).toBe(200);
  });

  it('Name 1–60 Zeichen, höchstens 10 Tokens', async () => {
    const cookie = await session();
    const empty = await call('/api/tokens', {
      method: 'POST',
      body: { name: ' ' },
      headers: withCookie(cookie),
    });
    expect(empty.status).toBe(400);
    for (let i = 1; i <= 10; i++) await createToken(cookie, `Skript ${i}`);
    const eleventh = await call('/api/tokens', {
      method: 'POST',
      body: { name: 'Elftes' },
      headers: withCookie(cookie),
    });
    expect(eleventh.status).toBe(400);
    expect((await json<ErrorResponse>(eleventh)).error.message).toContain('At most 10');
  });

  it('ohne gesetztes Secret API_TOKEN gilt nur noch ein App-Token', async () => {
    const legacyOff = { ...protectedEnv, API_TOKEN: undefined };
    expect((await call('/api/items', { headers: bearer(TOKEN) }, legacyOff)).status).toBe(401);
    expect((await call('/api/items', { headers: bearer('') }, legacyOff)).status).toBe(401);
  });

  it('Tokens stehen nicht im Export', async () => {
    const cookie = await session();
    const { token } = await createToken(cookie);
    const text = await (await call('/api/export', { headers: withCookie(cookie) })).text();
    expect(text).not.toContain('api_tokens');
    expect(text).not.toContain(token.slice(0, 9));
  });
});
