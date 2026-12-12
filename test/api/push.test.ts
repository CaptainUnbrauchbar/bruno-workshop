// Web Push: Schlüssel, Abos, Testnachricht und Benachrichtigungen bei Änderungen.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { PushTestResult } from '../../src/shared/schemas';
import { call, json, loginAs, stubOutbound } from './helpers';

// Öffentlicher Schlüssel und Auth-Secret eines Browsers (Testvektor aus RFC 8291).
const KEYS = {
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
};

const subscribe = (cookie: string, endpoint: string) =>
  call('/api/push/subscriptions', { method: 'POST', cookie, body: { endpoint, keys: KEYS } });

/** Push-Dienst: `/gone` ist abgelaufen, `/down` kaputt, alles andere nimmt an. */
const pushService = () =>
  stubOutbound(({ url }) => {
    if (url.endsWith('/gone')) return new Response(null, { status: 410 });
    if (url.endsWith('/down')) return new Response(null, { status: 500 });
    return new Response(null, { status: 201 });
  });

describe('Web Push', () => {
  it('VAPID-Schlüssel wird einmal erzeugt und bleibt gleich', async () => {
    const cookie = await loginAs('max');
    const first = await json<{ public_key: string }>(await call('/api/push/key', { cookie }));
    expect(first.public_key).toMatch(/^[A-Za-z0-9_-]{87}$/);
    const second = await json<{ public_key: string }>(
      await call('/api/push/key', { cookie: await loginAs('lea') }),
    );
    expect(second.public_key).toBe(first.public_key);
  });

  it('Abo speichern, wechselt beim Gerätetausch die Person, abmelden', async () => {
    const max = await loginAs('max');
    expect((await subscribe(max, 'https://push.test/a')).status).toBe(204);
    expect((await subscribe(max, 'https://push.test/a')).status).toBe(204);
    expect((await subscribe(await loginAs('lea'), 'https://push.test/a')).status).toBe(204);
    const rows = await env.DB.prepare('SELECT user_id FROM push_subscriptions').all<{ user_id: number }>();
    expect(rows.results).toEqual([{ user_id: 3 }]);

    expect((await subscribe(max, 'http://push.test/unsicher')).status).toBe(400);
    expect(
      (
        await call('/api/push/subscriptions', {
          method: 'POST',
          cookie: max,
          body: { endpoint: 'https://x.test' },
        })
      ).status,
    ).toBe(400);

    const lea = await loginAs('lea');
    const res = await call('/api/push/subscriptions', {
      method: 'DELETE',
      cookie: lea,
      body: { endpoint: 'https://push.test/a' },
    });
    expect(res.status).toBe(204);
    expect(
      (await env.DB.prepare('SELECT count(*) AS n FROM push_subscriptions').first<{ n: number }>())?.n,
    ).toBe(0);
  });

  it('Testnachricht: zählt zugestellt, Fehler und entfernt abgelaufene Geräte', async () => {
    const calls = pushService();
    const max = await loginAs('max');
    await subscribe(max, 'https://push.test/ok');
    await subscribe(max, 'https://push.test/gone');
    await subscribe(max, 'https://push.test/down');
    const result = await json<PushTestResult>(await call('/api/push/test', { method: 'POST', cookie: max }));
    expect(result).toEqual({ sent: 1, failed: 1, removed: 1 });

    const sent = calls.find((c) => c.url === 'https://push.test/ok');
    expect(sent?.method).toBe('POST');
    expect(sent?.headers.get('Content-Encoding')).toBe('aes128gcm');
    expect(sent?.headers.get('TTL')).toBe('86400');
    expect(sent?.headers.get('Authorization')).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]{87}$/);
    // Salt (16) + Record-Größe (4) + Schlüssellänge (1) + Schlüssel (65) + verschlüsselter Text mit Tag
    expect(sent?.body.length).toBeGreaterThan(86 + 16);

    const left = await env.DB.prepare('SELECT endpoint FROM push_subscriptions ORDER BY id').all<{
      endpoint: string;
    }>();
    expect(left.results.map((r) => r.endpoint)).toEqual(['https://push.test/ok', 'https://push.test/down']);
  });

  it('benachrichtigt: Statuswechsel → Besitzer, neuer Auftrag → Admins, Nachricht → Gegenseite', async () => {
    const calls = pushService();
    const max = await loginAs('max');
    const admin = await loginAs('admin');
    await subscribe(max, 'https://push.test/max');
    await subscribe(admin, 'https://push.test/admin');

    await call('/api/admin/jobs/3', { method: 'PATCH', cookie: admin, body: { status: 'printing' } });
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/max']);
    expect(calls[0]?.headers.get('Topic')).toBe('job-3');

    calls.length = 0;
    await call('/api/jobs', {
      method: 'POST',
      cookie: max,
      body: { printer: 'paper', title: 'Flyer', description: 'A5' },
    });
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/admin']);

    calls.length = 0;
    await call('/api/jobs/3/comments', { method: 'POST', cookie: max, body: { body: 'Danke!' } });
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/admin']);

    calls.length = 0;
    await call('/api/jobs/3/comments', { method: 'POST', cookie: admin, body: { body: 'Gern.' } });
    expect(calls.map((c) => c.url)).toEqual(['https://push.test/max']);

    // Eigener Auftrag des Admins: keine Benachrichtigung an sich selbst
    calls.length = 0;
    await call('/api/admin/jobs/4', { method: 'PATCH', cookie: admin, body: { status: 'printing' } });
    expect(calls).toEqual([]);
  });

  it('deaktivierte Personen bekommen nichts', async () => {
    const calls = pushService();
    const max = await loginAs('max');
    await subscribe(max, 'https://push.test/max');
    const admin = await loginAs('admin');
    await call('/api/admin/users/2', { method: 'PATCH', cookie: admin, body: { active: false } });
    await call('/api/admin/jobs/3', { method: 'PATCH', cookie: admin, body: { status: 'printing' } });
    expect(calls).toEqual([]);
  });
});
