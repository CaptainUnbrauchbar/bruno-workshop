import { describe, expect, it } from 'vitest';
import { SlicingPreviewHeaderSchema } from '../../../src/shared/bridgeSlicing';
import {
  BLP_MAX_FILAMENTS,
  BlpError,
  clampLayer,
  featureMask,
  featureOf,
  filamentColors,
  forEachPath,
  groupOf,
  gunzipIfNeeded,
  readCapped,
  isSlicingPreviewHeader,
  layerTopMm,
  packLines,
  packRibbons,
  readBlp,
  showsAllLayers,
  type BlpGroup,
} from '../../../src/client/lib/blp';
import { encodeBlp, TWO_LAYERS } from './blpFixture';

type Walked = { feature: number; filament: number; width: number; points: number[] };

function walk(bytes: Uint8Array, layer: number): Walked[] {
  const file = readBlp(bytes);
  const out: Walked[] = [];
  forEachPath(file, layer, (feature, filament, width, xs, ys, count) => {
    const points: number[] = [];
    for (let i = 0; i < count; i++) points.push(xs[i]!, ys[i]!);
    out.push({ feature, filament, width, points });
  });
  return out;
}

function reason(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof BlpError ? error.reason : 'other';
  }
  return 'none';
}

describe('readBlp', () => {
  it('reads the header and finds every layer', () => {
    const file = readBlp(encodeBlp(TWO_LAYERS));
    expect(file.header.layer_count).toBe(2);
    expect(file.starts).toHaveLength(3);
    expect(file.starts[2]).toBe(file.bytes.length);
    expect(layerTopMm(file.header, 1)).toBeCloseTo(0.4);
  });

  it('takes an ArrayBuffer as well', () => {
    const bytes = encodeBlp(TWO_LAYERS);
    expect(readBlp(bytes.buffer as ArrayBuffer).header.path_count).toBe(5);
  });

  it('refuses what is no BLP v1 file', () => {
    expect(reason(() => readBlp(new Uint8Array([1, 2, 3])))).toBe('magic');
    expect(reason(() => readBlp(new TextEncoder().encode('PK\u0003\u0004 not a preview')))).toBe('magic');
    expect(reason(() => readBlp(encodeBlp(TWO_LAYERS, { major: 2 })))).toBe('version');
  });

  it('refuses a header that does not fit', () => {
    const without = encodeBlp(TWO_LAYERS, {
      header: (h) => ({ ...h, layers: { ...(h.layers as object), z: [20] } }),
    });
    expect(reason(() => readBlp(without))).toBe('header');
    const other = encodeBlp(TWO_LAYERS, { header: (h) => ({ ...h, format: 'something-else' }) });
    expect(reason(() => readBlp(other))).toBe('header');
    const broken = encodeBlp(TWO_LAYERS);
    broken[12] = 0x7b + 1; // the JSON no longer starts with "{"
    expect(reason(() => readBlp(broken))).toBe('header');
  });

  it('refuses a file whose layers are cut off', () => {
    expect(reason(() => readBlp(encodeBlp(TWO_LAYERS, { cut: 3 })))).toBe('truncated');
  });

  it('refuses counts that do not fit the block they describe (they size the buffers)', () => {
    const counts = (change: (layers: { bytes: number[]; paths: number[]; points: number[] }) => object) =>
      encodeBlp(TWO_LAYERS, {
        header: (h) => ({ ...h, layers: { ...(h.layers as object), ...change(h.layers as never) } }),
      });
    // More points than half the block's bytes: a header asking for a huge buffer.
    expect(reason(() => readBlp(counts((l) => ({ points: [l.bytes[0]! + 1, l.points[1]!] }))))).toBe(
      'header',
    );
    expect(reason(() => readBlp(counts(() => ({ points: [2 ** 40, 1] }))))).toBe('header');
    // More paths than seven bytes each would fit.
    expect(reason(() => readBlp(counts((l) => ({ paths: [l.bytes[0]!, l.paths[1]!] }))))).toBe('header');
    // Fewer than two points per path.
    expect(reason(() => readBlp(counts((l) => ({ points: [2 * l.paths[0]! - 1, l.points[1]!] }))))).toBe(
      'header',
    );
  });

  it('passes the keys a newer minor version adds', () => {
    const newer = encodeBlp(TWO_LAYERS, { header: (h) => ({ ...h, extra: { a: 1 } }) });
    expect(readBlp(newer).header.layer_count).toBe(2);
  });
});

