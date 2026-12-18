// What a bridge token may call: the bridge's own endpoints and exactly the inventory calls the bridge makes for
// its copy of the spools (docs/BRIDGE_APP_CHANNEL.md in the umbrella repo, section 9). Everything else is refused
// in `requireAuth`, before any route runs, so a new route is closed to the bridge until it is listed here.
// test/api/bridge/scope.test.ts calls every route of the OpenAPI document with a bridge token.

interface AllowedCall {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: RegExp;
}

const ITEMS = '/api/admin/inventory/items';

const INVENTORY_CALLS: readonly AllowedCall[] = [
  // The list of spools (`?type=filament&limit=&offset=`) and a new spool.
  { method: 'GET', path: new RegExp(`^${ITEMS}$`) },
  { method: 'POST', path: new RegExp(`^${ITEMS}$`) },
  // One spool, and linking it to a tag or an AMS spool ID.
  { method: 'GET', path: new RegExp(`^${ITEMS}/\\d+$`) },
  { method: 'PATCH', path: new RegExp(`^${ITEMS}/\\d+$`) },
  { method: 'PATCH', path: new RegExp(`^${ITEMS}/\\d+/spool-fields$`) },
];

export const BRIDGE_PREFIX = '/api/bridge/';

export function bridgeTokenAllows(method: string, path: string): boolean {
  if (path.startsWith(BRIDGE_PREFIX)) return true;
  // Hono answers HEAD through the GET route.
  const asked = method.toUpperCase() === 'HEAD' ? 'GET' : method.toUpperCase();
  return INVENTORY_CALLS.some((call) => call.method === asked && call.path.test(path));
}
