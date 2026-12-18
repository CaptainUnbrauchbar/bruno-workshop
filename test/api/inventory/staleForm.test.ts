// An edit form left open while the spool changes (to-do inventory-edit-stale-weight): a booking (`adjust`), a
// weighing or a link by the bridge must survive its later save. The form sends the gross weight and the spool fields
// only when the person changed them (`changedKeptAttributes`, as `formToPatch` does); the server keeps them otherwise.
import { describe, expect, it } from 'vitest';
import type { Item, ItemPatch } from '../../../src/shared/inventory/schemas';
import { changedKeptAttributes } from '../../../src/shared/inventory/spoolFields';
import { api, json } from './helpers';

const ITEMS = '/api/admin/inventory/items';
const UID = '04A1B2C3D4E5F6';

async function createSpool(): Promise<Item> {
  const res = await api(ITEMS, {
    method: 'POST',
    body: {
      item_type: 'filament',
      category: 'Filament',
      name: 'PLA Weiß',
      attributes: {
        material: 'PLA',
        farbe_name: 'Weiß',
        nenngewicht_g: 1000,
        leergewicht_g: 200,
        bruttogewicht_g: 1200,
      },
    },
  });
  expect(res.status).toBe(201);
  const item = await json<Item>(res);
  expect(item.quantity).toBe(1000);
  return item;
}

const read = async (id: number) => json<Item>(await api(`${ITEMS}/${id}`));

/** What the edit form opened on `opened` sends when the person changes `changes` (weights known: no quantity). */
function formBody(opened: Item, changes: Record<string, string | number>, notes = opened.notes): ItemPatch {
  return {
    item_type: opened.item_type,
    name: opened.name,
    category: opened.category,
    location_id: opened.location_id,
    min_quantity: opened.min_quantity,
    stock_level: null,
    unit: opened.unit,
    price: opened.price,
    notes,
    attributes: changedKeptAttributes(opened.attributes, { ...opened.attributes, ...changes }, 'filament'),
  };
}

async function save(id: number, body: ItemPatch): Promise<Item> {
  const res = await api(`${ITEMS}/${id}`, { method: 'PATCH', body });
  expect(res.status).toBe(200);
  return json<Item>(res);
}

describe('an edit form opened before the spool changed', () => {
  it('does not undo a booking (adjust) made after it was opened', async () => {
    const spool = await createSpool();
    const opened = await read(spool.id);
    await api(`${ITEMS}/${spool.id}/adjust`, { method: 'POST', body: { delta: -150 } });

    const body = formBody(opened, { farbe_name: 'Schwarz' });
    expect(body.attributes).not.toHaveProperty('bruttogewicht_g');
    const saved = await save(spool.id, body);
    expect(saved.quantity).toBe(850);
    expect(saved.attributes).toMatchObject({
      farbe_name: 'Schwarz',
      bruttogewicht_g: 1050,
      leergewicht_g: 200,
    });
  });

  it('does not undo a weighing made after it was opened', async () => {
    const spool = await createSpool();
    const opened = await read(spool.id);
    await api(`${ITEMS}/${spool.id}/weigh`, { method: 'POST', body: { bruttogewicht_g: 700 } });

    const saved = await save(spool.id, formBody(opened, {}, 'Dry box'));
    expect(saved.notes).toBe('Dry box');
    expect(saved.quantity).toBe(500);
    expect(saved.attributes.bruttogewicht_g).toBe(700);
  });

  it('keeps a spool-fields write of the bridge and a booking after it', async () => {
    const spool = await createSpool();
    const opened = await read(spool.id);
    const linked = await api(`${ITEMS}/${spool.id}/spool-fields`, {
      method: 'PATCH',
      body: { nfc_uid: UID },
    });
    expect(linked.status).toBe(200);
    await api(`${ITEMS}/${spool.id}/adjust`, { method: 'POST', body: { delta: -100 } });

    const saved = await save(spool.id, formBody(opened, { farbe_name: 'Grau' }));
    expect(saved.quantity).toBe(900);
    expect(saved.attributes).toMatchObject({ farbe_name: 'Grau', nfc_uid: UID, bruttogewicht_g: 1100 });
  });

  it('a weight the person changes in it wins and decides the quantity', async () => {
    const spool = await createSpool();
    const opened = await read(spool.id);
    await api(`${ITEMS}/${spool.id}/adjust`, { method: 'POST', body: { delta: -150 } });

    // A new empty weight: the current gross weight (after the booking) stays, the quantity follows.
    const tare = await save(spool.id, formBody(opened, { leergewicht_g: 250 }));
    expect(tare.quantity).toBe(800);
    expect(tare.attributes).toMatchObject({ leergewicht_g: 250, bruttogewicht_g: 1050 });

    // Weighed by hand and typed in: that gross weight is the newest fact.
    const weighed = await save(spool.id, formBody(opened, { leergewicht_g: 250, bruttogewicht_g: 900 }));
    expect(weighed.quantity).toBe(650);
    expect(weighed.attributes.bruttogewicht_g).toBe(900);
  });
});

describe('an edit form opened on the current spool', () => {
  it('saves its changes and leaves the weights as they are', async () => {
    const spool = await createSpool();
    await api(`${ITEMS}/${spool.id}/adjust`, { method: 'POST', body: { delta: -150 } });
    const opened = await read(spool.id);
    const saved = await save(spool.id, formBody(opened, { farbe_name: 'Blau' }));
    expect(saved.quantity).toBe(850);
    expect(saved.attributes).toMatchObject({ farbe_name: 'Blau', bruttogewicht_g: 1050 });
  });

  it('two edits in a row, with a booking between them, all stay', async () => {
    const spool = await createSpool();
    const first = await save(spool.id, formBody(await read(spool.id), { farbe_name: 'Rot' }));
    expect(first.quantity).toBe(1000);
    await api(`${ITEMS}/${spool.id}/adjust`, { method: 'POST', body: { delta: -40 } });
    const second = await save(spool.id, formBody(await read(spool.id), { zusatz: 'Basic' }, 'Shelf 2'));
    expect(second.quantity).toBe(960);
    expect(second.notes).toBe('Shelf 2');
    expect(second.attributes).toMatchObject({ farbe_name: 'Rot', zusatz: 'Basic', bruttogewicht_g: 1160 });
  });
});

describe('clients that send the gross weight themselves', () => {
  it('set it: an old gross weight sent explicitly still decides the quantity', async () => {
    const spool = await createSpool();
    const opened = await read(spool.id);
    await api(`${ITEMS}/${spool.id}/adjust`, { method: 'POST', body: { delta: -150 } });
    // A client that sends every attribute it read (as forms before this change did) sets the old weight again.
    const saved = await save(spool.id, { attributes: opened.attributes });
    expect(saved.quantity).toBe(1000);
  });

  it('for a part the gross weight is an ordinary attribute that a PATCH replaces', async () => {
    const created = await api(ITEMS, {
      method: 'POST',
      body: { name: 'Box', attributes: { bruttogewicht_g: 50, farbe: 'rot' } },
    });
    const part = await json<Item>(created);
    const saved = await save(part.id, { attributes: { farbe: 'blau' } });
    expect(saved.attributes).toEqual({ farbe: 'blau' });
  });
});
