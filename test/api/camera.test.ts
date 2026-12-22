// The camera for viewers through Cloudflare Realtime (camera contract 1): the bridge's control channel to the
// BridgeHub object, its publication, the viewers' leases and who may watch. Every call to Realtime is stubbed.
import { runDurableObjectAlarm } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it, vi } from 'vitest';
import type { CameraStatus, ViewerHeartbeat, ViewerOffer } from '../../src/shared/realtimeCamera';
import type { ErrorResponse } from '../../src/shared/schemas';
import { asBridge, bridgeToken, createToken } from './bridge/helpers';
import { call, json, loginAs, stubOutbound, USERS, type OutboundCall } from './helpers';

const SFU = 'https://rtc.live.cloudflare.com/v1/apps/test-app';

/** A fake SFU: sessions s1, s2 …; answers for local tracks, offers for remote ones. */
function fakeSfu(): OutboundCall[] {
  let n = 0;
  return stubOutbound(async (c) => {
    expect(c.url.startsWith(SFU)).toBe(true);
    expect(c.headers.get('Authorization')).toBe('Bearer test-secret');
    const path = c.url.slice(SFU.length);
    const body = c.body.length
      ? (JSON.parse(new TextDecoder().decode(c.body)) as Record<string, unknown>)
      : {};
    if (path === '/sessions/new') return Response.json({ sessionId: `session-${++n}` });
    if (path.endsWith('/tracks/new')) {
      const tracks = body.tracks as { location: string; trackName: string; mid?: string }[];
      if (tracks[0]?.location === 'local')
        return Response.json({ sessionDescription: { type: 'answer', sdp: 'sfu-answer' }, tracks });
      return Response.json({
        requiresImmediateRenegotiation: true,
        sessionDescription: { type: 'offer', sdp: 'sfu-offer' },
        tracks: [{ mid: '0', trackName: tracks[0]?.trackName }],
      });
    }
    if (path.endsWith('/renegotiate') || path.endsWith('/tracks/close')) return Response.json({});
    return Response.json({ errorCode: 'unknown' }, { status: 400 });
  });
}

const hub = () => env.BRIDGE_HUB.get(env.BRIDGE_HUB.idFromName('printer'));

/** The bridge's channel: an open WebSocket and the messages the app sent on it. */
async function connectBridge(token: string) {
  const res = await asBridge(token, '/api/bridge/channel', { headers: { Upgrade: 'websocket' } });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const received: Record<string, unknown>[] = [];
  ws.addEventListener('message', (e) => {
    const message = JSON.parse(String(e.data)) as Record<string, unknown>;
    // Who watches comes with every change: test/api/cameraViewers.test.ts.
    if (message.type !== 'camera.viewers') received.push(message);
  });
  ws.accept();
  const send = (msg: unknown) => ws.send(JSON.stringify(msg));
  return { ws, received, send };
}

/** Lets the object handle what was sent (a round trip through it). */
const settle = async () => {
  await hub().snapshot();
  await new Promise((r) => setTimeout(r, 20));
};

const status = (overrides: Record<string, unknown> = {}) => ({
  state: 'printing',
  percent: 42,
  layer: 120,
  total_layers: 300,
  remaining_minutes: 95,
  expected_end_at: '2026-12-21T15:38:00Z',
  job_id: 41,
  request_id: 1,
  filament_hex: '#FF8800',
  captured_at: '2026-12-21T14:03:00Z',
  ...overrides,
});

const viewers = (cookie: string, body: unknown) =>
  call('/api/camera/viewers', { method: 'POST', cookie, body });

/** A bridge that publishes both tracks, with the 1080p feed flowing. */
async function publishing(token: string) {
  const bridge = await connectBridge(token);
  bridge.send({ type: 'hello', contract: 1, bridge_version: '0.10.0', features: ['camera'] });
  const put = await asBridge(token, '/api/bridge/camera/publication', {
    method: 'PUT',
    body: {
      sdp: 'publisher-offer',
      tracks: [
        { mid: '0', name: '1080p' },
        { mid: '1', name: '720p' },
      ],
    },
  });
  expect(put.status).toBe(200);
  const publication = await json<{ publication_id: string; sdp: string }>(put);
  expect(publication.sdp).toBe('sfu-answer');
  bridge.send({ type: 'camera.state', publishing: true, feeds: ['1080p'], error: null });
  await settle();
  return { ...bridge, publication };
}

