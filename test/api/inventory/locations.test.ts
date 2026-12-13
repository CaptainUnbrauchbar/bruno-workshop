import { describe, expect, it } from 'vitest';
import type { Location, LocationDetail } from '../../../src/shared/inventory/schemas';
import type { ErrorResponse } from '../../../src/shared/schemas';
import { api, json } from './helpers';

describe('GET /api/admin/inventory/locations', () => {
  it('liefert alle Orte in Baumreihenfolge mit Pfad, Tiefe und Anzahl', async () => {
    const { locations } = await json<{ locations: Location[] }>(await api('/api/admin/inventory/locations'));
    expect(locations.map((l) => [l.name, l.depth, l.item_count, l.child_count])).toEqual([
      ['Filament-Trockenbox', 0, 2, 0],
      ['Werkstattregal', 0, 3, 1],
      ['Sortimentskasten Schrauben', 1, 3, 0],
    ]);
    expect(locations[2]?.path).toBe('Werkstattregal › Sortimentskasten Schrauben');
  });

  it('sortiert Unterorte direkt unter ihren Elternort', async () => {
    await api('/api/admin/inventory/locations', { method: 'POST', body: { name: 'Werkstattregal B' } });
    await api('/api/admin/inventory/locations', { method: 'POST', body: { name: 'Fach A1', parent_id: 2 } });
    const { locations } = await json<{ locations: Location[] }>(await api('/api/admin/inventory/locations'));
    expect(locations.map((l) => l.path)).toEqual([
      'Filament-Trockenbox',
      'Werkstattregal',
      'Werkstattregal › Sortimentskasten Schrauben',
      'Werkstattregal › Sortimentskasten Schrauben › Fach A1',
      'Werkstattregal B',
    ]);
  });
});

describe('GET /api/admin/inventory/locations/:id', () => {
  it('liefert Unterorte und direkte Teile', async () => {
    const detail = await json<LocationDetail>(await api('/api/admin/inventory/locations/1'));
    expect(detail.children.map((c) => c.name)).toEqual(['Sortimentskasten Schrauben']);
    expect(detail.items).toHaveLength(3);
  });

  it('mit recursive=1 auch Teile aus Unterorten', async () => {
    const detail = await json<LocationDetail>(await api('/api/admin/inventory/locations/1?recursive=1'));
    expect(detail.items).toHaveLength(6);
  });

  it('404 für unbekannte Orte', async () => {
    expect((await api('/api/admin/inventory/locations/99')).status).toBe(404);
  });
});

describe('POST/PATCH/DELETE /api/admin/inventory/locations', () => {
  it('legt einen Ort an, benennt ihn um und löscht ihn', async () => {
    const created = await api('/api/admin/inventory/locations', {
      method: 'POST',
      body: { name: 'Kiste Elektronik', parent_id: 1, notes: 'Unten links' },
    });
    expect(created.status).toBe(201);
    const location = await json<Location>(created);
    expect(location).toMatchObject({ id: 4, path: 'Werkstattregal › Kiste Elektronik', depth: 1 });

    const renamed = await json<Location>(
      await api('/api/admin/inventory/locations/4', { method: 'PATCH', body: { name: 'Kiste Sensoren' } }),
    );
    expect(renamed.name).toBe('Kiste Sensoren');
    expect(renamed.parent_id).toBe(1);
    expect(renamed.notes).toBe('Unten links');

    expect((await api('/api/admin/inventory/locations/4', { method: 'DELETE' })).status).toBe(204);
    expect((await api('/api/admin/inventory/locations/4')).status).toBe(404);
  });

  it('verschiebt einen Ort und aktualisiert die Pfade der Teile', async () => {
    const moved = await json<Location>(
      await api('/api/admin/inventory/locations/2', { method: 'PATCH', body: { parent_id: 3 } }),
    );
    expect(moved.path).toBe('Filament-Trockenbox › Sortimentskasten Schrauben');
    const item = await json<{ location_path: string }>(await api('/api/admin/inventory/items/1'));
    expect(item.location_path).toBe('Filament-Trockenbox › Sortimentskasten Schrauben');
  });

  it('kann einen Ort zur Wurzel machen', async () => {
    const moved = await json<Location>(
      await api('/api/admin/inventory/locations/2', { method: 'PATCH', body: { parent_id: null } }),
    );
    expect(moved).toMatchObject({ parent_id: null, depth: 0, path: 'Sortimentskasten Schrauben' });
  });

  it('Ort mit Inhalt löschen → 409', async () => {
    const res = await api('/api/admin/inventory/locations/1', { method: 'DELETE' });
    expect(res.status).toBe(409);
    const { error } = await json<ErrorResponse>(res);
    expect(error.code).toBe('conflict');
    expect(error.message).toContain('1 sub-location and 3 items');
    expect((await api('/api/admin/inventory/locations/1')).status).toBe(200);
  });

  it('Ort nur mit Teilen löschen → 409', async () => {
    const res = await api('/api/admin/inventory/locations/3', { method: 'DELETE' });
    expect(res.status).toBe(409);
  });

  it('Zyklusschutz: Ort nicht in eigenen Unterort verschieben', async () => {
    const res = await api('/api/admin/inventory/locations/1', { method: 'PATCH', body: { parent_id: 2 } });
    expect(res.status).toBe(409);
    expect((await json<ErrorResponse>(res)).error.code).toBe('conflict');
  });

  it('Zyklusschutz: Ort nicht in sich selbst verschieben', async () => {
    const res = await api('/api/admin/inventory/locations/2', { method: 'PATCH', body: { parent_id: 2 } });
    expect(res.status).toBe(409);
  });

  it('Zyklusschutz über mehrere Ebenen', async () => {
    await api('/api/admin/inventory/locations', { method: 'POST', body: { name: 'Fach A1', parent_id: 2 } });
    const res = await api('/api/admin/inventory/locations/1', { method: 'PATCH', body: { parent_id: 4 } });
    expect(res.status).toBe(409);
  });

  it('lehnt unbekannte Elternorte und leere Namen ab', async () => {
    expect(
      (await api('/api/admin/inventory/locations', { method: 'POST', body: { name: 'X', parent_id: 99 } }))
        .status,
    ).toBe(400);
    expect(
      (await api('/api/admin/inventory/locations', { method: 'POST', body: { name: '   ' } })).status,
    ).toBe(400);
  });
});
