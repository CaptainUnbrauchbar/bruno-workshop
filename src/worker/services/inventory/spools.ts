// Filament spools for the request form and for the usage when a job is marked done. One interface, two sources:
// the app's own inventory tables (local.ts) and, until the switch-over, the old inventory-app over HTTP
// (remote.ts). Which one answers is decided in switchover.ts. No Hono import.

import { filamentCost, findMaterial, spoolPricePerKg } from '../../../shared/filaments';
import type { ApiMessages } from '../../../shared/i18n/api';
import type { FilamentOverview, FilamentUsage, Spool } from '../../../shared/schemas';
import { AppError, validationError } from '../../lib/errors';

/** Spule mit dem R2-Key ihres Fotos (bleibt im Worker, nach außen nur `image_url`). */
export interface InventorySpool extends Spool {
  image_key: string | null;
}

export interface SpoolImage {
  body: ReadableStream | null;
  contentType: string;
}

export interface SpoolSource {
  /**
   * Is there an inventory with filament to choose from at all? Without one the form offers its basic materials
   * instead of "what is in stock" (`connected: false` in the overview).
   */
  inUse(): Promise<boolean>;
  /** Spools with filament left, sorted by material and colour. */
  listSpools(): Promise<InventorySpool[]>;
  /** Photo of a listed spool. `name` must be the file name of its current photo, otherwise 404. */
  fetchImage(spoolId: number, name: string): Promise<SpoolImage>;
  /** Takes `grams` off the spool. */
  deduct(spoolId: number, grams: number): Promise<void>;
}

/** What a spool is built from: an item of the inventory, from the own tables or from the old app's API. */
export interface SpoolItem {
  id: number;
  name: string;
  item_type?: string;
  quantity: number;
  price?: number | null;
  image_key?: unknown;
  attributes?: Record<string, unknown>;
}

// Key wie `items/7/3f2c….webp`: Pfadteile ohne Punkte, damit daraus kein anderer Pfad der Inventar-App wird.
const IMAGE_KEY = /^[\w-]+(\/[\w-]+)*\.(webp|jpe?g|png)$/i;
export const SPOOL_IMAGE_TYPES = new Set(['image/webp', 'image/jpeg', 'image/png']);

export const imageName = (key: string): string => key.slice(key.lastIndexOf('/') + 1);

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

export function toSpool(item: SpoolItem): InventorySpool {
  const a = item.attributes ?? {};
  const hex = text(a.farbe_hex);
  const imageKey =
    typeof item.image_key === 'string' && IMAGE_KEY.test(item.image_key) ? item.image_key : null;
  return {
    id: item.id,
    name: item.name,
    // Wie im Inventar („PETG Matte“ bleibt so); Groß-/Kleinschreibung vergleicht der Client ohnehin nicht.
    material: text(a.material)?.replace(/\s+/g, ' ') ?? null,
    color_name: text(a.farbe_name),
    color_hex: hex && /^#[0-9a-fA-F]{6}$/.test(hex) ? hex.toUpperCase() : null,
    manufacturer: text(a.hersteller),
    remaining_g: Math.max(0, Math.round(item.quantity)),
    price_per_kg: spoolPricePerKg(item.price ?? null, num(a.nenngewicht_g)),
    // Der Dateiname wechselt mit jedem neuen Foto und dient deshalb als Version für den Browser-Cache.
    image_url: imageKey ? `/api/filaments/${item.id}/image/${imageName(imageKey)}` : null,
    image_key: imageKey,
  };
}

/** Filament items as the list the form shows: only spools with filament left, by material, then colour. */
export function availableSpools(items: SpoolItem[]): InventorySpool[] {
  return items
    .map(toSpool)
    .filter((spool) => spool.remaining_g > 0)
    .sort(
      (a, b) =>
        (a.material ?? '').localeCompare(b.material ?? '') ||
        (a.color_name ?? a.name).localeCompare(b.color_name ?? b.name, 'de'),
    );
}

/** Übersicht für das Formular: verbunden ja/nein, Fehlertext (in der Sprache von `m`), Spulen. Wirft nie. */
export async function filamentOverview(source: SpoolSource, m: ApiMessages): Promise<FilamentOverview> {
  try {
    const spools = (await source.listSpools()).map(({ image_key: _key, ...spool }): Spool => spool);
    if (spools.length === 0 && !(await source.inUse())) return { connected: false, error: null, spools };
    return { connected: true, error: null, spools };
  } catch (err) {
    return {
      connected: false,
      error: err instanceof AppError ? err.text(m) : m.errors.inventoryUnavailable,
      spools: [],
    };
  }
}

export async function findSpool(source: SpoolSource, id: number): Promise<InventorySpool | null> {
  return (await source.listSpools()).find((s) => s.id === id) ?? null;
}

// ---------------------------------------------------------------------------------------------------------
// Verbrauch beim Fertigmelden
// ---------------------------------------------------------------------------------------------------------

export interface ResolvedUsage {
  spoolId: number | null;
  grams: number;
  costEur: number | null;
  deducted: boolean;
}

/**
 * Kosten bestimmen und auf Wunsch vom Inventar abziehen. Preis: Spule aus dem Inventar, sonst der typische Preis
 * des Materials (Schätzung). Abziehen braucht eine Spule.
 */
export async function resolveFilamentUsage(
  source: SpoolSource,
  material: string | null,
  usage: FilamentUsage,
): Promise<ResolvedUsage> {
  if (usage.deduct && usage.spool_id === null) throw validationError((m) => m.errors.chooseSpool);

  let spool: Spool | null = null;
  if (usage.spool_id !== null) {
    try {
      spool = await findSpool(source, usage.spool_id);
    } catch (err) {
      if (usage.deduct) throw err;
    }
    if (usage.deduct && !spool) throw validationError((m) => m.errors.spoolGone);
  }
  const pricePerKg =
    spool?.price_per_kg ?? findMaterial(spool?.material ?? material)?.typicalEurPerKg ?? null;
  if (usage.deduct && usage.spool_id !== null && usage.grams > 0) {
    await source.deduct(usage.spool_id, usage.grams);
  }
  return {
    spoolId: usage.spool_id,
    grams: usage.grams,
    costEur: pricePerKg !== null ? filamentCost(usage.grams, pricePerKg) : null,
    deducted: usage.deduct && usage.grams > 0,
  };
}
