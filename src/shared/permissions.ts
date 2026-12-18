// Permissions of a person beyond their role, the same in client and Worker. DOM-free and without zod, so that the
// client can import the rules themselves.
//
// Admins have every permission without it being stored. For everybody else the admin grants single permissions
// (table `user_permissions`):
// - `inventory.part`, `inventory.filament`, `inventory.tool`: read the items of that kind (list and detail, read-only);
// - `api_tokens`: create personal API tokens. Taking it away deletes the person's tokens.

import type { ItemType } from './inventory/schemas';
import type { Role } from './schemas';

export const PERMISSIONS = ['inventory.part', 'inventory.filament', 'inventory.tool', 'api_tokens'] as const;
export type Permission = (typeof PERMISSIONS)[number];

export function isPermission(value: string): value is Permission {
  return (PERMISSIONS as readonly string[]).includes(value);
}

/** The permission that lets a person read items of a kind. */
export const INVENTORY_PERMISSION: Record<ItemType, Permission> = {
  part: 'inventory.part',
  filament: 'inventory.filament',
  tool: 'inventory.tool',
};

/** Who is asked: the signed-in person (SessionUser) or a row of the user list. */
export interface PermissionHolder {
  role: Role;
  permissions: readonly Permission[];
}

export function hasPermission(user: PermissionHolder, permission: Permission): boolean {
  return user.role === 'admin' || user.permissions.includes(permission);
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
