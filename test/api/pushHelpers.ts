// Web push in the API tests: a browser's keys, decrypting what the Worker sends, subscribing and a push service.
import { call, stubOutbound } from './helpers';

// Public key and auth secret of a browser (test vector from RFC 8291).
export const KEYS = {
  p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
  auth: 'BTBZMqHH6r4Tts7J_aSIgg',
};
// The browser's matching private key (also RFC 8291, appendix A): for decrypting in the test.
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

/** Decrypts a push message (RFC 8291, aes128gcm) as the browser does and returns the JSON. */
export async function decryptPush(body: Uint8Array): Promise<Record<string, unknown>> {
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
  // As in lib/webpush.ts: the Workers types call the field `$public`, workerd understands `public`.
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
  // Padding: delimiter 0x02, then zeros
  const end = plain.lastIndexOf(2);
  return JSON.parse(new TextDecoder().decode(plain.slice(0, end))) as Record<string, unknown>;
}

export const subscribe = (cookie: string, endpoint: string) =>
  call('/api/push/subscriptions', { method: 'POST', cookie, body: { endpoint, keys: KEYS } });

/** Push service: `/gone` has expired, `/down` is broken, everything else accepts. */
export const pushService = () =>
  stubOutbound(({ url }) => {
    if (url.endsWith('/gone')) return new Response(null, { status: 410 });
    if (url.endsWith('/down')) return new Response(null, { status: 500 });
    return new Response(null, { status: 201 });
  });
