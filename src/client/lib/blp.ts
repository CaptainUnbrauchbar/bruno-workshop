// The app's reader of the layer preview (BLP v1, src/shared/slicing.ts) for the check step of the slicing view
// (AP-61): it checks the file, finds the layers' blocks, walks their paths and packs them into the flat arrays the
// three.js scene draws (lib/blpScene.ts). DOM-free and without three.js, so that the tests run in Node.
//
// The bridge's writer is the reference (`bruno-bridge` src/services/slicing/preview.ts); this is the app's own code.

import type { SlicingPreviewHeader } from '../../shared/bridgeSlicing';
import {
  BLP_FEATURES,
  BLP_FORMAT,
  BLP_KIND_FILAMENT,
  BLP_MAGIC,
  BLP_MAJOR,
  BLP_PREAMBLE_BYTES,
} from '../../shared/slicing';

/** Why a file cannot be read: not a BLP file, a major version this app does not read, a header that does not fit,
 * a block that ends in the middle of a path, or more bytes than the app reads (`BLP_MAX_BYTES`). */
export type BlpErrorReason = 'magic' | 'version' | 'header' | 'truncated' | 'too_large';

/**
 * The most bytes the app reads of a preview, unpacked: the bridge's budget of about 2 M segments makes files of a
 * few MiB; far more is no preview but a file that would exhaust the browser's memory (a gzip bomb).
 */
export const BLP_MAX_BYTES = 64 * 1024 * 1024;

/** The smallest path a block holds: kind, width and count, then two points of two one-byte numbers each. */
const MIN_PATH_BYTES = 7;

export class BlpError extends Error {
  readonly reason: BlpErrorReason;
  constructor(reason: BlpErrorReason, message: string) {
    super(message);
    this.name = 'BlpError';
    this.reason = reason;
  }
}

export interface BlpFile {
  header: SlicingPreviewHeader;
  bytes: Uint8Array;
  /** Where each layer's block starts, plus where the last one ends: `layer_count + 1` entries. */
  starts: Float64Array;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0;
const isIntList = (value: unknown, length: number, min = -Infinity): value is number[] =>
  Array.isArray(value) &&
  value.length === length &&
  value.every((v) => Number.isInteger(v) && (v as number) >= min);

/** The header of a preview file as the bridge writes it (`SlicingPreviewHeader`); extra keys of a newer minor pass. */
export function isSlicingPreviewHeader(value: unknown): value is SlicingPreviewHeader {
  if (!isRecord(value)) return false;
  const v = value;
  if (v.format !== BLP_FORMAT || v.version !== BLP_MAJOR || typeof v.source !== 'string') return false;
  if (!Array.isArray(v.filaments) || !v.filaments.every((f) => typeof f === 'string')) return false;
  if (!Array.isArray(v.features) || !v.features.every((f) => typeof f === 'string')) return false;
  if (!isNumber(v.xy_quantum_mm) || v.xy_quantum_mm <= 0) return false;
  if (!isNumber(v.z_quantum_mm) || v.z_quantum_mm <= 0) return false;
  if (!Array.isArray(v.bbox_mm) || v.bbox_mm.length !== 6 || !v.bbox_mm.every(isNumber)) return false;
  if (!isCount(v.layer_count) || !isCount(v.path_count) || !isCount(v.point_count)) return false;
  if (v.reduced !== undefined && v.reduced !== true) return false;
  const layers = v.layers;
  if (!isRecord(layers)) return false;
  const n = v.layer_count;
  return (
    isIntList(layers.z, n) &&
    isIntList(layers.h, n) &&
    isIntList(layers.bytes, n, 0) &&
    isIntList(layers.paths, n, 0) &&
    isIntList(layers.points, n, 0)
  );
}

/** Whether the bytes are gzipped (the magic 1f 8b): a server may hand the stored file over without unpacking it. */
export function isGzip(bytes: Uint8Array): boolean {
  return bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

/**
 * Reads a stream into one array, at most `cap` bytes: above it the stream is cancelled and a `BlpError`
 * (`too_large`) thrown, before the bytes past the cap are held. For a response body (which the browser may have
 * unpacked from `Content-Encoding: gzip` on its own) and for `DecompressionStream`'s output.
 */
export async function readCapped(
  stream: ReadableStream<Uint8Array>,
  cap: number = BLP_MAX_BYTES,
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel().catch(() => undefined);
      throw new BlpError('too_large', `The preview is larger than ${cap} bytes`);
    }
    chunks.push(value);
  }
  if (chunks.length === 1) return chunks[0]!;
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/**
 * Unpacks gzipped bytes with the platform's `DecompressionStream`, at most `cap` bytes of output (`readCapped`);
 * other bytes come back as they are.
 */
export async function gunzipIfNeeded(bytes: Uint8Array, cap: number = BLP_MAX_BYTES): Promise<Uint8Array> {
  if (!isGzip(bytes)) return bytes;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const stream = new Blob([copy.buffer]).stream().pipeThrough(new DecompressionStream('gzip'));
  return readCapped(stream, cap);
}

/** Checks a preview file and finds its layers. Throws a `BlpError`. */
export function readBlp(input: ArrayBuffer | Uint8Array): BlpFile {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < BLP_PREAMBLE_BYTES) throw new BlpError('magic', 'Not a BLP file');
  const magic = String.fromCharCode(bytes[0]!, bytes[1]!, bytes[2]!, bytes[3]!);
  if (magic !== BLP_MAGIC) throw new BlpError('magic', 'Not a BLP file');
  if (bytes[4] !== BLP_MAJOR) throw new BlpError('version', `BLP version ${bytes[4]} is not supported`);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(8, true);
  const body = BLP_PREAMBLE_BYTES + headerLength;
  if (body > bytes.length) throw new BlpError('truncated', 'The header is cut off');
  let header: unknown;
  try {
    header = JSON.parse(
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(
        bytes.subarray(BLP_PREAMBLE_BYTES, body),
      ),
    );
  } catch {
    throw new BlpError('header', 'The header is no JSON');
  }
  if (!isSlicingPreviewHeader(header)) throw new BlpError('header', 'The header does not fit BLP v1');
  const starts = new Float64Array(header.layer_count + 1);
  const { bytes: blockBytes, paths, points } = header.layers;
  let at = body;
  for (let i = 0; i < header.layer_count; i++) {
    // The counts size the buffers (packLines): they must fit the block they describe. Every point takes at least two
    // bytes, every path at least seven, and a path has at least two points.
    const size = blockBytes[i]!;
    if (points[i]! > size / 2 || paths[i]! > size / MIN_PATH_BYTES || points[i]! < 2 * paths[i]!) {
      throw new BlpError('header', `The counts of layer ${i + 1} do not fit its block`);
    }
    starts[i] = at;
    at += size;
  }
  starts[header.layer_count] = at;
  if (at > bytes.length) throw new BlpError('truncated', 'The layers are cut off');
  return { header, bytes, starts };
}

