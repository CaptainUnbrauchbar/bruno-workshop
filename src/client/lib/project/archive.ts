// The ZIP archive of a 3MF project, read in the browser without a library: the directory is checked against the
// limits of docs/SLICING_3MF.md (umbrella repo, section 4) before anything is unpacked, and an entry is unpacked in
// pieces by the platform's `DecompressionStream`, never to more than its directory says. DOM-free, so that the tests
// run in Node.

import { invalid, tooLarge } from './error';

export interface ProjectLimits {
  entries: number;
  /** Everything in the archive together, unpacked. */
  unpackedBytes: number;
  /** Each of the configs that are read whole. */
  configBytes: number;
}
export const PROJECT_LIMITS: ProjectLimits = {
  entries: 2000,
  unpackedBytes: 400 * 1024 * 1024,
  configBytes: 4 * 1024 * 1024,
};

interface Entry {
  name: string;
  method: number;
  packed: number;
  size: number;
  /** Where its local header begins. */
  at: number;
}

export interface Archive {
  names: string[];
  has(name: string): boolean;
  /** An entry by its name in any case, as the archive writes it; two that differ only in that are refused. */
  find(name: string): string | null;
  /** The name of an entry as the archive holds it, for keeping: the text given may be cut from a large one. */
  own(name: string): string;
  /** The size it unpacks to; 0 for an entry that is not there. */
  size(name: string): number;
  /** The entry in pieces, as they are unpacked. */
  read(name: string): AsyncGenerator<Uint8Array, void, void>;
  /** A small entry whole: refused above `configBytes`. */
  bytes(name: string): Promise<Uint8Array>;
}

const END = 0x06054b50;
const END_64 = 0x06064b50;
const LOCATOR_64 = 0x07064b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const END_BYTES = 22;
const CENTRAL_BYTES = 46;
const LOCAL_BYTES = 30;
const MAX_COMMENT = 0xffff;
const FULL_16 = 0xffff;
const FULL_32 = 0xffffffff;
/** A name, and what else the directory says of an entry (its extra field and its comment): the bridge's limits. */
const MAX_NAME_BYTES = 255;
const MAX_EXTRA_BYTES = 4096;
const STORED = 0;
const DEFLATED = 8;

/** A name as the project writes it, or a refusal for one that leads out of the archive. */
function safeName(raw: string): string {
  const name = raw.replaceAll('\\', '/');
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').includes('..'))
    throw invalid('a path leads out of the archive');
  return name;
}

