// Scale photos down in the browser: longest side max. 1600 px, WebP (fallback JPEG), quality decreasing until
// about 300 KB. If that is not enough, scale down further. Upper limit in the worker: 1 MB.
// These are the limits for photos of print requests; other photos pass their own (the inventory: 800 px wide,
// 100 KB, see lib/inventory/photo.ts).

import { FILE_RULES } from '../../shared/jobs';
import { getT } from '../i18n';

export interface ImageLimits {
  /** Longest side after scaling, in px. */
  maxSide?: number;
  /** Width after scaling, in px (the height follows). */
  maxWidth?: number;
  /** The quality goes down until the photo is at most this large. */
  targetBytes: number;
  /** Upper limit of the worker: above it the photo is scaled down further and in the end refused. */
  maxBytes: number;
}

const JOB_PHOTO: ImageLimits = {
  maxSide: 1600,
  targetBytes: 300 * 1024,
  maxBytes: FILE_RULES.image.maxBytes,
};
const QUALITIES = [0.82, 0.72, 0.62, 0.5];
const SCALES = [1, 0.75, 0.5];

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error(getT().files.photoConvertFailed))),
      type,
      quality,
    );
  });
}

export interface CompressedImage {
  blob: Blob;
  /** Extension matching the format: `webp` or `jpg`. */
  ext: 'webp' | 'jpg';
}

export async function compressImage(file: Blob, limits: ImageLimits = JOB_PHOTO): Promise<CompressedImage> {
  let bitmap: ImageBitmap;
  try {
    // Rotates phone photos the right way up using the EXIF orientation.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(getT().files.photoFormatUnsupported);
  }
  try {
    const base = Math.min(
      1,
      limits.maxSide !== undefined ? limits.maxSide / Math.max(bitmap.width, bitmap.height) : 1,
      limits.maxWidth !== undefined ? limits.maxWidth / bitmap.width : 1,
    );
    let type: 'image/webp' | 'image/jpeg' | null = null;
    let best: Blob | null = null;
    for (const scale of SCALES) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * base * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * base * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error(getT().files.photoProcessFailed);
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      if (!type) {
        // Without WebP support toBlob delivers PNG: then take JPEG.
        const probe = await toBlob(canvas, 'image/webp', QUALITIES[0] ?? 0.8);
        type = probe.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
      }
      for (const quality of QUALITIES) {
        best = await toBlob(canvas, type, quality);
        if (best.size <= limits.targetBytes) break;
      }
      if (best && best.size <= limits.maxBytes) break;
    }
    if (!best || !type || best.size > limits.maxBytes) {
      throw new Error(getT().files.photoTooLarge);
    }
    return { blob: best, ext: type === 'image/webp' ? 'webp' : 'jpg' };
  } finally {
    bitmap.close();
  }
}
