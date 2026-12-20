// Spool fields of filament items (AP-32): normalising, the derived filament ID, uniqueness on create, update and
// import, the merge rules of PATCH for them, the key-only write and the lookup by tag for the bridge, and paging
// through the item list.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Item } from '../../../src/shared/inventory/schemas';
import type { ApiTokenCreated, ErrorResponse, Export } from '../../../src/shared/schemas';
import { API_MESSAGES } from '../../../src/shared/i18n/api';
import { AppError } from '../../../src/worker/lib/errors';
import { changedKeptAttributes } from '../../../src/shared/inventory/spoolFields';
import { keptSpoolFieldsSql, spoolConflictOr } from '../../../src/worker/services/inventory/spoolFields';
import { call, loginAs } from '../helpers';
import { api, json } from './helpers';

const ITEMS = '/api/admin/inventory/items';
const UID = '04A1B2C3D4E5F6';
const TRAY = 'A1B2C3D4E5F60718293A4B5C6D7E8F90';

const post = (body: unknown, headers?: Record<string, string>) =>
  api(ITEMS, { method: 'POST', body, headers });
const patch = (id: number, body: unknown) => api(`${ITEMS}/${id}`, { method: 'PATCH', body });

async function createFilament(attributes: Record<string, unknown>, name = 'Spool'): Promise<Item> {
  const res = await post({ item_type: 'filament', category: 'Filament', name, attributes });
  expect(res.status).toBe(201);
  return json<Item>(res);
}

