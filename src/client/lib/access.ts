// Which pages only admins may open. One rule for the whole client, as `app.use('/api/admin/*', requireAdmin)` is
// for the API: the shell (AppShell) asks it for every address before it shows a page. The API checks anyway;
// this is about a clear message instead of empty lists – and about friends not loading the admin screens.
// DOM-free.

import type { Role } from '../../shared/jobs';
import { INVENTORY_SEGMENTS } from './inventory/routes';

const firstSegment = (pathname: string): string => pathname.split('/')[1] ?? '';

/** Pages for admins: the queue of all requests, the users and the whole inventory section. */
export function isAdminPath(pathname: string): boolean {
  const segment = firstSegment(pathname);
  return segment === 'admin' || INVENTORY_SEGMENTS.has(segment);
}

export function canOpen(role: Role, pathname: string): boolean {
  return role === 'admin' || !isAdminPath(pathname);
}