/** The feature id of a path's `kind`: one this app does not know (from a newer bridge) counts as `other`, 0. */
export function featureOf(kind: number): number {
  const feature = kind % BLP_KIND_FILAMENT;
  return feature < BLP_FEATURES.length ? feature : 0;
}

/**
 * Called for every path of a layer: its feature id (`featureOf`), filament index, line width in mm, and its points in
 * steps of `xy_quantum_mm` (absolute, bed coordinates). `xs` and `ys` are reused between calls: read the first
 * `count` entries before returning.
 */
export type BlpPathVisitor = (
  feature: number,
  filament: number,
  widthMm: number,
  xs: Int32Array,
  ys: Int32Array,
  count: number,
) => void;

/** Walks the paths of layer `layer` (from 0). Throws a `BlpError` when its block ends in the middle of a path. */
export function forEachPath(file: BlpFile, layer: number, visit: BlpPathVisitor): void {
  const { bytes, starts } = file;
  let at = starts[layer]!;
  const end = starts[layer + 1]!;
  const unsigned = (): number => {
    let value = 0;
    let scale = 1;
    for (;;) {
      if (at >= end) throw new BlpError('truncated', `Layer ${layer + 1} ends inside a path`);
      const byte = bytes[at]!;
      at += 1;
      value += (byte & 0x7f) * scale;
      if ((byte & 0x80) === 0) return value;
      scale *= 128;
      // More than 7 bytes (49 bits) is no number this format writes.
      if (scale > 2 ** 49) throw new BlpError('truncated', `Layer ${layer + 1} has a broken number`);
    }
  };
  const signed = (): number => {
    const value = unsigned();
    return value % 2 === 1 ? -(value + 1) / 2 : value / 2;
  };
  let xs = new Int32Array(256);
  let ys = new Int32Array(256);
  let x = 0;
  let y = 0;
  while (at < end) {
    const kind = unsigned();
    const widthMm = unsigned() / 100;
    const count = unsigned();
    // A path has at least two points, and each takes at least two bytes of what is left of the block.
    if (count < 2 || count * 2 > end - at) {
      throw new BlpError('truncated', `Layer ${layer + 1} has a path that does not fit its block`);
    }
    if (count > xs.length) {
      xs = new Int32Array(count * 2);
      ys = new Int32Array(count * 2);
    }
    for (let k = 0; k < count; k++) {
      x += signed();
      y += signed();
      xs[k] = x;
      ys[k] = y;
    }
    visit(featureOf(kind), Math.floor(kind / BLP_KIND_FILAMENT), widthMm, xs, ys, count);
  }
}

