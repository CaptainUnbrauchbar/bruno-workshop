// Writes to one item at the same moment (review of PR 79): a save (PATCH) computes from what it read, so its write
// goes through only while the row is as read, and a miss reads again; `adjust` is one statement; a weighing writes
// conditionally on the attributes. Each case runs 40 times on spool #7 of the seed (930 g left, empty spool 250 g,
// gross 1180 g), sent at once – before the guard a save undid the weighing or the deduction every time.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Item, ItemPatch } from '../../../src/shared/inventory/schemas';
import { api, json } from './helpers';

const ITEMS = '/api/admin/inventory/items';
const SPOOL = 7;
const RUNS = 40;
const UID = '04A1B2C3D4E5F6';

/** Puts spool #7 back as the seed has it. */
async function resetSpool(): Promise<Item> {
  await env.DB.prepare(
    `UPDATE items SET quantity = 930, attributes = json_remove(json_set(attributes, '$.bruttogewicht_g', 1180,
       '$.farbe_name', 'Black'), '$.nfc_uid') WHERE id = ?`,
  )
    .bind(SPOOL)
    .run();
  return json<Item>(await api(`${ITEMS}/${SPOOL}`));
}

/** What the edit form opened on `opened` sends when only the colour name changes (no weight, no spool field). */
function formSave(opened: Item, colour: string): ItemPatch {
  const attributes = Object.fromEntries(
    Object.entries({ ...opened.attributes, farbe_name: colour }).filter(([key]) => key !== 'bruttogewicht_g'),
  );
  return { name: opened.name, attributes };
}

const send = (path: string, method: string, body: unknown) =>
  api(`${ITEMS}/${SPOOL}${path}`, { method, body });

describe('two writes to one spool at the same moment', () => {
  it('a save and a weighing: both hold, every time', async () => {
    for (let run = 0; run < RUNS; run++) {
      const opened = await resetSpool();
      const [saved, weighed] = await Promise.all([
        send('', 'PATCH', formSave(opened, `Run ${run}`)),
        send('/weigh', 'POST', { bruttogewicht_g: 1050 }),
      ]);
      expect([saved.status, weighed.status], `run ${run}`).toEqual([200, 200]);
      const item = await json<Item>(await api(`${ITEMS}/${SPOOL}`));
      expect(item.quantity, `run ${run}`).toBe(800);
      expect(item.attributes, `run ${run}`).toMatchObject({
        farbe_name: `Run ${run}`,
        bruttogewicht_g: 1050,
      });
    }
  });

  it('a save and a deduction (adjust): both hold, every time', async () => {
    for (let run = 0; run < RUNS; run++) {
      const opened = await resetSpool();
      const [saved, adjusted] = await Promise.all([
        send('', 'PATCH', formSave(opened, `Run ${run}`)),
        send('/adjust', 'POST', { delta: -200 }),
      ]);
      expect([saved.status, adjusted.status], `run ${run}`).toEqual([200, 200]);
      const item = await json<Item>(await api(`${ITEMS}/${SPOOL}`));
      expect(item.quantity, `run ${run}`).toBe(730);
      expect(item.attributes, `run ${run}`).toMatchObject({ farbe_name: `Run ${run}`, bruttogewicht_g: 980 });
    }
  });

  it('two deductions both count, with the gross weight in step', async () => {
    for (let run = 0; run < RUNS; run++) {
      await resetSpool();
      const results = await Promise.all([
        send('/adjust', 'POST', { delta: -100 }),
        send('/adjust', 'POST', { delta: -50 }),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200]);
      const item = await json<Item>(await api(`${ITEMS}/${SPOOL}`));
      expect([item.quantity, item.attributes.bruttogewicht_g], `run ${run}`).toEqual([780, 1030]);
    }
  });

  it('a weighing and a tag the bridge links: both hold, every time', async () => {
    for (let run = 0; run < RUNS; run++) {
      await resetSpool();
      const [weighed, linked] = await Promise.all([
        send('/weigh', 'POST', { bruttogewicht_g: 1100 }),
        send('/spool-fields', 'PATCH', { nfc_uid: UID }),
      ]);
      expect([weighed.status, linked.status], `run ${run}`).toEqual([200, 200]);
      const item = await json<Item>(await api(`${ITEMS}/${SPOOL}`));
      expect(item.quantity, `run ${run}`).toBe(850);
      expect(item.attributes, `run ${run}`).toMatchObject({ nfc_uid: UID, bruttogewicht_g: 1100 });
    }
  });

  it('two saves: the second applies itself to the first, nothing is lost', async () => {
    for (let run = 0; run < RUNS; run++) {
      const opened = await resetSpool();
      const colour = formSave(opened, `Run ${run}`);
      const notes: ItemPatch = { notes: `Note ${run}` };
      const results = await Promise.all([send('', 'PATCH', colour), send('', 'PATCH', notes)]);
      expect(
        results.map((r) => r.status),
        `run ${run}`,
      ).toEqual([200, 200]);
      const item = await json<Item>(await api(`${ITEMS}/${SPOOL}`));
      expect([item.attributes.farbe_name, item.notes, item.quantity], `run ${run}`).toEqual([
        `Run ${run}`,
        `Note ${run}`,
        930,
      ]);
    }
  });

  it('an empty weight stored as text: adjust still keeps the gross weight in step', async () => {
    await env.DB.prepare(
      `UPDATE items SET attributes = json_set(attributes, '$.leergewicht_g', '250') WHERE id = ?`,
    )
      .bind(SPOOL)
      .run();
    const res = await send('/adjust', 'POST', { delta: -30 });
    expect((await json<Item>(res)).attributes).toMatchObject({ bruttogewicht_g: 1150 });
  });
});
