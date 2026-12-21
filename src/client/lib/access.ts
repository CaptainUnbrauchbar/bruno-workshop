// Which pages a person may open. One rule for the whole client, as `requireAdmin` and `requireInventoryRead` are
// for the API: the shell (AppShell) asks it for every address before it shows a page. The API checks anyway;
// this is about a clear message instead of empty lists – and about friends not loading the admin screens.
// DOM-free.

import { canReadInventory, type PermissionHolder } from '../../shared/permissions';
import { canSeeCameraAlways } from './cameraPending';
import { INVENTORY_SEGMENTS, TRANSFER_PATH } from './inventory/routes';

/** The Camera tab's page, for people allowed to watch the camera at any time (`camera.always`). */
export const CAMERA_PATH = '/camera';

const firstSegment = (pathname: string): string => pathname.split('/')[1] ?? '';

/** Whether `pathname` is `prefix` itself or a page below it. */
const isAt = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`);

/** Pages for admins: the queue of all requests, the users, the whole inventory section and its data transfer. */
export function isAdminPath(pathname: string): boolean {
  const segment = firstSegment(pathname);
  return segment === 'admin' || INVENTORY_SEGMENTS.has(segment) || isAt(pathname, TRANSFER_PATH);
}

/**
 * The pages of the inventory that only read: the list and the detail of an item (`/item/7`, also the address in
 * the printed QR labels). People with an inventory permission open these, and nothing else of the section.
 */
export function isInventoryReadPath(pathname: string): boolean {
  const path = pathname.replace(/\/$/, '');
  return path === '/inventory' || /^\/item\/\d+$/.test(path);
}

export function isCameraPath(pathname: string): boolean {
  return isAt(pathname, CAMERA_PATH);
}

export function canOpen(user: PermissionHolder, pathname: string): boolean {
  if (user.role === 'admin') return true;
  if (isCameraPath(pathname)) return canSeeCameraAlways(user);
  if (!isAdminPath(pathname)) return true;
  return canReadInventory(user) && isInventoryReadPath(pathname);
}