describe('forEachPath', () => {
  it('walks the paths with absolute points, each path relative to the one before it', () => {
    const bytes = encodeBlp(TWO_LAYERS);
    expect(walk(bytes, 0)).toEqual([
      { feature: 1, filament: 0, width: 0.42, points: [100, 100, 200, 100, 200, 200, 100, 200, 100, 100] },
      { feature: 4, filament: 0, width: 0.45, points: [110, 110, 190, 190] },
    ]);
    const second = walk(bytes, 1);
    // The first path of a layer starts from (0, 0) again; negative steps; the filament index of the kind.
    expect(second[0]!.points).toEqual([100, 100, 200, 100]);
    expect(second[1]).toEqual({
      feature: 12,
      filament: 1,
      width: 0.4,
      points: [300, 300, 290, 280, 280, 300],
    });
  });

  it('draws a feature id it does not know as other', () => {
    expect(walk(encodeBlp(TWO_LAYERS), 1)[2]!.feature).toBe(0);
    expect(featureOf(20)).toBe(0);
    expect(featureOf(12 + 32 * 3)).toBe(12);
  });

  it('reads numbers of several bytes', () => {
    const far = [{ z: 1, h: 1, paths: [{ feature: 1, width: 300, points: [12_800, 12_800, -400, 0] }] }];
    expect(walk(encodeBlp(far), 0)[0]).toEqual({
      feature: 1,
      filament: 0,
      width: 3,
      points: [12_800, 12_800, -400, 0],
    });
  });

  it('refuses a path whose point count does not fit the rest of its block', () => {
    // One path of two points at 0,0: kind, width, count, then four one-byte numbers – the count is byte 3 of 7.
    const one = [{ z: 1, h: 1, paths: [{ feature: 1, width: 42, points: [0, 0, 0, 0] }] }];
    const withCount = (count: number) => {
      const bytes = encodeBlp(one);
      bytes[bytes.length - 5] = count;
      return readBlp(bytes);
    };
    expect(walk(encodeBlp(one), 0)).toHaveLength(1);
    expect(reason(() => forEachPath(withCount(1), 0, () => undefined))).toBe('truncated');
    expect(reason(() => forEachPath(withCount(0), 0, () => undefined))).toBe('truncated');
    expect(reason(() => forEachPath(withCount(3), 0, () => undefined))).toBe('truncated');
    expect(reason(() => forEachPath(withCount(127), 0, () => undefined))).toBe('truncated');
  });

  it('stops at a block that ends inside a path', () => {
    const bytes = encodeBlp(TWO_LAYERS, {
      header: (h) => {
        const layers = h.layers as { bytes: number[] };
        return { ...h, layers: { ...layers, bytes: [layers.bytes[0]! - 2, layers.bytes[1]! + 2] } };
      },
    });
    const file = readBlp(bytes);
    expect(reason(() => forEachPath(file, 0, () => undefined))).toBe('truncated');
  });
});

describe('the guard of the header', () => {
  it('agrees with the schema', () => {
    const file = readBlp(encodeBlp(TWO_LAYERS));
    expect(SlicingPreviewHeaderSchema.safeParse(file.header).success).toBe(true);
    expect(isSlicingPreviewHeader(file.header)).toBe(true);
    const bad = [
      { ...file.header, version: 2 },
      { ...file.header, xy_quantum_mm: 0 },
      { ...file.header, bbox_mm: [0, 0, 0] },
      { ...file.header, reduced: false },
      { ...file.header, layer_count: 1.5 },
    ];
    for (const header of bad) {
      expect(isSlicingPreviewHeader(header)).toBe(false);
      expect(SlicingPreviewHeaderSchema.safeParse(header).success).toBe(false);
    }
  });
});

