// Session token with WebCrypto. Without Hono so that an MCP endpoint can use it too.
//
// The cookie holds a random token (32 bytes). D1 (`sessions`) holds only its SHA-256: a leak of the
// database reveals no valid cookies. Signing out, a new PIN or deactivation deletes the rows.

export const SESSION_COOKIE = 'pq_session';
export const SESSION_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;
/** Sliding expiry: if the session is older, the device gets the full 180 days on the next request. */
export const SESSION_RENEW_AFTER_SECONDS = 24 * 60 * 60;

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function newSessionToken(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashSessionToken(token: string): Promise<string> {
  return toBase64Url(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(token))));
}

/** Plausibility check before the DB access (43 characters base64url). */
export function looksLikeSessionToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}
