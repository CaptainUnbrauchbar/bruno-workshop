// Anmeldung, Sessions, Login-Sperre, CSRF und Admin-Bereich.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { AuthStatus, ErrorResponse } from '../../src/shared/schemas';
import { call, json, loginAs, loginRequest, sessionCookie } from './helpers';

const past = (minutes: number) =>
  new Date(Date.now() - minutes * 60 * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z');

describe('Zugriffsschutz', () => {
  it('ohne Anmeldung 401, auch für Dateien und OpenAPI', async () => {
    for (const path of [
      '/api/jobs',
      '/api/jobs/1',
      '/api/admin/jobs',
      '/api/openapi.json',
      '/api/files/1/x.stl',
    ]) {
      const res = await call(path);
      expect(res.status, path).toBe(401);
      expect((await json<ErrorResponse>(res)).error.code).toBe('unauthorized');
    }
  });

  it('Admin-Bereich nur für Admins', async () => {
    const max = await loginAs('max');
    for (const path of ['/api/admin/jobs', '/api/admin/users']) {
      const res = await call(path, { cookie: max });
      expect(res.status, path).toBe(403);
      expect((await json<ErrorResponse>(res)).error.code).toBe('forbidden');
    }
    const admin = await loginAs('admin');
    expect((await call('/api/admin/jobs', { cookie: admin })).status).toBe(200);
  });

  it('OpenAPI ist für angemeldete Nutzer erreichbar', async () => {
    const res = await call('/api/openapi.json', { cookie: await loginAs('lea') });
    expect(res.status).toBe(200);
    const doc = await json<{ paths: Record<string, unknown> }>(res);
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/api/jobs',
        '/api/jobs/{id}/files',
        '/api/admin/users/{id}',
        '/api/files/{fileId}/{name}',
      ]),
    );
  });
});