describe('packing for the scene', () => {
  it('packs two vertices per segment and the draw range per layer', () => {
    const packed = packLines(readBlp(encodeBlp(TWO_LAYERS)));
    // Layer 1: 4 + 1 segments; layer 2: 1 + 2 + 1.
    expect(packed.vertices.length).toBe(9 * 8);
    expect([...packed.layerEnd]).toEqual([10, 18]);
    expect(packed.segmentsByGroup).toEqual({ walls: 6, infill: 1, supports: 2 });
    // x, y, z (the layer's top) and the feature in the low five bits of the fourth value.
    expect([...packed.vertices.slice(0, 3)]).toEqual([100, 100, 20]);
    expect(packed.vertices[3]! % 32).toBe(1);
    expect(packed.vertices[10 * 4 + 2]).toBe(40);
  });

  it('builds ribbons of the shown groups only, at the line width', () => {
    const file = readBlp(encodeBlp(TWO_LAYERS));
    const all = packRibbons(file, 1, featureMask(new Set<BlpGroup>(['walls', 'infill', 'supports'])));
    expect(all.features.length).toBe(4 * 6);
    const supports = packRibbons(file, 1, featureMask(new Set<BlpGroup>(['supports'])));
    expect(new Set(supports.features)).toEqual(new Set([12]));
    expect(supports.features.length).toBe(2 * 6);
    // The first wall of layer 2 runs along x at y = 2 mm, 0.45 mm wide: its corners lie 0.225 mm to each side
    // (scene z = −y), a hair above the layer's top (0.4 mm).
    const walls = packRibbons(file, 1, featureMask(new Set<BlpGroup>(['walls'])));
    expect(walls.positions[1]).toBeCloseTo(0.405);
    expect(Math.abs(walls.positions[2]! + 2)).toBeCloseTo(0.225);
  });
});

