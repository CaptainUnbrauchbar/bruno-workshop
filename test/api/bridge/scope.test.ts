// The token of the bridge: who makes one, what it reaches (/api/bridge/* and the inventory calls the bridge makes,
// for filament spools and their tag fields only) and that it is refused everywhere else – on every route of the
// OpenAPI document, nothing listed by hand, and on the few routes that document leaves out. And who else reaches
// /api/bridge/*: the API token of an admin, nobody besides.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { BridgeEventResult, BridgeHello } from '../../../src/shared/bridgeChannel';
import type { Item } from '../../../src/shared/inventory/schemas';
import type { ApiToken, ApiTokenCreated, AuthStatus, ErrorResponse, User } from '../../../src/shared/schemas';
import { bridgeTokenAllows } from '../../../src/worker/lib/bridgeScope';
import { asBridge, bridgeToken, call, createToken, jobEvent, json, loginAs } from './helpers';

const METHODS = ['get', 'post', 'put', 'patch', 'delete'] as const;

interface Operation {
  method: string;
  template: string;
  path: string;
}

const PARAMS: Record<string, string> = {
  id: '1',
  request_id: '1',
  fileId: '1',
  file_id: '1',
  eventId: '1',
  name: 'a.stl',
  key: 'items/1/00000000-0000-0000-0000-000000000000.webp',
};

async function operations(): Promise<Operation[]> {
  const res = await call('/api/openapi.json', { cookie: await loginAs('admin') });
  const doc = await json<{ paths: Record<string, Record<string, unknown>> }>(res);
  return Object.entries(doc.paths).flatMap(([template, item]) =>
    METHODS.flatMap((method) => {
      if (!item[method]) return [];
      const path = template.replace(/\{(\w+)\}/g, (_, name: string) => PARAMS[name] ?? 'x');
      return [{ method: method.toUpperCase(), template, path }];
    }),
  );
}

const label = (op: Operation) => `${op.method} ${op.template}`;
const isBridgeRoute = (op: Operation) => op.template.startsWith('/api/bridge/');
/** Reachable without sign-in: these never look at a token. */
const isPublic = (op: Operation) =>
  ['/api/auth/login', '/api/auth/logout'].includes(op.template) ||
  (op.template === '/api/auth/me' && op.method === 'GET');

/** A body where the method takes one, so that a refusal can only come from the access rule. */
function send(op: Operation, init: { token?: string; cookie?: string }): Promise<Response> {
  const body = op.method === 'GET' || op.method === 'DELETE' ? undefined : {};
  return call(op.path, { ...init, method: op.method, body, origin: init.token ? null : undefined });
}

async function expectRefused(res: Response, status: 401 | 403, what: string) {
  expect(res.status, what).toBe(status);
  const { error } = await json<ErrorResponse>(res);
  expect(error.code, what).toBe(status === 401 ? 'unauthorized' : 'forbidden');
}

const rowCounts = () =>
  env.DB.prepare(
    `SELECT (SELECT count(*) FROM jobs) AS jobs, (SELECT count(*) FROM users) AS users,
            (SELECT count(*) FROM items) AS items, (SELECT count(*) FROM locations) AS locations,
            (SELECT count(*) FROM categories) AS categories, (SELECT count(*) FROM api_tokens) AS tokens,
            (SELECT count(*) FROM job_events) AS history, (SELECT count(*) FROM job_files) AS files`,
  ).first();

