import { describe, expect, it } from 'vitest';
import { version } from '../../../package.json';
import type { ErrorResponse } from '../../../src/shared/schemas';
import { api, json } from './helpers';

const text = (value: string) => new TextEncoder().encode(value);

describe('GET /api/openapi.json', () => {
  it('describes all inventory endpoints under /api/admin/inventory', async () => {
    const doc = await json<{ openapi: string; info: { version: string }; paths: Record<string, unknown> }>(
      await api('/api/openapi.json'),
    );
    expect(doc.openapi).toBe('3.1.0');
    expect(doc.info.version).toBe(version);
    expect(Object.keys(doc.paths)).toEqual(
      expect.arrayContaining([
        '/api/admin/inventory/items',
        '/api/admin/inventory/items/{id}',
        '/api/admin/inventory/items/{id}/adjust',
        '/api/admin/inventory/items/{id}/weigh',
        '/api/admin/inventory/items/{id}/spool-fields',
        '/api/admin/inventory/items/{id}/image',
        '/api/admin/inventory/images/{key}',
        '/api/admin/inventory/locations',
        '/api/admin/inventory/locations/{id}',
        '/api/admin/inventory/categories',
        '/api/admin/inventory/categories/{id}',
        '/api/admin/inventory/import',
        '/api/admin/inventory/status',
      ]),
    );
  });

  it('the paths of the former inventory app no longer exist', async () => {
    for (const path of [
      '/api/items',
      '/api/items/1',
      '/api/locations',
      '/api/categories',
      '/api/images/items/1/00000000-0000-0000-0000-000000000000.webp',
      '/api/export',
      '/api/backups',
    ]) {
      const res = await api(path);
      expect(res.status, path).toBe(404);
      expect((await json<ErrorResponse>(res)).error.code).toBe('not_found');
    }
  });
});

describe('error format', () => {
  it('unknown path in the inventory → 404 JSON', async () => {
    const res = await api('/api/admin/inventory/gibt-es-nicht');
    expect(res.status).toBe(404);
    expect((await json<ErrorResponse>(res)).error.code).toBe('not_found');
  });

  it('broken JSON → 400 validation_error', async () => {
    const res = await api('/api/admin/inventory/items', {
      method: 'POST',
      raw: { data: text('{"name":'), type: 'application/json' },
    });
    expect(res.status).toBe(400);
    expect((await json<ErrorResponse>(res)).error.code).toBe('validation_error');
  });

  it('wrong Content-Type → 415', async () => {
    const res = await api('/api/admin/inventory/items/1/adjust', {
      method: 'POST',
      raw: { data: text('{"delta":1}'), type: 'text/plain' },
    });
    expect(res.status).toBe(415);
    expect((await json<ErrorResponse>(res)).error.message).toContain('application/json');
  });

  it('invalid ID → 400', async () => {
    expect((await api('/api/admin/inventory/items/abc')).status).toBe(400);
  });
});