describe('spool fields on create and update', () => {
  it('stores the UIDs normalised and derives the filament ID from the material', async () => {
    const item = await createFilament({
      material: 'PLA',
      nfc_uid: '04:a1:b2:c3:d4:e5:f6',
      bambu_tray_uuid: TRAY.toLowerCase(),
    });
    expect(item.attributes).toMatchObject({ nfc_uid: UID, bambu_tray_uuid: TRAY });
    // Not stored: derived on reading, so it follows a change of the material.
    expect(item.attributes).not.toHaveProperty('tray_info_idx');
    expect(item.filament_id).toBe('GFL99');

    const changed = await json<Item>(
      await patch(item.id, { attributes: { ...item.attributes, material: 'PETG' } }),
    );
    expect(changed.filament_id).toBe('GFG99');
  });

  it('a filament ID set by hand wins, and an empty one is not stored', async () => {
    const item = await createFilament({ material: 'PLA', tray_info_idx: ' GFA00 ', nfc_uid: '' });
    expect(item.attributes).toMatchObject({ tray_info_idx: 'GFA00' });
    expect(item.attributes).not.toHaveProperty('nfc_uid');
    expect(item.filament_id).toBe('GFA00');
    const cleared = await json<Item>(
      await patch(item.id, { attributes: { ...item.attributes, tray_info_idx: '' } }),
    );
    expect(cleared.attributes).not.toHaveProperty('tray_info_idx');
    expect(cleared.filament_id).toBe('GFL99');
  });

  it('a carbon-fibre material gets the generic profile of its variant, not the one of its base', async () => {
    const item = await createFilament({ material: 'PETG-CF' });
    expect(item.filament_id).toBe('GFG98');
    const changed = await json<Item>(
      await patch(item.id, { attributes: { ...item.attributes, material: 'PA6 CF' } }),
    );
    expect(changed.filament_id).toBe('GFN98');
  });

  it('PCTG and PETG HF get their own generic profiles', async () => {
    expect((await createFilament({ material: 'PCTG' }, 'PCTG')).filament_id).toBe('GFG97');
    expect((await createFilament({ material: 'PETG-HF' }, 'PETG HF')).filament_id).toBe('GFG96');
  });

  it('parts have no filament ID; the seed filaments get theirs from the material', async () => {
    const { items } = await json<{ items: Item[] }>(await api(ITEMS));
    expect(items.find((i) => i.name === 'PETG Black')?.filament_id).toBe('GFG99');
    expect(items.filter((i) => i.item_type === 'part').every((i) => i.filament_id === null)).toBe(true);
  });

  it('refuses invalid values with the field in details', async () => {
    const res = await post({
      item_type: 'filament',
      name: 'Bad',
      attributes: { nfc_uid: '04A1B2', bambu_tray_uuid: '0'.repeat(32), tray_info_idx: 'GF L99' },
    });
    expect(res.status).toBe(400);
    const { error } = await json<ErrorResponse>(res);
    expect(error.code).toBe('validation_error');
    expect(error.details?.map((d) => d.path)).toEqual([
      'attributes.nfc_uid',
      'attributes.bambu_tray_uuid',
      'attributes.tray_info_idx',
    ]);
    expect(error.message).toContain('8, 14 or 20 hex digits');
  });

  it('spool fields belong to filament only, also when an item becomes a part', async () => {
    const res = await post({ name: 'Box', attributes: { nfc_uid: UID } });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.details?.[0]?.path).toBe('attributes.nfc_uid');

    const spool = await createFilament({ material: 'PLA', nfc_uid: UID });
    const toPart = await patch(spool.id, { item_type: 'part', category: 'Sonstiges' });
    expect(toPart.status).toBe(400);
  });

  it('no two items share an NFC UID: 409 names the item that holds it, in the language of the request', async () => {
    const first = await createFilament({ material: 'PLA', nfc_uid: UID }, 'PLA White');
    const res = await post({
      item_type: 'filament',
      name: 'Other',
      attributes: { nfc_uid: '04 a1 b2 c3 d4 e5 f6' },
    });
    expect(res.status).toBe(409);
    const { error } = await json<ErrorResponse>(res);
    expect(error.code).toBe('conflict');
    expect(error.message).toBe(`The NFC tag ${UID} already belongs to “PLA White” (#${first.id}).`);
    expect(error.details).toEqual([
      { path: 'attributes.nfc_uid', message: `Already belongs to “PLA White” (#${first.id})` },
    ]);

    const de = await post(
      { item_type: 'filament', name: 'Other', attributes: { nfc_uid: UID } },
      { 'Accept-Language': 'de' },
    );
    expect((await json<ErrorResponse>(de)).error.message).toBe(
      `Der NFC-Tag ${UID} gehört schon zu „PLA White“ (#${first.id}).`,
    );
  });

  it('no two items share a Bambu spool ID, also on update; an item may keep its own', async () => {
    const holder = await createFilament({ material: 'PLA', bambu_tray_uuid: TRAY }, 'Bambu PLA');
    const other = await createFilament({ material: 'PLA' }, 'Other');

    const res = await patch(other.id, {
      attributes: { material: 'PLA', bambu_tray_uuid: TRAY.toLowerCase() },
    });
    expect(res.status).toBe(409);
    expect((await json<ErrorResponse>(res)).error.message).toContain(`“Bambu PLA” (#${holder.id})`);

    // Saving the holder with its own value again is no conflict.
    const same = await patch(holder.id, { attributes: { ...holder.attributes, farbe_name: 'Weiß' } });
    expect(same.status).toBe(200);
  });

  it('the unique indexes of migration 0008 hold even past the check', async () => {
    await createFilament({ material: 'PLA', nfc_uid: UID });
    const insert = env.DB.prepare(
      "INSERT INTO items (item_type, name, unit, attributes) VALUES ('filament', 'Raw', 'g', ?)",
    ).bind(JSON.stringify({ nfc_uid: UID }));
    await expect(insert.run()).rejects.toThrow(/UNIQUE/);
    // Items without the key are not affected.
    await createFilament({ material: 'PLA' }, 'A');
    await createFilament({ material: 'PLA' }, 'B');
  });

  it('a write the index refuses (two writes at the same moment) becomes the same 409', async () => {
    const holder = await createFilament({ material: 'PLA', nfc_uid: UID }, 'Holder');
    let refused: unknown;
    try {
      await env.DB.batch([
        env.DB.prepare(
          "INSERT INTO items (item_type, name, unit, attributes) VALUES ('filament', 'Late', 'g', ?)",
        ).bind(JSON.stringify({ nfc_uid: UID })),
      ]);
    } catch (err) {
      refused = err;
    }
    const mapped = await spoolConflictOr(env.DB, refused, { nfc_uid: UID }, null);
    expect(mapped).toBeInstanceOf(AppError);
    expect(mapped).toMatchObject({ status: 409, code: 'conflict' });
    expect((mapped as AppError).toBody(API_MESSAGES.en).error).toMatchObject({
      message: `The NFC tag ${UID} already belongs to “Holder” (#${holder.id}).`,
      details: [{ path: 'attributes.nfc_uid' }],
    });
    // Any other error stays what it is.
    const other = new Error('D1_ERROR: no such table');
    expect(await spoolConflictOr(env.DB, other, { nfc_uid: UID }, null)).toBe(other);
  });
});

