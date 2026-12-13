// Session-Token, Schlüsselableitung und Geheimnisvergleich mit WebCrypto. Ohne Hono, damit auch ein
// MCP-Endpunkt es nutzen kann.
//
// Token: base64url(JSON { iat, exp, v }) + "." + base64url(HMAC-SHA256(payload)). Der HMAC-Schlüssel wird per
// HKDF aus SESSION_SECRET abgeleitet, nicht aus dem Passwort: Wer das Passwort rät, kann damit kein Cookie
// signieren, und ein erbeutetes Cookie verrät das Passwort nicht. `v` ist die Version des gültigen Passworts
// (services/auth.ts); der Aufrufer vergleicht sie, damit ein neues Passwort alte Sessions ungültig macht.

export const SESSION_COOKIE = 'inv_session';
export const SESSION_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;
/** Gleitende Verlängerung: Ist die Session älter, bekommt das Gerät bei der nächsten Anfrage ein neues Cookie. */
export const SESSION_RENEW_AFTER_SECONDS = 24 * 60 * 60;
/** Kürzere Secrets lehnt die API ab (503): 32 Zeichen Base64 sind 192 Bit. */
export const SESSION_SECRET_MIN_LENGTH = 32;

const SESSION_KEY_INFO = 'session-v2';

const encoder = new TextEncoder();

export interface SessionPayload {
  iat: number;
  exp: number;
  /** Version des Passworts, mit dem die Session entstand. */
  v: string;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (text.length % 4)) % 4);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

// Schlüsselableitung nur einmal je Secret und Zweck (Isolate-weit). Die Grenze hält den Cache klein, wenn
// Tests die App mit wechselnden Secrets aufrufen.
const keyCache = new Map<string, Promise<CryptoKey>>();
const KEY_CACHE_LIMIT = 16;

/** HMAC-Schlüssel aus dem Secret; `info` trennt die Verwendungszwecke voneinander. */
function derivedKey(secret: string, info: string): Promise<CryptoKey> {
  const cacheKey = `${info}\n${secret}`;
  let key = keyCache.get(cacheKey);
  if (!key) {
    if (keyCache.size >= KEY_CACHE_LIMIT) keyCache.clear();
    key = crypto.subtle
      .importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey'])
      .then((material) =>
        crypto.subtle.deriveKey(
          {
            name: 'HKDF',
            hash: 'SHA-256',
            salt: encoder.encode('werkstatt-inventar'),
            info: encoder.encode(info),
          },
          material,
          { name: 'HMAC', hash: 'SHA-256', length: 256 },
          false,
          ['sign', 'verify'],
        ),
      );
    keyCache.set(cacheKey, key);
  }
  return key;
}

/** HMAC-SHA256 über `value` mit einem aus `secret` abgeleiteten Schlüssel, als base64url. */
export async function keyedHash(secret: string, purpose: string, value: string): Promise<string> {
  const signature = await crypto.subtle.sign(
    'HMAC',
    await derivedKey(secret, purpose),
    encoder.encode(value),
  );
  return toBase64Url(new Uint8Array(signature));
}

/** SHA-256 als base64url (ohne Schlüssel), z. B. für zufällige API-Tokens. */
export async function sha256Base64Url(value: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

/** Zufallswert als base64url, z. B. als Salt. */
export function randomToken(bytes = 16): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(bytes)));
}

export async function createSessionToken(
  secret: string,
  version: string,
  nowSeconds = Math.floor(Date.now() / 1000),
) {
  const payload: SessionPayload = { iat: nowSeconds, exp: nowSeconds + SESSION_MAX_AGE_SECONDS, v: version };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  return `${body}.${await keyedHash(secret, SESSION_KEY_INFO, body)}`;
}

/**
 * Prüft Signatur (zeitkonstant über `crypto.subtle.verify`) und Ablauf; liefert die Nutzdaten oder `null`.
 * Ob `v` noch zum gültigen Passwort passt, prüft der Aufrufer.
 */
export async function verifySessionToken(
  secret: string,
  token: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<SessionPayload | null> {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  const signatureBytes = fromBase64Url(signature);
  if (!signatureBytes) return null;
  const valid = await crypto.subtle.verify(
    'HMAC',
    await derivedKey(secret, SESSION_KEY_INFO),
    signatureBytes,
    encoder.encode(body),
  );
  if (!valid) return null;
  const payloadBytes = fromBase64Url(body);
  if (!payloadBytes) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<SessionPayload>;
    if (
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number' ||
      typeof payload.v !== 'string' ||
      payload.exp <= nowSeconds
    )
      return null;
    return { iat: payload.iat, exp: payload.exp, v: payload.v };
  } catch {
    return null;
  }
}

/** Vergleicht zwei Geheimnisse zeitkonstant: erst SHA-256, dann XOR über die gleich langen Hashes. */
export async function secretsMatch(given: string, expected: string): Promise<boolean> {
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(given)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