describe('several filaments', () => {
  const file = readBlp(
    encodeBlp(
      [
        {
          z: 20,
          h: 20,
          paths: [
            { feature: 1, filament: 0, width: 45, points: [0, 0, 100, 0] },
            { feature: 1, filament: 3, width: 45, points: [0, 50, 100, 50] },
            { feature: 15, filament: 40, width: 45, points: [0, 90, 100, 90] },
          ],
        },
      ],
      { header: (h) => ({ ...h, filaments: ['#FFFFFF', '#0A0A0A', '#C1121F', '#0000FF'] }) },
    ),
  );

  it('keeps the filament of every line and ribbon beside its feature and shade', () => {
    const { vertices, filamentsUsed } = packLines(file);
    expect(filamentsUsed).toBe(3);
    const kinds = [3, 8 + 3, 16 + 3].map((at) => vertices[at]!);
    expect(kinds.map((w) => w % 32)).toEqual([1, 1, 15]);
    expect(kinds.map((w) => Math.floor(w / 32) % BLP_MAX_FILAMENTS)).toEqual([0, 3, BLP_MAX_FILAMENTS - 1]);
    expect(kinds.every((w) => w >= 0 && w <= 0x7fff)).toBe(true);
    const ribbons = packRibbons(file, 0, featureMask(new Set<BlpGroup>(['walls', 'infill', 'supports'])));
    expect(new Set(ribbons.filaments)).toEqual(new Set([0, 3, BLP_MAX_FILAMENTS - 1]));
    expect(ribbons.filaments.length).toBe(ribbons.features.length);
  });

  it('counts one for a print in one filament', () => {
    const one = TWO_LAYERS.map((layer) => ({
      ...layer,
      paths: layer.paths.map((path) => ({ ...path, filament: 2 })),
    }));
    expect(packLines(readBlp(encodeBlp(one))).filamentsUsed).toBe(1);
  });

  it('draws black and white so that they are seen on either ground', () => {
    const colors = filamentColors(file.header);
    expect(colors).toHaveLength(BLP_MAX_FILAMENTS);
    expect(colors.every((color) => /^#[0-9a-f]{6}$/.test(color))).toBe(true);
    expect(colors[0]).toBe('#eeeeee');
    expect(colors[1]).toBe('#484848');
    expect(colors[2]).toBe('#c1121f');
    // No colour in the header for it.
    expect(colors[9]).toBe('#9a9aa0');
  });
});

describe('groups and slider', () => {
  it('sorts the features into the chips', () => {
    expect(groupOf(1)).toBe('walls');
    expect(groupOf(11)).toBe('walls');
    expect(groupOf(6)).toBe('infill');
    expect(groupOf(16)).toBe('infill');
    expect(groupOf(13)).toBe('supports');
    expect(groupOf(31)).toBe('walls');
    const mask = featureMask(new Set<BlpGroup>(['supports']));
    expect(mask).toHaveLength(32);
    expect(mask[12]).toBe(1);
    expect(mask[1]).toBe(0);
  });

  it('keeps the slider within the layers and knows the top', () => {
    const { header } = readBlp(encodeBlp(TWO_LAYERS));
    expect(clampLayer(header, 0)).toBe(1);
    expect(clampLayer(header, 9)).toBe(2);
    expect(showsAllLayers(header, 2)).toBe(true);
    expect(showsAllLayers(header, 1)).toBe(false);
    const empty = readBlp(encodeBlp([])).header;
    expect(clampLayer(empty, 5)).toBe(1);
  });
});

describe('gunzipIfNeeded', () => {
  it('unpacks a gzipped file and leaves a plain one as it is', async () => {
    const bytes = encodeBlp(TWO_LAYERS);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const gz = new Uint8Array(
      await new Response(
        new Blob([copy.buffer]).stream().pipeThrough(new CompressionStream('gzip')),
      ).arrayBuffer(),
    );
    expect(gz[0]).toBe(0x1f);
    expect([...(await gunzipIfNeeded(gz))]).toEqual([...bytes]);
    expect(await gunzipIfNeeded(bytes)).toBe(bytes);
  });

  it('stops unpacking above the cap (a gzip bomb)', async () => {
    const zeros = new Uint8Array(1024 * 1024);
    const gz = new Uint8Array(
      await new Response(new Blob([zeros]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
    );
    expect(gz.length).toBeLessThan(10_000);
    await expect(gunzipIfNeeded(gz, 64 * 1024)).rejects.toMatchObject({ reason: 'too_large' });
    expect((await gunzipIfNeeded(gz, 2 * 1024 * 1024)).length).toBe(zeros.length);
  });
});

describe('readCapped', () => {
  const streamOf = (chunks: number[], onCancel?: () => void) =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const size of chunks) controller.enqueue(new Uint8Array(size).fill(7));
        controller.close();
      },
      cancel: onCancel,
    });

  it('joins the chunks up to the cap', async () => {
    const bytes = await readCapped(streamOf([3, 4, 5]), 12);
    expect(bytes.length).toBe(12);
    expect(bytes.every((b) => b === 7)).toBe(true);
    expect((await readCapped(streamOf([]), 12)).length).toBe(0);
  });

  it('cancels the stream and refuses above the cap', async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(1000));
      },
      cancel() {
        cancelled = true;
      },
    });
    await expect(readCapped(stream, 10_000)).rejects.toMatchObject({ reason: 'too_large' });
    expect(cancelled).toBe(true);
    await expect(readCapped(streamOf([6, 7]), 12)).rejects.toBeInstanceOf(BlpError);
  });
});