describe('PATCH keeps the spool fields it is not sent', () => {
  const SPOOL = { nfc_uid: UID, bambu_tray_uuid: TRAY, tray_info_idx: 'GFA00' };

  it('a PATCH without them keeps them; the other attributes are replaced as a whole', async () => {
    const item = await createFilament({ material: 'PLA', farbe_name: 'Weiß', ...SPOOL });
    const res = await patch(item.id, { attributes: { material: 'PETG' } });
    expect(res.status).toBe(200);
    const changed = await json<Item>(res);
    expect(changed.attributes).toEqual({ material: 'PETG', ...SPOOL });
    expect(changed.filament_id).toBe('GFA00');
    // Without `attributes` at all nothing of them changes.
    const noted = await json<Item>(await patch(item.id, { notes: 'Dry box' }));
    expect(noted.attributes).toEqual({ material: 'PETG', ...SPOOL });
  });

  it('an explicit value sets one, in its stored form', async () => {
    const item = await createFilament({ material: 'PLA', ...SPOOL });
    const other = '04112233445566';
    const res = await patch(item.id, { attributes: { material: 'PLA', nfc_uid: '04:11:22:33:44:55:66' } });
    expect(res.status).toBe(200);
    expect((await json<Item>(res)).attributes).toEqual({ material: 'PLA', ...SPOOL, nfc_uid: other });
  });

  it('an explicit null or empty text removes one', async () => {
    const item = await createFilament({ material: 'PLA', ...SPOOL });
    const res = await patch(item.id, {
      attributes: { material: 'PLA', nfc_uid: null, tray_info_idx: '' },
    });
    expect(res.status).toBe(200);
    const changed = await json<Item>(res);
    expect(changed.attributes).toEqual({ material: 'PLA', bambu_tray_uuid: TRAY });
    expect(changed.filament_id).toBe('GFL99');
  });

  it('a link by the bridge survives a later save of a form opened before it', async () => {
    const item = await createFilament({ material: 'PLA', farbe_name: 'Weiß' });
    // The admin opens the edit form.
    const stale = await json<Item>(await api(`${ITEMS}/${item.id}`));
    // The bridge links a tag and a Bambu spool (v0.3.3: it reads the item and sends all attributes back).
    const current = await json<Item>(await api(`${ITEMS}/${item.id}`));
    const linked = await patch(item.id, { attributes: { ...current.attributes, ...SPOOL } });
    expect(linked.status).toBe(200);
    // The admin saves a new colour; the form sends the spool fields only when changed (formToPatch).
    const body = changedKeptAttributes(
      stale.attributes,
      { ...stale.attributes, farbe_name: 'Schwarz' },
      'filament',
    );
    expect(body).toEqual({ material: 'PLA', farbe_name: 'Schwarz' });
    const saved = await patch(item.id, { attributes: body });
    expect(saved.status).toBe(200);
    expect((await json<Item>(saved)).attributes).toEqual({
      material: 'PLA',
      farbe_name: 'Schwarz',
      ...SPOOL,
    });
  });

  it('uniqueness conflicts answer as before; an item keeps its own value without a conflict', async () => {
    const holder = await createFilament({ material: 'PLA', nfc_uid: UID }, 'Holder');
    const other = await createFilament({ material: 'PLA', bambu_tray_uuid: TRAY }, 'Other');
    const res = await patch(other.id, { attributes: { material: 'PLA', nfc_uid: '04 a1 b2 c3 d4 e5 f6' } });
    expect(res.status).toBe(409);
    const { error } = await json<ErrorResponse>(res);
    expect(error.message).toBe(`The NFC tag ${UID} already belongs to “Holder” (#${holder.id}).`);
    expect(error.details).toEqual([
      { path: 'attributes.nfc_uid', message: `Already belongs to “Holder” (#${holder.id})` },
    ]);

    const kept = await patch(other.id, { attributes: { material: 'PETG' } });
    expect(kept.status).toBe(200);
    expect((await json<Item>(kept)).attributes.bambu_tray_uuid).toBe(TRAY);
  });

  it('an item becomes a part only when its spool fields are removed explicitly', async () => {
    const spool = await createFilament({ material: 'PLA', nfc_uid: UID });
    const toPart = { item_type: 'part', category: 'Sonstiges' };
    const refused = await patch(spool.id, { ...toPart, attributes: { material: 'PLA' } });
    expect(refused.status).toBe(400);
    expect((await json<ErrorResponse>(refused)).error.details?.[0]?.path).toBe('attributes.nfc_uid');

    const res = await patch(spool.id, { ...toPart, attributes: { material: 'PLA', nfc_uid: null } });
    expect(res.status).toBe(200);
    expect((await json<Item>(res)).attributes).toEqual({ material: 'PLA' });
  });

  it('the write takes the kept fields from the row itself (a link between reading and writing survives)', async () => {
    const item = await createFilament({ material: 'PLA', nfc_uid: UID });
    const { sql, params } = keptSpoolFieldsSql(['nfc_uid', 'bambu_tray_uuid']);
    await env.DB.prepare(`UPDATE items SET attributes = ${sql} WHERE id = ?`)
      .bind(JSON.stringify({ material: 'PETG' }), ...params, item.id)
      .run();
    // The field the row has stays; the one it lacks stays absent (no `null` value).
    expect((await json<Item>(await api(`${ITEMS}/${item.id}`))).attributes).toEqual({
      material: 'PETG',
      nfc_uid: UID,
    });
  });
});

