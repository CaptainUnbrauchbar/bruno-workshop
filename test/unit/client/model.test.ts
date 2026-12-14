import { describe, expect, it } from 'vitest';
import {
  analyzeSimpleModel,
  formatSize,
  formatVolume,
  parseObj,
  parseStl,
  previewExtension,
  statsFromTriangles,
} from '../../../src/client/lib/model';

// Cuboid 10 × 20 × 30 mm from 12 triangles (oriented outwards).
const V = [
  [0, 0, 0],
  [10, 0, 0],
  [10, 20, 0],
  [0, 20, 0],
  [0, 0, 30],
  [10, 0, 30],
  [10, 20, 30],
  [0, 20, 30],
];
const FACES = [
  [0, 2, 1],
  [0, 3, 2],
  [4, 5, 6],
  [4, 6, 7],
  [0, 1, 5],
  [0, 5, 4],
  [1, 2, 6],
  [1, 6, 5],
  [2, 3, 7],
  [2, 7, 6],
  [3, 0, 4],
  [3, 4, 7],
];
const triangles = FACES.flatMap((f) => f.flatMap((i) => V[i] ?? []));

function binaryStl(positions: number[]): ArrayBuffer {
  const count = positions.length / 9;
  const buffer = new ArrayBuffer(84 + count * 50);
  const view = new DataView(buffer);
  view.setUint32(80, count, true);
  for (let t = 0; t < count; t++) {
    for (let i = 0; i < 9; i++) view.setFloat32(84 + t * 50 + 12 + i * 4, positions[t * 9 + i] ?? 0, true);
  }
  return buffer;
}

function asciiStl(positions: number[]): ArrayBuffer {
  let text = 'solid wuerfel\n';
  for (let t = 0; t < positions.length / 9; t++) {
    text += 'facet normal 0 0 0\nouter loop\n';
    for (let v = 0; v < 3; v++) {
      const o = t * 9 + v * 3;
      text += `vertex ${positions[o]} ${positions[o + 1]} ${positions[o + 2]}\n`;
    }
    text += 'endloop\nendfacet\n';
  }
  return new TextEncoder().encode(`${text}endsolid wuerfel\n`).buffer as ArrayBuffer;
}

describe('statsFromTriangles', () => {
  it('volume and dimensions of a cuboid', () => {
    const stats = statsFromTriangles(triangles);
    expect(stats?.volumeCm3).toBeCloseTo(6);
    expect(stats?.sizeMm).toEqual([10, 20, 30]);
    expect(stats?.triangles).toBe(12);
  });

  it('orientation does not matter, empty = null', () => {
    const flipped = FACES.flatMap((f) => [f[0], f[2], f[1]].flatMap((i) => V[i ?? 0] ?? []));
    expect(statsFromTriangles(flipped)?.volumeCm3).toBeCloseTo(6);
    expect(statsFromTriangles([])).toBeNull();
  });
});

describe('STL and OBJ', () => {
  it('binary and ASCII give the same result', () => {
    expect([...parseStl(binaryStl(triangles))]).toEqual(triangles);
    expect([...parseStl(asciiStl(triangles))]).toEqual(triangles);
    expect(analyzeSimpleModel('Teil.STL', binaryStl(triangles))?.volumeCm3).toBeCloseTo(6);
  });

  it('OBJ with quads, texture indices and negative indices', () => {
    const obj = [
      '# Würfel',
      ...V.map(([x, y, z]) => `v ${x} ${y} ${z}`),
      'f 1/1 4/1 3/1 2/1',
      'f 5 6 7 8',
      'f 1 2 6 5',
      'f 2 3 7 6',
      'f 3 4 8 7',
      'f -8 -4 -1 -5',
    ].join('\n');
    expect(parseObj(obj).length).toBe(12 * 9);
    const stats = analyzeSimpleModel('teil.obj', new TextEncoder().encode(obj).buffer as ArrayBuffer);
    expect(stats?.volumeCm3).toBeCloseTo(6);
    expect(stats?.sizeMm).toEqual([10, 20, 30]);
  });

  it('this module does not compute 3MF and STEP', () => {
    expect(analyzeSimpleModel('a.3mf', new ArrayBuffer(10))).toBeNull();
    expect(previewExtension('a.3MF')).toBe('3mf');
    expect(previewExtension('a.step')).toBeNull();
  });
});

describe('formatting', () => {
  it('dimensions and volume in German', () => {
    expect(formatSize([42, 18, 12.54], 'de')).toBe('42 × 18 × 12,5 mm');
    expect(formatSize([42, 18, 12.54], 'en')).toBe('42 × 18 × 12.5 mm');
    expect(formatVolume(6, 'de')).toBe('6 cm³');
    expect(formatVolume(12.34, 'de')).toBe('12,3 cm³');
    expect(formatVolume(0.034, 'de')).toBe('0,03 cm³');
    expect(formatVolume(1234.5, 'en')).toBe('1,234.5 cm³');
  });
});
