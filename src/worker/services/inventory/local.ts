// Filament spools from the app's own inventory tables and their photos from the bucket IMAGES. The default source
// (switchover.ts); same behaviour as the HTTP integration in remote.ts, without the network. No Hono import.

import { AppError, notFound, validationError } from '../../lib/errors';
import { adjustQuantity, listItems } from './items';
import {
  SPOOL_IMAGE_TYPES,
  availableSpools,
  imageName,
  type InventorySpool,
  type SpoolSource,
} from './spools';

const TYPE_BY_EXTENSION: Record<string, string> = {
  webp: 'image/webp',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

/** Content type as stored with the object, otherwise from the extension of the key. */
function imageType(object: R2ObjectBody, key: string): string | null {
  const stored = object.httpMetadata?.contentType?.split(';')[0]?.trim().toLowerCase();
  if (stored && SPOOL_IMAGE_TYPES.has(stored)) return stored;
  return TYPE_BY_EXTENSION[key.slice(key.lastIndexOf('.') + 1).toLowerCase()] ?? null;
}

export function localSpoolSource(db: D1Database, images: R2Bucket): SpoolSource {
  const listSpools = async (): Promise<InventorySpool[]> =>
    availableSpools(await listItems(db, { type: 'filament' }));

  return {
    // An instance that keeps no filament in the inventory behaves as one without an inventory did before.
    async inUse() {
      const row = await db
        .prepare("SELECT 1 AS found FROM items WHERE item_type = 'filament' LIMIT 1")
        .first();
      return row !== null;
    },

    listSpools,

    async fetchImage(spoolId, name) {
      const spool = (await listSpools()).find((s) => s.id === spoolId);
      if (!spool?.image_key || imageName(spool.image_key) !== name) {
        throw notFound((m) => m.errors.photoNotFound);
      }
      const object = await images.get(spool.image_key);
      const contentType = object ? imageType(object, spool.image_key) : null;
      if (!object || !contentType) {
        await object?.body.cancel();
        throw notFound((m) => m.errors.photoNotFound);
      }
      return { body: object.body, contentType };
    },

    async deduct(spoolId, grams) {
      try {
        await adjustQuantity(db, spoolId, -Math.round(grams * 10) / 10);
      } catch (err) {
        // The spool was deleted between the check and the deduction.
        if (err instanceof AppError && err.code === 'not_found') {
          throw validationError((m) => `${m.errors.spoolGone} ${m.errors.notDeducted}`);
        }
        throw err;
      }
    },
  };
}
