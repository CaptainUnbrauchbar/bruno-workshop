// Session-Token und Passwortvergleich mit WebCrypto. Ohne Hono, damit auch ein MCP-Endpunkt es nutzen kann.
//
// Token: base64url(JSON { iat, exp }) + "." + base64url(HMAC-SHA256(payload)). Der HMAC-Schlüssel wird per
// HKDF aus APP_PASSWORD abgeleitet: Ein neues Passwort macht alle bestehenden Sessions ungültig.

export const SESSION_COOKIE = 'inv_session';
export const SESSION_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;
/** Gleitende Verlängerung: Ist die Session älter, bekommt das Gerät bei der nächsten Anfrage ein neues Cookie. */
export const SESSION_RENEW_AFTER_SECONDS = 24 * 60 * 60;

const encoder = new TextEncoder();

export interface SessionPayload {
  iat: number;
  exp: number;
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

// Schlüsselableitung nur einmal je Passwort (Isolate-weit).
let cachedKey: { password: string; key: Promise<CryptoKey> } | null = null;

function sessionKey(password: string): Promise<CryptoKey> {
  if (cachedKey?.password !== password) {
    const key = crypto.subtle
      .importKey('raw', encoder.encode(password), 'HKDF', false, ['deriveKey'])
      .then((material) =>
        crypto.subtle.deriveKey(
          {
            name: 'HKDF',
            hash: 'SHA-256',
            salt: encoder.encode('werkstatt-inventar'),
            info: encoder.encode('session-v1'),
          },
          material,
          { name: 'HMAC', hash: 'SHA-256', length: 256 },
          false,
          ['sign', 'verify'],
        ),
      );
    cachedKey = { password, key };
  }
  return cachedKey.key;
}

export async function createSessionToken(password: string, nowSeconds = Math.floor(Date.now() / 1000)) {
  const payload: SessionPayload = { iat: nowSeconds, exp: nowSeconds + SESSION_MAX_AGE_SECONDS };
  const body = toBase64Url(encoder.encode(JSON.stringify(payload)));
  const signature = await crypto.subtle.sign('HMAC', await sessionKey(password), encoder.encode(body));
  return `${body}.${toBase64Url(new Uint8Array(signature))}`;
}

/** Prüft Signatur (zeitkonstant über `crypto.subtle.verify`) und Ablauf; liefert die Nutzdaten oder `null`. */
export async function verifySessionToken(
  password: string,
  token: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<SessionPayload | null> {
  const [body, signature, extra] = token.split('.');
  if (!body || !signature || extra !== undefined) return null;
  const signatureBytes = fromBase64Url(signature);
  if (!signatureBytes) return null;
  const valid = await crypto.subtle.verify(
    'HMAC',
    await sessionKey(password),
    signatureBytes,
    encoder.encode(body),
  );
  if (!valid) return null;
  const payloadBytes = fromBase64Url(body);
  if (!payloadBytes) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(payloadBytes)) as Partial<SessionPayload>;
    if (typeof payload.iat !== 'number' || typeof payload.exp !== 'number' || payload.exp <= nowSeconds)
      return null;
    return { iat: payload.iat, exp: payload.exp };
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
