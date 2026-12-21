// Permissions of a person beyond their role, the same in client and Worker. DOM-free and without zod, so that the
// client can import the rules themselves.
//
// Admins have every permission without it being stored. For everybody else the admin grants single permissions
// (table `user_permissions`, approved by the owner on 2026-12-21):
// - `jobs.3d`, `jobs.paper`: create print requests for that printer (and move a waiting one to it);
// - `queue.position`: see on one's own waiting request how many requests are ahead of it;
// - `camera.own`: see the camera on one's own request while it prints and shortly after;
// - `camera.always`: see the live camera any time (its own tab); implies `camera.own`;
// - `slicing.own`: slice one's own 3D requests in the app;
// - `inventory.part`, `inventory.filament`, `inventory.tool`: read the items of that kind (list and detail, read-only);
// - `api_tokens`: create personal API tokens. Taking it away deletes the person's tokens. Tokens never reach the
//   camera.
// Operating the printer is no permission: it stays with the admins.

import type { ItemType } from './inventory/schemas';
import type { Printer } from './jobs';
import type { Role } from './schemas';

export const PERMISSIONS = [
  'jobs.3d',
  'jobs.paper',
  'queue.position',
  'camera.own',
  'camera.always',
  'slicing.own',
  'inventory.part',
  'inventory.filament',
  'inventory.tool',
  'api_tokens',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

/** The groups of the user sheet, in the order of PERMISSIONS. */
export const PERMISSION_GROUPS = [
  { id: 'requests', permissions: ['jobs.3d', 'jobs.paper', 'queue.position'] },
  { id: 'camera', permissions: ['camera.own', 'camera.always'] },
  { id: 'slicing', permissions: ['slicing.own'] },
  { id: 'inventory', permissions: ['inventory.part', 'inventory.filament', 'inventory.tool'] },
  { id: 'other', permissions: ['api_tokens'] },
] as const satisfies readonly { id: string; permissions: readonly Permission[] }[];
export type PermissionGroup = (typeof PERMISSION_GROUPS)[number]['id'];

/** What a new person gets unless the admin changes it (and what every friend got in migration 0015). */
export const DEFAULT_PERMISSIONS: readonly Permission[] = [
  'jobs.3d',
  'jobs.paper',
  'queue.position',
  'camera.own',
];

/**
 * Permissions that come with another one: `camera.always` brings `camera.own`. The effective checks follow it;
 * what the admin chose is stored as it is.
 */
export const IMPLIED_BY: Partial<Record<Permission, Permission>> = { 'camera.own': 'camera.always' };

/** The permission that lets a person read items of a kind. */
export const INVENTORY_PERMISSION: Record<ItemType, Permission> = {
  part: 'inventory.part',
  filament: 'inventory.filament',
  tool: 'inventory.tool',
};

/** The permission that lets a person request prints on a printer. */
export const REQUEST_PERMISSION: Record<Printer, Permission> = { '3d': 'jobs.3d', paper: 'jobs.paper' };

/** Who is asked: the signed-in person (SessionUser) or a row of the user list. */
export interface PermissionHolder {
  role: Role;
  permissions: readonly Permission[];
}

/** Admins: always. Everybody else: granted, or brought by a granted permission (IMPLIED_BY). */
export function hasPermission(user: PermissionHolder, permission: Permission): boolean {
  if (user.role === 'admin' || user.permissions.includes(permission)) return true;
  const by = IMPLIED_BY[permission];
  return by !== undefined && user.permissions.includes(by);
}

/** May the person create print requests for `printer` (or move a waiting one there)? */
export function canRequest(user: PermissionHolder, printer: Printer): boolean {
  return hasPermission(user, REQUEST_PERMISSION[printer]);
}

/** The printers the person may request, in a fixed order (possibly none). */
export function requestablePrinters(user: PermissionHolder): Printer[] {
  return (Object.keys(REQUEST_PERMISSION) as Printer[]).filter((printer) => canRequest(user, printer));
}

/** May the person request anything at all (the “New” tab)? */
export function canRequestAny(user: PermissionHolder): boolean {
  return requestablePrinters(user).length > 0;
}

/** Sees on their own waiting requests how many are ahead (`queue_position`). */
export function canSeeQueuePosition(user: PermissionHolder): boolean {
  return hasPermission(user, 'queue.position');
}

/** Sees the camera on their own request while it prints and shortly after (also with `camera.always`). */
export function canSeeOwnCamera(user: PermissionHolder): boolean {
  return hasPermission(user, 'camera.own');
}

/** Sees the live camera any time (the camera tab). */
export function canSeeCameraAlways(user: PermissionHolder): boolean {
  return hasPermission(user, 'camera.always');
}

/** May slice their own 3D requests in the app. */
export function canSliceOwn(user: PermissionHolder): boolean {
  return hasPermission(user, 'slicing.own');
}

/** Kinds of items the person may read; admins all, everybody else what was granted (possibly none). */
export function readableItemTypes(user: PermissionHolder): ItemType[] {
  return (Object.keys(INVENTORY_PERMISSION) as ItemType[]).filter((type) =>
    hasPermission(user, INVENTORY_PERMISSION[type]),
  );
}

/** Whether the inventory section is open to the person at all (read-only unless admin). */
export function canReadInventory(user: PermissionHolder): boolean {
  return readableItemTypes(user).length > 0;
}

/** Creating, changing, deleting, labels, categories, locations, import: admins only. */
export function canEditInventory(user: PermissionHolder): boolean {
  return user.role === 'admin';
}

export function canUseApiTokens(user: PermissionHolder): boolean {
  return hasPermission(user, 'api_tokens');
}

/** Permissions as stored: unique, in the order of PERMISSIONS (one form for the API and the database). */
export function normalizePermissions(values: Iterable<string>): Permission[] {
  const set = new Set(values);
  return PERMISSIONS.filter((permission) => set.has(permission));
}

/** From `group_concat(permission)` of the database (`null` = none). Unknown codes are ignored. */
export function parsePermissions(joined: string | null | undefined): Permission[] {
  return normalizePermissions((joined ?? '').split(',').filter(isPermission));
}
