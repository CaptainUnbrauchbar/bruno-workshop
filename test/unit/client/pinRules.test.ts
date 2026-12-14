import { describe, expect, it } from 'vitest';
import { isValidPin, pinMin, userPinIssue } from '../../../src/client/lib/pinRules';
import { ADMIN_PIN_MIN, PIN_MAX, PIN_MIN } from '../../../src/shared/jobs';

describe('PIN rules of the client', () => {
  it('admins need the longer secret, friends keep the short PIN', () => {
    expect(pinMin('user')).toBe(PIN_MIN);
    expect(pinMin('admin')).toBe(ADMIN_PIN_MIN);
    expect(ADMIN_PIN_MIN).toBeGreaterThan(PIN_MIN);
  });

  it('own PIN: length by role, no whitespace', () => {
    expect(isValidPin('1234', 'user')).toBe(true);
    expect(isValidPin('123', 'user')).toBe(false);
    expect(isValidPin('1234567', 'admin')).toBe(false);
    expect(isValidPin('12345678', 'admin')).toBe(true);
    expect(isValidPin('correct horse', 'admin')).toBe(false);
    expect(isValidPin('x'.repeat(PIN_MAX), 'admin')).toBe(true);
    expect(isValidPin('x'.repeat(PIN_MAX + 1), 'user')).toBe(false);
  });

  it('new account: a PIN is always needed, as long as the role asks', () => {
    expect(userPinIssue('', 'user', null)).toBe('length');
    expect(userPinIssue('1234', 'user', null)).toBeNull();
    expect(userPinIssue('123456', 'admin', null)).toBe('length');
    expect(userPinIssue('12345678', 'admin', null)).toBeNull();
  });

  it('existing account: an empty PIN means unchanged', () => {
    expect(userPinIssue('', 'user', 'user')).toBeNull();
    expect(userPinIssue('', 'admin', 'admin')).toBeNull();
    expect(userPinIssue('', 'user', 'admin')).toBeNull();
    expect(userPinIssue('123', 'user', 'user')).toBe('length');
    expect(userPinIssue('1234', 'user', 'admin')).toBeNull();
  });

  it('a new PIN for an admin needs the longer length', () => {
    expect(userPinIssue('123456', 'admin', 'admin')).toBe('length');
    expect(userPinIssue('12345678', 'admin', 'admin')).toBeNull();
  });

  it('promoting to admin needs a new PIN in the same step', () => {
    expect(userPinIssue('', 'admin', 'user')).toBe('required');
    expect(userPinIssue('123456', 'admin', 'user')).toBe('length');
    expect(userPinIssue('12345678', 'admin', 'user')).toBeNull();
  });
});