describe('access', () => {
  it('answers 503 without the Realtime secrets', async () => {
    const res = await call('/api/camera/viewers', {
      method: 'POST',
      cookie: await loginAs('admin'),
      body: { scope: { kind: 'printer' }, quality: '1080p' },
      env: { REALTIME_SFU_APP_ID: '', REALTIME_SFU_APP_SECRET: '' },
    });
    expect(res.status).toBe(503);
    expect((await json<ErrorResponse>(res)).error.code).toBe('unavailable');
  });

  it('refuses a person without camera permission, API tokens and the bridge token', async () => {
    // camera.own is a default of every account (migration 0015): take it from Lea.
    await env.DB.prepare(`DELETE FROM user_permissions WHERE user_id = ? AND permission LIKE 'camera.%'`)
      .bind(USERS.lea.id)
      .run();
    const lea = await loginAs('lea');
    expect((await call('/api/camera/status', { cookie: lea })).status).toBe(403);
    expect((await viewers(lea, { scope: { kind: 'printer' }, quality: '1080p' })).status).toBe(403);
    // Lea's own request #2, but she has no camera permission at all.
    expect((await viewers(lea, { scope: { kind: 'request', request_id: 2 }, quality: '720p' })).status).toBe(
      403,
    );
    const personal = await createToken('admin');
    expect((await call('/api/camera/status', { token: personal, origin: null })).status).toBe(403);
    const bridge = await bridgeToken();
    expect((await call('/api/camera/status', { token: bridge, origin: null })).status).toBe(403);
  });

  it('keeps the channel and the publication to the bridge', async () => {
    const admin = await loginAs('admin');
    const upgrade = await call('/api/bridge/channel', {
      cookie: admin,
      headers: { Upgrade: 'websocket' },
    });
    expect(upgrade.status).toBe(403);
    const maxToken = await createToken('max');
    const asMax = await asBridge(maxToken, '/api/bridge/channel', {
      headers: { Upgrade: 'websocket' },
    });
    expect(asMax.status).toBe(403);
    const put = await call('/api/bridge/camera/publication', {
      method: 'PUT',
      cookie: admin,
      body: { sdp: 'x', tracks: [{ mid: '0', name: '1080p' }] },
    });
    expect(put.status).toBe(403);
  });
});

