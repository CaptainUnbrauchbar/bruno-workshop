// Photos of items: at most 800 px wide and about 100 KB, WebP with JPEG as a fallback (limits shared with the
// worker in src/shared/inventory/images.ts). Uses the app's one image compression.

import { IMAGE_MAX_BYTES, IMAGE_MAX_WIDTH, IMAGE_TARGET_BYTES } from '../../../shared/inventory/images';
import { compressImage, type ImageLimits } from '../image';

const ITEM_PHOTO: ImageLimits = {
  maxWidth: IMAGE_MAX_WIDTH,
  targetBytes: IMAGE_TARGET_BYTES,
  maxBytes: IMAGE_MAX_BYTES,
};

export async function compressItemPhoto(file: Blob): Promise<Blob> {
  return (await compressImage(file, ITEM_PHOTO)).blob;
}
