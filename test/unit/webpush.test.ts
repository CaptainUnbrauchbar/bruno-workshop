import { describe, expect, it } from 'vitest';
import {
  base64UrlDecode,
  base64UrlEncode,
  encryptPayload,
  generateVapidKeys,
  p256Jwk,
  vapidAuthorization,
} from '../../src/worker/lib/webpush';

// Testvektor aus RFC 8291, Anhang A.
const RFC = {
  plaintext: 'When I grow up, I want to be a watermelon',
  asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  asPublic: 'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  uaPublic: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  uaPrivate: 'q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
  salt: 'DGv6ra1nlYgDCS1FRnbzlw',
  body:
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_' +
    'yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: string | Uint8Array<ArrayBuffer>,
  length: number,
) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const infoBytes = typeof info === 'string' ? encoder.encode(info) : info;
  return new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info: infoBytes }, key, length * 8),
  );
}

/** Entschlüsseln wie ein Browser (Gegenprobe zu encryptPayload). */
async function decrypt(
  body: Uint8Array<ArrayBuffer>,
  uaPrivate: string,
  uaPublic: string,
  auth: string,
): Promise<string> {
  const salt = body.slice(0, 16);
  const idLength = body[20] ?? 0;
  const serverPublic = body.slice(21, 21 + idLength);
  const ciphertext = body.slice(21 + idLength);
  const uaPub = base64UrlDecode(uaPublic);
  const privateKey = await crypto.subtle.importKey(
    'jwk',
    p256Jwk(base64UrlDecode(uaPrivate), uaPub),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    ['deriveBits'],
  );
  const serverKey = await crypto.subtle.importKey(
    'raw',
    serverPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  const ecdh = { name: 'ECDH', public: serverKey } as unknown as Parameters<
    typeof crypto.subtle.deriveBits
  >[0];
  const secret = new Uint8Array(await crypto.subtle.deriveBits(ecdh, privateKey, 256));
  const info = new Uint8Array([...encoder.encode('WebPush: info\0'), ...uaPub, ...serverPublic]);
  const ikm = await hkdf(base64UrlDecode(auth), secret, info, 32);
  const cek = await hkdf(salt, ikm, 'Content-Encoding: aes128gcm\0', 16);
  const nonce = await hkdf(salt, ikm, 'Content-Encoding: nonce\0', 12);
  const key = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['decrypt']);
  const padded = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ciphertext));
  expect(padded[padded.length - 1]).toBe(2);
  return decoder.decode(padded.slice(0, -1));
}

describe('base64url', () => {
  it('kodiert ohne Padding und mit URL-sicheren Zeichen', () => {
    const bytes = new Uint8Array([251, 255, 191, 0]);
    expect(base64UrlEncode(bytes)).toBe('-_-_AA');
    expect([...base64UrlDecode('-_-_AA')]).toEqual([...bytes]);
  });
});

describe('encryptPayload', () => {
  it('ergibt den Testvektor aus RFC 8291', async () => {
    const asPublic = base64UrlDecode(RFC.asPublic);
    const body = await encryptPayload(
      encoder.encode(RFC.plaintext),
      { p256dh: RFC.uaPublic, auth: RFC.auth },
      {
        salt: base64UrlDecode(RFC.salt),
        serverKeys: { privateJwk: p256Jwk(base64UrlDecode(RFC.asPrivate), asPublic), publicKey: asPublic },
      },
    );
    expect(base64UrlEncode(body)).toBe(RFC.body);
  });

  it('lässt sich mit zufälligen Schlüsseln vom Browser entschlüsseln', async () => {
    const body = await encryptPayload(encoder.encode('{"title":"Abholbereit"}'), {
      p256dh: RFC.uaPublic,
      auth: RFC.auth,
    });
    // Header: Salt (16) + Record-Größe 4096 + Länge der Schlüssel-ID (65)
    expect(new DataView(body.buffer).getUint32(16)).toBe(4096);
    expect(body[20]).toBe(65);
    expect(await decrypt(body, RFC.uaPrivate, RFC.uaPublic, RFC.auth)).toBe('{"title":"Abholbereit"}');
  });
});

describe('vapidAuthorization', () => {
  it('erzeugt ein gültiges ES256-JWT für die Origin des Push-Dienstes', async () => {
    const keys = await generateVapidKeys();
    expect(base64UrlDecode(keys.publicKey)).toHaveLength(65);
    const now = Date.parse('2026-12-12T12:00:00Z');
    const header = await vapidAuthorization(
      'https://fcm.googleapis.com/fcm/send/abc',
      keys,
      'https://druck.test',
      now,
    );

    const match = /^vapid t=([^,]+), k=(.+)$/.exec(header);
    expect(match).not.toBeNull();
    const [jwt = '', k] = [match?.[1], match?.[2]];
    expect(k).toBe(keys.publicKey);
    const [head = '', claims = '', signature = ''] = jwt.split('.');
    expect(JSON.parse(decoder.decode(base64UrlDecode(head)))).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(decoder.decode(base64UrlDecode(claims)))).toEqual({
      aud: 'https://fcm.googleapis.com',
      exp: now / 1000 + 12 * 3600,
      sub: 'https://druck.test',
    });

    const publicKey = await crypto.subtle.importKey(
      'raw',
      base64UrlDecode(keys.publicKey),
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const valid = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      base64UrlDecode(signature),
      encoder.encode(`${head}.${claims}`),
    );
    expect(valid).toBe(true);
  });
});
