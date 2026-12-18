// The OrcaSlicer filament preset of a filament type (to-do inventory-orca-preset-name): entered once on the filament
// category, carried by every spool of it as the derived `slicer_preset`, which the bridge reads from the item list,
// the item and the lookup by tag.
import { describe, expect, it } from 'vitest';
import type { Category, Item } from '../../../src/shared/inventory/schemas';
import type { ErrorResponse, Export } from '../../../src/shared/schemas';
import { api, json } from './helpers';

const CATEGORIES = '/api/admin/inventory/categories';
const ITEMS = '/api/admin/inventory/items';
const PRESET = 'Sunlu PLA+ (matte) @BBL P2S 0.4 nozzle';
const UID = '04A1B2C3D4E5F6';

async function createCategory(body: Record<string, unknown>): Promise<Category> {
  const res = await api(CATEGORIES, { method: 'POST', body });
  expect(res.status).toBe(201);
  return json<Category>(res);
}

async function createSpool(category: string, attributes: Record<string, unknown> = {}): Promise<Item> {
  const res = await api(ITEMS, {
    method: 'POST',
    body: {
      item_type: 'filament',
      category,
      attributes: { material: 'PLA', farbe_name: 'Weiß', ...attributes },
    },
  });
  expect(res.status).toBe(201);
  return json<Item>(res);
}

const patchCategory = (id: number, body: unknown) => api(`${CATEGORIES}/${id}`, { method: 'PATCH', body });

