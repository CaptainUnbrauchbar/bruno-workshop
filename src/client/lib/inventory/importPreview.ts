// What an export file would do if it were imported: read before anything is sent, so the data transfer screen can
// say what will happen. Only a look at the shape – the worker validates every row (POST …/inventory/import) and
// is the one that decides. DOM-free.

import type { InventoryCounts } from '../../../shared/inventory/schemas';

/**
 * Where a file comes from: the export format of the former inventory app (≤ 1.0.0) has the three lists at the top level, an export or backup of
 * this app has them under `inventory`.
 */
export type ImportOrigin = 'inventory-app' | 'this-app';

export interface ImportPreview {
  origin: ImportOrigin;
  /** Rows in the file. */
  counts: InventoryCounts;
  /** When the file was written, if it says so. */
  exportedAt: string | null;
  /** The parsed file as it goes to the worker. */
  file: unknown;
}

export type ImportFileError = 'not_json' | 'not_export';

export type ImportFileResult = { ok: true; preview: ImportPreview } | { ok: false; error: ImportFileError };

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function countRows(data: Record<string, unknown>): InventoryCounts | null {
  const { locations, categories, items } = data;
  if (!Array.isArray(locations) || !Array.isArray(categories) || !Array.isArray(items)) return null;
  return { locations: locations.length, categories: categories.length, items: items.length };
}

/** Reads the text of a chosen file. As in the worker, the part `inventory` wins if the file has one. */
export function readImportFile(text: string): ImportFileResult {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    return { ok: false, error: 'not_json' };
  }
  if (!isObject(file)) return { ok: false, error: 'not_export' };
  const nested = file.inventory !== undefined;
  const data = nested ? file.inventory : file;
  const counts = isObject(data) ? countRows(data) : null;
  if (!counts) return { ok: false, error: 'not_export' };
  return {
    ok: true,
    preview: {
      origin: nested ? 'this-app' : 'inventory-app',
      counts,
      exportedAt: typeof file.exported_at === 'string' ? file.exported_at : null,
      file,
    },
  };
}

/**
 * Whether an import would overwrite rows somebody entered, as far as the counts tell: locations or items. Then
 * the screen asks before it sends. Categories alone do not count – the starter set is always there; if they were
 * changed, the worker refuses with 409 and the screen asks then.
 */
export function replacesData(current: InventoryCounts): boolean {
  return current.locations > 0 || current.items > 0;
}
