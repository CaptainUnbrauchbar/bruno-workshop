// TEMPORARY shim until the permission overhaul (src/shared/permissions.ts with `camera.own` and `camera.always`)
// is on main: the two helpers under the names that module will export. Replace the imports and delete this file
// when it lands.

import type { PermissionHolder } from './permissions';

const has = (user: PermissionHolder, code: string) =>
  user.role === 'admin' || (user.permissions as readonly string[]).includes(code);

/** `camera.always`: the camera at any time (implies `camera.own`). Admins always. */
export function canSeeCameraAlways(user: PermissionHolder): boolean {
  return has(user, 'camera.always');
}

/** `camera.own`: the camera of an own request while it prints. Implied by `camera.always`; admins always. */
export function canSeeOwnCamera(user: PermissionHolder): boolean {
  return has(user, 'camera.own') || canSeeCameraAlways(user);
}
