import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import type { Item } from '../../../src/shared/inventory/schemas';
import type { ErrorResponse } from '../../../src/shared/schemas';
import { api, json } from './helpers';

// Smallest valid headers; the worker only checks type, size and the first bytes.
function webp(size = 64): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set(
    [...'RIFF'].map((c) => c.charCodeAt(0)),
    0,
  );
  bytes.set(
    [...'WEBP'].map((c) => c.charCodeAt(0)),
    8,
  );
  return bytes;
}
function jpeg(size = 64): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes.set([0xff, 0xd8, 0xff, 0xe0], 0);
  return bytes;
}

function upload(id: number, body: Uint8Array, type = 'image/webp'): Promise<Response> {
  return api(`/api/admin/inventory/items/${id}/image`, { method: 'PUT', raw: { data: body, type } });
}

describe('PUT /api/admin/inventory/items/:id/image', () => {
  it('stores the image in R2 and sets image_key', async () => {
    const res = await upload(1, webp());
    expect(res.status).toBe(200);
    const item = await json<Item>(res);
    expect(item.image_key).toMatch(/^items\/1\/[0-9a-f-]{36}\.webp$/);
    const object = await env.IMAGES.get(item.image_key ?? '');
    expect(object?.httpMetadata?.contentType).toBe('image/webp');
    expect(object?.size).toBe(64);
  });

  it('JPEG is stored with the extension .jpg', async () => {
    const item = await json<Item>(await upload(2, jpeg(), 'image/jpeg'));
    expect(item.image_key).toMatch(/\.jpg$/);
  });

  it('replaces an existing image and deletes the old one', async () => {
    const first = await json<Item>(await upload(1, webp()));
    const second = await json<Item>(await upload(1, webp(80)));
    expect(second.image_key).not.toBe(first.image_key);
    expect(await env.IMAGES.head(first.image_key ?? '')).toBeNull();
    expect(await env.IMAGES.head(second.image_key ?? '')).not.toBeNull();
  });

  it('rejects wrong type, wrong content, oversize and empty bodies', async () => {
    const png = await upload(1, webp(), 'image/png');
    expect(png.status).toBe(415);
    const fake = await upload(1, jpeg(), 'image/webp');
    expect(fake.status).toBe(400);
    expect((await json<ErrorResponse>(fake)).error.message).toContain('WEBP');
    const big = await upload(1, webp(300 * 1024 + 1));
    expect(big.status).toBe(413);
    const empty = await upload(1, new Uint8Array(0));
    expect(empty.status).toBe(400);
    expect((await json<Item>(await api('/api/admin/inventory/items/1'))).image_key).toBeNull();
  });

  it('404 for an unknown item, without creating an object in R2', async () => {
    const res = await upload(999, webp());
    expect(res.status).toBe(404);
    const listed = await env.IMAGES.list({ prefix: 'items/999/' });
    expect(listed.objects).toHaveLength(0);
  });
});

describe('GET /api/admin/inventory/images/:key', () => {
  it('serves the image with a long, private cache', async () => {
    const item = await json<Item>(await upload(3, webp(70)));
    const res = await api(`/api/admin/inventory/images/${item.image_key}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(res.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect((await res.arrayBuffer()).byteLength).toBe(70);
  });

  it('404 for unknown or invalid keys', async () => {
    expect(
      (await api('/api/admin/inventory/images/items/3/00000000-0000-0000-0000-000000000000.webp')).status,
    ).toBe(404);
    expect((await api('/api/admin/inventory/images/../secret')).status).toBe(404);
    expect((await api('/api/admin/inventory/images/andere/datei.txt')).status).toBe(404);
  });
});

describe('removing the image', () => {
  it('DELETE /api/admin/inventory/items/:id/image resets image_key and deletes the object', async () => {
    const { image_key } = await json<Item>(await upload(4, webp()));
    const res = await api('/api/admin/inventory/items/4/image', { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect((await json<Item>(res)).image_key).toBeNull();
    expect(await env.IMAGES.head(image_key ?? '')).toBeNull();
  });

  it('deleting an item also deletes its image', async () => {
    const { image_key } = await json<Item>(await upload(5, webp()));
    expect((await api('/api/admin/inventory/items/5', { method: 'DELETE' })).status).toBe(204);
    expect(await env.IMAGES.head(image_key ?? '')).toBeNull();
  });
});
