// Slicing for users (docs/SLICING_CHANNEL.md in the umbrella repo): a person with `slicing.own` slices their own
// request through the app; the bridge's control channel carries `slicing.*`, the end comes as `slicing_ended` with the
// preview uploaded before it. Seed: request #2 waits and is Lea's; spool #7 is PETG Black.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { BridgeEventResult } from '../../src/shared/bridgeChannel';
import type { ErrorResponse, JobFile } from '../../src/shared/schemas';
import {
  USER_SLICING_LIMITS,
  type SlicingCatalog,
  type UserSlicing,
  type UserSlicingList,
} from '../../src/shared/userSlicing';
import { asBridge, bridgeToken, sendEvents, uuid } from './bridge/helpers';
import { call, json, loginAs, SAMPLE, upload, USERS } from './helpers';

const REQUEST = 2;
const hub = () => env.BRIDGE_HUB.get(env.BRIDGE_HUB.idFromName('printer'));

const PROFILE = {
  id: 'server:0.20mm Standard @BBL P2S',
  name: '0.20mm Standard @BBL P2S',
  layer_height_mm: 0.2,
  variant: 'Standard',
  tree_supports: null,
  supports: false,
};

const catalogMessage = (overrides: Record<string, unknown> = {}) => ({
  type: 'slicing.catalog',
  available: true,
  reason: null,
  nozzle: { diameter_mm: 0.4, flow: 'standard' },
  plate_type: 'textured_pei',
  max_model_bytes: 100 * 1024 * 1024,
  mock: false,
  profiles: [PROFILE],
  ...overrides,
});

async function connectBridge(token: string, features = ['camera', 'slicing']) {
  const res = await asBridge(token, '/api/bridge/channel', { headers: { Upgrade: 'websocket' } });
  expect(res.status).toBe(101);
  const ws = res.webSocket!;
  const received: Record<string, unknown>[] = [];
  ws.addEventListener('message', (e) => {
    received.push(JSON.parse(String(e.data)) as Record<string, unknown>);
  });
  ws.accept();
  const send = (msg: unknown) => ws.send(JSON.stringify(msg));
  send({ type: 'hello', contract: 1, bridge_version: '0.10.0', features });
  await settle();
  return { ws, received, send };
}

const settle = async () => {
  await hub().snapshot();
  await new Promise((r) => setTimeout(r, 20));
};

const allowLea = () =>
  env.DB.prepare("INSERT OR IGNORE INTO user_permissions (user_id, permission) VALUES (?, 'slicing.own')")
    .bind(USERS.lea.id)
    .run();

/** Lea with `slicing.own`, an STL in her request #2 and a bridge that slices, its catalog sent. */
async function ready() {
  await allowLea();
  const lea = await loginAs('lea');
  const up = await upload(REQUEST, lea, 'model', 'clip.stl', SAMPLE.stl);
  expect(up.status).toBe(201);
  const file = await json<JobFile>(up);
  const token = await bridgeToken();
  const bridge = await connectBridge(token);
  bridge.send(catalogMessage());
  await settle();
  return { lea, file, token, bridge };
}

const start = (cookie: string, fileId: number, filament: unknown = { kind: 'spool', spool_id: 7 }) =>
  call(`/api/slicing/requests/${REQUEST}`, {
    method: 'POST',
    cookie,
    body: { file_id: fileId, profile_id: PROFILE.id, filament },
  });

const ended = (slicing: UserSlicing, overrides: Record<string, unknown> = {}) => ({
  id: uuid(),
  type: 'slicing_ended',
  occurred_at: new Date().toISOString(),
  expires_at: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  job: null,
  data: {
    slicing_id: 'b-1',
    app_slicing_id: slicing.id,
    origin: 'app',
    request_id: REQUEST,
    file_id: slicing.file_id,
    filename: 'clip.stl',
    status: 'done',
    error: null,
    warnings: [],
    result: {
      print_time_seconds: 3600,
      filament_grams: 50,
      support_grams: 0,
      filament_meters: 16.5,
      layer_count: 120,
      preview: true,
    },
    profile: { id: PROFILE.id, name: PROFILE.name },
    filament: { preset: 'Generic PETG', material: 'PETG', color_hex: '#1A1A1A', spool_id: 7 },
    nozzle: { diameter_mm: 0.4, flow: 'standard' },
    plate_type: 'textured_pei',
    job_id: 41,
    ...overrides,
  },
});

