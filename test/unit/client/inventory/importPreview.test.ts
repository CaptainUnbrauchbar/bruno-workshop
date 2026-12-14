import { describe, expect, it } from 'vitest';
import { readImportFile, replacesData } from '../../../../src/client/lib/inventory/importPreview';

const lists = {
  locations: [{ id: 1 }, { id: 2 }],
  categories: [{ id: 1 }, { id: 2 }, { id: 3 }],
  items: [{ id: 7 }],
};

describe('import preview (data transfer)', () => {
  it('recognises the export of the former inventory app: three lists at the top level', () => {
    const result = readImportFile(JSON.stringify({ exported_at: '2026-12-13T10:00:00Z', ...lists }));
    expect(result).toEqual({
      ok: true,
      preview: {
        origin: 'inventory-app',
        counts: { locations: 2, categories: 3, items: 1 },
        exportedAt: '2026-12-13T10:00:00Z',
        file: { exported_at: '2026-12-13T10:00:00Z', ...lists },
      },
    });
  });

  it('recognises an export or backup of this app: the lists under `inventory`', () => {
    const file = { exported_at: '2026-12-14T03:30:00Z', users: [], jobs: [], events: [], inventory: lists };
    const result = readImportFile(JSON.stringify(file));
    expect(result.ok && result.preview.origin).toBe('this-app');
    expect(result.ok && result.preview.counts).toEqual({ locations: 2, categories: 3, items: 1 });
    // The whole file goes to the worker, which takes the part `inventory` itself.
    expect(result.ok && result.preview.file).toEqual(file);
  });

  it('as in the worker, the part `inventory` wins over lists at the top level', () => {
    const result = readImportFile(JSON.stringify({ ...lists, inventory: { ...lists, items: [] } }));
    expect(result.ok && result.preview.origin).toBe('this-app');
    expect(result.ok && result.preview.counts.items).toBe(0);
  });

  it('a file without a date has none', () => {
    const result = readImportFile(JSON.stringify(lists));
    expect(result.ok && result.preview.exportedAt).toBeNull();
  });

  it('refuses what is not JSON', () => {
    expect(readImportFile('')).toEqual({ ok: false, error: 'not_json' });
    expect(readImportFile('locations: []')).toEqual({ ok: false, error: 'not_json' });
  });

  it('refuses JSON that is not an inventory export', () => {
    const notExport = { ok: false, error: 'not_export' };
    expect(readImportFile('[]')).toEqual(notExport);
    expect(readImportFile('null')).toEqual(notExport);
    expect(readImportFile('"text"')).toEqual(notExport);
    expect(readImportFile(JSON.stringify({ users: [], jobs: [] }))).toEqual(notExport);
    expect(readImportFile(JSON.stringify({ locations: [], categories: [] }))).toEqual(notExport);
    expect(readImportFile(JSON.stringify({ ...lists, items: {} }))).toEqual(notExport);
    expect(readImportFile(JSON.stringify({ inventory: [] }))).toEqual(notExport);
    expect(readImportFile(JSON.stringify({ inventory: { locations: [] } }))).toEqual(notExport);
  });

  it('asks before replacing as soon as there are locations or items', () => {
    expect(replacesData({ locations: 0, categories: 9, items: 0 })).toBe(false);
    expect(replacesData({ locations: 1, categories: 9, items: 0 })).toBe(true);
    expect(replacesData({ locations: 0, categories: 9, items: 3 })).toBe(true);
  });
});
