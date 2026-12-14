// Teile-Fotos in R2 (Bucket IMAGES): hochladen, entfernen, ausliefern. Nur für Admins (/api/admin/*).

import { createRoute, z } from '@hono/zod-openapi';
import {
  IMAGE_KEY_PATTERN,
  IMAGE_MAX_BYTES,
  IMAGE_TYPES,
  isImageType,
} from '../../../shared/inventory/images';
import { ItemSchema } from '../../../shared/inventory/schemas';
import { ErrorResponseSchema } from '../../../shared/schemas';
import { notFound, payloadTooLarge, unsupportedMediaType, validationError } from '../../lib/errors';
import {
  IdParamSchema,
  createRouter,
  errorResponses,
  forbiddenResponse,
  jsonContent,
} from '../../lib/openapi';
import { getItem, setItemImage } from '../../services/inventory/items';

const tags = ['Inventory: Images'];
const app = createRouter();
const errorContent = { 'application/json': { schema: ErrorResponseSchema } };
const binary = z.string().meta({ format: 'binary' });
const maxKb = Math.round(IMAGE_MAX_BYTES / 1024);

/** Prüft die ersten Bytes: JPEG beginnt mit FF D8 FF, WebP mit „RIFF….WEBP“. */
function matchesType(bytes: Uint8Array, type: keyof typeof IMAGE_TYPES): boolean {
  if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  return bytes.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
}

async function deleteQuietly(bucket: R2Bucket, key: string | null) {
  if (!key) return;
  try {
    await bucket.delete(key);
  } catch (err) {
    // Das Teil ist bereits aktualisiert; ein verwaistes Objekt ist kein Grund für einen Fehler.
    console.error('Altes Bild konnte nicht gelöscht werden', key, err);
  }
}

app.openapi(
  createRoute({
    method: 'put',
    path: '/api/admin/inventory/items/{id}/image',
    tags,
    summary: 'Upload or replace the photo',
    description: `Body: the image itself (\`image/webp\` or \`image/jpeg\`, at most ${maxKb} KB). The app compresses it beforehand to 800 px width and < 100 KB. An existing photo is replaced and deleted.`,
    request: {
      params: IdParamSchema,
      body: {
        required: true,
        content: { 'image/webp': { schema: binary }, 'image/jpeg': { schema: binary } },
      },
    },
    responses: {
      200: jsonContent(ItemSchema, 'The item with its new `image_key`'),
      400: errorResponses[400],
      403: forbiddenResponse,
      404: errorResponses[404],
      413: { description: `Larger than ${maxKb} KB`, content: errorContent },
      415: { description: 'Neither WebP nor JPEG', content: errorContent },
    },
  }),
  async (c) => {
    const { id } = c.req.valid('param');
    const type = (c.req.header('Content-Type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
    if (!isImageType(type)) throw unsupportedMediaType((m) => m.inventory.imageTypeExpected);
    if (Number(c.req.header('Content-Length') ?? 0) > IMAGE_MAX_BYTES) {
      throw payloadTooLarge((m) => m.inventory.imageTooLarge);
    }
    await getItem(c.env.DB, id); // 404, bevor etwas in R2 landet

    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength > IMAGE_MAX_BYTES) throw payloadTooLarge((m) => m.inventory.imageTooLarge);
    if (bytes.byteLength === 0) throw validationError((m) => m.inventory.imageBodyEmpty);
    if (!matchesType(bytes, type))
      throw validationError((m) => m.inventory.imageInvalid(IMAGE_TYPES[type].toUpperCase()));

    const key = `items/${id}/${crypto.randomUUID()}.${IMAGE_TYPES[type]}`;
    await c.env.IMAGES.put(key, bytes, { httpMetadata: { contentType: type } });
    try {
      const { item, previousKey } = await setItemImage(c.env.DB, id, key);
      await deleteQuietly(c.env.IMAGES, previousKey);
      return c.json(item, 200);
    } catch (err) {
      await deleteQuietly(c.env.IMAGES, key);
      throw err;
    }
  },
);

app.openapi(
  createRoute({
    method: 'delete',
    path: '/api/admin/inventory/items/{id}/image',
    tags,
    summary: 'Remove the photo',
    request: { params: IdParamSchema },
    responses: {
      200: jsonContent(ItemSchema, 'The item without a photo'),
      403: forbiddenResponse,
      404: errorResponses[404],
    },
  }),
  async (c) => {
    const { item, previousKey } = await setItemImage(c.env.DB, c.req.valid('param').id, null);
    await deleteQuietly(c.env.IMAGES, previousKey);
    return c.json(item, 200);
  },
);

// Der Key enthält Schrägstriche (items/7/….webp), daher eine Hono-Route mit Regex-Parameter.
app.openAPIRegistry.registerPath({
  method: 'get',
  path: '/api/admin/inventory/images/{key}',
  tags,
  summary: 'Serve a photo',
  description:
    '`key` is the `image_key` of the item, e.g. `items/7/3f2c….webp`. Response with `Cache-Control: private, max-age=31536000, immutable`.',
  request: {
    params: z.object({
      key: z.string().meta({ example: 'items/7/0b8f6c1e-6d1a-4c55-9a7e-2f1d3b4c5a6e.webp' }),
    }),
  },
  responses: {
    200: {
      description: 'The image',
      content: { 'image/webp': { schema: binary }, 'image/jpeg': { schema: binary } },
    },
    403: forbiddenResponse,
    404: errorResponses[404],
  },
});

app.get('/api/admin/inventory/images/:key{.+}', async (c) => {
  const key = c.req.param('key');
  if (!IMAGE_KEY_PATTERN.test(key)) throw notFound((m) => m.inventory.imageNotFound);
  const object = await c.env.IMAGES.get(key);
  if (!object) throw notFound((m) => m.inventory.imageNotFound);
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('ETag', object.httpEtag);
  headers.set('Cache-Control', 'private, max-age=31536000, immutable');
  return new Response(object.body, { headers });
});

export default app;