describe('the OrcaSlicer preset of a filament category', () => {
  it('is stored trimmed, as typed, and every spool of the category carries it', async () => {
    const category = await createCategory({
      name: 'Sunlu PLA+',
      item_type: 'filament',
      slicer_preset: `  ${PRESET} `,
    });
    expect(category.slicer_preset).toBe(PRESET);

    const spool = await createSpool('Sunlu PLA+', { nfc_uid: UID });
    expect(spool.slicer_preset).toBe(PRESET);
    // The answers the bridge reads: the list of filaments, the item and the lookup by tag.
    const { items } = await json<{ items: Item[] }>(await api(`${ITEMS}?type=filament`));
    expect(items.find((i) => i.id === spool.id)?.slicer_preset).toBe(PRESET);
    expect((await json<Item>(await api(`${ITEMS}/${spool.id}`))).slicer_preset).toBe(PRESET);
    expect((await json<Item>(await api(`${ITEMS}/lookup?nfc_uid=${UID}`))).slicer_preset).toBe(PRESET);
    // Other spools have none until their category gets one.
    const other = await createSpool('Filament');
    expect(other.slicer_preset).toBeNull();
  });

  it('follows a change of the category and of the spool’s category; a rename keeps it', async () => {
    const category = await createCategory({ name: 'eSUN PETG', item_type: 'filament' });
    const spool = await createSpool('eSUN PETG');
    expect(spool.slicer_preset).toBeNull();

    const set = await patchCategory(category.id, { slicer_preset: 'eSUN PETG @BBL P2S' });
    expect(set.status).toBe(200);
    expect((await json<Item>(await api(`${ITEMS}/${spool.id}`))).slicer_preset).toBe('eSUN PETG @BBL P2S');

    const renamed = await json<Category>(await patchCategory(category.id, { name: 'eSUN PETG Basic' }));
    expect(renamed.slicer_preset).toBe('eSUN PETG @BBL P2S');
    expect((await json<Item>(await api(`${ITEMS}/${spool.id}`))).slicer_preset).toBe('eSUN PETG @BBL P2S');

    const moved = await api(`${ITEMS}/${spool.id}`, { method: 'PATCH', body: { category: 'Filament' } });
    expect((await json<Item>(moved)).slicer_preset).toBeNull();
  });

  it('an empty text or null removes it', async () => {
    const category = await createCategory({ name: 'Type A', item_type: 'filament', slicer_preset: PRESET });
    expect(
      (await json<Category>(await patchCategory(category.id, { slicer_preset: '  ' }))).slicer_preset,
    ).toBe(null);
    await patchCategory(category.id, { slicer_preset: PRESET });
    expect(
      (await json<Category>(await patchCategory(category.id, { slicer_preset: null }))).slicer_preset,
    ).toBe(null);
  });

  it('the built-in “Filament” may have one too', async () => {
    const { categories } = await json<{ categories: Category[] }>(await api(CATEGORIES));
    const filament = categories.find((c) => c.name === 'Filament');
    if (!filament) throw new Error('seed has the category Filament');
    expect(filament.slicer_preset).toBeNull();
    const res = await patchCategory(filament.id, { slicer_preset: 'My PLA' });
    expect(res.status).toBe(200);
    expect((await createSpool('Filament')).slicer_preset).toBe('My PLA');
  });

  it('only filament categories have one; parts and tools never carry it', async () => {
    const refused = await api(CATEGORIES, {
      method: 'POST',
      body: { name: 'Cables', item_type: 'part', slicer_preset: PRESET },
    });
    expect(refused.status).toBe(400);
    const { error } = await json<ErrorResponse>(refused);
    expect(error.message).toBe('Only filament categories have an OrcaSlicer filament preset.');
    expect(error.details?.[0]?.path).toBe('slicer_preset');

    const part = await createCategory({ name: 'Cables', item_type: 'part', slicer_preset: null });
    expect(part.slicer_preset).toBeNull();
    expect((await patchCategory(part.id, { slicer_preset: PRESET })).status).toBe(400);
    expect((await patchCategory(part.id, { slicer_preset: '' })).status).toBe(200);

    // A part filed under a filament category does not take its preset.
    await createCategory({ name: 'Type B', item_type: 'filament', slicer_preset: PRESET });
    const res = await api(ITEMS, { method: 'POST', body: { name: 'Spool holder', category: 'Type B' } });
    expect((await json<Item>(res)).slicer_preset).toBeNull();
  });

  it('is one line of at most 120 characters, without any check against OrcaSlicer', async () => {
    const tooLong = await api(CATEGORIES, {
      method: 'POST',
      body: { name: 'Long', item_type: 'filament', slicer_preset: 'x'.repeat(121) },
    });
    expect(tooLong.status).toBe(400);
    const twoLines = await api(CATEGORIES, {
      method: 'POST',
      body: { name: 'Lines', item_type: 'filament', slicer_preset: 'PLA\nPETG' },
    });
    expect(twoLines.status).toBe(400);
    const prefix = 'Überall [Test] #2 – @Orca 2.5 {beta} ';
    const name = prefix + 'x'.repeat(120 - prefix.length);
    const odd = await createCategory({ name: 'Odd', item_type: 'filament', slicer_preset: name });
    expect(odd.slicer_preset).toBe(name);
  });

  it('survives an export and an import; a file from before it has none', async () => {
    await createCategory({ name: 'Sunlu PLA+', item_type: 'filament', slicer_preset: PRESET });
    const spool = await createSpool('Sunlu PLA+');
    const { inventory } = await json<Export>(await api('/api/admin/export'));
    expect(inventory.categories.find((c) => c.name === 'Sunlu PLA+')?.slicer_preset).toBe(PRESET);

    const restore = (file: unknown) =>
      api('/api/admin/inventory/import?replace=true', { method: 'POST', body: { inventory: file } });
    expect((await restore(inventory)).status).toBe(200);
    expect((await json<Item>(await api(`${ITEMS}/${spool.id}`))).slicer_preset).toBe(PRESET);

    const older = {
      ...inventory,
      categories: inventory.categories.map((c) =>
        Object.fromEntries(Object.entries(c).filter(([key]) => key !== 'slicer_preset')),
      ),
    };
    expect((await restore(older)).status).toBe(200);
    expect((await json<Item>(await api(`${ITEMS}/${spool.id}`))).slicer_preset).toBeNull();
  });

  it('an import checks it as the app does: one line, at most 120, filament categories only', async () => {
    await createCategory({ name: 'Sunlu PLA+', item_type: 'filament', slicer_preset: PRESET });
    const spool = await createSpool('Sunlu PLA+');
    const { inventory } = await json<Export>(await api('/api/admin/export'));
    const restore = (preset: unknown, name = 'Sunlu PLA+') =>
      api('/api/admin/inventory/import?replace=true', {
        method: 'POST',
        body: {
          inventory: {
            ...inventory,
            categories: inventory.categories.map((c) =>
              c.name === name ? { ...c, slicer_preset: preset } : c,
            ),
          },
        },
      });
    const refusedAt = async (res: Response) => {
      expect(res.status).toBe(400);
      const { error } = await json<ErrorResponse>(res);
      // The fields refused (a value may break two rules).
      return [...new Set(error.details?.map((d) => d.path))];
    };

    const index = inventory.categories.findIndex((c) => c.name === 'Sunlu PLA+');
    expect(await refusedAt(await restore(`${'x'.repeat(320)}\nPETG`))).toEqual([
      `inventory.categories.${index}.slicer_preset`,
    ]);
    expect(await refusedAt(await restore('PLA\tPETG'))).toEqual([
      `inventory.categories.${index}.slicer_preset`,
    ]);
    expect(await refusedAt(await restore('x'.repeat(121)))).toEqual([
      `inventory.categories.${index}.slicer_preset`,
    ]);
    const part = inventory.categories.findIndex((c) => c.item_type === 'part');
    const partName = inventory.categories[part]?.name;
    expect(await refusedAt(await restore(PRESET, partName))).toEqual([
      `inventory.categories.${part}.slicer_preset`,
    ]);
    // Nothing was replaced by the refused files.
    expect((await json<Item>(await api(`${ITEMS}/${spool.id}`))).slicer_preset).toBe(PRESET);

    // Trimmed as on a category; an empty text is none, on a part category too.
    expect((await restore(`  ${PRESET}  `)).status).toBe(200);
    expect((await json<Item>(await api(`${ITEMS}/${spool.id}`))).slicer_preset).toBe(PRESET);
    expect((await restore('', partName)).status).toBe(200);
    expect((await restore('   ')).status).toBe(200);
    const { categories } = await json<{ categories: Category[] }>(await api(CATEGORIES));
    expect(categories.find((c) => c.name === 'Sunlu PLA+')?.slicer_preset).toBeNull();
    expect(categories.find((c) => c.name === partName)?.slicer_preset).toBeNull();
  });
});
