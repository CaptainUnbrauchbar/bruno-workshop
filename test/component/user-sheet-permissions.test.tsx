// The permissions of the user sheet: grouped under small headings, the defaults ticked for a new account, and
// `camera.always` ticking and locking `camera.own` (what the admin ticked is what is sent).
import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { api } from '../../src/client/api/client';
import { UserSheet } from '../../src/client/components/UserSheet';
import type { Permission } from '../../src/shared/permissions';
import type { User } from '../../src/shared/schemas';
import { CATALOGS, renderApp, settle, useLanguage } from './harness';

const EN = CATALOGS.en.users;

const friend = (permissions: Permission[]): User => ({
  id: 5,
  name: 'Jana',
  role: 'user',
  permissions,
  active: true,
  created_at: '2026-12-01T10:00:00Z',
  updated_at: '2026-12-01T10:00:00Z',
  last_login_at: null,
  job_count: 0,
  open_job_count: 0,
});

const sheet = (user: User | null) =>
  renderApp(<UserSheet open onClose={() => {}} user={user} currentUserId={1} />);
const box = (permission: Permission) =>
  screen.getByRole('checkbox', {
    name: new RegExp(`^${EN.permissionLabels[permission]}`),
  }) as HTMLInputElement;

describe('the permissions of the user sheet', () => {
  it('stand in groups: requests, camera, slicing, inventory, other', () => {
    sheet(null);
    for (const id of ['requests', 'camera', 'slicing', 'inventory', 'other'] as const)
      expect(screen.getByRole('group', { name: EN.permissionGroups[id] })).toBeTruthy();
    const requests = screen.getByRole('group', { name: EN.permissionGroups.requests });
    expect(within(requests).getAllByRole('checkbox')).toHaveLength(3);
  });

  it('a new account starts with the defaults ticked, and sends what the admin left ticked', async () => {
    const create = vi.spyOn(api, 'createUser').mockResolvedValue(friend([]));
    sheet(null);
    for (const permission of ['jobs.3d', 'jobs.paper', 'queue.position', 'camera.own'] as const)
      expect(box(permission).checked).toBe(true);
    for (const permission of ['camera.always', 'slicing.own', 'inventory.part', 'api_tokens'] as const)
      expect(box(permission).checked).toBe(false);

    fireEvent.click(box('jobs.paper'));
    fireEvent.change(screen.getByRole('textbox', { name: new RegExp(`^${EN.name}`) }), {
      target: { value: 'Jana' },
    });
    fireEvent.click(screen.getByRole('button', { name: EN.create }));
    await settle();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0]?.[0].permissions).toEqual(['jobs.3d', 'queue.position', 'camera.own']);
  });

  it('“Camera any time” ticks and locks “Camera on own requests”; unticking it frees the box again', () => {
    sheet(friend(['jobs.3d']));
    expect(box('camera.own').checked).toBe(false);
    fireEvent.click(box('camera.always'));
    expect(box('camera.own').checked).toBe(true);
    expect(box('camera.own').disabled).toBe(true);
    expect(screen.getByText(EN.permissionImplied)).toBeTruthy();
    fireEvent.click(box('camera.always'));
    expect(box('camera.own').checked).toBe(false);
    expect(box('camera.own').disabled).toBe(false);
  });

  it('stores what the admin chose: “always” alone stays “always” alone', async () => {
    const update = vi.spyOn(api, 'updateUser').mockResolvedValue(friend(['camera.always']));
    sheet(friend([]));
    fireEvent.click(box('camera.always'));
    fireEvent.click(screen.getByRole('button', { name: CATALOGS.en.common.save }));
    await settle();
    expect(update.mock.calls[0]?.[1]).toEqual({ permissions: ['camera.always'] });
  });

  it('in German too', () => {
    useLanguage('de');
    sheet(null);
    expect(screen.getByRole('group', { name: 'Kamera' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /^Kamera jederzeit/ })).toBeTruthy();
  });
});
