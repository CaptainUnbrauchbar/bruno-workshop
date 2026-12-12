// Web Push ohne Bibliothek, nur mit WebCrypto: VAPID (RFC 8292, JWT mit ES256) und Verschlüsselung der
// Nachricht nach RFC 8291 (Content-Encoding aes128gcm, RFC 8188). Kein Hono-Import.

const encoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlDecode(text: string): Uint8Array<ArrayBuffer> {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------
// Schlüssel
// ---------------------------------------------------------------------------------------------------------

export interface VapidKeys {
  /** Öffentlicher Schlüssel, unkomprimierter P-256-Punkt (65 Byte), base64url – applicationServerKey im Browser. */
  publicKey: string;
  /** Privater Schlüssel als JWK. */
  privateJwk: JsonWebKey;
}

export async function generateVapidKeys(): Promise<VapidKeys> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const raw = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
  const privateJwk = (await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey;
  return { publicKey: base64UrlEncode(raw), privateJwk };
}

/** Privaten P-256-Schlüssel aus rohem `d` und öffentlichem Punkt bauen (für Tests mit festen Schlüsseln). */
export function p256Jwk(privateKey: Uint8Array, publicKey: Uint8Array): JsonWebKey {
  return {
    kty: 'EC',
    crv: 'P-256',
    d: base64UrlEncode(privateKey),
    x: base64UrlEncode(publicKey.slice(1, 33)),
    y: base64UrlEncode(publicKey.slice(33, 65)),
    ext: true,
  };
}

// ---------------------------------------------------------------------------------------------------------
// VAPID (RFC 8292)
// ---------------------------------------------------------------------------------------------------------

/** `Authorization`-Header für einen Push-Dienst. `subject`: mailto:- oder https-Adresse des Betreibers. */
export async function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  subject: string,
  now = Date.now(),
): Promise<string> {
  const header = base64UrlEncode(encoder.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = base64UrlEncode(
    encoder.encode(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: Math.floor(now / 1000) + 12 * 60 * 60,
        sub: subject,
      }),
    ),
  );
  const key = await crypto.subtle.importKey(
    'jwk',
    { ...keys.privateJwk, key_ops: ['sign'] },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  // WebCrypto liefert die Signatur bereits als r‖s (64 Byte), wie JWS sie erwartet.
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    key,
    encoder.encode(`${header}.${claims}`),
  );
  const jwt = `${header}.${claims}.${base64UrlEncode(new Uint8Array(signature))}`;
  return `vapid t=${jwt}, k=${keys.publicKey}`;
}

// ---------------------------------------------------------------------------------------------------------
// Verschlüsselung (RFC 8291)
// ---------------------------------------------------------------------------------------------------------

export interface PushTarget {
  endpoint: string;
  /** Öffentlicher Schlüssel des Browsers (P-256, base64url). */
  p256dh: string;
  /** Auth-Secret des Browsers (16 Byte, base64url). */
  auth: string;
}

async function hkdf(
  salt: Uint8Array<ArrayBuffer>,
  ikm: Uint8Array<ArrayBuffer>,
  info: Uint8Array<ArrayBuffer>,
  length: number,
) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

/** Nur für Tests: feste Werte statt Zufall, um die Testvektoren aus RFC 8291 nachzurechnen. */
export interface EncryptOverrides {
  salt?: Uint8Array<ArrayBuffer>;
  /** Eigenes Schlüsselpaar des Servers (sonst je Nachricht neu erzeugt). */
  serverKeys?: { privateJwk: JsonWebKey; publicKey: Uint8Array<ArrayBuffer> };
}

const RECORD_SIZE = 4096;

/** Verschlüsselt eine Nachricht für ein Abo. Ergebnis ist der komplette Request-Body (Header + ein Record). */
export async function encryptPayload(
  plaintext: Uint8Array<ArrayBuffer>,
  target: Pick<PushTarget, 'p256dh' | 'auth'>,
  overrides: EncryptOverrides = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const uaPublic = base64UrlDecode(target.p256dh);
  const authSecret = base64UrlDecode(target.auth);
  const salt = overrides.salt ?? crypto.getRandomValues(new Uint8Array(16));

  let serverPrivate: CryptoKey;
  let serverPublic: Uint8Array<ArrayBuffer>;
  if (overrides.serverKeys) {
    serverPrivate = await crypto.subtle.importKey(
      'jwk',
      { ...overrides.serverKeys.privateJwk, key_ops: ['deriveBits'] },
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      ['deriveBits'],
    );
    serverPublic = overrides.serverKeys.publicKey;
  } else {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ])) as CryptoKeyPair;
    serverPrivate = pair.privateKey;
    serverPublic = new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
  }

  const uaKey = await crypto.subtle.importKey(
    'raw',
    uaPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    [],
  );
  // Standard-WebCrypto heißt das Feld `public`; die Workers-Typen nennen es `$public`, workerd versteht `public`.
  const ecdh = { name: 'ECDH', public: uaKey } as unknown as Parameters<typeof crypto.subtle.deriveBits>[0];
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits(ecdh, serverPrivate, 256));

  const keyInfo = concat(encoder.encode('WebPush: info\0'), uaPublic, serverPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);

  // Ein einziger Record: Klartext + Trennbyte 0x02 (letzter Record), ohne weiteres Padding.
  const padded = concat(plaintext, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, padded),
  );

  const header = new Uint8Array(16 + 4 + 1 + serverPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = serverPublic.length;
  header.set(serverPublic, 21);
  return concat(header, ciphertext);
}

// ---------------------------------------------------------------------------------------------------------
// Versand
// ---------------------------------------------------------------------------------------------------------

export interface PushOptions {
  /** Sekunden, die der Push-Dienst die Nachricht für ein Gerät ohne Verbindung aufhebt. */
  ttl?: number;
  /** Neuere Nachricht mit gleichem Topic ersetzt eine noch nicht zugestellte (nur [A-Za-z0-9_-], ≤ 32 Zeichen). */
  topic?: string;
  urgency?: 'very-low' | 'low' | 'normal' | 'high';
}

/** Schickt eine Nachricht an ein Abo. Liefert den HTTP-Status des Push-Dienstes (201 = angenommen). */
export async function sendPush(
  target: PushTarget,
  payload: string,
  keys: VapidKeys,
  subject: string,
  options: PushOptions = {},
): Promise<number> {
  const body = await encryptPayload(encoder.encode(payload), target);
  const headers: Record<string, string> = {
    Authorization: await vapidAuthorization(target.endpoint, keys, subject),
    'Content-Encoding': 'aes128gcm',
    'Content-Type': 'application/octet-stream',
    TTL: String(options.ttl ?? 86_400),
    Urgency: options.urgency ?? 'normal',
  };
  if (options.topic) headers.Topic = options.topic;
  const res = await fetch(target.endpoint, { method: 'POST', headers, body });
  // Body verwerfen, damit die Verbindung frei wird.
  await res.body?.cancel();
  return res.status;
}
