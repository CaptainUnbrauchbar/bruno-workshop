// Anbindung an die frühere Inventar-App über HTTP: Filamentspulen lesen und Verbrauch abziehen. Kein Hono-Import.
//
// Only used until the switch-over (switchover.ts): while `INVENTORY_URL` is configured and the flag
// `inventory_migrated` is not set. After that the app reads its own tables (local.ts); this file, the service
// binding and the two variables go away one release later (docs/MIGRATION.md in the main repo, decision 9).
//
// Konfiguration: `INVENTORY_URL` (Basis-URL, leer = nicht verbunden), optional `INVENTORY_API_TOKEN` (Bearer-Token
// der Inventar-App) und optional der Service Binding `INVENTORY`. Zwischen zwei Workern desselben Kontos geht
// `fetch` auf eine workers.dev-Adresse nicht (Fehler 1042), dort ist der Service Binding nötig.

import type { Msg } from '../../../shared/i18n/api';
import type { Bindings } from '../../env';
import { AppError, notFound } from '../../lib/errors';
import {
  SPOOL_IMAGE_TYPES,
  availableSpools,
  imageName,
  type InventorySpool,
  type SpoolImage,
  type SpoolItem,
  type SpoolSource,
} from './spools';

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

function unavailable(text: Msg): AppError {
  return new AppError('inventory_unavailable', 502, text);
}

function describeStatus(status: number): Msg {
  if (status === 401 || status === 403) return (m) => m.errors.inventoryDenied;
  if (status === 404) return (m) => m.errors.inventoryPartNotFound;
  return (m) => m.errors.inventoryHttp(status);
}

// ---------------------------------------------------------------------------------------------------------
// Spulen
// ---------------------------------------------------------------------------------------------------------

function isItem(value: unknown): value is SpoolItem {
  if (typeof value !== 'object' || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.id === 'number' && typeof v.name === 'string' && typeof v.quantity === 'number';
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
    throw unavailable((m) => m.errors.inventoryUnreachable);
  }
  if (!res.ok) throw unavailable(describeStatus(res.status));
  const body = (await res.json().catch(() => null)) as { items?: unknown } | null;
  const items = Array.isArray(body?.items) ? body.items.filter(isItem) : [];
  const spools = availableSpools(
    items.filter((item) => item.item_type === undefined || item.item_type === 'filament'),
  );
  cache = { key: config.baseUrl, at: Date.now(), spools };
  return spools;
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
  const spool = (await listSpools(config)).find((s) => s.id === spoolId);
  if (!spool?.image_key || imageName(spool.image_key) !== name) throw notFound((m) => m.errors.photoNotFound);
  let res: Response;
  try {
    res = await inventoryFetch(config, `/api/images/${spool.image_key}`, { headers: { Accept: 'image/*' } });
  } catch (err) {
    console.warn('Inventar nicht erreichbar', err);
    throw unavailable((m) => m.errors.inventoryUnreachable);
  }
  const contentType = (res.headers.get('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (res.ok && SPOOL_IMAGE_TYPES.has(contentType)) return { body: res.body, contentType };
  await res.body?.cancel();
  if (res.status === 404) throw notFound((m) => m.errors.photoNotFound);
  throw unavailable(res.ok ? (m) => m.errors.inventoryNoImage : describeStatus(res.status));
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
    throw unavailable((m) => `${m.errors.inventoryUnreachable} ${m.errors.notDeducted}`);
  }
  if (!res.ok) {
    const reason = describeStatus(res.status);
    throw unavailable((m) => `${reason(m)} ${m.errors.notDeducted}`);
  }
  await res.body?.cancel();
  clearInventoryCache();
}

export function remoteSpoolSource(config: InventoryConfig): SpoolSource {
  return {
    // Configured means in use; whether it can be reached shows when the spools are read.
    inUse: () => Promise.resolve(true),
    listSpools: () => listSpools(config),
    fetchImage: (spoolId, name) => fetchSpoolImage(config, spoolId, name),
    deduct: (spoolId, grams) => deductFilament(config, spoolId, grams),
  };
}
