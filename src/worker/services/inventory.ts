// Anbindung an die Inventar-App: Filamentspulen lesen und Verbrauch abziehen. Kein Hono-Import.
//
// Konfiguration: `INVENTORY_URL` (Basis-URL, leer = nicht verbunden), optional `INVENTORY_API_TOKEN` (Bearer-Token
// der Inventar-App) und optional der Service Binding `INVENTORY`. Zwischen zwei Workern desselben Kontos geht
// `fetch` auf eine workers.dev-Adresse nicht (Fehler 1042), dort ist der Service Binding nötig.

import { filamentCost, findMaterial, spoolPricePerKg } from '../../shared/filaments';
import type { FilamentOverview, FilamentUsage, Spool } from '../../shared/schemas';
import { AppError, notFound, validationError } from '../lib/errors';
import type { Bindings } from '../env';

export interface InventoryConfig {
  baseUrl: string;
  token: string | null;
  fetcher: Fetcher | null;
}

// Lokal läuft die Inventar-App auf localhost (.dev.vars); dorthin direkt, nicht über den Service Binding.
const LOCAL_URL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

export function inventoryConfig(env: Bindings): InventoryConfig | null {
  const baseUrl = (env.INVENTORY_URL ?? '').trim().replace(/\/+$/, '');
  if (!baseUrl) return null;
  const fetcher = env.INVENTORY && !LOCAL_URL.test(baseUrl) ? env.INVENTORY : null;
  return { baseUrl, token: env.INVENTORY_API_TOKEN?.trim() || null, fetcher };
}

const TIMEOUT_MS = 5000;

