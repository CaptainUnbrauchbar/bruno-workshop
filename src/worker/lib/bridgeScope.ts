// What a bridge token may call: the bridge's own endpoints, and of the inventory exactly what the bridge does for
// its copy of the filament spools (docs/BRIDGE_APP_CHANNEL.md in the umbrella repo, section 9):
//
//   GET   /api/admin/inventory/items?type=filament        the list of spools (`type=filament` is required)
//   GET   /api/admin/inventory/items/{id}                 one spool (another kind of item: 404)
//   POST  /api/admin/inventory/items                      a new spool (`item_type: "filament"` is required)
//   PATCH /api/admin/inventory/items/{id}/spool-fields    the tag fields of a spool
//   PATCH /api/admin/inventory/items/{id}                 the same and nothing else: the tag fields among `attributes`
//
// Two steps. `bridgeTokenAllows` names the calls; `requireAuth` refuses every other call before any route runs, so a
// new route is closed to the bridge until it is listed here. `bridgeInventoryScope` then narrows those calls to
// filament and to the tag fields: no part, no tool, no quantity, name, price or kind of an item.
// test/api/bridge/scope.test.ts calls every route of the app with a bridge token.

import { createMiddleware } from 'hono/factory';
import { z } from 'zod';
import { SpoolFieldsPatchSchema } from '../../shared/inventory/schemas';
import { FILAMENT_SPOOL_KEYS } from '../../shared/inventory/spoolFields';
import type { AppEnv } from '../env';
import { lookupCategory } from '../services/inventory/categories';
import { findItem, setSpoolFields } from '../services/inventory/items';
import { forbidden, notFound, validationError } from './errors';
import { zodToAppError } from './openapi';

interface AllowedCall {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: RegExp;
}

const ITEMS = '/api/admin/inventory/items';
const ITEM_PATH = new RegExp(`^${ITEMS}/(\\d+)(/spool-fields)?$`);

const INVENTORY_CALLS: readonly AllowedCall[] = [
  { method: 'GET', path: new RegExp(`^${ITEMS}$`) },
  { method: 'POST', path: new RegExp(`^${ITEMS}$`) },
  { method: 'GET', path: new RegExp(`^${ITEMS}/\\d+$`) },
  { method: 'PATCH', path: new RegExp(`^${ITEMS}/\\d+$`) },
  { method: 'PATCH', path: new RegExp(`^${ITEMS}/\\d+/spool-fields$`) },
];

export const BRIDGE_PREFIX = '/api/bridge/';

// Hono answers HEAD through the GET route.
const methodOf = (method: string) => (method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase());

export function bridgeTokenAllows(method: string, path: string): boolean {
  if (path.startsWith(BRIDGE_PREFIX)) return true;
  const asked = methodOf(method);
  return INVENTORY_CALLS.some((call) => call.method === asked && call.path.test(path));
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The tag fields as they come in a PATCH of the item: among its `attributes`. */
const TagFieldsSchema = z.object({ attributes: SpoolFieldsPatchSchema });

/**
 * For /api/admin/inventory/items and below, with a bridge token only: filament, and of a spool only its tag
 * fields. Everybody else passes untouched. Whatever the rule does not know is refused.
 */
export const bridgeInventoryScope = createMiddleware<AppEnv>(async (c, next) => {
  if (c.get('tokenKind') !== 'bridge') return next();
  const refused = () => forbidden((m) => m.errors.bridgeTokenScope);
  const method = methodOf(c.req.method);

  if (c.req.path === ITEMS) {
    // The list and a new item: filament only, said in so many words.
    if (method === 'GET') {
      if (c.req.query('type') !== 'filament') throw refused();
      return next();
    }
    if (method !== 'POST') throw refused();
    const body: unknown = await c.req.json().catch(() => undefined);
    if (!isRecord(body) || body.item_type !== 'filament') throw refused();
    // A spool goes into a filament category the app has. The route would create a category that does not exist
    // and take one of another kind: the bridge creates spools, not categories. Left out, it is the built-in one.
    const { category } = body;
    if (typeof category === 'string' && category.trim() !== '') {
      const known = await lookupCategory(c.env.DB, category);
      if (!known || known.item_type !== 'filament') {
        const name = category.trim();
        throw validationError(
          (m) => m.errors.bridgeSpoolCategory(name),
          [{ path: 'category', message: (m) => m.errors.bridgeSpoolCategory(name) }],
        );
      }
    }
    return next();
  }

  const match = ITEM_PATH.exec(c.req.path);
  if (!match || (method !== 'GET' && method !== 'PATCH')) throw refused();
  const spoolFields = match[2] !== undefined;
  if (spoolFields && method !== 'PATCH') throw refused();
  // One item: a spool, or it is not there for the bridge.
  const id = Number(match[1]);
  const item = await findItem(c.env.DB, id);
  if (!item || item.item_type !== 'filament') throw notFound((m) => m.inventory.itemNotFound(id));
  if (method === 'GET' || spoolFields) return next();

  // PATCH of the item, as the bridge links a spool to its tag: it sends all the attributes it read with the tag
  // fields changed. Only those fields are written, in the one statement of the key-only write – whatever else
  // the bridge read may be old by now (a weight a booking has changed since), and it is none of its business.
  const body: unknown = await c.req.json().catch(() => undefined);
  if (!isRecord(body) || Object.keys(body).some((key) => key !== 'attributes')) throw refused();
  // Without `attributes`, or with something that is no object, there is nothing to write: that is a mistake of
  // the caller and is said so (400), not answered as if it had worked.
  const { attributes } = body;
  const sent = isRecord(attributes)
    ? Object.fromEntries(
        FILAMENT_SPOOL_KEYS.filter((key) => key in attributes).map((key) => [key, attributes[key]]),
      )
    : attributes;
  const fields = TagFieldsSchema.safeParse({ attributes: sent });
  if (!fields.success) throw zodToAppError(fields.error);
  return c.json(await setSpoolFields(c.env.DB, id, fields.data.attributes), 200);
});
