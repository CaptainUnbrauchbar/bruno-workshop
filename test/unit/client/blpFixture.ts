// A small writer of BLP v1 files for the tests of the app's reader (src/client/lib/blp.ts), written from the format's
// description (src/shared/slicing.ts), not from the bridge's code: one more check that the two agree.

import { BLP_FORMAT, BLP_KIND_FILAMENT } from '../../../src/shared/slicing';

export interface FixturePath {
  feature: number;
  filament?: number;
  /** Line width in 0.01 mm. */
  width: number;
  /** Absolute points in xy steps: x0, y0, x1, y1, … */
  points: number[];
}

export interface FixtureLayer {
  /** Top of the layer in z steps. */
  z: number;
  h: number;
  paths: FixturePath[];
}

function uvarint(value: number, out: number[]): void {
  let rest = value;
  while (rest >= 0x80) {
    out.push((rest % 0x80) | 0x80);
    rest = Math.floor(rest / 0x80);
  }
  out.push(rest);
}

function svarint(value: number, out: number[]): void {
  uvarint(value < 0 ? -value * 2 - 1 : value * 2, out);
}

export function encodeLayer(layer: FixtureLayer): number[] {
  const out: number[] = [];
  let x = 0;
  let y = 0;
  for (const path of layer.paths) {
    uvarint(path.feature + BLP_KIND_FILAMENT * (path.filament ?? 0), out);
    uvarint(path.width, out);
    uvarint(path.points.length / 2, out);
    for (let i = 0; i < path.points.length; i += 2) {
      svarint(path.points[i]! - x, out);
      svarint(path.points[i + 1]! - y, out);
      x = path.points[i]!;
      y = path.points[i + 1]!;
    }
  }
  return out;
}

export interface FixtureOptions {
  major?: number;
  /** Changes the header before it is written. */
  header?: (header: Record<string, unknown>) => Record<string, unknown>;
  /** Bytes cut off the end. */
  cut?: number;
}

export function encodeBlp(layers: FixtureLayer[], options: FixtureOptions = {}): Uint8Array {
  const blocks = layers.map(encodeLayer);
  const all = layers.flatMap((l) => l.paths.flatMap((p) => p.points));
  const xs = all.filter((_, i) => i % 2 === 0).map((v) => v * 0.02);
  const ys = all.filter((_, i) => i % 2 === 1).map((v) => v * 0.02);
  const zs = layers.map((l) => l.z * 0.01);
  let header: Record<string, unknown> = {
    format: BLP_FORMAT,
    version: 1,
    source: 'test writer',
    filaments: ['#F2754E'],
    xy_quantum_mm: 0.02,
    z_quantum_mm: 0.01,
    features: [],
    bbox_mm: all.length
      ? [Math.min(...xs), Math.min(...ys), 0, Math.max(...xs), Math.max(...ys), Math.max(...zs)]
      : [0, 0, 0, 0, 0, 0],
    layer_count: layers.length,
    path_count: layers.reduce((n, l) => n + l.paths.length, 0),
    point_count: layers.reduce((n, l) => n + l.paths.reduce((m, p) => m + p.points.length / 2, 0), 0),
    layers: {
      z: layers.map((l) => l.z),
      h: layers.map((l) => l.h),
      bytes: blocks.map((b) => b.length),
      paths: layers.map((l) => l.paths.length),
      points: layers.map((l) => l.paths.reduce((m, p) => m + p.points.length / 2, 0)),
    },
  };
  if (options.header) header = options.header(header);
  const json = new TextEncoder().encode(JSON.stringify(header));
  const body = blocks.flat();
  const bytes = new Uint8Array(12 + json.length + body.length);
  bytes.set([0x42, 0x4c, 0x50, 0x56, options.major ?? 1, 0, 0, 0]);
  new DataView(bytes.buffer).setUint32(8, json.length, true);
  bytes.set(json, 12);
  bytes.set(body, 12 + json.length);
  return options.cut ? bytes.slice(0, bytes.length - options.cut) : bytes;
}

/** Two layers: walls and infill, then a wall, a support and a feature id from a newer bridge. */
export const TWO_LAYERS: FixtureLayer[] = [
  {
    z: 20,
    h: 20,
    paths: [
      { feature: 1, width: 42, points: [100, 100, 200, 100, 200, 200, 100, 200, 100, 100] },
      { feature: 4, width: 45, points: [110, 110, 190, 190] },
    ],
  },
  {
    z: 40,
    h: 20,
    paths: [
      { feature: 2, width: 45, points: [100, 100, 200, 100] },
      { feature: 12, filament: 1, width: 40, points: [300, 300, 290, 280, 280, 300] },
      { feature: 20, width: 40, points: [0, 0, 1, 1] },
    ],
  },
];
