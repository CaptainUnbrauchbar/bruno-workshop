// Web Push in the browser: get permission, create the subscription at the push service and report it to the server, unsubscribe.
// The service worker (public/push-sw.js) shows the notifications.

import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { PUSH_OWNER_KEY, PUSH_RESTORE_KEY } from '../startWatchdog';

export type PushState =
  | 'unsupported' // browser cannot do Web Push
  | 'ios-install' // iPhone/iPad: only works in the installed app (home screen)
  | 'no-worker' // service worker missing (e.g. in development mode)
  | 'denied' // notifications blocked in the browser
  | 'off'
  | 'on';

const isIos = () =>
  /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

function sameKey(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const left = new Uint8Array(a);
  return left.length === b.length && left.every((v, i) => v === b[i]);
}

async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return (await navigator.serviceWorker.getRegistration()) ?? null;
}

export async function pushState(): Promise<PushState> {
  if (!('PushManager' in window) || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return isIos() && !isStandalone() ? 'ios-install' : 'unsupported';
  }
  const reg = await registration();
  if (!reg) return 'no-worker';
  if (Notification.permission === 'denied') return 'denied';
  const sub = await reg.pushManager.getSubscription();
  return sub && Notification.permission === 'granted' ? 'on' : 'off';
}

function subscriptionBody(sub: PushSubscription) {
  const json = sub.toJSON();
  return { endpoint: sub.endpoint, keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' } };
}

// localStorage, never throwing (storage blocked: then a repair of the start watchdog leaves push off).
function stored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // See above.
  }
}

/**
 * Asks for permission (must come from a click) and registers the device for `ownerId`, the signed-in person (noted
 * for the start watchdog: after its repair only that person's subscription is made again).
 */
export async function enablePush(ownerId: number | null = null): Promise<PushState> {
  const reg = await registration();
  if (!reg) return 'no-worker';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off';
  const key = urlBase64ToUint8Array(await api.pushKey());
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api.pushSubscribe(subscriptionBody(sub));
  store(PUSH_OWNER_KEY, ownerId === null ? null : String(ownerId));
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) {
    await api.pushUnsubscribe(sub.endpoint).catch(() => undefined);
    await sub.unsubscribe();
  }
  store(PUSH_OWNER_KEY, null);
  store(PUSH_RESTORE_KEY, null);
  return 'off';
}

/**
 * On app start for the signed-in person `userId`: report an existing subscription again (it always belongs to the
 * signed-in person, and the server may have removed it after an error). After a repair of the start watchdog, which
 * took the subscription with the service worker, subscribe again with the permission granted before – only for the
 * person it belonged to (the note holds their id). Never asks for permission; a refusal stays quiet and the note
 * stays for the next start.
 */
export async function syncPush(userId: number): Promise<void> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) {
    await api.pushSubscribe(subscriptionBody(sub));
    store(PUSH_OWNER_KEY, String(userId));
    store(PUSH_RESTORE_KEY, null);
    return;
  }
  if (stored(PUSH_RESTORE_KEY) !== String(userId)) return;
  try {
    await resubscribe();
  } catch {
    // Refused (a browser that wants a tap first) or no connection: the switch in the settings shows push off.
    return;
  }
  store(PUSH_OWNER_KEY, String(userId));
  store(PUSH_RESTORE_KEY, null);
}

/** Subscribes the device again with the permission it has, once the app's service worker is active. */
async function resubscribe(): Promise<void> {
  if (!('serviceWorker' in navigator)) throw new Error('no service worker');
  const reg = await navigator.serviceWorker.ready;
  const key = urlBase64ToUint8Array(await api.pushKey());
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api.pushSubscribe(subscriptionBody(sub));
}

/** Signing out of the app: remove the device at the server so the next person does not get someone else's messages. */
export async function forgetPushDevice(): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) await api.pushUnsubscribe(sub.endpoint).catch(() => undefined);
  store(PUSH_OWNER_KEY, null);
}

/** `ownerId`: the signed-in person, for whom switching on registers the device. */
export function usePush(ownerId: number | null = null) {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void pushState().then((s) => !cancelled && setState(s));
    return () => {
      cancelled = true;
    };
  }, []);

  const run = useCallback(async (action: () => Promise<PushState>) => {
    setBusy(true);
    try {
      setState(await action());
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    state,
    busy,
    enable: () => run(() => enablePush(ownerId)),
    disable: () => run(disablePush),
  };
}
