// Hash and verify PINs (PBKDF2-SHA256 via WebCrypto). Without imports so that it runs the same in the worker and in Node
// (scripts/create-user.ts).
//
// Format: "pbkdf2-sha256$<iterations>$<salt base64url>$<hash base64url>". The iterations are stored in the hash
// so that they can be raised later. 10 000 is deliberately moderate: the free plan allows 10 ms of CPU
// per request, and PINs have little entropy anyway – the real protection is the login lockout.

export const PIN_ITERATIONS = 10_000;
const SCHEME = 'pbkdf2-sha256';
/** Cloudflare Workers' upper limit for PBKDF2. */
const MAX_ITERATIONS = 100_000;

const encoder = new TextEncoder();

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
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

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>, iterations: number): Promise<Uint8Array> {
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(pin.normalize('NFC')),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    256,
  );
  return new Uint8Array(bits);
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export async function hashPin(pin: string, iterations = PIN_ITERATIONS): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(pin, salt, iterations);
  return `${SCHEME}$${iterations}$${toBase64Url(salt)}$${toBase64Url(hash)}`;
}

export async function verifyPin(pin: string, stored: string): Promise<boolean> {
  const [scheme, iterationText, saltText, hashText, extra] = stored.split('$');
  if (scheme !== SCHEME || !iterationText || !saltText || !hashText || extra !== undefined) return false;
  const iterations = Number(iterationText);
  if (!Number.isInteger(iterations) || iterations < 1 || iterations > MAX_ITERATIONS) return false;
  const salt = fromBase64Url(saltText);
  const expected = fromBase64Url(hashText);
  if (!salt || !expected) return false;
  return equalBytes(await derive(pin, salt, iterations), expected);
}

const DUMMY_SALT = new Uint8Array(16);

/** For unknown names: same compute time as a real check, so the response time does not reveal names. */
export async function burnPinCheck(pin: string): Promise<void> {
  await derive(pin, DUMMY_SALT, PIN_ITERATIONS);
}
