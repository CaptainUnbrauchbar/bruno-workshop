// Regeln für Teile-Fotos, gemeinsam für Client (Komprimierung) und Worker (Prüfung, R2-Keys).

/** Ziel der Komprimierung im Browser. */
export const IMAGE_TARGET_BYTES = 100 * 1024;
/** Obergrenze im Worker (Puffer für den JPEG-Fallback). */
export const IMAGE_MAX_BYTES = 300 * 1024;
/** Maximale Breite nach dem Skalieren. */
export const IMAGE_MAX_WIDTH = 800;

export const IMAGE_TYPES = { 'image/webp': 'webp', 'image/jpeg': 'jpg' } as const;
export type ImageType = keyof typeof IMAGE_TYPES;

export function isImageType(value: string): value is ImageType {
  return Object.hasOwn(IMAGE_TYPES, value);
}

/** R2-Key eines Teile-Fotos: `items/{id}/{uuid}.webp` bzw. `.jpg`. */
export const IMAGE_KEY_PATTERN = /^items\/\d+\/[0-9a-f-]{36}\.(webp|jpg)$/;

/** URL, unter der der Worker das Foto ausliefert. */
export function imageUrl(key: string): string {
  return `/api/admin/inventory/images/${key}`;
}
