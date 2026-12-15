// Rules for item photos, shared by the client (compression) and the Worker (checks, R2 keys).

/** Target of the compression in the browser. */
export const IMAGE_TARGET_BYTES = 100 * 1024;
/** Upper limit in the Worker (headroom for the JPEG fallback). */
export const IMAGE_MAX_BYTES = 300 * 1024;
/** Maximum width after scaling. */
export const IMAGE_MAX_WIDTH = 800;

export const IMAGE_TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg' } as const;
export type ImageType = keyof typeof IMAGE_TYPES;

export function isImageType(value: string): value is ImageType {
  return Object.hasOwn(IMAGE_TYPES, value);
}

/** R2 key of an item photo: `items/{id}/{uuid}.webp` or `.jpg`. */
export const IMAGE_KEY_PATTERN = /^items\/\d+\/[0-9a-f-]{36}\.(webp|jpg)$/;

/** URL under which the Worker serves the photo to everybody who may read the item (admins included). */
export function imageUrl(key: string): string {
  return `/api/inventory/images/${key}`;
}