describe('viewers', () => {
  it('waits while nothing is published and asks the bridge to start, then stops after the linger', async () => {
    fakeSfu();
    const token = await bridgeToken();
    const bridge = await connectBridge(token);
    bridge.send({ type: 'hello', contract: 1, bridge_version: '0.10.0', features: ['camera'] });
    await settle();
    expect(bridge.received).toEqual([{ type: 'camera.stop' }]);

    const admin = await loginAs('admin');
    const res = await viewers(admin, { scope: { kind: 'printer' }, quality: '720p' });
    expect(res.status).toBe(200);
    const offer = await json<ViewerOffer>(res);
    expect(offer).toMatchObject({ state: 'waiting', retry_ms: 1000 });
    await settle();
    expect(bridge.received.at(-1)).toEqual({ type: 'camera.start', feeds: ['720p'] });

    // Leaving: the feed lingers 60 s, then the bridge is told to stop.
    expect(
      (await call(`/api/camera/viewers/${offer.viewer_id}`, { method: 'DELETE', cookie: admin })).status,
    ).toBe(204);
    await settle();
    expect(bridge.received.at(-1)).toEqual({ type: 'camera.start', feeds: ['720p'] });
    // Not yet due: an alarm run early keeps the linger.
    await runDurableObjectAlarm(hub());
    await settle();
    expect(bridge.received.at(-1)).toEqual({ type: 'camera.start', feeds: ['720p'] });
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 61_000);
    await runDurableObjectAlarm(hub());
    await settle();
    expect(bridge.received.at(-1)).toEqual({ type: 'camera.stop' });
    bridge.ws.close();
  });

  it('subscribes, answers, heartbeats and leaves', async () => {
    const calls = fakeSfu();
    const token = await bridgeToken();
    const bridge = await publishing(token);

    const admin = await loginAs('admin');
    const res = await viewers(admin, { scope: { kind: 'printer' }, quality: '1080p' });
    const offer = await json<ViewerOffer>(res);
    expect(offer).toMatchObject({
      state: 'offer',
      sdp: 'sfu-offer',
      publication_id: bridge.publication.publication_id,
    });
    if (offer.state !== 'offer') throw new Error('no offer');
    // The viewer's track comes from the publisher's session, by the quality's name.
    const pull = calls.find((c) => new TextDecoder().decode(c.body).includes('"remote"'))!;
    expect(JSON.parse(new TextDecoder().decode(pull.body))).toEqual({
      tracks: [{ location: 'remote', sessionId: 'session-1', trackName: '1080p' }],
    });

    const answer = await call(`/api/camera/viewers/${offer.viewer_id}/answer`, {
      method: 'PUT',
      cookie: admin,
      body: { sdp: 'browser-answer' },
    });
    expect(answer.status).toBe(204);
    expect(calls.at(-1)!.url).toBe(`${SFU}/sessions/${offer.session_id}/renegotiate`);

    const beat = await call(`/api/camera/viewers/${offer.viewer_id}/heartbeat`, {
      method: 'POST',
      cookie: admin,
    });
    expect(await json<ViewerHeartbeat>(beat)).toEqual({
      state: 'live',
      publication_id: bridge.publication.publication_id,
    });

    // Somebody else cannot use the viewer.
    const max = await loginAs('max');
    expect(
      (await call(`/api/camera/viewers/${offer.viewer_id}/heartbeat`, { method: 'POST', cookie: max }))
        .status,
    ).toBe(404);

    const gone = await call(`/api/camera/viewers/${offer.viewer_id}`, { method: 'DELETE', cookie: admin });
    expect(gone.status).toBe(204);
    expect(calls.at(-1)!.url).toBe(`${SFU}/sessions/${offer.session_id}/tracks/close`);
    expect(
      (await call(`/api/camera/viewers/${offer.viewer_id}/heartbeat`, { method: 'POST', cookie: admin }))
        .status,
    ).toBe(404);
    bridge.ws.close();
  });

  it('waits for a feed that is not flowing yet, also when the SFU does not know its track yet', async () => {
    fakeSfu();
    const token = await bridgeToken();
    const bridge = await publishing(token);
    const admin = await loginAs('admin');
    // Published, but only the 1080p feed flows.
    const first = await json<ViewerOffer>(
      await viewers(admin, { scope: { kind: 'printer' }, quality: '720p' }),
    );
    expect(first.state).toBe('waiting');
    await settle();
    expect(bridge.received.at(-1)).toEqual({ type: 'camera.start', feeds: ['720p'] });
    // The bridge says it flows, but the SFU has no packet of it yet.
    bridge.send({ type: 'camera.state', publishing: true, feeds: ['1080p', '720p'], error: null });
    await settle();
    stubOutbound((c) =>
      c.url.endsWith('/sessions/new')
        ? Response.json({ sessionId: 'session-9' })
        : Response.json({ tracks: [{ errorCode: 'not_found_track_error' }] }),
    );
    const again = await viewers(admin, {
      scope: { kind: 'printer' },
      quality: '720p',
      viewer_id: first.viewer_id,
    });
    expect(again.status).toBe(200);
    expect(await json<ViewerOffer>(again)).toMatchObject({ state: 'waiting', viewer_id: first.viewer_id });
    bridge.ws.close();
  });

  it('ends the picture at the next heartbeat when the permission is gone', async () => {
    const calls = fakeSfu();
    const token = await bridgeToken();
    const bridge = await publishing(token);
    await env.DB.prepare(`UPDATE users SET role = 'admin' WHERE id = ?`).bind(USERS.max.id).run();
    const max = await loginAs('max');
    const offer = await json<ViewerOffer>(
      await viewers(max, { scope: { kind: 'printer' }, quality: '1080p' }),
    );
    if (offer.state !== 'offer') throw new Error('no offer');

    await env.DB.prepare(`UPDATE users SET role = 'user' WHERE id = ?`).bind(USERS.max.id).run();
    const beat = await call(`/api/camera/viewers/${offer.viewer_id}/heartbeat`, {
      method: 'POST',
      cookie: max,
    });
    expect(beat.status).toBe(403);
    expect(calls.at(-1)!.url).toBe(`${SFU}/sessions/${offer.session_id}/tracks/close`);
    expect(
      (await call(`/api/camera/viewers/${offer.viewer_id}/heartbeat`, { method: 'POST', cookie: max }))
        .status,
    ).toBe(404);
    bridge.ws.close();
  });

  it('tells a viewer of a new publication', async () => {
    fakeSfu();
    const token = await bridgeToken();
    const bridge = await publishing(token);
    const admin = await loginAs('admin');
    const offer = await json<ViewerOffer>(
      await viewers(admin, { scope: { kind: 'printer' }, quality: '1080p' }),
    );
    const again = await asBridge(token, '/api/bridge/camera/publication', {
      method: 'PUT',
      body: { sdp: 'publisher-offer', tracks: [{ mid: '0', name: '1080p' }] },
    });
    const second = await json<{ publication_id: string }>(again);
    // A late DELETE of the first publication removes nothing.
    await asBridge(
      token,
      `/api/bridge/camera/publication?publication_id=${bridge.publication.publication_id}`,
      {
        method: 'DELETE',
      },
    );
    const beat = await call(`/api/camera/viewers/${offer.viewer_id}/heartbeat`, {
      method: 'POST',
      cookie: admin,
    });
    expect((await json<ViewerHeartbeat>(beat)).publication_id).toBe(second.publication_id);
    bridge.ws.close();
  });
});