describe('PATCH /api/admin/inventory/items/:id/spool-fields', () => {
  const setSpool = (id: number, body: unknown) =>
    api(`${ITEMS}/${id}/spool-fields`, { method: 'PATCH', body });

  it('sets and removes only the spool fields sent, normalised; the other attributes stay', async () => {
    const item = await createFilament({ material: 'PLA', farbe_name: 'Weiß', tray_info_idx: 'GFL99' });
    const res = await setSpool(item.id, {
      nfc_uid: '04:a1:b2:c3:d4:e5:f6',
      bambu_tray_uuid: TRAY.toLowerCase(),
    });
    expect(res.status).toBe(200);
    expect((await json<Item>(res)).attributes).toEqual({
      material: 'PLA',
      farbe_name: 'Weiß',
      tray_info_idx: 'GFL99',
      nfc_uid: UID,
      bambu_tray_uuid: TRAY,
    });

    const removed = await json<Item>(await setSpool(item.id, { nfc_uid: null, tray_info_idx: '' }));
    expect(removed.attributes).toEqual({ material: 'PLA', farbe_name: 'Weiß', bambu_tray_uuid: TRAY });
    // Nothing sent: nothing changes.
    expect((await json<Item>(await setSpool(item.id, {}))).attributes).toEqual(removed.attributes);
  });

  it('a weigh between the bridge reading the item and linking it keeps its weight', async () => {
    const item = await createFilament({
      material: 'PLA',
      nenngewicht_g: 1000,
      leergewicht_g: 200,
      bruttogewicht_g: 1200,
    });
    await api(`${ITEMS}/${item.id}/weigh`, { method: 'POST', body: { bruttogewicht_g: 800 } });
    const linked = await json<Item>(await setSpool(item.id, { nfc_uid: UID }));
    expect(linked.quantity).toBe(600);
    expect(linked.attributes).toMatchObject({ bruttogewicht_g: 800, nfc_uid: UID });
  });

  it('refuses a value another item holds (409), an invalid one and spool fields on a part (400)', async () => {
    const holder = await createFilament({ material: 'PLA', nfc_uid: UID }, 'Holder');
    const other = await createFilament({ material: 'PLA' }, 'Other');
    const taken = await setSpool(other.id, { nfc_uid: UID });
    expect(taken.status).toBe(409);
    expect((await json<ErrorResponse>(taken)).error).toMatchObject({
      code: 'conflict',
      message: `The NFC tag ${UID} already belongs to “Holder” (#${holder.id}).`,
      details: [{ path: 'attributes.nfc_uid' }],
    });

    const invalid = await setSpool(other.id, { bambu_tray_uuid: '0'.repeat(32) });
    expect(invalid.status).toBe(400);
    expect((await json<ErrorResponse>(invalid)).error.details?.[0]?.path).toBe('attributes.bambu_tray_uuid');

    const part = await json<Item>(await post({ name: 'Box' }));
    const onPart = await setSpool(part.id, { nfc_uid: '04112233445566' });
    expect(onPart.status).toBe(400);
    expect((await json<ErrorResponse>(onPart)).error.details?.[0]?.path).toBe('attributes.nfc_uid');
  });

  it('404 for an unknown item', async () => {
    expect((await setSpool(99999, { nfc_uid: UID })).status).toBe(404);
  });
});

