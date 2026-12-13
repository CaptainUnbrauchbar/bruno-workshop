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
// Zugehöriger privater Schlüssel des Browsers (ebenfalls RFC 8291, Anhang A): zum Entschlüsseln im Test.
const UA_PRIVATE = 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94';

const fromB64 = (value: string) =>
  Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const toB64 = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
};
async function hmac(key: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, data));
}

/** Entschlüsselt eine Push-Nachricht (RFC 8291, aes128gcm) wie der Browser und liefert das JSON. */
async function decryptPush(body: Uint8Array): Promise<Record<string, unknown>> {
  const salt = body.slice(0, 16);
  const keyLength = body[20] ?? 0;
  const serverPublic = body.slice(21, 21 + keyLength);
  const cipher = body.slice(21 + keyLength);
  const uaPublic = fromB64(KEYS.p256dh);
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    {
      kty: 'EC',
      crv: 'P-256',
      d: UA_PRIVATE,
      x: toB64(uaPublic.slice(1, 33)),
      y: toB64(uaPublic.slice(33, 65)),
    },
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
  const publicKey = await crypto.subtle.importKey(
    'raw',
    serverPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  // Wie in lib/webpush.ts: Die Workers-Typen nennen das Feld `$public`, workerd versteht `public`.
  const ecdh = { name: 'ECDH', public: publicKey } as unknown as Parameters<
    typeof crypto.subtle.deriveBits
  >[0];
  const secret = new Uint8Array(await crypto.subtle.deriveBits(ecdh, privateKey, 256));
  const enc = new TextEncoder();
  const prkKey = await hmac(fromB64(KEYS.auth), secret);
  const ikm = await hmac(
    prkKey,
    concat(enc.encode('WebPush: info\0'), uaPublic, serverPublic, new Uint8Array([1])),
  );
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, enc.encode('Content-Encoding: aes128gcm\0\x01'))).slice(0, 16);
  const nonce = (await hmac(prk, enc.encode('Content-Encoding: nonce\0\x01'))).slice(0, 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, cipher));
  // Polsterung: Trennzeichen 0x02, danach Nullen
  const end = plain.lastIndexOf(2);
  return JSON.parse(new TextDecoder().decode(plain.slice(0, end))) as Record<string, unknown>;
}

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

  it('Benachrichtigungen in der Sprache der empfangenden Person', async () => {
    const calls = pushService();
    const max = await loginAs('max');
    const admin = await loginAs('admin');
    await subscribe(max, 'https://push.test/max');
    await call('/api/auth/me', { method: 'PATCH', cookie: max, body: { language: 'de' } });

    // Der Admin arbeitet auf Englisch – Max bekommt trotzdem Deutsch.
    await call('/api/admin/jobs/3', {
      method: 'PATCH',
      cookie: admin,
      headers: { 'Accept-Language': 'en' },
      body: { status: 'printing' },
    });
    const german = await decryptPush(calls[0]?.body ?? new Uint8Array());
    expect(german).toMatchObject({ lang: 'de', body: 'Wird jetzt gedruckt.' });
    expect(String(german.title)).toMatch(/^Wird gedruckt: /);

    calls.length = 0;
    await call('/api/auth/me', { method: 'PATCH', cookie: max, body: { language: null } });
    await call('/api/admin/jobs/3', { method: 'PATCH', cookie: admin, body: { status: 'queued' } });
    const english = await decryptPush(calls[0]?.body ?? new Uint8Array());
    expect(english).toMatchObject({ lang: 'en', body: 'Waiting in the queue again.' });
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
