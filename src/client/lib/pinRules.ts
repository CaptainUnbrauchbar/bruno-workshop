// Rules for setting a PIN in the client, the same as in the worker (services/users.ts, routes/auth.ts): admins
// reach the inventory and every request, so their PIN or password needs ADMIN_PIN_MIN characters; friends keep
// the short one. DOM-free.

import { ADMIN_PIN_MIN, PIN_MAX, PIN_MIN, type Role } from '../../shared/jobs';

/** Smallest length of a PIN for an account of this role. */
export function pinMin(role: Role): number {
  return role === 'admin' ? ADMIN_PIN_MIN : PIN_MIN;
}

/** A new own PIN (PinSheet): long enough for the role, not too long, no whitespace. */
export function isValidPin(pin: string, role: Role): boolean {
  return pin.length >= pinMin(role) && pin.length <= PIN_MAX && !/\s/.test(pin);
}

export type UserPinIssue = 'required' | 'length';

/**
 * What is wrong with the PIN in the user form of an admin (UserSheet), or `null`.
 *
 * `previousRole` is the role before the edit, `null` for a new account. An empty `pin` on an existing account
 * means "unchanged" – except when the account becomes an admin: only the hash of the current PIN is stored, its
 * length is unknown, so the promotion needs a new one in the same step.
 */
export function userPinIssue(pin: string, role: Role, previousRole: Role | null): UserPinIssue | null {
  if (pin === '' && previousRole !== null) {
    return role === 'admin' && previousRole !== 'admin' ? 'required' : null;
  }
  return pin.length < pinMin(role) || pin.length > PIN_MAX ? 'length' : null;
}