describe('making a bridge token', () => {
  it('an admin makes one in the token management; it looks like any token and says its kind', async () => {
    const cookie = await loginAs('admin');
    const res = await call('/api/tokens', {
      method: 'POST',
      cookie,
      body: { name: 'Bridge at the printer', kind: 'bridge' },
    });
    expect(res.status).toBe(201);
    const created = await json<ApiTokenCreated>(res);
    expect(created).toMatchObject({ name: 'Bridge at the printer', kind: 'bridge', last_used_at: null });
    // The form the bridge's settings check.
    expect(created.token).toMatch(/^pq_[A-Za-z0-9_-]{43}$/);

    // Without a kind a token is personal, as before.
    const personal = await call('/api/tokens', { method: 'POST', cookie, body: { name: 'Script' } });
    expect((await json<ApiTokenCreated>(personal)).kind).toBe('personal');
    const { tokens } = await json<{ tokens: ApiToken[] }>(await call('/api/tokens', { cookie }));
    expect(tokens.map((t) => [t.name, t.kind])).toEqual([
      ['Script', 'personal'],
      ['Bridge at the printer', 'bridge'],
    ]);
    expect(tokens.every((t) => !('token' in t))).toBe(true);
  });

  it('only an admin: a person who may make personal tokens may not make this one', async () => {
    const cookie = await loginAs('max');
    const res = await call('/api/tokens', { method: 'POST', cookie, body: { name: 'Mine', kind: 'bridge' } });
    await expectRefused(res, 403, 'a bridge token for Max');
    expect((await json<{ tokens: ApiToken[] }>(await call('/api/tokens', { cookie }))).tokens).toEqual([]);

    const unknown = await call('/api/tokens', {
      method: 'POST',
      cookie: await loginAs('admin'),
      body: { name: 'X', kind: 'panel' },
    });
    expect(unknown.status).toBe(400);
  });

  it('it goes with the admin role, and stops with the account', async () => {
    const admin = await loginAs('admin');
    // A second admin who makes both kinds of token.
    const made = await call('/api/admin/users', {
      method: 'POST',
      cookie: admin,
      body: { name: 'Second', pin: 'second-admin-pin', role: 'admin' },
    });
    const second = await json<User>(made);
    const login = await call('/api/auth/login', {
      method: 'POST',
      body: { name: 'Second', pin: 'second-admin-pin' },
      headers: { 'CF-Connecting-IP': '203.0.113.9' },
    });
    const cookie = /pq_session=[^;]+/.exec(login.headers.get('Set-Cookie') ?? '')?.[0] ?? '';
    const make = async (kind: 'personal' | 'bridge') =>
      (
        await json<ApiTokenCreated>(
          await call('/api/tokens', { method: 'POST', cookie, body: { name: kind, kind } }),
        )
      ).token;
    const bridge = await make('bridge');
    const personal = await make('personal');
    expect((await asBridge(bridge, '/api/bridge/hello')).status).toBe(200);

    // No longer an admin, but still allowed personal tokens: the bridge token is gone, the personal one stays.
    const demoted = await call(`/api/admin/users/${second.id}`, {
      method: 'PATCH',
      cookie: admin,
      body: { role: 'user', permissions: ['api_tokens'] },
    });
    expect(demoted.status).toBe(200);
    await expectRefused(
      await asBridge(bridge, '/api/bridge/hello'),
      401,
      'the bridge token of a former admin',
    );
    expect((await call('/api/jobs', { token: personal, origin: null })).status).toBe(200);
    const kinds = await env.DB.prepare('SELECT kind FROM api_tokens WHERE user_id = ?')
      .bind(second.id)
      .all<{ kind: string }>();
    expect(kinds.results).toEqual([{ kind: 'personal' }]);

    // A deactivated account: its bridge token stops at once.
    const token = await bridgeToken();
    expect((await asBridge(token, '/api/bridge/hello')).status).toBe(200);
    await env.DB.prepare('UPDATE users SET active = 0 WHERE id = 1').run();
    await expectRefused(await asBridge(token, '/api/bridge/hello'), 401, 'the token of a deactivated admin');
  });

  it('a bridge token that somehow belongs to a non-admin is refused', async () => {
    const token = await createToken('max', 'personal');
    await env.DB.prepare("UPDATE api_tokens SET kind = 'bridge' WHERE user_id = 2").run();
    await expectRefused(await asBridge(token, '/api/bridge/hello'), 401, 'a bridge token of Max');
  });
});

