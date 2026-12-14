import { describe, expect, it } from 'vitest';
import type { Location, LocationDetail } from '../../../src/shared/inventory/schemas';
import type { ErrorResponse } from '../../../src/shared/schemas';
import { api, json } from './helpers';

describe('GET /api/admin/inventory/locations', () => {
  it('returns all locations in tree order with path, depth and count', async () => {
    const { locations } = await json<{ locations: Location[] }>(await api('/api/admin/inventory/locations'));
    expect(locations.map((l) => [l.name, l.depth, l.item_count, l.child_count])).toEqual([
      ['Filament dry box', 0, 2, 0],
      ['Workshop shelf', 0, 3, 1],
      ['Screw assortment box', 1, 3, 0],
    ]);
    expect(locations[2]?.path).toBe('Workshop shelf › Screw assortment box');
  });

  it('sorts sub-locations directly under their parent', async () => {
    await api('/api/admin/inventory/locations', { method: 'POST', body: { name: 'Workshop shelf B' } });
    await api('/api/admin/inventory/locations', {
      method: 'POST',
      body: { name: 'Compartment A1', parent_id: 2 },
    });
    const { locations } = await json<{ locations: Location[] }>(await api('/api/admin/inventory/locations'));
    expect(locations.map((l) => l.path)).toEqual([
      'Filament dry box',
      'Workshop shelf',
      'Workshop shelf › Screw assortment box',
      'Workshop shelf › Screw assortment box › Compartment A1',
      'Workshop shelf B',
    ]);
  });
});

describe('GET /api/admin/inventory/locations/:id', () => {
  it('returns sub-locations and direct items', async () => {
    const detail = await json<LocationDetail>(await api('/api/admin/inventory/locations/1'));
    expect(detail.children.map((c) => c.name)).toEqual(['Screw assortment box']);
    expect(detail.items).toHaveLength(3);
  });

  it('with recursive=1 also items from sub-locations', async () => {
    const detail = await json<LocationDetail>(await api('/api/admin/inventory/locations/1?recursive=1'));
    expect(detail.items).toHaveLength(6);
  });

  it('404 for unknown locations', async () => {
    expect((await api('/api/admin/inventory/locations/99')).status).toBe(404);
  });
});

describe('POST/PATCH/DELETE /api/admin/inventory/locations', () => {
  it('creates a location, renames and deletes it', async () => {
    const created = await api('/api/admin/inventory/locations', {
      method: 'POST',
      body: { name: 'Electronics crate', parent_id: 1, notes: 'Bottom left' },
    });
    expect(created.status).toBe(201);
    const location = await json<Location>(created);
    expect(location).toMatchObject({ id: 4, path: 'Workshop shelf › Electronics crate', depth: 1 });

    const renamed = await json<Location>(
      await api('/api/admin/inventory/locations/4', { method: 'PATCH', body: { name: 'Sensor crate' } }),
    );
    expect(renamed.name).toBe('Sensor crate');
    expect(renamed.parent_id).toBe(1);
    expect(renamed.notes).toBe('Bottom left');

    expect((await api('/api/admin/inventory/locations/4', { method: 'DELETE' })).status).toBe(204);
    expect((await api('/api/admin/inventory/locations/4')).status).toBe(404);
  });

  it('moves a location and updates the paths of the items', async () => {
    const moved = await json<Location>(
      await api('/api/admin/inventory/locations/2', { method: 'PATCH', body: { parent_id: 3 } }),
    );
    expect(moved.path).toBe('Filament dry box › Screw assortment box');
    const item = await json<{ location_path: string }>(await api('/api/admin/inventory/items/1'));
    expect(item.location_path).toBe('Filament dry box › Screw assortment box');
  });

  it('can make a location a root', async () => {
    const moved = await json<Location>(
      await api('/api/admin/inventory/locations/2', { method: 'PATCH', body: { parent_id: null } }),
    );
    expect(moved).toMatchObject({ parent_id: null, depth: 0, path: 'Screw assortment box' });
  });

  it('deleting a location with content → 409', async () => {
    const res = await api('/api/admin/inventory/locations/1', { method: 'DELETE' });
    expect(res.status).toBe(409);
    const { error } = await json<ErrorResponse>(res);
    expect(error.code).toBe('conflict');
    expect(error.message).toContain('1 sub-location and 3 items');
    expect((await api('/api/admin/inventory/locations/1')).status).toBe(200);
  });

  it('deleting a location with only items → 409', async () => {
    const res = await api('/api/admin/inventory/locations/3', { method: 'DELETE' });
    expect(res.status).toBe(409);
  });

  it('cycle protection: do not move a location into its own sub-location', async () => {
    const res = await api('/api/admin/inventory/locations/1', { method: 'PATCH', body: { parent_id: 2 } });
    expect(res.status).toBe(409);
    expect((await json<ErrorResponse>(res)).error.code).toBe('conflict');
  });

  it('cycle protection: do not move a location into itself', async () => {
    const res = await api('/api/admin/inventory/locations/2', { method: 'PATCH', body: { parent_id: 2 } });
    expect(res.status).toBe(409);
  });

  it('cycle protection across several levels', async () => {
    await api('/api/admin/inventory/locations', {
      method: 'POST',
      body: { name: 'Compartment A1', parent_id: 2 },
    });
    const res = await api('/api/admin/inventory/locations/1', { method: 'PATCH', body: { parent_id: 4 } });
    expect(res.status).toBe(409);
  });

  it('rejects unknown parent locations and empty names', async () => {
    expect(
      (await api('/api/admin/inventory/locations', { method: 'POST', body: { name: 'X', parent_id: 99 } }))
        .status,
    ).toBe(400);
    expect(
      (await api('/api/admin/inventory/locations', { method: 'POST', body: { name: '   ' } })).status,
    ).toBe(400);
  });
});
