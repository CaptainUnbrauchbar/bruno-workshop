// Dateien in R2: speichern (mit Prüfung des Inhalts), löschen. Kein Hono-Import.

import { FILE_RULES, type FileKind } from '../../shared/jobs';
import { formatBytes } from '../../shared/format';
import { payloadTooLarge, validationError } from '../lib/errors';

/** Prüft die ersten Bytes: JPEG beginnt mit FF D8 FF, WebP mit „RIFF….WEBP“, PDF mit „%PDF-“. */
export function matchesMagic(bytes: Uint8Array, ext: string): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  switch (ext) {
    case 'jpg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'webp':
      return bytes.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    case 'pdf':
      // Laut Spezifikation darf vor dem Kopf etwas stehen; in den ersten 1024 Bytes muss er sein.
      return ascii(0, Math.min(bytes.length, 1024)).includes('%PDF-');
    default:
      return true;
  }
}

export interface UploadInput {
  kind: FileKind;
  ext: string;
  contentType: string;
  /** Roher Request-Body (Content-Length hat der Aufrufer bereits gegen das Limit geprüft). */
  body: ReadableStream | null;
  /** Für kleine Dateien: kompletter Inhalt (wird vor dem Speichern geprüft). */
  bytes?: () => Promise<ArrayBuffer>;
}

/**
 * Speichert eine Datei unter `key`. Fotos und PDFs werden gelesen und am Dateikopf geprüft; 3D-Modelle (bis 50 MB)
 * werden direkt nach R2 gestreamt, weil STL keinen verlässlichen Dateikopf hat.
 */
export async function storeUpload(bucket: R2Bucket, key: string, input: UploadInput): Promise<R2Object> {
  const rule = FILE_RULES[input.kind];
  const httpMetadata = { contentType: input.contentType };

  if (input.kind === 'model') {
    if (!input.body) throw validationError('Der Body ist leer – erwartet wird die Datei.');
    const object = await bucket.put(key, input.body, { httpMetadata });
    if (object.size > rule.maxBytes) {
      await bucket.delete(key);
      throw payloadTooLarge(`Die Datei ist größer als ${formatBytes(rule.maxBytes)}.`);
    }
    return object;
  }

  if (!input.bytes) throw new Error('storeUpload: bytes fehlt');
  const bytes = new Uint8Array(await input.bytes());
  if (bytes.byteLength === 0) throw validationError('Die Datei ist leer.');
  if (bytes.byteLength > rule.maxBytes) {
    throw payloadTooLarge(`Die Datei ist größer als ${formatBytes(rule.maxBytes)}.`);
  }
  if (!matchesMagic(bytes, input.ext)) {
    throw validationError(`Die Datei ist kein gültiges ${input.ext.toUpperCase()}.`);
  }
  return bucket.put(key, bytes, { httpMetadata });
}

/** Löscht R2-Objekte; Fehler werden nur geloggt (die DB-Zeilen sind schon weg, verwaiste Objekte sind harmlos). */
export async function deleteObjects(bucket: R2Bucket, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  try {
    // R2 löscht bis zu 1000 Keys je Aufruf.
    for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
  } catch (err) {
    console.error('Dateien konnten nicht gelöscht werden', keys, err);
  }
}

/** Content-Disposition mit ASCII-Ersatz und UTF-8-Namen (RFC 6266/5987). */
export function contentDisposition(type: 'inline' | 'attachment', filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