// --- Feature groups: the chips of the preview ---------------------------------------------------------------------

/** The chips: walls, infill (with the surfaces, bridges, gap fill and ironing), supports, and the rest (skirt, brim,
 * prime tower, `other`), which has no chip and shows with the walls. */
export const BLP_GROUPS = ['walls', 'infill', 'supports'] as const;
export type BlpGroup = (typeof BLP_GROUPS)[number];

const GROUP_OF: Record<(typeof BLP_FEATURES)[number], BlpGroup> = {
  other: 'walls',
  outer_wall: 'walls',
  inner_wall: 'walls',
  overhang_wall: 'walls',
  sparse_infill: 'infill',
  solid_infill: 'infill',
  top_surface: 'infill',
  bottom_surface: 'infill',
  bridge: 'infill',
  gap_fill: 'infill',
  skirt: 'walls',
  brim: 'walls',
  support: 'supports',
  support_interface: 'supports',
  support_transition: 'supports',
  prime_tower: 'walls',
  ironing: 'infill',
};

/** The group of a feature id. */
export function groupOf(feature: number): BlpGroup {
  return GROUP_OF[BLP_FEATURES[feature] ?? 'other'];
}

/** Per feature id (32 entries, the most a `kind` can name): 1 when its group is shown, else 0. */
export function featureMask(shown: ReadonlySet<BlpGroup>): number[] {
  return Array.from({ length: BLP_KIND_FILAMENT }, (_, feature) =>
    shown.has(groupOf(featureOf(feature))) ? 1 : 0,
  );
}

/**
 * The colour of each feature id, as OrcaSlicer's preview legend paints them (values only), with the supports in the
 * app's teal. The chips show the colour of their group's first feature.
 */
export const BLP_FEATURE_COLORS: readonly string[] = [
  '#9A9AA0', // other
  '#FF7D38', // outer wall
  '#FFC66D', // inner wall
  '#5C7CFF', // overhang wall
  '#B8433B', // sparse infill
  '#9654CC', // solid infill
  '#F05A5A', // top surface
  '#6E8BD0', // bottom surface
  '#4D80BA', // bridge
  '#E6E6E6', // gap fill
  '#00876E', // skirt
  '#00876E', // brim
  '#4DB6AC', // support
  '#2E8F86', // support interface
  '#4DB6AC', // support transition
  '#B3E3AB', // prime tower
  '#FF8C69', // ironing
];
export const BLP_GROUP_COLORS: Record<BlpGroup, string> = {
  walls: BLP_FEATURE_COLORS[1]!,
  infill: BLP_FEATURE_COLORS[4]!,
  supports: BLP_FEATURE_COLORS[12]!,
};

/** More filaments than a print can have here; a higher index counts as the last one. */
export const BLP_MAX_FILAMENTS = 16;

/** The colours of the filaments as they are drawn: black and white keep an edge against either background. */
export function filamentColors(header: SlicingPreviewHeader): string[] {
  return Array.from({ length: BLP_MAX_FILAMENTS }, (_, index) => {
    const digits = /^#([0-9A-Fa-f]{6})/.exec(header.filaments[index] ?? '')?.[1] ?? '9A9AA0';
    const channels = [0, 2, 4].map((at) => Number.parseInt(digits.slice(at, at + 2), 16));
    const lift = Math.max(0, 0x48 - Math.max(...channels));
    return `#${channels
      .map((value) =>
        Math.min(0xee, value + lift)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')}`;
  });
}

// --- Packing for the scene ----------------------------------------------------------------------------------------

/** The light the line shading assumes, a direction in the bed's plane (from the front left). */
const LIGHT_X = -0.6;
const LIGHT_Y = -0.8;
const INT16_MAX = 32767;
const clamp16 = (value: number) => Math.max(-INT16_MAX, Math.min(INT16_MAX, value));

export interface PackedLines {
  /**
   * Two vertices per segment, four Int16 per vertex: x and y in xy steps, z in z steps (the layer's top), and the
   * feature id plus 32 × the filament's index plus 512 × a shade from 0 to 63 (how much the segment faces the light).
   */
  vertices: Int16Array;
  /** The vertices up to and including layer i: the draw range for "layers 1 to i + 1". */
  layerEnd: Uint32Array;
  /** Segments per group: a chip shows only for a group that has any. */
  segmentsByGroup: Record<BlpGroup, number>;
  /** How many filaments the print uses: with several, the preview shows their colours instead of the features'. */
  filamentsUsed: number;
}

const filamentIndex = (filament: number) => Math.min(BLP_MAX_FILAMENTS - 1, filament);

