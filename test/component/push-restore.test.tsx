// After a repair of the start watchdog, which unregistered the service worker and with it the push subscription, the
// app subscribes the device again on its next start (syncPush, src/client/lib/push.ts) – once, and only with the
// permission granted before; it never asks.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../../src/client/api/client';
import { syncPush } from '../../src/client/lib/push';
import { PUSH_RESTORE_KEY } from '../../src/client/startWatchdog';

const SUBSCRIPTION = {
  endpoint: 'https://push.example.net/device-1',
  toJSON: () => ({ keys: { p256dh: 'p', auth: 'a' } }),
};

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
    vi.spyOn(api, 'pushKey').mockResolvedValue('BAAA');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('subscribes the device again with the permission it has, and reports it', async () => {
    const { storage, subscribe } = browser({ permission: 'granted', existing: false });
    storage.setItem(PUSH_RESTORE_KEY, '1');
    await syncPush();
    expect(subscribe).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledWith({
      endpoint: SUBSCRIPTION.endpoint,
      keys: { p256dh: 'p', auth: 'a' },
    });
    // One attempt only.
    expect(storage.getItem(PUSH_RESTORE_KEY)).toBeNull();
    await syncPush();
    expect(subscribe).toHaveBeenCalledOnce();
  });

  it('without the note, a device without a subscription stays off', async () => {
    const { subscribe } = browser({ permission: 'granted', existing: false });
    await syncPush();
    expect(subscribe).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it('without the permission it never subscribes, and the note is gone', async () => {
    const { storage, subscribe } = browser({ permission: 'default', existing: false });
    storage.setItem(PUSH_RESTORE_KEY, '1');
    await syncPush();
    expect(subscribe).not.toHaveBeenCalled();
    expect(storage.getItem(PUSH_RESTORE_KEY)).toBeNull();
  });

  it('a subscription that exists is reported as before, not made anew', async () => {
    const { storage, subscribe } = browser({ permission: 'granted', existing: true });
    storage.setItem(PUSH_RESTORE_KEY, '1');
    await syncPush();
    expect(subscribe).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledOnce();
  });
});