const gzip = async (bytes: Uint8Array) =>
  new Uint8Array(
    await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
  );

describe('catalog', () => {
  it('needs slicing.own and says offline without a bridge', async () => {
    const lea = await loginAs('lea');
    expect((await call('/api/slicing/catalog', { cookie: lea })).status).toBe(403);
    await allowLea();
    const catalog = await json<SlicingCatalog>(await call('/api/slicing/catalog', { cookie: lea }));
    expect(catalog).toMatchObject({ connected: false, available: false, reason: 'offline', left_today: 20 });
  });

  it('shows the bridge’s server presets; an API token never slices', async () => {
    const { lea, token } = await ready();
    const catalog = await json<SlicingCatalog>(await call('/api/slicing/catalog', { cookie: lea }));
    expect(catalog).toMatchObject({ connected: true, available: true, reason: null, profiles: [PROFILE] });
    expect((await call('/api/slicing/catalog', { token })).status).toBe(403);
  });

  it('is offline again when the bridge connects without slicing', async () => {
    const { lea, token } = await ready();
    await connectBridge(token, ['camera']);
    const catalog = await json<SlicingCatalog>(await call('/api/slicing/catalog', { cookie: lea }));
    expect(catalog.connected).toBe(false);
  });
});

describe('the preview upload', () => {
  const put = (token: string, id: string, data: Uint8Array, path = `/api/bridge/slicings/${id}/preview`) =>
    call(path, { method: 'PUT', token, origin: null, raw: { data, type: 'application/octet-stream' } });

  /** Bytes that start as gzip does; the app stores them as they come. */
  const gzipOf = (size: number) => {
    const data = new Uint8Array(size);
    data.set([0x1f, 0x8b]);
    return data;
  };

  it('takes one far over the 64 KiB of the other bridge calls, up to its own 8 MiB', async () => {
    const { lea, file, token } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    const usual = gzipOf(1_500_000);
    expect((await put(token, slicing.id, usual)).status).toBe(204);
    await sendEvents(token, [ended(slicing)]);
    const got = await call(`/api/slicing/${slicing.id}/preview`, { cookie: lea });
    expect((await got.arrayBuffer()).byteLength).toBe(usual.length);

    expect((await put(token, slicing.id, gzipOf(USER_SLICING_LIMITS.preview_bytes))).status).toBe(204);
    expect((await put(token, slicing.id, gzipOf(USER_SLICING_LIMITS.preview_bytes + 1))).status).toBe(413);
  });

  it('leaves the limit of every other bridge call where it was', async () => {
    const { token } = await ready();
    const large = await call('/api/bridge/events', {
      method: 'POST',
      token,
      origin: null,
      raw: { data: gzipOf(65 * 1024), type: 'application/json' },
    });
    expect(large.status).toBe(413);
  });
});

