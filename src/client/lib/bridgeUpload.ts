// Pure helpers for uploading a sliced file into the bridge's machine queue (`POST /api/jobs`, to-do
// `app-upload-to-bridge`), DOM-free: the checks before sending (name, size), the plates of a `.gcode.3mf` read from
// its ZIP directory, and the progress texts. The upload itself is `bridgeApi.uploadJob` (client/api/bridge.ts).
//
// Which plates a file holds: the bridge takes the plate as the form field `plate` and refuses a file with several
// sliced plates without one (`validation_error`, naming the plates). So the app reads the plates before the upload,
// the way the bridge does (`bruno-bridge`, `src/services/threemf/parser.ts`): a plate is sliced when the archive
// holds a non-empty `Metadata/plate_N.gcode`. Only the ZIP's central directory is read – the end of the file, a few
// kilobytes, through `Blob.slice` – never the file itself, so it is quick on a phone with a large file too.

import { formatBytes } from '../../shared/format';
import type { Language } from '../../shared/i18n/core';
import { BRIDGE_UPLOAD_MAX_BYTES } from '../../shared/printer';
import type { UploadProgress } from '../api/bridge';

/** The file names the bridge takes: a sliced project as OrcaSlicer exports it. */
const SLICED_FILE = /\.gcode\.3mf$/i;

/** What the file picker offers; the name check above decides (a project `.3mf` is not sliced). */
export const SLICED_FILE_ACCEPT = '.3mf';

/** The name ends in `.gcode.3mf` (any case): the only kind of file the bridge queues. */
export function isSlicedFileName(name: string): boolean {
  return SLICED_FILE.test(name.trim());
}

/** Why the picked file is not sent at all; `null` when it may go to the bridge, which has the last word. */
export type UploadFileProblem = 'not_sliced' | 'too_large' | null;

export function uploadFileProblem(file: { name: string; size: number }): UploadFileProblem {
  if (!isSlicedFileName(file.name)) return 'not_sliced';
  if (file.size > BRIDGE_UPLOAD_MAX_BYTES) return 'too_large';
  return null;
}

// --- The plates of a .gcode.3mf -------------------------------------------------------------------------------

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
/** The end-of-central-directory record without its comment. */
const EOCD_SIZE = 22;
const MAX_COMMENT = 0xffff;
const CENTRAL_HEADER_SIZE = 46;
/** The bridge refuses more entries (`MAX_ARCHIVE_ENTRIES`); a directory larger than this is not a sliced project. */
const MAX_ENTRIES = 2_000;
const MAX_DIRECTORY_BYTES = 4 * 1024 * 1024;
const PLATE_GCODE = /^Metadata\/plate_(\d+)\.gcode$/;

/** A path inside the archive as the bridge reads it (`normalizeZipPath`): forward slashes, no leading `./` or `/`. */
function zipPath(raw: string): string | null {
  if (raw.includes('\0')) return null;
  const path = raw
    .replace(/\\/g, '/')
    .replace(/^(\.\/)+/, '')
    .replace(/^\/+/, '');
  if (path === '' || path.endsWith('/')) return null;
  return path.split('/').some((part) => part === '' || part === '.' || part === '..') ? null : path;
}

/**
 * The sliced plates of a `.gcode.3mf`, counted from 1 and sorted, read from the ZIP's central directory. `null` when
 * the file cannot be read that way (not a ZIP, ZIP64, damaged): the bridge then decides, and says why it refuses.
 */
export async function readSlicedPlates(file: Blob): Promise<number[] | null> {
  try {
    if (file.size < EOCD_SIZE) return null;
    const tailStart = Math.max(0, file.size - (EOCD_SIZE + MAX_COMMENT));
    const tail = new DataView(await file.slice(tailStart).arrayBuffer());
    let end = -1;
    for (let at = tail.byteLength - EOCD_SIZE; at >= 0; at -= 1) {
      if (tail.getUint32(at, true) === EOCD_SIGNATURE) {
        end = at;
        break;
      }
    }
    if (end < 0) return null;
    const entries = tail.getUint16(end + 10, true);
    const size = tail.getUint32(end + 12, true);
    const offset = tail.getUint32(end + 16, true);
    // ZIP64 keeps the real values elsewhere; a sliced plate never needs it.
    if (entries === 0xffff || size === 0xffffffff || offset === 0xffffffff) return null;
    if (entries > MAX_ENTRIES || size > MAX_DIRECTORY_BYTES || offset + size > file.size) return null;

    const directory = new DataView(await file.slice(offset, offset + size).arrayBuffer());
    const decoder = new TextDecoder();
    const plates = new Set<number>();
    let at = 0;
    for (let n = 0; n < entries; n += 1) {
      if (at + CENTRAL_HEADER_SIZE > directory.byteLength) return null;
      if (directory.getUint32(at, true) !== CENTRAL_SIGNATURE) return null;
      const uncompressed = directory.getUint32(at + 24, true);
      const nameLength = directory.getUint16(at + 28, true);
      const extraLength = directory.getUint16(at + 30, true);
      const commentLength = directory.getUint16(at + 32, true);
      const nameStart = at + CENTRAL_HEADER_SIZE;
      if (nameStart + nameLength > directory.byteLength) return null;
      const name = zipPath(
        decoder.decode(new Uint8Array(directory.buffer, directory.byteOffset + nameStart, nameLength)),
      );
      const match = name === null ? null : PLATE_GCODE.exec(name);
      if (match?.[1] && uncompressed > 0) {
        const plate = Number(match[1]);
        if (Number.isSafeInteger(plate) && plate >= 1) plates.add(plate);
      }
      at = nameStart + nameLength + extraLength + commentLength;
    }
    return [...plates].sort((a, b) => a - b);
  } catch {
    return null;
  }
}

/**
 * What the upload asks of the admin about the plate: nothing (one plate, or the plates are not known – the bridge
 * then takes the only one or says which it needs), or a choice among several.
 */
export type PlateChoice =
  { kind: 'unknown' } | { kind: 'single'; plate: number } | { kind: 'choose'; plates: number[] };

export function plateChoice(plates: readonly number[] | null): PlateChoice {
  if (plates === null || plates.length === 0) return { kind: 'unknown' };
  if (plates.length === 1) return { kind: 'single', plate: plates[0]! };
  return { kind: 'choose', plates: [...plates] };
}

/**
 * The `plate` form field to send: the chosen plate when the file holds several (`undefined` until one is chosen,
 * and the upload waits for it), else none – the bridge takes the only plate itself.
 */
export function plateToSend(choice: PlateChoice, chosen: number | null): number | undefined {
  if (choice.kind !== 'choose') return undefined;
  return chosen !== null && choice.plates.includes(chosen) ? chosen : undefined;
}

// --- Progress -------------------------------------------------------------------------------------------------

/** Whole percent of the request sent, 0–100; `null` while the total is unknown. */
export function uploadPercent(progress: UploadProgress): number | null {
  if (progress.total <= 0) return null;
  return Math.min(100, Math.max(0, Math.floor((progress.loaded / progress.total) * 100)));
}

/** "12.3 MB" and "29.1 MB" (sent, total) in the language; the total is the file's size when the request's is not known. */
export function uploadBytes(
  progress: UploadProgress,
  fileSize: number,
  lang: Language,
): { sent: string; total: string } {
  const total = progress.total > 0 ? progress.total : fileSize;
  return { sent: formatBytes(Math.min(progress.loaded, total), lang), total: formatBytes(total, lang) };
}