describe('what a bridge token reaches', () => {
  it('hello: the contract, the limits and the kind of the token', async () => {
    const hello = await json<BridgeHello>(await asBridge(await bridgeToken(), '/api/bridge/hello'));
    expect(hello).toEqual({
      contract: 1,
      contracts: [1],
      app_version: expect.stringMatching(/^\d+\.\d+\.\d+$/),
      now: expect.stringMatching(/^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\dZ$/),
      token: 'bridge',
      limits: {
        events_per_call: 5,
        bookings_per_call: 10,
        body_bytes: 65_536,
        progress_interval_seconds: 30,
        progress_stale_seconds: 120,
      },
      event_types: [
        'job_started',
        'job_completed',
        'job_failed',
        'job_cancelled',
        'job_outcome',
        'job_removed',
        'print_finished',
        'print_failed',
        'print_paused',
        'hms_error',
        'slicing_ended',
      ],
    });
    // The token the bridge had before bridge tokens existed says what it is.
    const personal = await json<BridgeHello>(
      await asBridge(await createToken('admin', 'personal'), '/api/bridge/hello'),
    );
    expect(personal.token).toBe('personal');
  });

  it('the inventory calls the bridge makes for its spools', async () => {
    const token = await bridgeToken();
    const items = '/api/admin/inventory/items';
    // The list of spools, page by page.
    const list = await asBridge(token, `${items}?type=filament&limit=100&offset=0`);
    expect(list.status).toBe(200);
    expect((await json<{ items: Item[] }>(list)).items.map((i) => i.id)).toEqual([7, 8]);
    // One spool.
    expect((await json<Item>(await asBridge(token, `${items}/7`))).name).toBe('PETG Black');
    // A new spool, as the touch panel creates one for a blank tag.
    const created = await asBridge(token, items, {
      method: 'POST',
      body: {
        item_type: 'filament',
        category: 'Filament',
        attributes: { material: 'PLA', farbe_name: 'Blue', nfc_uid: '04A1B2C3D4E5F6' },
      },
    });
    expect(created.status).toBe(201);
    const spool = await json<Item>(created);
    // Linking a spool to a tag: the whole attributes, as the bridge sends them today.
    const linked = await asBridge(token, `${items}/${spool.id}`, {
      method: 'PATCH',
      body: { attributes: { ...spool.attributes, bambu_tray_uuid: 'A1B2C3D4E5F60718293A4B5C6D7E8F90' } },
    });
    expect(linked.status).toBe(200);
    expect((await json<Item>(linked)).attributes).toMatchObject({
      material: 'PLA',
      nfc_uid: '04A1B2C3D4E5F6',
      bambu_tray_uuid: 'A1B2C3D4E5F60718293A4B5C6D7E8F90',
    });
    // The key-only write, as the bridge is to send it.
    const fields = await asBridge(token, `${items}/${spool.id}/spool-fields`, {
      method: 'PATCH',
      body: { tray_info_idx: 'GFA00', nfc_uid: null },
    });
    expect(fields.status).toBe(200);
    const after = (await json<Item>(fields)).attributes;
    expect(after).toMatchObject({ tray_info_idx: 'GFA00', material: 'PLA' });
    expect(after).not.toHaveProperty('nfc_uid');
  });

  it('filament only: no part and no tool, whether read, listed or created', async () => {
    const token = await bridgeToken();
    const items = '/api/admin/inventory/items';
    const before = await rowCounts();
    // The list says in so many words that it means filament.
    for (const query of ['', '?type=part', '?type=tool', '?limit=100', '?type=part&type=filament']) {
      await expectRefused(await asBridge(token, `${items}${query}`), 403, `GET ${items}${query}`);
    }
    // Two kinds at once get past the rule on the first one and are no valid query: never a list of parts.
    expect((await asBridge(token, `${items}?type=filament&type=part`)).status).toBe(400);
    // An item that is no spool is not there for the bridge: the same answer as for an id nobody has.
    const part = await env.DB.prepare("SELECT id FROM items WHERE item_type = 'part' LIMIT 1").first<{
      id: number;
    }>();
    expect(part).not.toBeNull();
    for (const id of [part?.id ?? 0, 9999]) {
      expect((await asBridge(token, `${items}/${id}`)).status, `GET item ${id}`).toBe(404);
      const patch = await asBridge(token, `${items}/${id}`, {
        method: 'PATCH',
        body: { attributes: { nfc_uid: '04A1B2C3D4E5F6' } },
      });
      expect(patch.status, `PATCH item ${id}`).toBe(404);
      const fields = await asBridge(token, `${items}/${id}/spool-fields`, {
        method: 'PATCH',
        body: { nfc_uid: '04A1B2C3D4E5F6' },
      });
      expect(fields.status, `spool fields of item ${id}`).toBe(404);
    }
    // A new item is a spool or nothing.
    for (const body of [
      { item_type: 'part', name: 'Screw', category: 'Sonstiges' },
      { item_type: 'tool', name: 'Pliers', category: 'Werkzeug' },
      { name: 'No kind', category: 'Filament' },
      {},
    ]) {
      await expectRefused(
        await asBridge(token, items, { method: 'POST', body }),
        403,
        `POST ${JSON.stringify(body)}`,
      );
    }
    expect(await rowCounts()).toEqual(before);
  });

  it('of a spool it writes the tag fields and nothing else', async () => {
    const token = await bridgeToken();
    const path = '/api/admin/inventory/items/7';
    const stored = () =>
      env.DB.prepare(
        'SELECT name, quantity, price, notes, location_id, category, attributes FROM items WHERE id = 7',
      ).first<Record<string, unknown>>();
    const before = await stored();
    // Anything but `attributes` is refused, alone or along with them.
    for (const body of [
      { quantity: 5 },
      { name: 'Mine now' },
      { price: 0.01 },
      { item_type: 'part' },
      { location_id: null },
      { attributes: { nfc_uid: '04A1B2C3D4E5F6' }, quantity: 5 },
      { attributes: { nfc_uid: '04A1B2C3D4E5F6' }, notes: 'x' },
      [],
    ]) {
      await expectRefused(
        await asBridge(token, path, { method: 'PATCH', body }),
        403,
        `PATCH ${JSON.stringify(body)}`,
      );
    }
    expect(await stored()).toEqual(before);

    // Attributes read a while ago come back with the tag: only the tag fields are written. The weight a booking
    // has changed since, and every other attribute, stay as they are in the app.
    const spool = await json<Item>(await asBridge(token, path));
    await env.DB.prepare(
      "UPDATE items SET quantity = 400, attributes = json_set(attributes, '$.bruttogewicht_g', 650) WHERE id = 7",
    ).run();
    const res = await asBridge(token, path, {
      method: 'PATCH',
      body: {
        attributes: {
          ...spool.attributes,
          material: 'ABS',
          farbe_name: 'Pink',
          made_up: 'yes',
          nfc_uid: '04:a1:b2:c3:d4:e5:f6',
          tray_info_idx: 'GFG99',
        },
      },
    });
    expect(res.status).toBe(200);
    const after = await json<Item>(res);
    expect(after.quantity).toBe(400);
    expect(after.attributes).toEqual({
      ...spool.attributes,
      bruttogewicht_g: 650,
      nfc_uid: '04A1B2C3D4E5F6',
      tray_info_idx: 'GFG99',
    });
    expect(after.name).toBe(spool.name);

    // No tag field among them: nothing is written at all.
    const none = await asBridge(token, path, {
      method: 'PATCH',
      body: { attributes: { material: 'ABS', bruttogewicht_g: 1 } },
    });
    expect(none.status).toBe(200);
    expect((await json<Item>(none)).attributes).toEqual(after.attributes);
    // A tag field that does not fit is a 400, one another spool holds a 409 – never a silent write.
    const bad = await asBridge(token, path, { method: 'PATCH', body: { attributes: { nfc_uid: 12 } } });
    expect(bad.status).toBe(400);
    // A body with nothing to write is a mistake, not a success: no `attributes`, or something that is no object.
    for (const body of [
      {},
      { attributes: 'x' },
      { attributes: null },
      { attributes: ['nfc_uid'] },
      { attributes: 7 },
    ]) {
      const res = await asBridge(token, path, { method: 'PATCH', body });
      expect(res.status, JSON.stringify(body)).toBe(400);
      const { error } = await json<ErrorResponse>(res);
      expect(error.code).toBe('validation_error');
      expect(error.details?.map((d) => d.path)).toEqual(['attributes']);
    }
    expect((await json<Item>(await asBridge(token, path))).attributes).toEqual(after.attributes);
    await asBridge(token, '/api/admin/inventory/items/8/spool-fields', {
      method: 'PATCH',
      body: { nfc_uid: '04FFEEDDCCBBAA' },
    });
    const taken = await asBridge(token, path, {
      method: 'PATCH',
      body: { attributes: { nfc_uid: '04FFEEDDCCBBAA' } },
    });
    expect(taken.status).toBe(409);
    expect((await json<Item>(await asBridge(token, path))).attributes.nfc_uid).toBe('04A1B2C3D4E5F6');
  });

  it('a new spool goes into a filament category the app has: no other kind’s, and no new one', async () => {
    const token = await bridgeToken();
    const items = '/api/admin/inventory/items';
    const categories = () =>
      env.DB.prepare('SELECT name, item_type FROM categories ORDER BY id').all<{
        name: string;
        item_type: string;
      }>();
    const before = (await categories()).results;
    const counts = await rowCounts();
    const part = before.find((category) => category.item_type === 'part');
    expect(part).toBeDefined();

    for (const category of [part?.name ?? '', 'Werkzeug', 'Brand new shelf', 'filament 2']) {
      const res = await asBridge(token, items, {
        method: 'POST',
        body: { item_type: 'filament', category, attributes: { material: 'PLA', farbe_name: 'Blue' } },
      });
      expect(res.status, category).toBe(400);
      const { error } = await json<ErrorResponse>(res);
      expect(error.code).toBe('validation_error');
      expect(error.details?.map((d) => d.path)).toEqual(['category']);
      expect(error.message).toContain(category);
    }
    // Nothing was created, neither an item nor a category.
    expect(await rowCounts()).toEqual(counts);
    expect((await categories()).results).toEqual(before);

    // The filament category itself, in any case of its letters, and no category at all (the built-in one).
    for (const body of [
      { item_type: 'filament', category: 'Filament', attributes: { material: 'PLA', farbe_name: 'Blue' } },
      { item_type: 'filament', category: 'filament', attributes: { material: 'PETG', farbe_name: 'Red' } },
      { item_type: 'filament', attributes: { material: 'PLA', farbe_name: 'Green' } },
    ]) {
      const res = await asBridge(token, items, { method: 'POST', body });
      expect(res.status, JSON.stringify(body)).toBe(201);
      expect(await json<Item>(res)).toMatchObject({ item_type: 'filament', category: 'Filament' });
    }
    expect((await categories()).results).toEqual(before);
    // An admin's own token still creates categories on the way, as before.
    const own = await asBridge(await createToken('admin', 'personal'), items, {
      method: 'POST',
      body: {
        item_type: 'filament',
        category: 'Resin',
        attributes: { material: 'PLA', farbe_name: 'Clear' },
      },
    });
    expect(own.status).toBe(201);
  });

  it('an admin and their personal token keep the whole inventory: the narrowing is the bridge token’s', async () => {
    const token = await createToken('admin', 'personal');
    const items = '/api/admin/inventory/items';
    expect((await asBridge(token, items)).status).toBe(200);
    const part = await env.DB.prepare("SELECT id FROM items WHERE item_type = 'part' LIMIT 1").first<{
      id: number;
    }>();
    expect((await asBridge(token, `${items}/${part?.id ?? 0}`)).status).toBe(200);
    const patched = await asBridge(token, `${items}/7`, { method: 'PATCH', body: { notes: 'Opened' } });
    expect(patched.status).toBe(200);
    expect((await json<Item>(patched)).notes).toBe('Opened');
    const cookie = await loginAs('admin');
    expect((await call(items, { cookie })).status).toBe(200);
    expect((await call(`${items}/7`, { method: 'PATCH', cookie, body: { notes: 'By hand' } })).status).toBe(
      200,
    );
  });

  it('nothing else of the inventory: no adjust, weigh, delete, photo, lookup, locations, categories or usage', async () => {
    const token = await bridgeToken();
    const inventory = '/api/admin/inventory';
    const refused: [string, string, unknown?][] = [
      ['POST', `${inventory}/items/7/adjust`, { delta: -900 }],
      ['POST', `${inventory}/items/7/weigh`, { bruttogewicht_g: 250 }],
      ['DELETE', `${inventory}/items/7`],
      ['DELETE', `${inventory}/items/7/image`],
      ['GET', `${inventory}/items/lookup?nfc_uid=04A1B2C3D4E5F6`],
      ['GET', `${inventory}/locations`],
      ['POST', `${inventory}/locations`, { name: 'Shelf B' }],
      ['GET', `${inventory}/categories`],
      ['GET', `${inventory}/status`],
      ['POST', `${inventory}/import?replace=true`, { locations: [], categories: [], items: [] }],
      ['GET', '/api/inventory/items'],
      ['GET', '/api/filaments'],
      // The usage of a spool and assigning a booking afterwards: an admin's views, not the bridge's.
      ['GET', `${inventory}/items/7/usage`],
      ['GET', `${inventory}/bookings/open`],
      ['POST', `${inventory}/bookings/0193e3a2-7c1e-7b3a-9d5e-2f1d3b4c5a6e/assign`, { spool_id: 7 }],
    ];
    for (const [method, path, body] of refused) {
      await expectRefused(await asBridge(token, path, { method, body }), 403, `${method} ${path}`);
    }
    const row = await env.DB.prepare('SELECT quantity FROM items WHERE id = 7').first<{ quantity: number }>();
    expect(row?.quantity).toBe(930);
    expect((await env.DB.prepare('SELECT count(*) AS n FROM items').first<{ n: number }>())?.n).toBe(8);
  });

  it('every other route of the app refuses it (403), and nothing changes', async () => {
    const token = await bridgeToken();
    const before = await rowCounts();
    const all = await operations();
    // The document has the whole app: far more routes than the bridge may call.
    expect(all.length).toBeGreaterThan(60);
    let refused = 0;
    for (const op of all) {
      if (isPublic(op)) continue;
      // The inventory calls of the bridge have tests of their own above: what they take depends on the item.
      if (bridgeTokenAllows(op.method, op.path) && !isBridgeRoute(op)) continue;
      const res = await send(op, { token });
      if (isBridgeRoute(op)) {
        expect([401, 403], label(op)).not.toContain(res.status);
        await res.body?.cancel();
      } else {
        await expectRefused(res, 403, `${label(op)} with a bridge token`);
        refused += 1;
      }
    }
    expect(refused).toBeGreaterThan(50);
    // Only the calls of the bridge got through, and with an empty body none of them wrote anything.
    expect(await rowCounts()).toEqual(before);

    // The rule itself: these and nothing else.
    const reached = all.filter((op) => !isBridgeRoute(op) && bridgeTokenAllows(op.method, op.path));
    expect(reached.map(label).sort()).toEqual([
      'GET /api/admin/inventory/items',
      'GET /api/admin/inventory/items/{id}',
      'PATCH /api/admin/inventory/items/{id}',
      'PATCH /api/admin/inventory/items/{id}/spool-fields',
      'POST /api/admin/inventory/items',
    ]);
    expect(bridgeTokenAllows('PATCH', '/api/admin/inventory/items/7/spool-fields')).toBe(true);
    expect(bridgeTokenAllows('GET', '/api/admin/inventory/items/lookup')).toBe(false);
    expect(bridgeTokenAllows('DELETE', '/api/admin/inventory/items/7')).toBe(false);
    expect(bridgeTokenAllows('POST', '/api/admin/inventory/items/7/adjust')).toBe(false);
    expect(bridgeTokenAllows('GET', '/api/bridgehead')).toBe(false);
    expect(bridgeTokenAllows('HEAD', '/api/admin/inventory/items/7')).toBe(true);
  });

  it('the routes the OpenAPI document leaves out refuse it as well', async () => {
    // Downloads and the document itself are registered outside the document, so the test above never sees them.
    // Each exists (an admin's own token gets past the access rule) and is closed to the bridge.
    const token = await bridgeToken();
    const admin = await createToken('admin', 'personal');
    const outside = [
      '/api/admin/backups/2026-12-18.json',
      '/api/files/1/bracket.stl',
      '/api/filaments/1/image/spool.webp',
      '/api/inventory/images/items/1/00000000-0000-0000-0000-000000000000.webp',
      '/api/admin/inventory/images/items/1/00000000-0000-0000-0000-000000000000.webp',
      '/api/openapi.json',
    ];
    const documented = new Set((await operations()).map((op) => op.template));
    for (const path of outside) {
      await expectRefused(await asBridge(token, path), 403, `GET ${path} with a bridge token`);
      // A HEAD answer has no body: the status says it.
      expect((await asBridge(token, path, { method: 'HEAD' })).status, `HEAD ${path}`).toBe(403);
      const asAdmin = await asBridge(admin, path);
      expect([401, 403], `GET ${path} with an admin's token`).not.toContain(asAdmin.status);
      await asAdmin.body?.cancel();
      expect(bridgeTokenAllows('GET', path)).toBe(false);
    }
    // They are indeed not in the document: the reason this test lists them by hand.
    expect(outside.filter((path) => documented.has(path))).toEqual([]);
  });

  it('it is no sign-in of a person: the status says nobody, and it cannot manage tokens', async () => {
    const token = await bridgeToken();
    const me = await json<AuthStatus>(await call('/api/auth/me', { token, origin: null }));
    expect(me).toMatchObject({ authenticated: false, user: null });
    await expectRefused(await asBridge(token, '/api/tokens'), 403, 'GET /api/tokens');
    await expectRefused(
      await asBridge(token, '/api/tokens', { method: 'POST', body: { name: 'More', kind: 'bridge' } }),
      403,
      'POST /api/tokens',
    );
    await expectRefused(await asBridge(token, '/api/jobs'), 403, 'GET /api/jobs');
    await expectRefused(await asBridge(token, '/api/admin/jobs'), 403, 'GET /api/admin/jobs');
  });
});

