// Filament spools for the request form and for the usage when a job is marked done: the filament items of the
// inventory tables, their photos from the bucket IMAGES. No Hono import.

import { filamentCost, findMaterial, spoolPricePerKg } from '../../../shared/filaments';
import type { ApiMessages } from '../../../shared/i18n/api';
import type { Item } from '../../../shared/inventory/schemas';
import type { FilamentOverview, FilamentUsage, Spool } from '../../../shared/schemas';
import { AppError, notFound, validationError } from '../../lib/errors';
import { adjustQuantity, findItem, listItems } from './items';

/** A spool with the R2 key of its photo (stays in the Worker; outwards only `image_url`). */
export interface InventorySpool extends Spool {
  image_key: string | null;
}

export interface SpoolImage {
  body: ReadableStream;
  contentType: string;
}

const imageName = (key: string): string => key.slice(key.lastIndexOf('/') + 1);

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() !== ''
    ? value.trim()
    : typeof value === 'number'
      ? String(value)
      : null;

const num = (value: unknown): number | null => {
  const n =
    typeof value === 'number' ? value : typeof value === 'string' ? Number(value.replace(',', '.')) : NaN;
  return Number.isFinite(n) ? n : null;
};

function toSpool(item: Item): InventorySpool {
  const a = item.attributes;
  const hex = text(a.farbe_hex);
  return {
    id: item.id,
    name: item.name,
    // As in the inventory ("PETG Matte" stays so); the client compares without case anyway.
    material: text(a.material)?.replace(/\s+/g, ' ') ?? null,
    color_name: text(a.farbe_name),
    color_hex: hex && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : null,
    manufacturer: text(a.hersteller),
    remaining_g: Math.max(0, Math.round(item.quantity)),
    price_per_kg: spoolPricePerKg(item.price, num(a.nenngewicht_g)),
    // The file name changes with every new photo, so it serves as the version for the browser cache.
    image_url: item.image_key ? `/api/filaments/${item.id}/image/${imageName(item.image_key)}` : null,
    image_key: item.image_key,
  };
}

/** Filament items as the list the form shows: only spools with filament left, by material, then colour. */
function availableSpools(items: Item[]): InventorySpool[] {
  return items
    .filter((item) => item.item_type === 'filament')
    .map(toSpool)
    .filter((spool) => spool.remaining_g > 0)
    .sort(
      (a, b) =>
        (a.material ?? '').localeCompare(b.material ?? '') ||
        (a.color_name ?? a.name).localeCompare(b.color_name ?? b.name, 'de'),
    );
}

/** A spool of the list (a filament item with something left), otherwise `null`. */
async function findSpool(db: D1Database, id: number): Promise<InventorySpool | null> {
  const item = await findItem(db, id);
  return item ? (availableSpools([item])[0] ?? null) : null;
}

/** Whether the inventory keeps filament at all, used up or not. */
async function hasFilament(db: D1Database): Promise<boolean> {
  const row = await db.prepare("SELECT 1 AS found FROM items WHERE item_type = 'filament' LIMIT 1").first();
  return row !== null;
}

/**
 * Overview for the form: the spools and whether there is filament to choose from. An inventory without any
 * filament item behaves as one without an inventory did before: `connected: false`, and the form offers its basic
 * materials. Never throws; a failure shows as `error` (in the language of `m`).
 */
export async function filamentOverview(db: D1Database, m: ApiMessages): Promise<FilamentOverview> {
  try {
    const spools = availableSpools(await listItems(db, { type: 'filament' })).map(
      ({ image_key: _key, ...spool }): Spool => spool,
    );
    const connected = spools.length > 0 || (await hasFilament(db));
    return { connected, error: null, spools };
  } catch (err) {
    console.error('Filament overview failed', err);
    return { connected: false, error: m.errors.inventoryUnavailable, spools: [] };
  }
}

const TYPE_BY_EXTENSION: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};
const SPOOL_IMAGE_TYPES = new Set(Object.values(TYPE_BY_EXTENSION));

/** Content type as stored with the object, otherwise from the extension of the key. */
function imageType(object: R2ObjectBody, key: string): string | null {
  const stored = object.httpMetadata?.contentType?.split(';')[0]?.trim().toLowerCase();
  if (stored && SPOOL_IMAGE_TYPES.has(stored)) return stored;
  return TYPE_BY_EXTENSION[key.slice(key.lastIndexOf('.') + 1).toLowerCase()] ?? null;
}

/** Photo of a spool of the list. `name` must be the file name of its current photo, otherwise 404. */
export async function spoolImage(
  db: D1Database,
  images: R2Bucket,
  spoolId: number,
  name: string,
): Promise<SpoolImage> {
  const spool = await findSpool(db, spoolId);
  if (!spool?.image_key || imageName(spool.image_key) !== name) {
    throw notFound((m) => m.errors.photoNotFound);
  }
  const object = await images.get(spool.image_key);
  const contentType = object ? imageType(object, spool.image_key) : null;
  if (!object || !contentType) {
    await object?.body.cancel();
    throw notFound((m) => m.errors.photoNotFound);
  }
  return { body: object.body, contentType };
}

// ---------------------------------------------------------------------------------------------------------
// Usage when a job is marked done
// ---------------------------------------------------------------------------------------------------------

export interface ResolvedUsage {
  spoolId: number | null;
  grams: number;
  costEur: number | null;
  deducted: boolean;
}

/**
 * Works out the cost and, if asked, takes the usage off the spool. Price: the spool's, otherwise the typical price
 * of the material (an estimate). Deducting needs a spool of the list.
 */
export async function resolveFilamentUsage(
  db: D1Database,
  material: string | null,
  usage: FilamentUsage,
): Promise<ResolvedUsage> {
  if (usage.deduct && usage.spool_id === null) throw validationError((m) => m.errors.chooseSpool);

  const spool = usage.spool_id !== null ? await findSpool(db, usage.spool_id) : null;
  if (usage.deduct && !spool) throw validationError((m) => m.errors.spoolGone);
  const pricePerKg =
    spool?.price_per_kg ?? findMaterial(spool?.material ?? material)?.typicalEurPerKg ?? null;
  if (usage.deduct && usage.spool_id !== null && usage.grams > 0) {
    try {
      // Rounded to 0.1 g; the gross weight of the spool follows (adjustQuantity).
      await adjustQuantity(db, usage.spool_id, -Math.round(usage.grams * 10) / 10);
    } catch (err) {
      // The spool was deleted between the check and the deduction.
      if (err instanceof AppError && err.code === 'not_found') {
        throw validationError((m) => `${m.errors.spoolGone} ${m.errors.notDeducted}`);
      }
      throw err;
    }
  }
  return {
    spoolId: usage.spool_id,
    grams: usage.grams,
    costEur: pricePerKg !== null ? filamentCost(usage.grams, pricePerKg) : null,
    deducted: usage.deduct && usage.grams > 0,
  };
}
