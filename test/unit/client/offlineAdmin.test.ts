import { describe, expect, it } from 'vitest';
import {
  forgetAuthStatus,
  rememberAuthStatus,
  rememberedAuthStatus,
  type StatusStore,
} from '../../../src/client/lib/offlineAdmin';
import type { AuthStatus } from '../../../src/shared/schemas';

function memoryStore(initial: Record<string, string> = {}): StatusStore & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => void (data[key] = value),
    removeItem: (key) => void delete data[key],
  };
}

const admin: AuthStatus = {
  authenticated: true,
  user: { id: 1, name: 'Admin', role: 'admin', permissions: [] },
  setup_required: false,
  language: 'de',
  default_language: 'en',
};
const friend: AuthStatus = {
  ...admin,
  user: { id: 2, name: 'Max', role: 'user', permissions: [] },
  language: null,
};
const signedOut: AuthStatus = { ...admin, authenticated: false, user: null, language: null };

describe('offline start for admins', () => {
  it('keeps the last status of a signed-in admin', () => {
    const store = memoryStore();
    rememberAuthStatus(admin, store);
    expect(rememberedAuthStatus(store)).toEqual(admin);
  });

  it('keeps nothing for friends: they start offline as before', () => {
    const store = memoryStore();
    rememberAuthStatus(friend, store);
    expect(store.data).toEqual({});
    expect(rememberedAuthStatus(store)).toBeNull();
  });

  it('forgets the admin when somebody else signs in on the device, or nobody is signed in', () => {
    for (const next of [friend, signedOut]) {
      const store = memoryStore();
      rememberAuthStatus(admin, store);
      rememberAuthStatus(next, store);
      expect(rememberedAuthStatus(store), next.user?.name ?? 'signed out').toBeNull();
    }
  });

  it('forgets on sign-out', () => {
    const store = memoryStore();
    rememberAuthStatus(admin, store);
    forgetAuthStatus(store);
    expect(rememberedAuthStatus(store)).toBeNull();
  });

  it('takes nothing from the store that is not the status of an admin', () => {
    const stored = (value: unknown) =>
      rememberedAuthStatus(memoryStore({ 'offline-admin': JSON.stringify(value) }));
    expect(stored(friend)).toBeNull();
    expect(stored({ ...admin, user: null })).toBeNull();
    expect(stored({ ...admin, authenticated: false })).toBeNull();
    expect(stored({ ...admin, user: { id: '1', name: 'Admin', role: 'admin' } })).toBeNull();
    expect(stored({ ...admin, default_language: 'fr' })).toBeNull();
    expect(stored({ ...admin, language: 'fr' })).toBeNull();
    expect(stored('admin')).toBeNull();
    expect(rememberedAuthStatus(memoryStore({ 'offline-admin': '{broken' }))).toBeNull();
    expect(rememberedAuthStatus(memoryStore())).toBeNull();
    // Only the fields the app knows come back.
    expect(stored({ ...admin, extra: 1 })).toEqual(admin);
  });

  it('works without a store (private mode, tests in Node)', () => {
    expect(() => rememberAuthStatus(admin, null)).not.toThrow();
    expect(rememberedAuthStatus(null)).toBeNull();
    expect(() => forgetAuthStatus(null)).not.toThrow();
  });
});
