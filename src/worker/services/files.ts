// Files in R2: store (with a check of the content), delete. No Hono import.

import { FILE_RULES, type FileKind } from '../../shared/jobs';
import { payloadTooLarge, validationError } from '../lib/errors';

/** Checks the first bytes: JPEG starts with FF D8 FF, WebP with "RIFF….WEBP", PDF with "%PDF-". */
export function matchesMagic(bytes: Uint8Array, ext: string): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.subarray(from, to));
  switch (ext) {
    case 'jpg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'webp':
      return bytes.length > 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP';
    case 'pdf':
      // Per the specification something may precede the header; it must be within the first 1024 bytes.
      return ascii(0, Math.min(bytes.length, 1024)).includes('%PDF-');
    default:
      return true;
  }
}

export interface UploadInput {
  kind: FileKind;
  ext: string;
  contentType: string;
  /** Raw request body (the caller has already checked Content-Length against the limit). */
  body: ReadableStream | null;
  /** For small files: the complete content (checked before storing). */
  bytes?: () => Promise<ArrayBuffer>;
}

/**
 * Stores a file under `key`. Photos and PDFs are read and checked at the file header; 3D models (up to 50 MB)
 * are streamed straight to R2 because STL has no reliable file header.
 */
export async function storeUpload(bucket: R2Bucket, key: string, input: UploadInput): Promise<R2Object> {
  const rule = FILE_RULES[input.kind];
  const httpMetadata = { contentType: input.contentType };

  if (input.kind === 'model') {
    if (!input.body) throw validationError((m) => m.errors.bodyEmpty);
    const object = await bucket.put(key, input.body, { httpMetadata });
    if (object.size > rule.maxBytes) {
      await bucket.delete(key);
      throw payloadTooLarge((m) => m.errors.fileTooLarge(rule.maxBytes));
    }
    return object;
  }

  if (!input.bytes) throw new Error('storeUpload: bytes fehlt');
  const bytes = new Uint8Array(await input.bytes());
  if (bytes.byteLength === 0) throw validationError((m) => m.errors.fileEmpty);
  if (bytes.byteLength > rule.maxBytes) {
    throw payloadTooLarge((m) => m.errors.fileTooLarge(rule.maxBytes));
  }
  if (!matchesMagic(bytes, input.ext)) {
    throw validationError((m) => m.errors.fileInvalid(input.ext.toUpperCase()));
  }
  return bucket.put(key, bytes, { httpMetadata });
}

/** Deletes R2 objects; errors are only logged (the DB rows are already gone, orphaned objects are harmless). */
export async function deleteObjects(bucket: R2Bucket, keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  try {
    // R2 deletes up to 1000 keys per call.
    for (let i = 0; i < keys.length; i += 1000) await bucket.delete(keys.slice(i, i + 1000));
  } catch (err) {
    console.error('Could not delete files', keys, err);
  }
}

/** Content-Disposition with an ASCII fallback and a UTF-8 name (RFC 6266/5987). */
export function contentDisposition(type: 'inline' | 'attachment', filename: string): string {
  const fallback = filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}
