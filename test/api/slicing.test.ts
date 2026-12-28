// Slicing for users (docs/SLICING_CHANNEL.md in the umbrella repo): a person with `slicing.own` slices their own
// request through the app; the bridge's control channel carries `slicing.*`, the end comes as `slicing_ended` with the
// preview uploaded before it. Seed: request #2 waits and is Lea's; spool #7 is PETG Black.
import { applyD1Migrations, reset } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { BridgeEventResult } from '../../src/shared/bridgeChannel';
import { exampleProject } from '../../src/shared/example-projects';
import type { ErrorResponse, Job, JobFile } from '../../src/shared/schemas';
import {
  SlicingEndedDataSchema,
  USER_SLICING_LIMITS,
  type SlicingCatalog,
  type UserSlicing,
  type UserSlicingList,
} from '../../src/shared/userSlicing';
import { endTitle } from '../../src/worker/services/slicingPush';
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

  it('stops at 20 a day, also when the request of one is deleted', async () => {
    const { lea, file } = await ready();
    const at = new Date(Date.now() - 60_000).toISOString();
    const statement = env.DB.prepare(
      'INSERT INTO slicing_starts (slicing_id, user_id, created_at) VALUES (?, ?, ?)',
    );
    await env.DB.batch(Array.from({ length: 19 }, () => statement.bind(uuid(), USERS.lea.id, at)));
    expect((await start(lea, file.id)).status).toBe(202);
    expect((await call(`/api/jobs/${REQUEST}`, { method: 'DELETE', cookie: lea })).status).toBe(204);
    const catalog = await json<SlicingCatalog>(await call('/api/slicing/catalog', { cookie: lea }));
    expect(catalog.left_today).toBe(0);
    // Another request of hers: still used up.
    const made = await json<Job>(
      await call('/api/jobs', {
        method: 'POST',
        cookie: lea,
        body: { printer: '3d', title: 'Another clip', description: 'One more.', material: 'PETG' },
      }),
    );
    const other = await json<JobFile>(await upload(made.id, lea, 'model', 'clip.stl', SAMPLE.stl));
    const refused = await call(`/api/slicing/requests/${made.id}`, {
      method: 'POST',
      cookie: lea,
      body: { file_id: other.id, profile_id: PROFILE.id, filament: { kind: 'spool', spool_id: 7 } },
    });
    expect(refused.status).toBe(429);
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

// ---------------------------------------------------------------------------------------------------------------
// Findings of the review of 2026-12-22

type Bridge = Awaited<ReturnType<typeof connectBridge>>;

const say = async (bridge: Bridge, id: string, status: string, extra: Record<string, unknown> = {}) => {
  bridge.send({
    type: 'slicing.state',
    slicing_id: id,
    status,
    position: status === 'waiting' ? 1 : null,
    status_since: null,
    fetched_bytes: null,
    total_bytes: null,
    ...extra,
  });
  await settle();
};
const told = (bridge: Bridge, type: string, id: string) =>
  bridge.received.filter((m) => m.type === type && m.slicing_id === id).length;
const confirm = async (bridge: Bridge, id: string) => {
  bridge.send({ type: 'slicing.discarded', slicing_id: id });
  await settle();
};
const get = async (cookie: string, id: string) =>
  json<UserSlicing>(await call(`/api/slicing/${id}`, { cookie }));
const post = (cookie: string, id: string, what: 'cancel' | 'discard') =>
  call(`/api/slicing/${id}/${what}`, { method: 'POST', cookie });
const putPreview = async (token: string, id: string, bindings?: Partial<typeof env>) =>
  call(`/api/bridge/slicings/${id}/preview`, {
    method: 'PUT',
    token,
    origin: null,
    raw: { data: await gzip(new TextEncoder().encode('BLP1 preview')), type: 'application/octet-stream' },
    ...(bindings ? { env: bindings } : {}),
  });
const stored = async (id: string) => (await env.FILES.head(`slicings/${id}.blp.gz`)) !== null;
const ago = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
/** Moves everything the app timed of a slicing into the past. */
const age = (id: string, minutes: number) =>
  env.DB.prepare(
    `UPDATE request_slicings SET created_at = ?, status_since = ?,
            begun_at = CASE WHEN begun_at IS NULL THEN NULL ELSE ? END WHERE id = ?`,
  )
    .bind(ago(minutes), ago(minutes), ago(minutes), id)
    .run();

describe('cancel and discard while the bridge slices', () => {
  it('cancels one under way: it ends once the bridge says so', async () => {
    const { lea, file, token, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'slicing');
    const res = await post(lea, slicing.id, 'cancel');
    expect(res.status).toBe(202);
    expect((await json<UserSlicing>(res)).status).toBe('slicing');
    await settle();
    expect(told(bridge, 'slicing.cancel', slicing.id)).toBe(1);
    expect((await start(lea, file.id)).status).toBe(409);
    await sendEvents(token, [ended(slicing, { status: 'cancelled', result: null, job_id: null })]);
    expect((await get(lea, slicing.id)).status).toBe('cancelled');
    expect((await start(lea, file.id)).status).toBe(202);
  });

  it('a discard of a running one keeps the one-at-a-time limit until the bridge has ended it', async () => {
    const { lea, file, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'slicing');
    expect((await json<UserSlicing>(await post(lea, slicing.id, 'discard'))).status).toBe('discarded');
    await settle();
    expect(told(bridge, 'slicing.discard', slicing.id)).toBe(1);
    expect((await start(lea, file.id)).status).toBe(409);
    await confirm(bridge, slicing.id);
    expect((await start(lea, file.id)).status).toBe(202);
  });

  it('with a bridge that does not confirm, the end itself frees the limit', async () => {
    const { lea, file, token, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'importing');
    await post(lea, slicing.id, 'discard');
    expect((await start(lea, file.id)).status).toBe(409);
    await sendEvents(token, [ended(slicing)]);
    await settle();
    // Its job is told to go once more: an older bridge ignored the discard while it ran.
    expect(told(bridge, 'slicing.discard', slicing.id)).toBe(2);
    expect((await get(lea, slicing.id)).status).toBe('discarded');
    expect((await start(lea, file.id)).status).toBe(202);
  });

  it('a waiting one can be cancelled while the bridge is offline', async () => {
    const { lea, file, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'waiting');
    bridge.ws.close(1000, 'bye');
    await settle();
    const res = await post(lea, slicing.id, 'cancel');
    expect(res.status).toBe(202);
    expect((await json<UserSlicing>(res)).status).toBe('cancelled');
  });
});

describe('ends that come after the app closed the slicing', () => {
  it('does not count the waiting time towards the timeout', async () => {
    const { lea, file, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'waiting');
    await age(slicing.id, 90);
    expect((await get(lea, slicing.id)).status).toBe('waiting');
    await say(bridge, slicing.id, 'slicing');
    expect((await get(lea, slicing.id)).status).toBe('slicing');
  });

  it('a timeout tells the bridge, and a late result is taken all the same', async () => {
    const { lea, file, token, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'slicing');
    await age(slicing.id, 31);
    expect(await get(lea, slicing.id)).toMatchObject({ status: 'failed', error: { code: 'timeout' } });
    await settle();
    expect(told(bridge, 'slicing.cancel', slicing.id)).toBe(1);
    expect((await putPreview(token, slicing.id)).status).toBe(204);
    await sendEvents(token, [ended(slicing)]);
    expect(await get(lea, slicing.id)).toMatchObject({
      status: 'done',
      error: null,
      job_id: 41,
      current: true,
    });
  });

  it('takes a late result of one marked lost, which never supersedes a later job', async () => {
    const { lea, file, token, bridge } = await ready();
    const first = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, first.id, 'slicing');
    await say(bridge, first.id, 'unknown');
    expect(await get(lea, first.id)).toMatchObject({ status: 'failed', error: { code: 'bridge_lost' } });
    const second = await json<UserSlicing>(await start(lea, file.id));
    await sendEvents(token, [ended(second, { job_id: 42 })]);
    await sendEvents(token, [ended(first, { job_id: 41 })]);
    expect(await get(lea, first.id)).toMatchObject({ status: 'done', current: false });
    expect(await get(lea, second.id)).toMatchObject({ status: 'done', current: true });
  });

  it('answers a result of a cancelled or deleted one with a discard', async () => {
    const { lea, file, token, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await post(lea, slicing.id, 'cancel');
    await sendEvents(token, [ended(slicing)]);
    await settle();
    expect(told(bridge, 'slicing.discard', slicing.id)).toBe(1);
    expect((await get(lea, slicing.id)).status).toBe('cancelled');

    const gone = uuid();
    const [result] = await sendEvents(token, [ended({ ...slicing, id: gone })]);
    expect(result).toMatchObject({ result: 'ignored', reason: 'slicing_not_found' });
    await settle();
    expect(told(bridge, 'slicing.discard', gone)).toBe(1);
  });
});

describe('discards the bridge has not heard', () => {
  it('survive the deleted request and are sent after every hello until confirmed', async () => {
    const { lea, file, token, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await sendEvents(token, [ended(slicing)]);
    bridge.ws.close(1000, 'bye');
    await settle();
    expect((await call(`/api/jobs/${REQUEST}`, { method: 'DELETE', cookie: lea })).status).toBe(204);

    const second = await connectBridge(token);
    expect(told(second, 'slicing.discard', slicing.id)).toBe(1);
    const third = await connectBridge(token);
    expect(told(third, 'slicing.discard', slicing.id)).toBe(1);
    await confirm(third, slicing.id);
    const fourth = await connectBridge(token);
    expect(told(fourth, 'slicing.discard', slicing.id)).toBe(0);
  });

  it('come from a deleted person as well', async () => {
    const { lea, file, token, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await putPreview(token, slicing.id);
    await sendEvents(token, [ended(slicing)]);
    const res = await call(`/api/admin/users/${USERS.lea.id}`, {
      method: 'DELETE',
      cookie: await loginAs('admin'),
    });
    expect(res.status).toBe(204);
    await settle();
    expect(told(bridge, 'slicing.discard', slicing.id)).toBe(1);
    expect(await stored(slicing.id)).toBe(false);
  });
});

describe('texts longer than the app keeps', () => {
  it('are cut, not refused', async () => {
    const { lea, file, token } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    const long = 'x'.repeat(3000);
    const short = { en: 'x'.repeat(501), de: 'x'.repeat(501) };
    const warning = { code: 'slicer_warning', message: { en: long, de: long }, detail: long };
    const [result] = await sendEvents(token, [
      ended(slicing, {
        filename: long,
        // The longest first; all of them that long would be more than a call may carry.
        warnings: [
          warning,
          ...Array.from({ length: 24 }, () => ({ ...warning, message: short, detail: null })),
        ],
      }),
    ]);
    expect(result).toMatchObject({ result: 'recorded' });
    const now = await get(lea, slicing.id);
    expect(now.warnings).toHaveLength(20);
    expect(now.warnings[0]!.message).toHaveLength(500);
    expect(now.warnings[0]!.detail).toHaveLength(2000);
    expect(now.filename).toHaveLength(255);
  });
});

describe('outdated results', () => {
  const edit = async (cookie: string, body: Record<string, unknown>) => {
    const res = await call(`/api/jobs/${REQUEST}`, { method: 'PATCH', cookie, body });
    expect(res.status).toBe(200);
    return json<Job>(res);
  };

  it('an edit that leaves the filament as it is changes nothing', async () => {
    const { lea, file, token } = await ready();
    const before = await edit(lea, { spool_id: 7 });
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await sendEvents(token, [ended(slicing)]);
    // The form sends every field.
    await edit(lea, {
      title: 'A new title',
      spool_id: before.spool_id,
      material: before.material,
      color_hex: before.color_hex,
    });
    expect((await get(lea, slicing.id)).outdated).toBeNull();
  });

  it('a real change while it is sliced marks the result', async () => {
    const { lea, file, token, bridge } = await ready();
    await edit(lea, { spool_id: 7 });
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'slicing');
    await edit(lea, { spool_id: 8 });
    await sendEvents(token, [ended(slicing)]);
    expect(await get(lea, slicing.id)).toMatchObject({ status: 'done', outdated: 'spool_changed' });
  });
});

describe('previews in R2', () => {
  it('go with the result that a new one replaces', async () => {
    const { lea, file, token } = await ready();
    const first = await json<UserSlicing>(await start(lea, file.id));
    await putPreview(token, first.id);
    await sendEvents(token, [ended(first)]);
    expect(await stored(first.id)).toBe(true);
    const second = await json<UserSlicing>(await start(lea, file.id));
    await putPreview(token, second.id);
    await sendEvents(token, [ended(second, { job_id: 42 })]);
    await settle();
    expect(await stored(first.id)).toBe(false);
    expect(await stored(second.id)).toBe(true);
    expect((await get(lea, first.id)).result?.preview).toBe(false);
  });

  it('go with a deleted request, also one uploaded just before its end was told', async () => {
    const { lea, file, token, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'importing');
    await putPreview(token, slicing.id);
    expect(await stored(slicing.id)).toBe(true);
    await call(`/api/jobs/${REQUEST}`, { method: 'DELETE', cookie: lea });
    await settle();
    expect(await stored(slicing.id)).toBe(false);
    // And one that comes after it is not stored.
    expect((await putPreview(token, slicing.id)).status).toBe(404);
    expect(await stored(slicing.id)).toBe(false);
  });

  it('an upload during the deletion leaves nothing behind', async () => {
    const { lea, file, token, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'importing');
    const files = new Proxy(env.FILES, {
      get(target, name) {
        const value = Reflect.get(target, name) as unknown;
        if (name !== 'put') return typeof value === 'function' ? value.bind(target) : value;
        return async (...args: Parameters<R2Bucket['put']>) => {
          // The request goes, and its preview with it, while the bytes are on their way.
          await call(`/api/jobs/${REQUEST}`, { method: 'DELETE', cookie: lea });
          return target.put(...args);
        };
      },
    });
    expect((await putPreview(token, slicing.id, { FILES: files })).status).toBe(404);
    expect(await stored(slicing.id)).toBe(false);
  });
});

describe('rights taken away', () => {
  const patchLea = async (body: Record<string, unknown>) => {
    const res = await call(`/api/admin/users/${USERS.lea.id}`, {
      method: 'PATCH',
      cookie: await loginAs('admin'),
      body,
    });
    expect(res.status).toBe(200);
  };

  it.each([
    ['the permission', { permissions: ['jobs.3d'] }],
    ['the account', { active: false }],
  ])('cancel what waits or runs: %s', async (_what, body) => {
    const { lea, file, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'slicing');
    await patchLea(body);
    await settle();
    expect(told(bridge, 'slicing.discard', slicing.id)).toBe(1);
    expect((await get(await loginAs('admin'), slicing.id)).status).toBe('cancelled');
  });

  it('another change of the person leaves the slicing alone', async () => {
    const { lea, file, bridge } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    await say(bridge, slicing.id, 'slicing');
    await patchLea({ permissions: ['jobs.3d', 'slicing.own'] });
    expect((await get(lea, slicing.id)).status).toBe('slicing');
  });

  it('are checked again before the app starts one the bridge lost', async () => {
    const { lea, file, token } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    // Gone without the app's own route having cancelled anything.
    await env.DB.prepare('DELETE FROM user_permissions WHERE user_id = ?').bind(USERS.lea.id).run();
    const again = await connectBridge(token);
    await say(again, slicing.id, 'unknown');
    expect(told(again, 'slicing.start', slicing.id)).toBe(0);
    expect((await get(await loginAs('admin'), slicing.id)).status).toBe('cancelled');
  });
});

describe('results whose job the bridge replaced (`replaced_job_ids`)', () => {
  const resultOf = async (lea: string, fileId: number, token: string, job: number) => {
    const slicing = await json<UserSlicing>(await start(lea, fileId));
    await putPreview(token, slicing.id);
    await sendEvents(token, [ended(slicing, { job_id: job })]);
    expect((await get(lea, slicing.id)).current).toBe(true);
    return slicing;
  };

  it('are gone also when the slicing that replaced them was discarded meanwhile', async () => {
    const { lea, file, token, bridge } = await ready();
    const first = await resultOf(lea, file.id, token, 41);
    const second = await json<UserSlicing>(await start(lea, file.id));
    await post(lea, second.id, 'discard');
    // The bridge had added its job already and deleted it again.
    await sendEvents(token, [
      ended(second, { status: 'cancelled', result: null, job_id: null, replaced_job_ids: [41] }),
    ]);
    await settle();
    expect(await get(lea, first.id)).toMatchObject({ status: 'done', current: false });
    expect(await stored(first.id)).toBe(false);
    // Its job is deleted already: there is nothing to tell the bridge about it.
    expect(told(bridge, 'slicing.discard', first.id)).toBe(0);
  });

  it('stay when nothing was replaced, or a job of another file', async () => {
    const { lea, file, token } = await ready();
    const first = await resultOf(lea, file.id, token, 41);
    const second = await json<UserSlicing>(await start(lea, file.id));
    await post(lea, second.id, 'discard');
    const cancelled = { status: 'cancelled', result: null, job_id: null };
    await sendEvents(token, [ended(second, { ...cancelled, replaced_job_ids: [] })]);
    await sendEvents(token, [ended(second, { ...cancelled, file_id: file.id + 1, replaced_job_ids: [41] })]);
    // A bridge from before the field does not say.
    await sendEvents(token, [ended(second, cancelled)]);
    await settle();
    expect((await get(lea, first.id)).current).toBe(true);
    expect(await stored(first.id)).toBe(true);
  });

  it('are gone when an admin’s slicing took their place', async () => {
    const { lea, file, token } = await ready();
    const first = await resultOf(lea, file.id, token, 41);
    await sendEvents(token, [
      ended(first, { origin: 'admin', app_slicing_id: null, job_id: 42, replaced_job_ids: [41] }),
    ]);
    await settle();
    expect((await get(lea, first.id)).current).toBe(false);
    expect(await stored(first.id)).toBe(false);
  });
});

describe('a model an admin sliced already', () => {
  it('ends the person’s slicing with the bridge’s text, and a push that does not call it a failure', async () => {
    const { lea, file, token } = await ready();
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    const message = { en: 'An admin has already sliced this model.', de: 'Ein Admin war schneller.' };
    const end = ended(slicing, {
      slicing_id: null,
      status: 'failed',
      result: null,
      job_id: null,
      error: { code: 'sliced_by_admin', message, detail: null },
    });
    await sendEvents(token, [end]);
    const data = SlicingEndedDataSchema.parse(end.data);
    expect(endTitle(data)).toBe('slicingNotNeededTitle');
    expect(endTitle({ ...data, error: { ...data.error!, code: 'already_released' } })).toBe(
      'slicingFailedTitle',
    );
    expect(await get(lea, slicing.id)).toMatchObject({
      status: 'failed',
      error: { code: 'sliced_by_admin', message: message.en },
    });
  });

  it('tells the bridge whose slicing it is', async () => {
    const { lea, file, bridge } = await ready();
    const admin = await loginAs('admin');
    const theirs = await json<UserSlicing>(await start(lea, file.id));
    const admins = await json<UserSlicing>(await start(admin, file.id));
    await settle();
    const byAdmin = (id: string) =>
      bridge.received.find((m) => m.type === 'slicing.start' && m.slicing_id === id)?.by_admin;
    expect(byAdmin(theirs.id)).toBe(false);
    expect(byAdmin(admins.id)).toBe(true);
    // The same when it is started again after a restart of the bridge.
    bridge.received.length = 0;
    bridge.send({
      type: 'slicing.state',
      slicing_id: admins.id,
      status: 'unknown',
      position: null,
      status_since: null,
      fetched_bytes: null,
      total_bytes: null,
    });
    await settle();
    expect(byAdmin(admins.id)).toBe(true);
  });
});

describe('more discards than go out at once', () => {
  it('all reach the bridge, each confirmation letting the next go, and every preview goes', async () => {
    const { bridge } = await ready();
    const at = ago(1);
    const add = env.DB.prepare(
      'INSERT INTO slicing_cleanup (slicing_id, user_id, created_at) VALUES (?, 3, ?)',
    );
    const all = Array.from({ length: 230 }, () => uuid());
    await env.DB.batch(all.map((id) => add.bind(id, at)));
    await env.FILES.put(`slicings/${all[229]}.blp.gz`, 'x');
    const sent = () =>
      bridge.received.filter((m) => m.type === 'slicing.discard').map((m) => m.slicing_id as string);
    await hub().slicingCleanup();
    await settle();
    expect(sent()).toHaveLength(100);
    expect(await stored(all[229]!)).toBe(false);

    let answered = 0;
    for (let tries = 0; tries < 200 && answered < all.length; tries += 1) {
      const waiting = sent().slice(answered);
      answered += waiting.length;
      // All at once, as the bridge answers them.
      for (const id of waiting) bridge.send({ type: 'slicing.discarded', slicing_id: id });
      await settle();
    }
    // Each of them once, none forgotten.
    expect(sent()).toHaveLength(all.length);
    expect(new Set(sent())).toEqual(new Set(all));
    await expect
      .poll(
        async () => (await env.DB.prepare('SELECT count(*) AS n FROM slicing_cleanup').first('n')) as number,
      )
      .toBe(0);
  });
});

describe('migration 0017_slicing_review', () => {
  it('leaves what the versions before did not clean up to the cleanup', async () => {
    await reset();
    await applyD1Migrations(
      env.DB,
      env.TEST_MIGRATIONS.filter((m) => m.name < '0017'),
    );
    await env.DB.batch(env.TEST_SEED.flatMap((m) => m.queries).map((sql) => env.DB.prepare(sql)));
    const add = env.DB.prepare(
      `INSERT INTO request_slicings (id, request_id, file_id, user_id, status, status_since, created_at, params_json,
                                     superseded, preview_key) VALUES (?1, 2, 11, 3, ?2, ?3, ?3, '{}', ?4, ?5)`,
    );
    const row = async (status: string, superseded = 0) => {
      const id = uuid();
      await add.bind(id, status, ago(60), superseded, `slicings/${id}.blp.gz`).run();
      return id;
    };
    const [current, replaced, discarded, cancelled, failed, running] = [
      await row('done'),
      await row('done', 1),
      await row('discarded'),
      await row('cancelled'),
      await row('failed'),
      await row('slicing'),
    ];
    await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);

    const { results } = await env.DB.prepare(
      'SELECT slicing_id, user_id, running, tell_bridge, delete_preview FROM slicing_cleanup',
    ).all<Record<string, unknown>>();
    const left = { user_id: 3, running: 0, delete_preview: 1 };
    const byId = (a: Record<string, unknown>, b: Record<string, unknown>) =>
      String(a.slicing_id).localeCompare(String(b.slicing_id));
    expect(results.sort(byId)).toEqual(
      [
        { slicing_id: replaced, ...left, tell_bridge: 0 },
        { slicing_id: discarded, ...left, tell_bridge: 1 },
        { slicing_id: cancelled, ...left, tell_bridge: 1 },
      ].sort(byId),
    );
    const kept = await env.DB.prepare('SELECT id FROM request_slicings WHERE preview_key IS NOT NULL').all<{
      id: string;
    }>();
    expect(kept.results.map((r) => r.id).sort()).toEqual([current, failed, running].sort());
    // One day's starts count from before as well.
    expect(await env.DB.prepare('SELECT count(*) AS n FROM slicing_starts').first('n')).toBe(6);
  });
});

describe('an admin’s slicing of somebody’s request', () => {
  it('is ended by an admin only, not by the request’s owner', async () => {
    const { lea, file, token, bridge } = await ready();
    const admin = await loginAs('admin');
    const slicing = await json<UserSlicing>(await start(admin, file.id));
    for (const what of ['cancel', 'discard'] as const) {
      const refused = await post(lea, slicing.id, what);
      expect(refused.status).toBe(403);
      expect((await json<ErrorResponse>(refused)).error.message).toContain('whoever started this slicing');
      // Somebody without a part in it does not even hear that it exists.
      expect((await post(await loginAs('max'), slicing.id, what)).status).toBe(404);
    }
    await sendEvents(token, [ended(slicing)]);
    expect((await post(lea, slicing.id, 'discard')).status).toBe(403);
    await settle();
    expect(told(bridge, 'slicing.cancel', slicing.id)).toBe(0);
    expect(told(bridge, 'slicing.discard', slicing.id)).toBe(0);
    expect((await get(lea, slicing.id)).status).toBe('done');
    expect((await post(admin, slicing.id, 'discard')).status).toBe(200);
  });

  it('an admin may cancel and discard the owner’s', async () => {
    const { lea, file, token, bridge } = await ready();
    const admin = await loginAs('admin');
    const slicing = await json<UserSlicing>(await start(lea, file.id));
    bridge.send({
      type: 'slicing.state',
      slicing_id: slicing.id,
      status: 'slicing',
      position: null,
      status_since: null,
      fetched_bytes: null,
      total_bytes: null,
    });
    await settle();
    expect((await post(admin, slicing.id, 'cancel')).status).toBe(202);
    await sendEvents(token, [ended(slicing)]);
    expect((await post(admin, slicing.id, 'discard')).status).toBe(200);
    expect((await get(lea, slicing.id)).status).toBe('discarded');
  });

  it('may be opened by the request’s owner, as the list shows it', async () => {
    const { lea, file } = await ready();
    const slicing = await json<UserSlicing>(await start(await loginAs('admin'), file.id));
    const list = await json<UserSlicingList>(await call(`/api/slicing/requests/${REQUEST}`, { cookie: lea }));
    expect(list.slicings.map((s) => s.id)).toEqual([slicing.id]);
    expect((await call(`/api/slicing/${slicing.id}`, { cookie: lea })).status).toBe(200);
    expect((await call(`/api/slicing/${slicing.id}`, { cookie: await loginAs('max') })).status).toBe(404);
  });
});

describe('several copies', () => {
  const startOf = (cookie: string, file: number, body: Record<string, unknown> = {}) =>
    call(`/api/slicing/requests/${REQUEST}`, {
      method: 'POST',
      cookie,
      body: { file_id: file, profile_id: PROFILE.id, filament: { kind: 'spool', spool_id: 7 }, ...body },
    });

  it('go to the bridge as asked for, and the slicing says so; without a word it is one', async () => {
    const { lea, file, bridge, token } = await ready();
    bridge.send(catalogMessage({ max_copies: 100 }));
    await settle();
    const catalog = await json<SlicingCatalog>(await call('/api/slicing/catalog', { cookie: lea }));
    expect(catalog.max_copies).toBe(100);

    const four = await json<UserSlicing>(await startOf(lea, file.id, { copies: 4 }));
    expect(four.copies).toBe(4);
    await settle();
    expect(bridge.received.filter((m) => m.type === 'slicing.start').at(-1)).toMatchObject({ copies: 4 });
    await sendEvents(token, [ended(four)]);
    expect(await get(lea, four.id)).toMatchObject({ status: 'done', copies: 4 });

    const one = await json<UserSlicing>(await startOf(lea, file.id));
    expect(one.copies).toBe(1);
    await settle();
    expect(bridge.received.filter((m) => m.type === 'slicing.start').at(-1)).toMatchObject({ copies: 1 });
  });

  it('are refused where a bridge would print one only, and beyond the limit', async () => {
    const { lea, file, bridge } = await ready();
    const catalog = await json<SlicingCatalog>(await call('/api/slicing/catalog', { cookie: lea }));
    expect(catalog.max_copies).toBe(1);
    expect((await startOf(lea, file.id, { copies: 2 })).status).toBe(400);
    bridge.send(catalogMessage({ max_copies: 10 }));
    await settle();
    for (const copies of [0, 1.5, 11, 101])
      expect((await startOf(lea, file.id, { copies })).status).toBe(400);
    expect((await startOf(lea, file.id, { copies: 10 })).status).toBe(202);
  });
});

describe('several STLs on one plate', () => {
  const startOf = (cookie: string, file: number, body: Record<string, unknown> = {}) =>
    call(`/api/slicing/requests/${REQUEST}`, {
      method: 'POST',
      cookie,
      body: { file_id: file, profile_id: PROFILE.id, filament: { kind: 'spool', spool_id: 7 }, ...body },
    });
  /** As `ready`, with a second STL and a bridge that takes several. */
  async function withFoot(catalog: Record<string, unknown> = { max_copies: 100, max_models: 3 }) {
    const known = await ready();
    known.bridge.send(catalogMessage(catalog));
    await settle();
    const foot = await json<JobFile>(await upload(REQUEST, known.lea, 'model', 'foot.stl', SAMPLE.stl));
    return { ...known, foot };
  }

  it('go to the bridge each with its count, and the slicing names them', async () => {
    const { lea, file, foot, bridge, token } = await withFoot();
    const catalog = await json<SlicingCatalog>(await call('/api/slicing/catalog', { cookie: lea }));
    expect(catalog.max_models).toBe(3);

    const others = [{ file_id: foot.id, copies: 2 }];
    const both = await json<UserSlicing>(await startOf(lea, file.id, { copies: 2, others }));
    expect(both).toMatchObject({
      file_id: file.id,
      copies: 2,
      others: [{ ...others[0], filename: 'foot.stl' }],
    });
    await settle();
    expect(bridge.received.filter((m) => m.type === 'slicing.start').at(-1)).toMatchObject({
      file_id: file.id,
      copies: 2,
      others,
    });
    await sendEvents(token, [ended(both)]);
    expect(await get(lea, both.id)).toMatchObject({ status: 'done', others: [{ filename: 'foot.stl' }] });

    // Alone again: nothing of the others is said, as before there were any.
    expect((await json<UserSlicing>(await startOf(lea, file.id))).others).toEqual([]);
    await settle();
    expect(bridge.received.filter((m) => m.type === 'slicing.start').at(-1)).not.toHaveProperty('others');
  });

  it('are refused where a bridge would leave them out, and beyond its limits', async () => {
    const { lea, file, foot, bridge } = await withFoot({ max_copies: 100 });
    const of = (...ids: number[]) => ids.map((file_id) => ({ file_id, copies: 1 }));
    const refused = async (body: Record<string, unknown>) => {
      const res = await startOf(lea, file.id, body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      return ((await res.json()) as { error: { message: string } }).error.message;
    };
    expect(await refused({ others: of(foot.id) })).toContain('several models');

    bridge.send(
      catalogMessage({ max_copies: 10, max_models: 2, max_model_bytes: Math.ceil(file.size * 1.5) }),
    );
    await settle();
    expect(await refused({ others: of(foot.id) })).toContain('too large together');
    bridge.send(catalogMessage({ max_copies: 10, max_models: 2 }));
    await settle();
    expect(await refused({ copies: 6, others: [{ file_id: foot.id, copies: 5 }] })).toContain('At most 10');
    const third = await json<JobFile>(await upload(REQUEST, lea, 'model', 'lid.stl', SAMPLE.stl));
    expect(await refused({ others: of(foot.id, third.id) })).toContain('At most 2 different models');
    await refused({ others: of(file.id) });
    await refused({ others: of(foot.id, foot.id) });
    await refused({ others: [{ file_id: foot.id, copies: 0 }] });
    expect(await refused({ others: of(9999) })).toContain('Only STL files of this request');
    expect(
      (await startOf(lea, file.id, { copies: 5, others: [{ file_id: foot.id, copies: 5 }] })).status,
    ).toBe(202);
  });

  it('take no project and none beside one', async () => {
    const { lea, file } = await withFoot({
      max_copies: 100,
      max_models: 3,
      model_formats: ['stl', '3mf'],
    });
    const project = await json<JobFile>(
      await upload(REQUEST, lea, 'model', 'box.3mf', exampleProject('plates.3mf')),
    );
    for (const [main, other] of [
      [file.id, project.id],
      [project.id, file.id],
    ])
      expect((await startOf(lea, main!, { others: [{ file_id: other, copies: 1 }] })).status).toBe(400);
  });

  it('go with a file that is deleted, whichever of them it is', async () => {
    const { lea, file, foot, token, bridge } = await withFoot();
    const both = await json<UserSlicing>(
      await startOf(lea, file.id, { others: [{ file_id: foot.id, copies: 1 }] }),
    );
    await sendEvents(token, [ended(both, { result: { ...ended(both).data.result, preview: false } })]);
    await call(`/api/jobs/${REQUEST}/files/${foot.id}`, { method: 'DELETE', cookie: lea });
    await settle();
    expect(bridge.received.find((m) => m.type === 'slicing.discard')).toMatchObject({ slicing_id: both.id });
    expect((await get(lea, both.id)).status).toBe('discarded');
  });
});

describe('3MF projects', () => {
  const RED = { kind: 'material', material: 'PETG', color_hex: '#ff0000' } as const;
  const BLACK = { kind: 'spool', spool_id: 7 } as const;

  /** As `ready`, with a project beside the STL and a bridge that takes both. */
  async function withProject(
    catalog: Record<string, unknown> = { model_formats: ['stl', '3mf'], max_filaments: 4 },
  ) {
    const known = await ready();
    known.bridge.send(catalogMessage(catalog));
    await settle();
    const up = await upload(REQUEST, known.lea, 'model', 'box.stl.3mf', exampleProject('plates.3mf'));
    expect(up.status).toBe(201);
    return { ...known, project: await json<JobFile>(up) };
  }
  const startWith = (cookie: string, body: Record<string, unknown>) =>
    call(`/api/slicing/requests/${REQUEST}`, {
      method: 'POST',
      cookie,
      body: { profile_id: PROFILE.id, ...body },
    });
  const used = (colours: number[], grams: number, purged: number, spool: number | null = null) => ({
    colours,
    material: 'PETG',
    color_hex: '#1A1A1A',
    spool_id: spool,
    grams,
    purged_grams: purged,
  });

  it('are offered only when the bridge says so', async () => {
    const { lea, project, bridge } = await withProject({});
    let catalog = await json<SlicingCatalog>(await call('/api/slicing/catalog', { cookie: lea }));
    expect(catalog).toMatchObject({ model_formats: ['stl'], max_filaments: 1 });
    expect((await startWith(lea, { file_id: project.id, plate: 1, filament: BLACK })).status).toBe(400);
    bridge.send(catalogMessage({ model_formats: ['stl', '3mf'], max_filaments: 4 }));
    await settle();
    catalog = await json<SlicingCatalog>(await call('/api/slicing/catalog', { cookie: lea }));
    expect(catalog).toMatchObject({ model_formats: ['stl', '3mf'], max_filaments: 4 });
    expect((await startWith(lea, { file_id: project.id, plate: 1, filament: BLACK })).status).toBe(202);
  });

  it('go to the bridge with their plate, in one filament or with one per colour', async () => {
    const { lea, project, bridge, token } = await withProject();
    const one = await json<UserSlicing>(
      await startWith(lea, { file_id: project.id, plate: 2, filament: BLACK }),
    );
    expect(one).toMatchObject({
      plate: 2,
      filaments: [{ colours: [], spool_id: 7, material: 'PETG', grams: null }],
    });
    await settle();
    const message = bridge.received.filter((m) => m.type === 'slicing.start').at(-1)!;
    expect(message).toMatchObject({ plate: 2, filament: BLACK });
    expect(message).not.toHaveProperty('filaments');
    await sendEvents(token, [ended(one, { plate: 2 })]);

    const filaments = [
      { colour: 1, filament: BLACK },
      { colour: 3, filament: RED },
    ];
    const two = await json<UserSlicing>(await startWith(lea, { file_id: project.id, plate: 2, filaments }));
    expect(two.filaments).toMatchObject([
      { colours: [1], spool_id: 7, material: 'PETG' },
      { colours: [3], spool_id: null, material: 'PETG', color_hex: '#FF0000' },
    ]);
    await settle();
    const next = bridge.received.filter((m) => m.type === 'slicing.start').at(-1)!;
    expect(next).toMatchObject({ plate: 2, filaments, replaces_job_id: 41 });
    expect(next).not.toHaveProperty('filament');
  });

  it('keep what each filament takes, and cost what all of them do', async () => {
    const { lea, project, token } = await withProject();
    const slicing = await json<UserSlicing>(
      await startWith(lea, {
        file_id: project.id,
        plate: 2,
        filaments: [
          { colour: 1, filament: { ...RED, color_hex: '#FFFFFF' } },
          { colour: 2, filament: RED },
        ],
      }),
    );
    const filaments = [used([1], 1000, 200), used([2], 500, 100)];
    await sendEvents(token, [ended(slicing, { plate: 2, filaments, filament_changes: 12 })]);
    const now = await get(lea, slicing.id);
    expect(now).toMatchObject({ status: 'done', filaments, filament_changes: 12 });
    // 1.5 kg of PETG at its typical 22 € per kg.
    expect(now.cost_eur).toBeCloseTo(33);
  });

  it('have a result per plate: slicing plate 2 leaves the one of plate 1', async () => {
    const { lea, project, file, token, bridge } = await withProject();
    const sliced = async (body: Record<string, unknown>, job_id: number) => {
      const slicing = await json<UserSlicing>(await startWith(lea, { filament: BLACK, ...body }));
      await sendEvents(token, [ended(slicing, { plate: body.plate ?? null, job_id })]);
      return slicing.id;
    };
    const stl = await sliced({ file_id: file.id }, 41);
    const first = await sliced({ file_id: project.id, plate: 1 }, 42);
    const second = await sliced({ file_id: project.id, plate: 2 }, 43);
    const again = await sliced({ file_id: project.id, plate: 1 }, 44);
    const starts = bridge.received.filter((m) => m.type === 'slicing.start');
    expect(starts.map((m) => m.replaces_job_id)).toEqual([null, null, null, 42]);
    const { slicings } = await json<UserSlicingList>(
      await call(`/api/slicing/requests/${REQUEST}`, { cookie: lea }),
    );
    const current = slicings.filter((entry) => entry.current).map((entry) => entry.id);
    expect(new Set(current)).toEqual(new Set([stl, second, again]));
    expect(slicings.find((entry) => entry.id === first)?.current).toBe(false);
  });

  it('lose only the plate an admin sliced over', async () => {
    const { lea, project, token } = await withProject();
    const results: UserSlicing[] = [];
    for (const [plate, job_id] of [
      [1, 42],
      [2, 43],
    ] as const) {
      const slicing = await json<UserSlicing>(
        await startWith(lea, { file_id: project.id, plate, filament: BLACK }),
      );
      await sendEvents(token, [ended(slicing, { plate, job_id })]);
      results.push(slicing);
    }
    const byAdmin = { origin: 'admin', app_slicing_id: null, plate: 1, job_id: 50, replaced_job_ids: [42] };
    await sendEvents(token, [ended(results[0]!, byAdmin)]);
    expect((await get(lea, results[0]!.id)).current).toBe(false);
    expect((await get(lea, results[1]!.id)).current).toBe(true);
  });

  it('take the plate the bridge found when none was named', async () => {
    const { lea, project, token } = await withProject();
    const slicing = await json<UserSlicing>(await startWith(lea, { file_id: project.id, filament: BLACK }));
    expect(slicing.plate).toBeNull();
    await sendEvents(token, [ended(slicing, { plate: 1 })]);
    expect((await get(lea, slicing.id)).plate).toBe(1);
  });

  it('refuse what cannot be: a sliced file, colours of an STL, both or neither, a colour twice, too many', async () => {
    const { lea, project, file } = await withProject();
    const sliced = await json<JobFile>(
      await upload(REQUEST, lea, 'model', 'box.gcode.3mf', exampleProject('sliced.3mf')),
    );
    const colours = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        colour: index + 1,
        filament: { ...RED, color_hex: `#00000${index}` },
      }));
    const refused = [
      { file_id: sliced.id, plate: 1, filament: BLACK },
      { file_id: file.id, plate: 1, filament: BLACK },
      { file_id: file.id, filaments: colours(1) },
      { file_id: project.id, plate: 1 },
      { file_id: project.id, plate: 1, filament: BLACK, filaments: colours(1) },
      { file_id: project.id, plate: 1, filaments: [...colours(1), ...colours(1)] },
      { file_id: project.id, plate: 1, filaments: colours(5) },
      { file_id: project.id, plate: 0, filament: BLACK },
    ];
    for (const body of refused) expect((await startWith(lea, body)).status, JSON.stringify(body)).toBe(400);
    // Five colours in one filament are one filament.
    const same = colours(5).map((entry) => ({ ...entry, filament: RED }));
    expect((await startWith(lea, { file_id: project.id, plate: 1, filaments: same })).status).toBe(202);
  });
});
