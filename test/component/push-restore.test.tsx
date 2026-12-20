// After a repair of the start watchdog, which unregistered the service worker and with it the push subscription, the
// app subscribes the device again on its next start (syncPush, src/client/lib/push.ts): only for the person the
// subscription belonged to (the note holds their id), only with the permission granted before, never asking. The note
// goes only after a successful subscribe; a refusal stays quiet.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../src/client/api/client';
import { disablePush, syncPush } from '../../src/client/lib/push';
import { PUSH_OWNER_KEY, PUSH_RESTORE_KEY } from '../../src/client/startWatchdog';

const SUBSCRIPTION = {
  endpoint: 'https://push.example.net/device-1',
  toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } }),
  unsubscribe: () => Promise.resolve(true),
};
const ME = 7;

function browser(options: { permission: NotificationPermission; existing: boolean }) {
  const storage = window.localStorage;
  const subscribe = vi.fn(() => Promise.resolve(SUBSCRIPTION));
  const pushManager = {
    getSubscription: () => Promise.resolve(options.existing ? SUBSCRIPTION : null),
    subscribe,
  };
  const registration = { pushManager };
  vi.stubGlobal('Notification', { permission: options.permission });
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: () => Promise.resolve(registration),
      ready: Promise.resolve(registration),
    },
  });
  return { storage, subscribe };
}

describe('push after a repair of the start watchdog', () => {
  let report: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    report = vi.spyOn(api, 'pushSubscribe').mockResolvedValue(undefined as never);
    vi.spyOn(api, 'pushUnsubscribe').mockResolvedValue(undefined as never);
    vi.spyOn(api, 'pushKey').mockResolvedValue('BAAA');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('subscribes the device again for the same person, reports it, and only then drops the note', async () => {
    const { storage, subscribe } = browser({ permission: 'granted', existing: false });
    storage.setItem(PUSH_RESTORE_KEY, String(ME));
    await syncPush(ME);
    expect(subscribe).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledWith({
      endpoint: SUBSCRIPTION.endpoint,
      keys: { p256dh: 'p', auth: 'a' },
    });
    expect(storage.getItem(PUSH_RESTORE_KEY)).toBeNull();
    expect(storage.getItem(PUSH_OWNER_KEY)).toBe(String(ME));
  });

  it('never for another person: their note stays for them', async () => {
    const { storage, subscribe } = browser({ permission: 'granted', existing: false });
    storage.setItem(PUSH_RESTORE_KEY, '8');
    await syncPush(ME);
    expect(subscribe).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
    expect(storage.getItem(PUSH_RESTORE_KEY)).toBe('8');
  });

  it('a refused subscribe stays quiet and keeps the note for the next start', async () => {
    const { storage, subscribe } = browser({ permission: 'granted', existing: false });
    subscribe.mockRejectedValueOnce(new Error('NotAllowedError'));
    storage.setItem(PUSH_RESTORE_KEY, String(ME));
    await expect(syncPush(ME)).resolves.toBeUndefined();
    expect(report).not.toHaveBeenCalled();
    expect(storage.getItem(PUSH_RESTORE_KEY)).toBe(String(ME));
  });

  it('without the note, a device without a subscription stays off', async () => {
    const { subscribe } = browser({ permission: 'granted', existing: false });
    await syncPush(ME);
    expect(subscribe).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('without the permission it never subscribes', async () => {
    const { storage, subscribe } = browser({ permission: 'default', existing: false });
    storage.setItem(PUSH_RESTORE_KEY, String(ME));
    await syncPush(ME);
    expect(subscribe).not.toHaveBeenCalled();
  });

  it('a subscription that exists is reported as before and names its owner for the watchdog', async () => {
    const { storage, subscribe } = browser({ permission: 'granted', existing: true });
    storage.setItem(PUSH_RESTORE_KEY, String(ME));
    await syncPush(ME);
    expect(subscribe).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledOnce();
    expect(storage.getItem(PUSH_OWNER_KEY)).toBe(String(ME));
    expect(storage.getItem(PUSH_RESTORE_KEY)).toBeNull();
  });

  it('switching push off forgets the owner and the note', async () => {
    const { storage } = browser({ permission: 'granted', existing: true });
    storage.setItem(PUSH_OWNER_KEY, String(ME));
    storage.setItem(PUSH_RESTORE_KEY, String(ME));
    await disablePush();
    expect(storage.getItem(PUSH_OWNER_KEY)).toBeNull();
    expect(storage.getItem(PUSH_RESTORE_KEY)).toBeNull();
  });
});
