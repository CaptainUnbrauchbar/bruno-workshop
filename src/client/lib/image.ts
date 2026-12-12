// Fotos im Browser verkleinern: längste Seite max. 1600 px, WebP (Fallback JPEG), Qualität absteigend bis
// ca. 300 KB. Reicht das nicht, wird weiter verkleinert. Obergrenze im Worker: 1 MB.

import { FILE_RULES } from '../../shared/jobs';

const MAX_SIDE = 1600;
const TARGET_BYTES = 300 * 1024;
const MAX_BYTES = FILE_RULES.image.maxBytes;
const QUALITIES = [0.82, 0.72, 0.62, 0.5];
const SCALES = [1, 0.75, 0.5];

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Das Foto konnte nicht umgewandelt werden.'))),
      type,
      quality,
    );
  });
}

export interface CompressedImage {
  blob: Blob;
  /** Endung passend zum Format: `webp` oder `jpg`. */
  ext: 'webp' | 'jpg';
}

export async function compressImage(file: Blob): Promise<CompressedImage> {
  let bitmap: ImageBitmap;
  try {
    // Dreht Handyfotos anhand der EXIF-Ausrichtung richtig herum.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Dieses Bildformat kann der Browser nicht lesen.');
  }
  try {
    const base = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    let type: 'image/webp' | 'image/jpeg' | null = null;
    let best: Blob | null = null;
    for (const scale of SCALES) {
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * base * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * base * scale));
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Das Foto konnte nicht verarbeitet werden.');
      context.imageSmoothingQuality = 'high';
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);

      if (!type) {
        // Ohne WebP-Unterstützung liefert toBlob PNG: dann JPEG nehmen.
        const probe = await toBlob(canvas, 'image/webp', QUALITIES[0] ?? 0.8);
        type = probe.type === 'image/webp' ? 'image/webp' : 'image/jpeg';
      }
      for (const quality of QUALITIES) {
        best = await toBlob(canvas, type, quality);
        if (best.size <= TARGET_BYTES) break;
      }
      if (best && best.size <= MAX_BYTES) break;
    }
    if (!best || !type || best.size > MAX_BYTES) {
      throw new Error('Das Foto ist auch stark verkleinert noch zu groß.');
    }
    return { blob: best, ext: type === 'image/webp' ? 'webp' : 'jpg' };
  } finally {
    bitmap.close();
  }
}
