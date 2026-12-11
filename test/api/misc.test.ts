import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { CategoriesResponse, ErrorResponse, Export } from '../../src/shared/schemas';
import { api, json } from './helpers';

describe('GET /api/categories', () => {
  it('liefert Vorlagen und verwendete Kategorien mit Anzahl', async () => {
    const data = await json<CategoriesResponse>(await api('/api/categories'));
    expect(data.templates.map((t) => t.name)).toContain('Schrauben');
    expect(data.categories).toContainEqual({ name: 'Filament', count: 2 });
  });
});

describe('GET /api/export', () => {
  it('liefert ein komplettes Backup als Download', async () => {
    const res = await api('/api/export');
    expect(res.headers.get('Content-Disposition')).toMatch(
      /attachment; filename="inventar-\d{4}-\d{2}-\d{2}\.json"/,
    );
    const data = await json<Export>(res);
    expect(data.locations).toHaveLength(3);
    expect(data.items).toHaveLength(8);
    expect(data.exported_at).toMatch(/Z$/);
  });
});

describe('GET /api/openapi.json', () => {
  it('beschreibt alle Endpunkte', async () => {
    const doc = await json<{ openapi: string; paths: Record<string, unknown> }>(
      await api('/api/openapi.json'),
    );
    expect(doc.openapi).toBe('3.1.0');
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/api/items',
        '/api/items/{id}',
        '/api/items/{id}/adjust',
        '/api/items/{id}/weigh',
        '/api/locations',
        '/api/locations/{id}',
        '/api/categories',
        '/api/export',
      ]),
    );
  });
});

describe('Fehlerformat', () => {
  it('unbekannter API-Pfad → 404 JSON', async () => {
    const res = await api('/api/gibt-es-nicht');
    expect(res.status).toBe(404);
    expect((await json<ErrorResponse>(res)).error.code).toBe('not_found');
  });

  it('kaputtes JSON → 400 validation_error', async () => {
    const res = await exports.default.fetch(
      new Request('http://localhost/api/items', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"name":',
      }),
    );
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.code).toBe('validation_error');
  });

  it('falscher Content-Type → 415', async () => {
    const res = await exports.default.fetch(
      new Request('http://localhost/api/items/1/adjust', {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: '{"delta":1}',
      }),
    );
    expect(res.status).toBe(415);
    expect((await json<ErrorResponse>(res)).error.message).toContain('application/json');
  });

  it('ungültige ID → 400', async () => {
    expect((await api('/api/items/abc')).status).toBe(400);
  });
});
