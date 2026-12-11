// Fotos im Browser verkleinern: max. 800 px breit, WebP (Fallback JPEG), Qualität absteigend bis < 100 KB.

import { IMAGE_MAX_BYTES, IMAGE_MAX_WIDTH, IMAGE_TARGET_BYTES } from '../../shared/images';

const QUALITIES = [0.8, 0.7, 0.6, 0.5, 0.4];

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Das Foto konnte nicht umgewandelt werden.'))),
      type,
      quality,
    );
  });
}

export async function compressImage(file: Blob): Promise<Blob> {
  let bitmap: ImageBitmap;
  try {
    // Dreht Handyfotos anhand der EXIF-Ausrichtung richtig herum.
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error('Dieses Bildformat kann der Browser nicht lesen.');
  }
  const scale = Math.min(1, IMAGE_MAX_WIDTH / bitmap.width);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Das Foto konnte nicht verarbeitet werden.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();

  // Ohne WebP-Unterstützung liefert toBlob PNG: dann JPEG nehmen.
  const probe = await toBlob(canvas, 'image/webp', QUALITIES[0] ?? 0.8);
  const type = probe.type === 'image/webp' ? 'image/webp' : 'image/jpeg';

  let blob = type === 'image/webp' ? probe : await toBlob(canvas, type, QUALITIES[0] ?? 0.8);
  for (const quality of QUALITIES.slice(1)) {
    if (blob.size <= IMAGE_TARGET_BYTES) break;
    blob = await toBlob(canvas, type, quality);
  }
  if (blob.size > IMAGE_MAX_BYTES) throw new Error('Das Foto ist auch stark komprimiert noch zu groß.');
  return blob;
}

export function formatKb(bytes: number): string {
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