/** Every segment of every layer, for one `LineSegments` whose draw range is the layer slider. */
export function packLines(file: BlpFile): PackedLines {
  const { header } = file;
  let total = 0;
  for (let i = 0; i < header.layer_count; i++) {
    total += Math.max(0, header.layers.points[i]! - header.layers.paths[i]!);
  }
  let vertices = new Int16Array(total * 8);
  const layerEnd = new Uint32Array(header.layer_count);
  const segmentsByGroup: Record<BlpGroup, number> = { walls: 0, infill: 0, supports: 0 };
  const used = new Set<number>();
  let v = 0;
  for (let i = 0; i < header.layer_count; i++) {
    const z = clamp16(header.layers.z[i]!);
    forEachPath(file, i, (feature, filament, _width, xs, ys, count) => {
      used.add(filamentIndex(filament));
      if (v + (count - 1) * 8 > vertices.length) {
        // The header's counts were too small: grow rather than drop paths.
        const grown = new Int16Array(Math.max(vertices.length * 2, v + count * 8));
        grown.set(vertices);
        vertices = grown;
      }
      segmentsByGroup[groupOf(feature)] += count - 1;
      for (let k = 1; k < count; k++) {
        const dx = xs[k]! - xs[k - 1]!;
        const dy = ys[k]! - ys[k - 1]!;
        const length = Math.hypot(dx, dy) || 1;
        const lit = Math.abs((-dy * LIGHT_X + dx * LIGHT_Y) / length);
        const w =
          feature + BLP_KIND_FILAMENT * (filamentIndex(filament) + BLP_MAX_FILAMENTS * Math.round(lit * 63));
        vertices[v] = clamp16(xs[k - 1]!);
        vertices[v + 1] = clamp16(ys[k - 1]!);
        vertices[v + 2] = z;
        vertices[v + 3] = w;
        vertices[v + 4] = clamp16(xs[k]!);
        vertices[v + 5] = clamp16(ys[k]!);
        vertices[v + 6] = z;
        vertices[v + 7] = w;
        v += 8;
      }
    });
    layerEnd[i] = v / 4;
  }
  return {
    vertices: v === vertices.length ? vertices : vertices.slice(0, v),
    layerEnd,
    segmentsByGroup,
    filamentsUsed: used.size,
  };
}

/**
 * One layer as flat ribbons at the real line width, for the current layer of the slider: two triangles per segment,
 * positions in mm in the scene's axes (three.js is Y-up: x, z of the layer, −y), and the feature id and the filament's
 * index of each vertex.
 */
export function packRibbons(
  file: BlpFile,
  layer: number,
  mask: readonly number[],
): { positions: Float32Array; features: Uint8Array; filaments: Uint8Array } {
  const { header } = file;
  const q = header.xy_quantum_mm;
  // A hair above the layer's lines, so that the ribbon covers them.
  const top = header.layers.z[layer]! * header.z_quantum_mm + 0.005;
  const positions: number[] = [];
  const features: number[] = [];
  const filaments: number[] = [];
  forEachPath(file, layer, (feature, filament, widthMm, xs, ys, count) => {
    if (!mask[feature]) return;
    const half = Math.max(widthMm, 0.3) / 2;
    for (let k = 1; k < count; k++) {
      const x0 = xs[k - 1]! * q;
      const y0 = ys[k - 1]! * q;
      const x1 = xs[k]! * q;
      const y1 = ys[k]! * q;
      const dx = x1 - x0;
      const dy = y1 - y0;
      const length = Math.hypot(dx, dy) || 1;
      const nx = (-dy / length) * half;
      const ny = (dx / length) * half;
      const a = [x0 + nx, top, -(y0 + ny)];
      const b = [x0 - nx, top, -(y0 - ny)];
      const c = [x1 - nx, top, -(y1 - ny)];
      const d = [x1 + nx, top, -(y1 + ny)];
      positions.push(...a, ...b, ...c, ...a, ...c, ...d);
      for (let t = 0; t < 6; t++) {
        features.push(feature);
        filaments.push(filamentIndex(filament));
      }
    }
  });
  return {
    positions: new Float32Array(positions),
    features: new Uint8Array(features),
    filaments: new Uint8Array(filaments),
  };
}

// --- The slider -----------------------------------------------------------------------------------------------------

/** The height of layer `layer` (from 0) in mm. */
export function layerTopMm(header: SlicingPreviewHeader, layer: number): number {
  return (header.layers.z[layer] ?? 0) * header.z_quantum_mm;
}

/** The slider's value kept within 1 … layer_count (1 for a preview without layers). */
export function clampLayer(header: SlicingPreviewHeader, value: number): number {
  return Math.max(1, Math.min(Math.max(1, header.layer_count), Math.round(value)));
}

/** The slider at the top shows the whole print, undimmed; below it the current layer stands out. */
export function showsAllLayers(header: SlicingPreviewHeader, layer: number): boolean {
  return layer >= header.layer_count;
}