async function inventoryFetch(
  config: InventoryConfig,
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (config.token) headers.set('Authorization', `Bearer ${config.token}`);
  const request = new Request(`${config.baseUrl}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  return config.fetcher ? config.fetcher.fetch(request) : fetch(request);
}

function unavailable(message: string): AppError {
  return new AppError('inventory_unavailable', 502, message);
}

function describeStatus(status: number): string {
  if (status === 401 || status === 403)
    return 'Die Inventar-App lehnt den Zugriff ab (INVENTORY_API_TOKEN prüfen).';
  if (status === 404) return 'Teil in der Inventar-App nicht gefunden.';
  return `Die Inventar-App antwortet mit HTTP ${status}.`;
}

// ---------------------------------------------------------------------------------------------------------
// Spulen
// ---------------------------------------------------------------------------------------------------------

interface InventoryItem {
  id: number;
  name: string;
  item_type: string;
  quantity: number;
  price?: number | null;
  image_key?: unknown;
  attributes?: Record<string, unknown>;
}

/** Spule mit dem R2-Key ihres Fotos in der Inventar-App (bleibt im Worker, nach außen nur `image_url`). */
export interface InventorySpool extends Spool {
  image_key: string | null;
}

// Key wie `items/7/3f2c….webp`: Pfadteile ohne Punkte, damit daraus kein anderer Pfad der Inventar-App wird.
const IMAGE_KEY = /^[\w-]+(\/[\w-]+)*\.(webp|jpe?g|png)$/i;
const IMAGE_TYPES = new Set(['image/webp', 'image/jpeg', 'image/png']);

const imageName = (key: string): string => key.slice(key.lastIndexOf('/') + 1);

function isItem(value: unknown): value is InventoryItem {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'number' && typeof v.name === 'string' && typeof v.quantity === 'number';
}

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

export function toSpool(item: InventoryItem): InventorySpool {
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

// Kurzer Cache je Isolate: Das Formular fragt oft, die Spulen ändern sich selten.
const CACHE_MS = 60_000;
let cache: { key: string; at: number; spools: InventorySpool[] } | null = null;

export function clearInventoryCache(): void {
  cache = null;
}

export async function listSpools(config: InventoryConfig): Promise<InventorySpool[]> {
  if (cache && cache.key === config.baseUrl && Date.now() - cache.at < CACHE_MS) return cache.spools;
  let res: Response;
  try {
    res = await inventoryFetch(config, '/api/items?type=filament');
  } catch (err) {
    console.warn('Inventar nicht erreichbar', err);
    throw unavailable('Die Inventar-App ist gerade nicht erreichbar.');
  }
  if (!res.ok) throw unavailable(describeStatus(res.status));
  const body = (await res.json().catch(() => null)) as { items?: unknown } | null;
  const items = Array.isArray(body?.items) ? body.items.filter(isItem) : [];
  const spools = items
    .filter((item) => item.item_type === undefined || item.item_type === 'filament')
    .map(toSpool)
    .filter((spool) => spool.remaining_g > 0)
    .sort(
      (a, b) =>
        (a.material ?? '').localeCompare(b.material ?? '') ||
        (a.color_name ?? a.name).localeCompare(b.color_name ?? b.name, 'de'),
    );
  cache = { key: config.baseUrl, at: Date.now(), spools };
  return spools;
}

/** Übersicht für das Formular: verbunden ja/nein, Fehlertext, Spulen. Wirft nie. */
export async function filamentOverview(config: InventoryConfig | null): Promise<FilamentOverview> {
  if (!config) return { connected: false, error: null, spools: [] };
  try {
    const spools = (await listSpools(config)).map(({ image_key: _key, ...spool }): Spool => spool);
    return { connected: true, error: null, spools };
  } catch (err) {
    return {
      connected: false,
      error: err instanceof AppError ? err.message : 'Inventar nicht verfügbar.',
      spools: [],
    };
  }
}

export async function findSpool(config: InventoryConfig, id: number): Promise<InventorySpool | null> {
  return (await listSpools(config)).find((s) => s.id === id) ?? null;
}

export interface SpoolImage {
  body: ReadableStream | null;
  contentType: string;
}

/**
 * Foto einer Spule aus der Inventar-App (`GET /api/images/:key`, braucht dort das Token) zum Durchreichen.
 * Nur für Spulen aus der Liste; `name` muss zum aktuellen Foto passen, sonst 404.
 */
export async function fetchSpoolImage(
  config: InventoryConfig,
  spoolId: number,
  name: string,
): Promise<SpoolImage> {
  const spool = await findSpool(config, spoolId);
  if (!spool?.image_key || imageName(spool.image_key) !== name) throw notFound('Foto wurde nicht gefunden.');
  let res: Response;
  try {
    res = await inventoryFetch(config, `/api/images/${spool.image_key}`, { headers: { Accept: 'image/*' } });
  } catch (err) {
    console.warn('Inventar nicht erreichbar', err);
    throw unavailable('Die Inventar-App ist gerade nicht erreichbar.');
  }
  const contentType = (res.headers.get('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (res.ok && IMAGE_TYPES.has(contentType)) return { body: res.body, contentType };
  await res.body?.cancel();
  if (res.status === 404) throw notFound('Foto wurde nicht gefunden.');
  throw unavailable(res.ok ? 'Die Inventar-App liefert kein Bild.' : describeStatus(res.status));
}

/** Zieht Filament von einer Spule ab (`POST /api/items/:id/adjust` der Inventar-App). */
export async function deductFilament(config: InventoryConfig, spoolId: number, grams: number): Promise<void> {
  let res: Response;
  try {
    res = await inventoryFetch(config, `/api/items/${spoolId}/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delta: -Math.round(grams * 10) / 10 }),
    });
  } catch (err) {
    console.warn('Inventar nicht erreichbar', err);
    throw unavailable('Die Inventar-App ist gerade nicht erreichbar. Der Verbrauch wurde nicht abgezogen.');
  }
  if (!res.ok) throw unavailable(`${describeStatus(res.status)} Der Verbrauch wurde nicht abgezogen.`);
  await res.body?.cancel();
  clearInventoryCache();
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
 * des Materials (Schätzung). Abziehen braucht eine Spule und eine eingerichtete Inventar-App.
 */
export async function resolveFilamentUsage(
  config: InventoryConfig | null,
  material: string | null,
  usage: FilamentUsage,
): Promise<ResolvedUsage> {
  if (usage.deduct && usage.spool_id === null) throw validationError('Zum Abziehen bitte eine Spule wählen.');
  if (usage.deduct && !config)
    throw validationError('Die Inventar-App ist nicht eingerichtet (INVENTORY_URL).');

  let spool: Spool | null = null;
  if (config && usage.spool_id !== null) {
    try {
      spool = await findSpool(config, usage.spool_id);
    } catch (err) {
      if (usage.deduct) throw err;
    }
    if (usage.deduct && !spool) throw validationError('Die Spule gibt es im Inventar nicht (mehr).');
  }
  const pricePerKg =
    spool?.price_per_kg ?? findMaterial(spool?.material ?? material)?.typicalEurPerKg ?? null;
  if (usage.deduct && usage.spool_id !== null && config && usage.grams > 0) {
    await deductFilament(config, usage.spool_id, usage.grams);
  }
  return {
    spoolId: usage.spool_id,
    grams: usage.grams,
    costEur: pricePerKg !== null ? filamentCost(usage.grams, pricePerKg) : null,
    deducted: usage.deduct && usage.grams > 0,
  };
}