describe('PATCH …/spool-fields with a precondition (if_current)', () => {
  const UID2 = '04B1B2C3D4E5F6';
  const setSpool = (id: number, body: unknown, headers?: Record<string, string>) =>
    api(`${ITEMS}/${id}/spool-fields`, { method: 'PATCH', body, headers });
  const stored = async (id: number) => (await json<Item>(await api(`${ITEMS}/${id}`))).attributes;

  it('without it the write is unconditional, as before (the value it replaces does not matter)', async () => {
    const item = await createFilament({ material: 'PLA', nfc_uid: UID });
    const res = await setSpool(item.id, { nfc_uid: UID2 });
    expect(res.status).toBe(200);
    expect((await json<Item>(res)).attributes).toMatchObject({ nfc_uid: UID2 });
  });

  it('null means only if empty: writes on an empty field, refuses on a filled one with the stored value', async () => {
    const empty = await createFilament({ material: 'PLA' }, 'Empty');
    const ok = await setSpool(empty.id, { nfc_uid: UID, if_current: { nfc_uid: null } });
    expect(ok.status).toBe(200);
    expect((await json<Item>(ok)).attributes).toMatchObject({ nfc_uid: UID });

    // The same condition again: the field is no longer empty.
    const refused = await setSpool(empty.id, { nfc_uid: UID2, if_current: { nfc_uid: null } });
    expect(refused.status).toBe(409);
    expect((await json<ErrorResponse>(refused)).error).toMatchObject({
      code: 'precondition_failed',
      current: { nfc_uid: UID },
      details: [{ path: 'if_current.nfc_uid' }],
    });
    expect(await stored(empty.id)).toMatchObject({ nfc_uid: UID });
  });

  it('a value matches in its stored form (case and separators of a UID do not matter); a different one refuses', async () => {
    const item = await createFilament({ material: 'PLA', nfc_uid: UID, tray_info_idx: 'GFA00' });
    const ok = await setSpool(item.id, { nfc_uid: UID2, if_current: { nfc_uid: '04:a1:b2:c3:d4:e5:f6' } });
    expect(ok.status).toBe(200);
    const stale = await setSpool(item.id, { nfc_uid: '04C1B2C3D4E5F6', if_current: { nfc_uid: UID } });
    expect(stale.status).toBe(409);
    expect((await json<ErrorResponse>(stale)).error.current).toEqual({ nfc_uid: UID2 });
    // "" counts as empty; every field named must match, and only the ones that do not are reported.
    const two = await setSpool(item.id, {
      tray_info_idx: 'GFB00',
      if_current: { nfc_uid: UID2, tray_info_idx: '' },
    });
    expect(two.status).toBe(409);
    expect((await json<ErrorResponse>(two)).error.current).toEqual({ tray_info_idx: 'GFA00' });
    expect(await stored(item.id)).toMatchObject({ nfc_uid: UID2, tray_info_idx: 'GFA00' });
  });

  it('a field to remove can be conditional too', async () => {
    const item = await createFilament({ material: 'PLA', nfc_uid: UID });
    expect((await setSpool(item.id, { nfc_uid: null, if_current: { nfc_uid: UID2 } })).status).toBe(409);
    expect((await setSpool(item.id, { nfc_uid: null, if_current: { nfc_uid: UID } })).status).toBe(200);
    expect(await stored(item.id)).not.toHaveProperty('nfc_uid');
  });

  it('answers in the language of the request', async () => {
    const item = await createFilament({ material: 'PLA', nfc_uid: UID });
    const res = await setSpool(
      item.id,
      { nfc_uid: UID2, if_current: { nfc_uid: null } },
      { 'Accept-Language': 'de' },
    );
    expect(res.status).toBe(409);
    expect((await json<ErrorResponse>(res)).error.message).toContain('zwischenzeitlich geändert');
  });

  it('the precondition is checked before uniqueness; a failed one writes nothing and a 404 stays a 404', async () => {
    await createFilament({ material: 'PLA', nfc_uid: UID }, 'Holder');
    const item = await createFilament({ material: 'PLA', nfc_uid: UID2 }, 'Item');
    const res = await setSpool(item.id, { nfc_uid: UID, if_current: { nfc_uid: null } });
    expect((await json<ErrorResponse>(res)).error.code).toBe('precondition_failed');
    expect(await stored(item.id)).toMatchObject({ nfc_uid: UID2 });
    expect((await setSpool(99999, { nfc_uid: UID, if_current: { nfc_uid: null } })).status).toBe(404);
  });

  it('two writers that read the same empty spool: one 200, one 409, the first value stays (every time)', async () => {
    for (let run = 0; run < 20; run++) {
      const item = await createFilament({ material: 'PLA' }, `Spool ${run}`);
      const uids = [
        `04A1B2C3D4E5${String(run).padStart(2, '0')}`,
        `04F1B2C3D4E5${String(run).padStart(2, '0')}`,
      ];
      const results = await Promise.all(
        uids.map((uid) => setSpool(item.id, { nfc_uid: uid, if_current: { nfc_uid: null } })),
      );
      const statuses = results.map((r) => r.status).sort();
      expect(statuses, `run ${run}`).toEqual([200, 409]);
      const winner = uids[results.findIndex((r) => r.status === 200)];
      const loser = results.find((r) => r.status === 409);
      const body = await json<ErrorResponse>(loser as Response);
      expect(body.error, `run ${run}`).toMatchObject({
        code: 'precondition_failed',
        current: { nfc_uid: winner },
      });
      expect(await stored(item.id), `run ${run}`).toMatchObject({ nfc_uid: winner });
    }
  });

  it('two writers that read the same tag to replace: one wins', async () => {
    const item = await createFilament({ material: 'PLA', nfc_uid: UID });
    const results = await Promise.all(
      ['04C1B2C3D4E5F6', '04D1B2C3D4E5F6'].map((uid) =>
        setSpool(item.id, { nfc_uid: uid, if_current: { nfc_uid: UID } }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});

describe('GET /api/admin/inventory/items/lookup', () => {
  it('finds the item by NFC UID or Bambu spool ID, normalising the input', async () => {
    const item = await createFilament({ material: 'PETG', nfc_uid: UID, bambu_tray_uuid: TRAY });
    const byUid = await api(`${ITEMS}/lookup?nfc_uid=${encodeURIComponent('04:a1:b2:c3:d4:e5:f6')}`);
    expect(byUid.status).toBe(200);
    expect(await json<Item>(byUid)).toMatchObject({ id: item.id, filament_id: 'GFG99' });
    const byTray = await json<Item>(await api(`${ITEMS}/lookup?bambu_tray_uuid=${TRAY.toLowerCase()}`));
    expect(byTray.id).toBe(item.id);
  });

  it('works with the API token of an admin', async () => {
    const item = await createFilament({ material: 'PLA', nfc_uid: UID });
    const created = await call('/api/tokens', {
      method: 'POST',
      cookie: await loginAs('admin'),
      body: { name: 'Bridge' },
    });
    const { token } = await json<ApiTokenCreated>(created);
    const res = await call(`${ITEMS}/lookup?nfc_uid=${UID}`, { token, origin: null });
    expect(res.status).toBe(200);
    expect((await json<Item>(res)).id).toBe(item.id);
  });

  it('404 for an unknown tag, 400 for an invalid one or a wrong number of parameters', async () => {
    const missing = await api(`${ITEMS}/lookup?nfc_uid=${UID}`);
    expect(missing.status).toBe(404);
    expect((await json<ErrorResponse>(missing)).error.message).toBe(`No item has the NFC tag ${UID}.`);

    expect((await api(`${ITEMS}/lookup?nfc_uid=123`)).status).toBe(400);
    expect((await api(`${ITEMS}/lookup?bambu_tray_uuid=${'0'.repeat(32)}`)).status).toBe(400);
    expect((await api(`${ITEMS}/lookup`)).status).toBe(400);
    expect((await api(`${ITEMS}/lookup?nfc_uid=${UID}&bambu_tray_uuid=${TRAY}`)).status).toBe(400);
  });

  it('does not shadow GET /items/:id', async () => {
    expect((await api(`${ITEMS}/7`)).status).toBe(200);
  });
});

describe('paging through the item list', () => {
  it('limit and offset page in the order of the list; without them all items', async () => {
    const all = (await json<{ items: Item[] }>(await api(ITEMS))).items;
    expect(all).toHaveLength(8);
    const pages: Item[] = [];
    for (let offset = 0; ; offset += 3) {
      const { items } = await json<{ items: Item[] }>(await api(`${ITEMS}?limit=3&offset=${offset}`));
      pages.push(...items);
      if (items.length < 3) break;
    }
    expect(pages.map((i) => i.id)).toEqual(all.map((i) => i.id));

    const filament = await json<{ items: Item[] }>(await api(`${ITEMS}?type=filament&limit=1&offset=1`));
    expect(filament.items.map((i) => i.name)).toEqual(['PLA Orange']);
    expect(filament.items[0]?.attributes).toHaveProperty('material');
  });

  it('refuses a page size above the maximum', async () => {
    expect((await api(`${ITEMS}?limit=501`)).status).toBe(400);
    expect((await api(`${ITEMS}?limit=0`)).status).toBe(400);
    expect((await api(`${ITEMS}?offset=-1`)).status).toBe(400);
  });
});

describe('spool fields in the import', () => {
  const exported = async () => (await json<Export>(await api('/api/admin/export'))).inventory;
  const importFile = (inventory: unknown) =>
    api('/api/admin/inventory/import?replace=true', { method: 'POST', body: { inventory } });

  it('restores normalised values and refuses an NFC UID or Bambu spool ID twice (409)', async () => {
    const inventory = await exported();
    const [a, b] = inventory.items.filter((i) => i.item_type === 'filament');
    if (!a || !b) throw new Error('seed has two filaments');
    a.attributes = { ...a.attributes, nfc_uid: '04:a1:b2:c3:d4:e5:f6' };
    expect((await importFile(inventory)).status).toBe(200);
    const restored = await json<Item>(await api(`${ITEMS}/${a.id}`));
    expect(restored.attributes.nfc_uid).toBe(UID);

    b.attributes = { ...b.attributes, nfc_uid: UID };
    const twice = await importFile(inventory);
    expect(twice.status).toBe(409);
    const { error } = await json<ErrorResponse>(twice);
    expect(error.message).toContain(`item #${a.id} and to item #${b.id}`);
    expect(error.details?.[0]?.path).toMatch(/^inventory\.items\.\d+\.attributes\.nfc_uid$/);

    b.attributes = { ...b.attributes, nfc_uid: '123' };
    const invalid = await importFile(inventory);
    expect(invalid.status).toBe(400);
  });
});