describe('a slicing from start to end', () => {
  it('starts, follows the states, takes the preview and the end, then pushes', async () => {
    const { lea, file, token, bridge } = await ready();
    const res = await start(lea, file.id);
    expect(res.status).toBe(202);
    const slicing = await json<UserSlicing>(res);
    expect(slicing).toMatchObject({ status: 'requested', filament: { spool_id: 7, material: 'PETG' } });
    await settle();
    expect(bridge.received.find((m) => m.type === 'slicing.start')).toMatchObject({
      slicing_id: slicing.id,
      request_id: REQUEST,
      file_id: file.id,
      profile_id: PROFILE.id,
      filament: { kind: 'spool', spool_id: 7 },
      replaces_job_id: null,
      user_id: USERS.lea.id,
    });

    // One at a time per person.
    expect((await start(lea, file.id)).status).toBe(409);

    bridge.send({
      type: 'slicing.state',
      slicing_id: slicing.id,
      status: 'waiting',
      position: 2,
      status_since: null,
      fetched_bytes: null,
      total_bytes: null,
    });
    await settle();
    let now = await json<UserSlicing>(await call(`/api/slicing/${slicing.id}`, { cookie: lea }));
    expect(now).toMatchObject({ status: 'waiting', position: 2 });

    const preview = await gzip(new TextEncoder().encode('BLP1 preview'));
    const put = await call(`/api/bridge/slicings/${slicing.id}/preview`, {
      method: 'PUT',
      token,
      origin: null,
      raw: { data: preview, type: 'application/octet-stream' },
    });
    expect(put.status).toBe(204);

    const [result] = await sendEvents(token, [ended(slicing)]);
    expect(result).toMatchObject<Partial<BridgeEventResult>>({ result: 'recorded', duplicate: false });
    now = await json<UserSlicing>(await call(`/api/slicing/${slicing.id}`, { cookie: lea }));
    expect(now).toMatchObject({
      status: 'done',
      job_id: 41,
      current: true,
      result: { filament_grams: 50, preview: true },
      // No price on the spool: the typical price of PETG.
      cost_eur: expect.any(Number),
    });

    const got = await call(`/api/slicing/${slicing.id}/preview`, { cookie: lea });
    expect(got.status).toBe(200);
    expect(got.headers.get('Content-Type')).toBe('application/gzip');
    expect(new Uint8Array(await got.arrayBuffer())).toEqual(preview);

    // Max sees nothing of it; the admin does.
    expect((await call(`/api/slicing/${slicing.id}`, { cookie: await loginAs('max') })).status).toBe(404);
    const list = await json<UserSlicingList>(
      await call(`/api/slicing/requests/${REQUEST}`, { cookie: await loginAs('admin') }),
    );
    expect(list.slicings.map((s) => s.id)).toEqual([slicing.id]);

    // The next one replaces this result's job.
    const next = await json<UserSlicing>(await start(lea, file.id));
    await settle();
    expect(bridge.received.filter((m) => m.type === 'slicing.start').at(-1)).toMatchObject({
      slicing_id: next.id,
      replaces_job_id: 41,
    });
  });

  it('a repeat of the end is no news; an unknown slicing is ignored', async () => {
    const { lea, file, token } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    const event = ended(slicing, {
      result: null,
      status: 'failed',
      job_id: null,
      error: {
        code: 'slicer_failed',
        message: { en: 'The slicer failed.', de: 'Der Slicer ist fehlgeschlagen.' },
        detail: null,
      },
    });
    await sendEvents(token, [event]);
    const [again] = await sendEvents(token, [event]);
    expect(again).toMatchObject({ result: 'recorded', duplicate: true });
    const now = await json<UserSlicing>(
      await call(`/api/slicing/${slicing.id}`, { cookie: lea, headers: { 'Accept-Language': 'de' } }),
    );
    expect(now.error?.code).toBe('slicer_failed');

    const [unknown] = await sendEvents(token, [ended({ ...slicing, id: uuid() })]);
    expect(unknown).toMatchObject({ result: 'ignored', reason: 'slicing_not_found' });
    // An admin's slicing in the slicing view: kept for its push.
    const [admin] = await sendEvents(token, [
      ended(slicing, { app_slicing_id: null, origin: 'admin', slicing_id: 'b-2' }),
    ]);
    expect(admin).toMatchObject({ result: 'recorded' });
  });
});

