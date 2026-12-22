// Who watches the camera, as the app tells the bridge (`camera.viewers`, camera contract 1 section 2.3): the whole
// list after every `hello` and at every change, one entry per person, with a start that survives a short absence.
import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppChannelMessage, ViewerOffer } from '../../src/shared/realtimeCamera';
import { asBridge, bridgeToken } from './bridge/helpers';
import { call, json, loginAs, stubOutbound, USERS } from './helpers';

type Viewers = Extract<AppChannelMessage, { type: 'camera.viewers' }>['viewers'];

const T0 = Date.parse('2026-12-22T14:00:00Z');
const at = (seconds: number) => new Date(T0 + seconds * 1000).toISOString().replace('.000Z', 'Z');
const hub = () => env.BRIDGE_HUB.get(env.BRIDGE_HUB.idFromName('printer'));

beforeEach(() => {
  // Nothing is published here: the viewers wait, and no call goes to Realtime.
  stubOutbound(() => Response.json({ errorCode: 'unknown' }, { status: 400 }));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(T0);
});

const settle = async () => {
  await hub().snapshot();
  await new Promise((r) => setTimeout(r, 20));
};

/** The bridge's channel after its `hello`, and every list of viewers it was sent. */
async function connectBridge(token: string) {
  const res = await asBridge(token, '/api/bridge/channel', { headers: { Upgrade: 'websocket' } });
  const ws = res.webSocket!;
  const lists: Viewers[] = [];
  ws.addEventListener('message', (e) => {
    const message = JSON.parse(String(e.data)) as AppChannelMessage;
    if (message.type === 'camera.viewers') lists.push(message.viewers);
  });
  ws.accept();
  ws.send(JSON.stringify({ type: 'hello', contract: 1, bridge_version: '0.12.0', features: ['camera'] }));
  await settle();
  return { ws, lists };
}

async function watch(cookie: string, viewerId?: string): Promise<string> {
  const res = await call('/api/camera/viewers', {
    method: 'POST',
    cookie,
    body: { scope: { kind: 'printer' }, quality: '720p', ...(viewerId && { viewer_id: viewerId }) },
  });
  expect(res.status).toBe(200);
  await settle();
  return (await json<ViewerOffer>(res)).viewer_id;
}
const leave = async (cookie: string, id: string) => {
  expect((await call(`/api/camera/viewers/${id}`, { method: 'DELETE', cookie })).status).toBe(204);
  await settle();
};
const beat = async (cookie: string, id: string) => {
  expect((await call(`/api/camera/viewers/${id}/heartbeat`, { method: 'POST', cookie })).status).toBe(200);
  await settle();
};
const later = (seconds: number) => vi.setSystemTime(T0 + seconds * 1000);

const mayWatchPrinter = (userId: number) =>
  env.DB.prepare(`INSERT INTO user_permissions (user_id, permission) VALUES (?, 'camera.always')`)
    .bind(userId)
    .run();

const max = (since: string) => ({ id: `user:${USERS.max.id}`, name: 'Max', admin: false, since });
const admin = (since: string) => ({ id: `user:${USERS.admin.id}`, name: 'Admin', admin: true, since });

describe('camera.viewers', () => {
  it('is the whole list after hello and at every change, with who is an admin', async () => {
    await mayWatchPrinter(USERS.max.id);
    const token = await bridgeToken();
    const bridge = await connectBridge(token);
    expect(bridge.lists).toEqual([[]]);

    const maxCookie = await loginAs('max');
    const adminCookie = await loginAs('admin');
    const first = await watch(maxCookie);
    later(10);
    const second = await watch(adminCookie);
    expect(bridge.lists.slice(1)).toEqual([[max(at(0))], [max(at(0)), admin(at(10))]]);

    // A heartbeat and another quality change nothing; a bridge that comes back gets the list again.
    later(15);
    await beat(maxCookie, first);
    await watch(maxCookie, first);
    expect(bridge.lists).toHaveLength(3);
    const again = await connectBridge(token);
    expect(again.lists).toEqual([[max(at(0)), admin(at(10))]]);

    await leave(maxCookie, first);
    await leave(adminCookie, second);
    expect(again.lists.slice(1)).toEqual([[admin(at(10))], []]);
    again.ws.close();
  });

  it('has one entry for a person on several devices, gone with the last of them', async () => {
    const bridge = await connectBridge(await bridgeToken());
    const cookie = await loginAs('admin');
    const phone = await watch(cookie);
    later(5);
    const desk = await watch(cookie);
    await leave(cookie, phone);
    expect(bridge.lists).toEqual([[], [admin(at(0))]]);
    await leave(cookie, desk);
    expect(bridge.lists.at(-1)).toEqual([]);
    bridge.ws.close();
  });

  it('keeps the start of somebody who is back within 60 s, and remembers nobody after that', async () => {
    const bridge = await connectBridge(await bridgeToken());
    const cookie = await loginAs('admin');
    await leave(cookie, await watch(cookie));
    later(59);
    const back = await watch(cookie);
    expect(bridge.lists.at(-1)).toEqual([admin(at(0))]);

    await leave(cookie, back);
    later(59 + 60);
    await runDurableObjectAlarm(hub());
    const kept = await runInDurableObject(hub(), async (_, state) => [
      ...(await state.storage.list({ prefix: 'viewing' })).values(),
    ]);
    expect(JSON.stringify(kept)).not.toMatch(/user|"1"|since/);
    await watch(cookie);
    expect(bridge.lists.at(-1)).toEqual([admin(at(119))]);
    bridge.ws.close();
  });

  it('drops somebody whose page went silent when the lease runs out', async () => {
    const bridge = await connectBridge(await bridgeToken());
    await watch(await loginAs('admin'));
    later(46);
    await runDurableObjectAlarm(hub());
    await settle();
    expect(bridge.lists.at(-1)).toEqual([]);
    bridge.ws.close();
  });

  it('never stores a name in the object', async () => {
    await mayWatchPrinter(USERS.max.id);
    const bridge = await connectBridge(await bridgeToken());
    await watch(await loginAs('max'));
    expect(bridge.lists.at(-1)).toEqual([max(at(0))]);
    const stored = await runInDurableObject(hub(), async (_, state) =>
      JSON.stringify([...(await state.storage.list())]),
    );
    expect(stored).not.toContain('Max');
    bridge.ws.close();
  });
});