describe('Login und Session', () => {
  it('richtige PIN setzt ein sicheres Cookie und liefert den Nutzer', async () => {
    const res = await loginRequest('Max', '1111');
    expect(res.status).toBe(200);
    expect(await json<AuthStatus>(res)).toEqual({
      authenticated: true,
      user: { id: 2, name: 'Max', role: 'user' },
      setup_required: false,
      language: null,
      default_language: 'en',
    });
    const header = res.headers.get('Set-Cookie') ?? '';
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/Secure/);
    expect(header).toMatch(/SameSite=Lax/);
    expect(header).toMatch(/Max-Age=15552000/);

    const me = await json<AuthStatus>(await call('/api/auth/me', { cookie: sessionCookie(res) }));
    expect(me.user).toEqual({ id: 2, name: 'Max', role: 'user' });
    const row = await env.DB.prepare('SELECT last_login_at FROM users WHERE id = 2').first<{
      last_login_at: string;
    }>();
    expect(row?.last_login_at).toBeTruthy();
  });

  it('Name ohne Groß-/Kleinschreibung und mit Leerzeichen', async () => {
    expect((await loginRequest('  mAx ', '1111')).status).toBe(200);
  });

  it('GET /api/auth/me ohne Anmeldung', async () => {
    expect(await json<AuthStatus>(await call('/api/auth/me'))).toEqual({
      authenticated: false,
      user: null,
      setup_required: false,
      language: null,
      default_language: 'en',
    });
  });

  it('setup_required, solange es keinen Nutzer gibt', async () => {
    await env.DB.batch([env.DB.prepare('DELETE FROM jobs'), env.DB.prepare('DELETE FROM users')]);
    expect((await json<AuthStatus>(await call('/api/auth/me'))).setup_required).toBe(true);
  });

  it('falsche PIN und unbekannter Name antworten gleich', async () => {
    const wrongPin = await loginRequest('Max', '9999');
    const unknown = await loginRequest('Niemand', '9999', '198.51.100.20');
    expect(wrongPin.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect((await json<ErrorResponse>(wrongPin)).error.message).toBe('Wrong name or PIN. 4 attempts left.');
    expect((await json<ErrorResponse>(unknown)).error.message).toBe('Wrong name or PIN. 4 attempts left.');
  });

  it('nach 5 Fehlversuchen je Name gesperrt – auch von anderen IPs, andere Namen nicht', async () => {
    for (let i = 1; i <= 4; i++)
      expect((await loginRequest('Max', '0000', `198.51.100.${i}`)).status).toBe(401);
    const fifth = await loginRequest('Max', '0000', '198.51.100.5');
    expect(fifth.status).toBe(429);
    expect(Number(fifth.headers.get('Retry-After'))).toBeGreaterThan(14 * 60);

    expect((await loginRequest('Max', '1111', '198.51.100.99')).status).toBe(429);
    expect((await loginRequest('Lea', '2222', '198.51.100.1')).status).toBe(200);
  });

  it('nach 10 Fehlversuchen je IP gesperrt, egal welcher Name', async () => {
    const ip = '203.0.113.50';
    for (let i = 0; i < 9; i++) expect((await loginRequest(`Gast${i}`, '0000', ip)).status).toBe(401);
    expect((await loginRequest('Gast9', '0000', ip)).status).toBe(429);
    expect((await loginRequest('Lea', '2222', ip)).status).toBe(429);
    expect((await loginRequest('Lea', '2222', '203.0.113.51')).status).toBe(200);
  });

  it('Sperre endet nach 15 Minuten; Erfolg setzt den Namenszähler zurück', async () => {
    for (let i = 0; i < 5; i++) await loginRequest('Lea', '0000');
    expect((await loginRequest('Lea', '2222')).status).toBe(429);
    await env.DB.prepare('UPDATE login_attempts SET window_start = ?').bind(past(16)).run();
    expect((await loginRequest('Lea', '2222')).status).toBe(200);
    const row = await env.DB.prepare("SELECT * FROM login_attempts WHERE key = 'name:lea'").first();
    expect(row).toBeNull();
  });

  it('deaktivierter Nutzer: mit richtiger PIN 403, mit falscher 401', async () => {
    const ok = await loginRequest('Tom', '3333');
    expect(ok.status).toBe(403);
    expect((await json<ErrorResponse>(ok)).error.message).toContain('deactivated');
    expect(ok.headers.get('Set-Cookie')).toBeNull();
    expect((await loginRequest('Tom', '0000')).status).toBe(401);
  });

  it('Logout beendet die Session dieses Geräts', async () => {
    const cookie = await loginAs('max');
    const other = await loginAs('max');
    const res = await call('/api/auth/logout', { method: 'POST', cookie });
    expect(res.status).toBe(204);
    expect(res.headers.get('Set-Cookie')).toMatch(/pq_session=;.*Max-Age=0/);
    expect((await call('/api/jobs', { cookie })).status).toBe(401);
    expect((await call('/api/jobs', { cookie: other })).status).toBe(200);
  });

  it('manipuliertes oder abgelaufenes Cookie wird abgelehnt', async () => {
    const cookie = await loginAs('max');
    const forged = cookie.slice(0, -1) + (cookie.endsWith('A') ? 'B' : 'A');
    expect((await call('/api/jobs', { cookie: forged })).status).toBe(401);
    expect((await call('/api/jobs', { cookie: 'pq_session=kurz' })).status).toBe(401);

    await env.DB.prepare('UPDATE sessions SET expires_at = ?').bind(past(1)).run();
    expect((await call('/api/jobs', { cookie })).status).toBe(401);
  });

  it('Session älter als ein Tag wird verlängert, frische nicht', async () => {
    const cookie = await loginAs('lea');
    const fresh = await call('/api/jobs', { cookie });
    expect(fresh.headers.get('Set-Cookie')).toBeNull();

    await env.DB.prepare('UPDATE sessions SET renewed_at = ?')
      .bind(past(2 * 24 * 60))
      .run();
    const res = await call('/api/jobs', { cookie });
    expect(res.status).toBe(200);
    expect(res.headers.get('Set-Cookie')).toMatch(/Max-Age=15552000/);
    const row = await env.DB.prepare('SELECT renewed_at FROM sessions').first<{ renewed_at: string }>();
    expect(Date.parse(row?.renewed_at ?? '')).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe('Eigene PIN ändern', () => {
  const changePin = (cookie: string, current_pin: string, new_pin: string, ip = '203.0.113.7') =>
    call('/api/auth/pin', {
      method: 'POST',
      cookie,
      body: { current_pin, new_pin },
      headers: { 'CF-Connecting-IP': ip },
    });

  it('braucht die aktuelle PIN, beendet alle Sessions und gibt diesem Gerät ein neues Cookie', async () => {
    const cookie = await loginAs('max');
    const otherDevice = await loginAs('max');

    const wrong = await changePin(cookie, '0000', '424242');
    expect(wrong.status).toBe(400);
    const error = (await json<ErrorResponse>(wrong)).error;
    expect(error.message).toBe('The current PIN is wrong. 4 attempts left.');
    expect(error.details).toEqual([{ path: 'current_pin', message: error.message }]);

    expect((await changePin(cookie, '1111', '12')).status).toBe(400);
    const same = await changePin(cookie, '1111', '1111');
    expect(same.status).toBe(400);
    expect((await json<ErrorResponse>(same)).error.details?.[0]?.path).toBe('new_pin');

    const ok = await changePin(cookie, '1111', '424242');
    expect(ok.status).toBe(204);
    const fresh = sessionCookie(ok);
    expect(fresh).not.toBe(cookie);
    expect((await call('/api/jobs', { cookie: fresh })).status).toBe(200);
    expect((await call('/api/jobs', { cookie })).status).toBe(401);
    expect((await call('/api/jobs', { cookie: otherDevice })).status).toBe(401);
    expect((await loginRequest('Max', '1111')).status).toBe(401);
    expect((await loginRequest('Max', '424242')).status).toBe(200);
  });

  it('falsche aktuelle PIN zählt wie ein Login und sperrt', async () => {
    const cookie = await loginAs('max');
    for (let i = 0; i < 4; i++) expect((await changePin(cookie, '0000', '424242')).status).toBe(400);
    const locked = await changePin(cookie, '0000', '424242');
    expect(locked.status).toBe(429);
    expect(locked.headers.get('Retry-After')).toBeTruthy();
    // Auch die richtige PIN und der Login sind jetzt gesperrt
    expect((await changePin(cookie, '1111', '424242')).status).toBe(429);
    expect((await loginRequest('Max', '1111', '198.51.100.77')).status).toBe(429);
  });
});

describe('Login-Sperre (gehärtet)', () => {
  it('parallele Fehlversuche kommen nicht über die Grenze', async () => {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => loginRequest('Max', '0000', `198.51.100.${i + 1}`)),
    );
    const statuses = results.map((r) => r.status).sort();
    expect(statuses.filter((s) => s === 401)).toHaveLength(4);
    expect(statuses.filter((s) => s === 429)).toHaveLength(6);
    const row = await env.DB.prepare("SELECT failures FROM login_attempts WHERE key = 'name:max'").first<{
      failures: number;
    }>();
    expect(row?.failures).toBe(5);
  });

  it('IPv6: gezählt je /64-Netz', async () => {
    for (let i = 1; i <= 9; i++) {
      expect((await loginRequest(`Gast${i}`, '0000', `2001:db8:1:2::${i}`)).status).toBe(401);
    }
    expect((await loginRequest('Gast10', '0000', '2001:db8:1:2:aaaa::1')).status).toBe(429);
    expect((await loginRequest('Lea', '2222', '2001:db8:1:2:ffff:ffff:ffff:ffff')).status).toBe(429);
    expect((await loginRequest('Lea', '2222', '2001:db8:1:3::1')).status).toBe(200);
  });

  it('global: höchstens 30 Fehlversuche über alle Adressen und Namen', async () => {
    for (let i = 0; i < 30; i++) {
      await loginRequest(`Gast${i}`, '0000', `198.51.${Math.floor(i / 10)}.${i % 10}`);
    }
    const res = await loginRequest('Lea', '2222', '192.0.2.200');
    expect(res.status).toBe(429);
    // Bestehende Sessions bleiben gültig
    expect(
      (
        await env.DB.prepare("SELECT failures FROM login_attempts WHERE key = '*'").first<{
          failures: number;
        }>()
      )?.failures,
    ).toBe(30);
  });

  it('Tagesgrenze je Name: 20 Fehlversuche in 24 Stunden', async () => {
    for (let round = 0; round < 4; round++) {
      for (let i = 0; i < 5; i++) await loginRequest('Max', '0000', `198.51.100.${round * 5 + i + 1}`);
      // 15-Minuten-Fenster des Namens abgelaufen, das Tagesfenster nicht
      await env.DB.prepare("UPDATE login_attempts SET window_start = ? WHERE key <> 'day:max'")
        .bind(past(16))
        .run();
    }
    const res = await loginRequest('Max', '1111', '192.0.2.1');
    expect(res.status).toBe(429);
    expect(Number(res.headers.get('Retry-After'))).toBeGreaterThan(23 * 3600);
    expect((await json<ErrorResponse>(res)).error.message).toContain('hours');
  });

  it('neue PIN vom Admin hebt die Sperre des Namens auf', async () => {
    for (let i = 0; i < 5; i++) await loginRequest('Max', '0000', `198.51.100.${i + 1}`);
    expect((await loginRequest('Max', '1111', '192.0.2.1')).status).toBe(429);
    const admin = await loginAs('admin');
    await call('/api/admin/users/2', { method: 'PATCH', cookie: admin, body: { pin: '5555' } });
    expect((await loginRequest('Max', '5555', '192.0.2.1')).status).toBe(200);
  });
});

describe('CSRF-Schutz', () => {
  it('Anfrage von fremder Herkunft → 403, gleiche Herkunft per Sec-Fetch-Site ok', async () => {
    const cookie = await loginAs('lea');
    const foreign = await call('/api/jobs/2', {
      method: 'DELETE',
      cookie,
      origin: 'https://boese.example',
      headers: { 'Content-Type': 'text/plain' },
    });
    expect(foreign.status).toBe(403);
    expect((await json<ErrorResponse>(foreign)).error.code).toBe('forbidden');

    const same = await call('/api/jobs/2', {
      method: 'DELETE',
      cookie,
      origin: null,
      headers: { 'Sec-Fetch-Site': 'same-origin' },
    });
    expect(same.status).toBe(204);
  });
});