describe('refusals', () => {
  it('refuses another person’s request, an unknown profile or spool, and an offline bridge', async () => {
    const { lea, file, bridge } = await ready();
    await env.DB.prepare("INSERT INTO user_permissions (user_id, permission) VALUES (?, 'slicing.own')")
      .bind(USERS.max.id)
      .run();
    const max = await loginAs('max');
    expect((await start(max, file.id)).status).toBe(404);
    const unknownProfile = await call(`/api/slicing/requests/${REQUEST}`, {
      method: 'POST',
      cookie: lea,
      body: { file_id: file.id, profile_id: 'user:mine', filament: { kind: 'spool', spool_id: 7 } },
    });
    expect(unknownProfile.status).toBe(400);
    expect((await start(lea, file.id, { kind: 'spool', spool_id: 999 })).status).toBe(400);
    bridge.ws.close(1000, 'bye');
    await settle();
    const offline = await start(lea, file.id, { kind: 'material', material: 'PLA', color_hex: null });
    expect(offline.status).toBe(503);
    expect((await json<ErrorResponse>(offline)).error.code).toBe('unavailable');
  });

  it('stops at 20 a day', async () => {
    const { lea, file } = await ready();
    const at = new Date(Date.now() - 60_000).toISOString();
    const statement = env.DB.prepare(
      `INSERT INTO request_slicings (id, request_id, file_id, user_id, status, status_since, created_at, params_json)
       VALUES (?, ?, ?, ?, 'failed', ?, ?, '{}')`,
    );
    await env.DB.batch(
      Array.from({ length: 20 }, () => statement.bind(uuid(), REQUEST, file.id, USERS.lea.id, at, at)),
    );
    expect((await start(lea, file.id)).status).toBe(429);
  });
});

describe('the channel after a restart, and results no longer wanted', () => {
  it('syncs the open ones at hello and starts again what the bridge lost from its line', async () => {
    const { lea, file, token } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    const again = await connectBridge(token);
    expect(again.received.find((m) => m.type === 'slicing.sync')).toEqual({
      type: 'slicing.sync',
      open: [slicing.id],
    });
    again.send({
      type: 'slicing.state',
      slicing_id: slicing.id,
      status: 'unknown',
      position: null,
      status_since: null,
      fetched_bytes: null,
      total_bytes: null,
    });
    await settle();
    expect(again.received.filter((m) => m.type === 'slicing.start')).toHaveLength(1);
  });

  it('a slicing that was already running when the bridge lost it fails as bridge_lost', async () => {
    const { lea, file, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    const state = {
      slicing_id: slicing.id,
      position: null,
      status_since: null,
      fetched_bytes: null,
      total_bytes: null,
    };
    bridge.send({ type: 'slicing.state', status: 'slicing', ...state });
    await settle();
    bridge.send({ type: 'slicing.state', status: 'unknown', ...state });
    await settle();
    const now = await json<UserSlicing>(await call(`/api/slicing/${slicing.id}`, { cookie: lea }));
    expect(now).toMatchObject({ status: 'failed', error: { code: 'bridge_lost' } });
  });

  it('discards the result when its file goes, and cancels one under way', async () => {
    const { lea, file, token, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await sendEvents(token, [ended(slicing, { result: { ...ended(slicing).data.result, preview: false } })]);
    const del = await call(`/api/jobs/${REQUEST}/files/${file.id}`, { method: 'DELETE', cookie: lea });
    expect(del.status).toBe(200);
    await settle();
    expect(bridge.received.find((m) => m.type === 'slicing.discard')).toEqual({
      type: 'slicing.discard',
      slicing_id: slicing.id,
    });
    const now = await json<UserSlicing>(await call(`/api/slicing/${slicing.id}`, { cookie: lea }));
    expect(now.status).toBe('discarded');

    // A new file, a new slicing, cancelled before the bridge took it.
    const other = await json<JobFile>(await upload(REQUEST, lea, 'model', 'other.stl', SAMPLE.stl));
    const next = await json<UserSlicing>(await start(lea, other.id));
    const cancel = await call(`/api/slicing/${next.id}/cancel`, { method: 'POST', cookie: lea });
    expect(cancel.status).toBe(202);
    expect((await json<UserSlicing>(cancel)).status).toBe('cancelled');
    await settle();
    expect(bridge.received.find((m) => m.type === 'slicing.cancel')).toEqual({
      type: 'slicing.cancel',
      slicing_id: next.id,
    });
  });

  it('marks a result outdated when the request’s filament changes', async () => {
    const { lea, file, token } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await sendEvents(token, [ended(slicing)]);
    const patch = await call(`/api/jobs/${REQUEST}`, { method: 'PATCH', cookie: lea, body: { spool_id: 8 } });
    expect(patch.status).toBe(200);
    const now = await json<UserSlicing>(await call(`/api/slicing/${slicing.id}`, { cookie: lea }));
    expect(now.outdated).toBe('spool_changed');
  });
});
