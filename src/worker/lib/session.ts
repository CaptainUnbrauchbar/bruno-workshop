// Session-Token mit WebCrypto. Ohne Hono, damit auch ein MCP-Endpunkt es nutzen kann.
//
// Das Cookie enthält ein zufälliges Token (32 Byte). In D1 (`sessions`) steht nur dessen SHA-256: Ein Leck der
// Datenbank verrät keine gültigen Cookies. Abmelden, neue PIN oder Deaktivieren löscht die Zeilen.

export const SESSION_COOKIE = 'pq_session';
export const SESSION_MAX_AGE_SECONDS = 180 * 24 * 60 * 60;
/** Gleitende Verlängerung: Ist die Session älter, bekommt das Gerät bei der nächsten Anfrage volle 180 Tage. */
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

/** Plausibilitätsprüfung vor dem DB-Zugriff (43 Zeichen base64url). */
export function looksLikeSessionToken(token: string): boolean {
  return /^[A-Za-z0-9_-]{43}$/.test(token);
}