describe('who else reaches /api/bridge/', () => {
  it('nobody without a token, and no signed-in browser, not even an admin', async () => {
    const admin = await loginAs('admin');
    const max = await loginAs('max');
    for (const op of (await operations()).filter(isBridgeRoute)) {
      await expectRefused(await send(op, {}), 401, `${label(op)} without sign-in`);
      await expectRefused(
        await send(op, { token: 'pq_0000000000000000000000000000000000000000000' }),
        401,
        `${label(op)} with an unknown token`,
      );
      await expectRefused(await send(op, { cookie: admin }), 403, `${label(op)} as a signed-in admin`);
      await expectRefused(await send(op, { cookie: max }), 403, `${label(op)} as a signed-in friend`);
    }
  });

  it('not the token of a person who is no admin', async () => {
    const token = await createToken('max', 'personal');
    const all = (await operations()).filter(isBridgeRoute);
    expect(all.map(label).sort()).toEqual([
      'DELETE /api/bridge/camera/publication',
      'GET /api/bridge/hello',
      'GET /api/bridge/requests/{request_id}/files',
      'GET /api/bridge/requests/{request_id}/files/{file_id}',
      'POST /api/bridge/bookings',
      'POST /api/bridge/events',
      'PUT /api/bridge/camera/publication',
      'PUT /api/bridge/requests/{request_id}/progress',
      'PUT /api/bridge/slicings/{slicing_id}/preview',
    ]);
    for (const op of all) {
      await expectRefused(await send(op, { token }), 403, `${label(op)} with the token of Max`);
    }
    // A real event is refused as well, and changes nothing.
    const res = await asBridge(token, '/api/bridge/events', {
      method: 'POST',
      body: { events: [jobEvent('job_started', 2)] },
    });
    await expectRefused(res, 403, 'an event with the token of Max');
    const row = await env.DB.prepare('SELECT status FROM jobs WHERE id = 2').first<{ status: string }>();
    expect(row?.status).toBe('queued');
  });

  it('the API token of an admin: the token the bridge has today keeps working after the release', async () => {
    const token = await createToken('admin', 'personal');
    const res = await asBridge(token, '/api/bridge/events', {
      method: 'POST',
      body: { events: [jobEvent('job_started', 2)] },
    });
    expect(res.status).toBe(200);
    const { results } = await json<{ results: BridgeEventResult[] }>(res);
    expect(results[0]).toMatchObject({ result: 'applied', request: { id: 2, status: 'printing' } });
    // And it still reaches the whole inventory, as before.
    expect((await asBridge(token, '/api/admin/inventory/items/lookup?nfc_uid=04A1B2C3')).status).toBe(404);
    expect((await asBridge(token, '/api/admin/inventory/locations')).status).toBe(200);
  });
});
