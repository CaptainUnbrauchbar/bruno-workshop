import { describe, expect, it } from 'vitest';
import { PIN_ITERATIONS, hashPin, verifyPin } from '../../src/worker/lib/pin';
import { hashSessionToken, looksLikeSessionToken, newSessionToken } from '../../src/worker/lib/session';

describe('PIN-Hash', () => {
  it('Format mit Iterationen und zufälligem Salt', async () => {
    const a = await hashPin('482913');
    const b = await hashPin('482913');
    expect(a).toMatch(
      new RegExp(`^pbkdf2-sha256\\$${PIN_ITERATIONS}\\$[A-Za-z0-9_-]{22}\\$[A-Za-z0-9_-]{43}$`),
    );
    expect(a).not.toBe(b);
  });

  it('prüft richtig und falsch', async () => {
    const stored = await hashPin('482913');
    expect(await verifyPin('482913', stored)).toBe(true);
    expect(await verifyPin('482914', stored)).toBe(false);
    expect(await verifyPin('', stored)).toBe(false);
  });

  it('andere Iterationszahl im Hash wird berücksichtigt', async () => {
    const stored = await hashPin('1234', 1000);
    expect(stored).toContain('$1000$');
    expect(await verifyPin('1234', stored)).toBe(true);
  });

  it('kaputte oder fremde Hashes sind nie gültig', async () => {
    for (const stored of [
      '',
      'klartext',
      'pbkdf2-sha256$abc$x$y',
      'pbkdf2-sha256$999999$AA$AA',
      'md5$1$a$b',
    ]) {
      expect(await verifyPin('1234', stored), stored).toBe(false);
    }
  });

  it('Unicode-PINs werden normalisiert (NFC)', async () => {
    const stored = await hashPin('Bär1');
    expect(await verifyPin('Bär1', stored)).toBe(true);
  });
});

describe('Session-Token', () => {
  it('43 Zeichen base64url, Hash deterministisch', async () => {
    const token = newSessionToken();
    expect(looksLikeSessionToken(token)).toBe(true);
    expect(looksLikeSessionToken('zu-kurz')).toBe(false);
    expect(await hashSessionToken(token)).toBe(await hashSessionToken(token));
    expect(await hashSessionToken(token)).not.toBe(token);
  });
});

describe('loginRateKey', () => {
  it('IPv4 bleibt, IPv6 je /64, IPv4-mapped wird IPv4', async () => {
    const { loginRateKey } = await import('../../src/worker/services/loginAttempts');
    expect(loginRateKey('203.0.113.7')).toBe('203.0.113.7');
    expect(loginRateKey('2001:db8:1:2::1')).toBe('2001:db8:1:2::/64');
    expect(loginRateKey('2001:0DB8:0001:0002:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
    expect(loginRateKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(loginRateKey('::ffff:192.0.2.1')).toBe('192.0.2.1');
    expect(loginRateKey('64:ff9b::192.0.2.1')).toBe('64:ff9b:0:0::/64');
    expect(loginRateKey('kaputt::a::b')).toBe('kaputt::a::b');
    expect(loginRateKey('local')).toBe('local');
  });

  it('Wartezeit lesbar', async () => {
    const { API_MESSAGES } = await import('../../src/shared/i18n/api');
    const { wait } = API_MESSAGES.de.errors;
    expect(wait(30)).toBe('1 Minute');
    expect(wait(15 * 60)).toBe('15 Minuten');
    expect(wait(24 * 3600)).toBe('24 Stunden');
    expect(API_MESSAGES.en.errors.wait(15 * 60)).toBe('15 minutes');
  });
});
