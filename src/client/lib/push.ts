// Web Push in the browser: get permission, create the subscription at the push service and report it to the server, unsubscribe.
// The service worker (public/push-sw.js) shows the notifications.

import { useCallback, useEffect, useState } from 'react';
import { api } from '../api/client';
import { PUSH_RESTORE_KEY } from '../startWatchdog';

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

/** Asks for permission (must come from a click) and registers the device. */
export async function enablePush(): Promise<PushState> {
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
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) {
    await api.pushUnsubscribe(sub.endpoint).catch(() => undefined);
    await sub.unsubscribe();
  }
  return 'off';
}

/**
 * On app start: report an existing subscription again (it always belongs to the signed-in person, and the server
 * may have removed it after an error). After a repair of the start watchdog, which took the subscription with the
 * service worker, subscribe again with the permission granted before. Never asks for permission.
 */
export async function syncPush(): Promise<void> {
  const restore = takePushRestore();
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) await api.pushSubscribe(subscriptionBody(sub));
  else if (restore) await resubscribe();
}

/**
 * Whether the start watchdog (startWatchdog.ts) unregistered a service worker that had a push subscription; read
 * once: one attempt to subscribe again, after that the switch in the settings shows that push is off.
 */
function takePushRestore(): boolean {
  try {
    const set = localStorage.getItem(PUSH_RESTORE_KEY) !== null;
    localStorage.removeItem(PUSH_RESTORE_KEY);
    return set;
  } catch {
    return false;
  }
}

/** Subscribes the device again with the permission it has, once the app's service worker is active. */
async function resubscribe(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.ready;
  const key = urlBase64ToUint8Array(await api.pushKey());
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api.pushSubscribe(subscriptionBody(sub));
}

/** Signing out of the app: remove the device at the server so the next person does not get someone else's messages. */
export async function forgetPushDevice(): Promise<void> {
  const sub = await (await registration())?.pushManager.getSubscription();
  if (sub) await api.pushUnsubscribe(sub.endpoint).catch(() => undefined);
}

export function usePush() {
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
    enable: () => run(enablePush),
    disable: () => run(disablePush),
  };
}
