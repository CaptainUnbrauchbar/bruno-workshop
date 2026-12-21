// The permission rules of src/shared/permissions.ts: admins have all, the implication camera.always → camera.own,
// the request rules per printer and the stored form.
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PERMISSIONS,
  PERMISSIONS,
  PERMISSION_GROUPS,
  canRequest,
  canRequestAny,
  canSeeCameraAlways,
  canSeeOwnCamera,
  canSeeQueuePosition,
  canSliceOwn,
  canUseApiTokens,
  hasPermission,
  normalizePermissions,
  parsePermissions,
  requestablePrinters,
  type Permission,
} from '../../src/shared/permissions';

const user = (...permissions: Permission[]) => ({ role: 'user' as const, permissions });
const admin = { role: 'admin' as const, permissions: [] as Permission[] };

describe('permissions', () => {
  it('the codes the other parts of the app rely on, in their stored order', () => {
    expect(PERMISSIONS).toEqual([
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
    ]);
  });

  it('the groups of the user sheet hold every code once, in the order of PERMISSIONS', () => {
    expect(PERMISSION_GROUPS.map((g) => g.id)).toEqual([
      'requests',
      'camera',
      'slicing',
      'inventory',
      'other',
    ]);
    expect(PERMISSION_GROUPS.flatMap((g) => g.permissions)).toEqual(PERMISSIONS);
  });

  it('new people get requests on both printers, the place in the queue and the camera on their own request', () => {
    expect(DEFAULT_PERMISSIONS).toEqual(['jobs.3d', 'jobs.paper', 'queue.position', 'camera.own']);
  });

  it('admins have every permission without a stored one', () => {
    for (const permission of PERMISSIONS) expect(hasPermission(admin, permission)).toBe(true);
    expect(canRequest(admin, '3d')).toBe(true);
    expect(canRequest(admin, 'paper')).toBe(true);
    expect(canSeeQueuePosition(admin)).toBe(true);
    expect(canSeeOwnCamera(admin)).toBe(true);
    expect(canSeeCameraAlways(admin)).toBe(true);
    expect(canSliceOwn(admin)).toBe(true);
  });

  it('nobody else has anything without it being granted', () => {
    const none = user();
    for (const permission of PERMISSIONS) expect(hasPermission(none, permission)).toBe(false);
    expect(canRequestAny(none)).toBe(false);
    expect(requestablePrinters(none)).toEqual([]);
  });

  it('requests per printer', () => {
    expect(requestablePrinters(user('jobs.3d', 'jobs.paper'))).toEqual(['3d', 'paper']);
    expect(requestablePrinters(user('jobs.paper'))).toEqual(['paper']);
    expect(canRequest(user('jobs.paper'), '3d')).toBe(false);
    expect(canRequest(user('jobs.paper'), 'paper')).toBe(true);
    expect(canRequestAny(user('jobs.3d'))).toBe(true);
  });

  it('camera.always brings camera.own, not the other way round', () => {
    expect(canSeeOwnCamera(user('camera.always'))).toBe(true);
    expect(hasPermission(user('camera.always'), 'camera.own')).toBe(true);
    expect(canSeeCameraAlways(user('camera.always'))).toBe(true);
    expect(canSeeOwnCamera(user('camera.own'))).toBe(true);
    expect(canSeeCameraAlways(user('camera.own'))).toBe(false);
  });

  it('every other check reads its own code', () => {
    expect(canSeeQueuePosition(user('queue.position'))).toBe(true);
    expect(canSliceOwn(user('slicing.own'))).toBe(true);
    expect(canSliceOwn(user('jobs.3d'))).toBe(false);
    expect(canUseApiTokens(user('api_tokens'))).toBe(true);
    // API tokens are no way to the camera.
    expect(canSeeOwnCamera(user('api_tokens'))).toBe(false);
  });

  it('the stored form: unique, in a fixed order, unknown codes dropped', () => {
    expect(normalizePermissions(['api_tokens', 'camera.always', 'jobs.3d', 'api_tokens'])).toEqual([
      'jobs.3d',
      'camera.always',
      'api_tokens',
    ]);
    expect(parsePermissions('camera.own,printer.control,jobs.paper')).toEqual(['jobs.paper', 'camera.own']);
    expect(parsePermissions(null)).toEqual([]);
  });
});