export function openArchive(bytes: Uint8Array, limits: ProjectLimits = PROJECT_LIMITS): Archive {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const u64 = (at: number) => u32(at) + u32(at + 4) * 2 ** 32;
  const inside = (at: number, length: number) => at >= 0 && length >= 0 && at + length <= bytes.length;

  let end = bytes.length - END_BYTES;
  const first = Math.max(0, end - MAX_COMMENT);
  while (end >= first && u32(end) !== END) end -= 1;
  if (end < first || end < 0) throw invalid('the file is no archive');
  let count = u16(end + 10);
  let at = u32(end + 16);
  if (count === FULL_16 || at === FULL_32 || u32(end + 12) === FULL_32) {
    const locator = end - 20;
    if (!inside(locator, 20) || u32(locator) !== LOCATOR_64) throw invalid('the archive has no directory');
    const end64 = u64(locator + 8);
    if (!inside(end64, 56) || u32(end64) !== END_64) throw invalid('the archive has no directory');
    count = u64(end64 + 32);
    at = u64(end64 + 48);
  }
  if (count > limits.entries) throw tooLarge('too many files in the archive');

  const entries = new Map<string, Entry>();
  const text = new TextDecoder('utf-8');
  let unpacked = 0;
  for (let index = 0; index < count; index += 1) {
    if (!inside(at, CENTRAL_BYTES) || u32(at) !== CENTRAL) throw invalid('the directory is cut off');
    const nameLength = u16(at + 28);
    const extraLength = u16(at + 30);
    const commentLength = u16(at + 32);
    const next = at + CENTRAL_BYTES + nameLength + extraLength + commentLength;
    if (!inside(at, next - at)) throw invalid('the directory is cut off');
    if (u16(at + 8) & 1) throw invalid('the archive is encrypted');
    if (nameLength > MAX_NAME_BYTES) throw invalid('a name in the archive is too long');
    if (extraLength + commentLength > MAX_EXTRA_BYTES)
      throw invalid('the directory of the archive says too much');
    const name = safeName(text.decode(bytes.subarray(at + CENTRAL_BYTES, at + CENTRAL_BYTES + nameLength)));
    const entry: Entry = {
      name,
      method: u16(at + 10),
      packed: u32(at + 20),
      size: u32(at + 24),
      at: u32(at + 42),
    };
    // ZIP64: the fields that are full stand in the extra field, in this order.
    let extra = at + CENTRAL_BYTES + nameLength;
    const extraEnd = extra + extraLength;
    while (extra + 4 <= extraEnd) {
      const length = u16(extra + 2);
      if (u16(extra) === 1) {
        let field = extra + 4;
        const wide = () => {
          if (field + 8 > Math.min(extra + 4 + length, extraEnd)) throw invalid('a size is missing');
          field += 8;
          return u64(field - 8);
        };
        if (entry.size === FULL_32) entry.size = wide();
        if (entry.packed === FULL_32) entry.packed = wide();
        if (entry.at === FULL_32) entry.at = wide();
        break;
      }
      extra += 4 + length;
    }
    at = next;
    if (name.endsWith('/')) continue;
    if (entries.has(name)) throw invalid('a file stands twice in the archive');
    unpacked += entry.size;
    if (unpacked > limits.unpackedBytes) throw tooLarge('the archive unpacks to too much');
    entries.set(name, entry);
  }

  async function* read(name: string): AsyncGenerator<Uint8Array, void, void> {
    const entry = entries.get(name);
    if (!entry) throw invalid('a file the project names is not in it');
    if (!inside(entry.at, LOCAL_BYTES) || u32(entry.at) !== LOCAL)
      throw invalid('a file is not where it should be');
    const from = entry.at + LOCAL_BYTES + u16(entry.at + 26) + u16(entry.at + 28);
    if (!inside(from, entry.packed)) throw invalid('a file is cut off');
    const packed = bytes.subarray(from, from + entry.packed);
    if (entry.method === STORED) {
      if (entry.packed !== entry.size) throw invalid('a size is wrong');
      yield packed;
      return;
    }
    if (entry.method !== DEFLATED) throw invalid('a file is packed in an unknown way');
    const reader = new Blob([packed as Uint8Array<ArrayBuffer>])
      .stream()
      .pipeThrough(new DecompressionStream('deflate-raw') as ReadableWritablePair<Uint8Array, Uint8Array>)
      .getReader();
    let left = entry.size;
    try {
      for (;;) {
        const { done, value } = await reader.read().catch(() => {
          throw invalid('a file cannot be unpacked');
        });
        if (done) break;
        left -= value.byteLength;
        if (left < 0) throw invalid('a file unpacks to more than the archive says');
        yield value;
      }
      if (left > 0) throw invalid('a file unpacks to less than the archive says');
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  }

  const names = [...entries.keys()];
  return {
    names,
    has: (name) => entries.has(name),
    find(name) {
      const found = names.filter((known) => known.toLowerCase() === name.toLowerCase());
      if (found.length > 1) throw invalid('a file stands twice in the archive');
      return found[0] ?? null;
    },
    own(name) {
      const entry = entries.get(name);
      if (!entry) throw invalid('a file the project names is not in it');
      return entry.name;
    },
    size: (name) => entries.get(name)?.size ?? 0,
    read,
    async bytes(name) {
      const size = entries.get(name)?.size ?? 0;
      if (size > limits.configBytes) throw tooLarge('a settings file of the project is too large');
      const whole = new Uint8Array(size);
      let filled = 0;
      for await (const piece of read(name)) {
        whole.set(piece, filled);
        filled += piece.byteLength;
      }
      return whole;
    },
  };
}