describe('status', () => {
  it('passes on the latest status of the bridge', async () => {
    const token = await bridgeToken();
    const bridge = await connectBridge(token);
    bridge.send({ type: 'printer.status', status: status() });
    // An unknown type and a malformed status are ignored.
    bridge.send({ type: 'slicing.request', id: 1 });
    bridge.send({ type: 'printer.status', status: { state: 'printing' } });
    await settle();
    const res = await call('/api/camera/status', { cookie: await loginAs('admin') });
    const body = await json<CameraStatus>(res);
    expect(body).toMatchObject({
      state: 'printing',
      percent: 42,
      layer: 120,
      total_layers: 300,
      filament_hex: '#FF8800',
      // Request #1 is Max's, not the admin's.
      own_request_id: null,
      live: false,
      stale: false,
    });
    bridge.ws.close();
    await settle();
    const after = await json<CameraStatus>(
      await call('/api/camera/status', { cookie: await loginAs('admin') }),
    );
    expect(after).toMatchObject({ state: 'offline', stale: true });
  });
});

describe('camera.own and camera.always', () => {
  const grant = (user: number, permission: string) =>
    env.DB.prepare('INSERT OR IGNORE INTO user_permissions (user_id, permission) VALUES (?, ?)')
      .bind(user, permission)
      .run();
  const progress = (request: number, state: string, msAgo: number) =>
    env.DB.prepare(
      `INSERT INTO bridge_progress (request_id, job_id, state, captured_at, received_at) VALUES (?, 9, ?, ?, ?)`,
    )
      .bind(
        request,
        state,
        new Date(Date.now() - msAgo).toISOString(),
        new Date(Date.now() - msAgo).toISOString(),
      )
      .run();
  const request = (id: number) => ({ scope: { kind: 'request', request_id: id }, quality: '720p' });

  it('opens an own request while it prints by the live status, and ends it at the next heartbeat after', async () => {
    fakeSfu();
    await grant(USERS.max.id, 'camera.own');
    const max = await loginAs('max');
    // Request #1 is Max's; nothing says it prints yet.
    expect((await viewers(max, request(1))).status).toBe(403);
    const token = await bridgeToken();
    const bridge = await connectBridge(token);
    bridge.send({ type: 'printer.status', status: status({ request_id: 1 }) });
    await settle();
    const res = await viewers(max, request(1));
    expect(res.status).toBe(200);
    const offer = await json<ViewerOffer>(res);
    // Never the printer scope, another own request that does not print, or somebody else's.
    expect((await viewers(max, { scope: { kind: 'printer' }, quality: '720p' })).status).toBe(403);
    expect((await viewers(max, request(3))).status).toBe(403);
    expect((await viewers(max, request(2))).status).toBe(403);
    // The status names the own request with its figures.
    const own = await json<CameraStatus>(await call('/api/camera/status', { cookie: max }));
    expect(own).toMatchObject({ own_request_id: 1, percent: 42, filament_hex: '#FF8800' });

    // The print ended and the app stored nothing about it: the next heartbeat ends the picture.
    bridge.send({
      type: 'printer.status',
      status: status({ state: 'idle', request_id: null, job_id: null }),
    });
    await settle();
    const beat = await call(`/api/camera/viewers/${offer.viewer_id}/heartbeat`, {
      method: 'POST',
      cookie: max,
    });
    expect(beat.status).toBe(403);
    bridge.ws.close();
  });

  it('opens an own request for 10 minutes after its last progress', async () => {
    await grant(USERS.max.id, 'camera.own');
    const max = await loginAs('max');
    await progress(3, 'finished', 9 * 60_000);
    expect((await viewers(max, request(3))).status).toBe(200);
    await env.DB.prepare('DELETE FROM bridge_progress').run();
    await progress(3, 'finished', 11 * 60_000);
    expect((await viewers(max, request(3))).status).toBe(403);
  });

  it('gives a person with camera.own only the figures of an own running request', async () => {
    await grant(USERS.lea.id, 'camera.own');
    const token = await bridgeToken();
    const bridge = await connectBridge(token);
    bridge.send({ type: 'printer.status', status: status({ request_id: 1 }) });
    await settle();
    const lea = await json<CameraStatus>(await call('/api/camera/status', { cookie: await loginAs('lea') }));
    expect(lea).toMatchObject({
      state: 'printing',
      percent: null,
      layer: null,
      remaining_minutes: null,
      filament_hex: null,
      own_request_id: null,
    });
    bridge.ws.close();
  });

  it('lets camera.always watch the printer and any request', async () => {
    await grant(USERS.lea.id, 'camera.always');
    const lea = await loginAs('lea');
    expect((await viewers(lea, { scope: { kind: 'printer' }, quality: '1080p' })).status).toBe(200);
    expect((await viewers(lea, request(1))).status).toBe(200);
    const body = await json<CameraStatus>(await call('/api/camera/status', { cookie: lea }));
    expect(body.own_request_id).toBeNull();
  });
});
