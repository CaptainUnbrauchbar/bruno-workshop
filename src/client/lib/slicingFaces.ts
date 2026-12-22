// The flat faces of a model, for "lay on face" in the slicing view (AP-61), DOM-free: the triangles grouped by their
// plane (the same normal and the same distance from the origin), each face with its area. A tap on a triangle picks its
// face; the largest faces are offered as candidates. Positions are 9 numbers per triangle in mm (lib/model.ts).

import { layOnFace, rotateVector, type Quat, type Vec3 } from './slicing';

export interface FlatFace {
  /** The face's outward normal in the model's own frame (from the winding of its triangles). */
  normal: Vec3;
  /** mm². */
  area: number;
  /** The triangles of the face (indices into the positions / 9). */
  triangles: Uint32Array;
}

/** Every face by its number, in the order of the triangles. */
export interface FaceIndex {
  count: number;
  /** The numbers of the largest ones, largest first. */
  largest: readonly number[];
  /** For every triangle the number of its face; -1 for a degenerate one. */
  faceOfTriangle: Int32Array;
  /** Made when it is asked for: a rough model has as many faces as triangles. */
  face: (index: number) => FlatFace | undefined;
}

/** Normals that differ by less than about half a degree, and planes less than 0.05 mm apart, are one face. */
const NORMAL_STEP = 0.01;
const PLANE_STEP_MM = 0.05;
/** So many of the largest faces are kept in order; a few are offered, without those that lie down already. */
const LARGEST = 64;
const MAX_PLANE = 2 ** 30;

/** Found in one pass with typed arrays: millions of triangles take a moment, not seconds of the page. */
export function flatFaces(positions: ArrayLike<number>): FaceIndex {
  const triangles = Math.floor(positions.length / 9);
  const faceOfTriangle = new Int32Array(triangles).fill(-1);
  // A hash table of the planes: the rounded normal and distance, and the face there (0: free).
  const bits = Math.max(4, Math.ceil(Math.log2(triangles * 2 + 1)));
  const normals = new Int32Array(2 ** bits);
  const planes = new Int32Array(2 ** bits);
  const taken = new Int32Array(2 ** bits);
  const faceAt = (normal: number, plane: number, next: number): number => {
    let at = Math.imul(normal ^ Math.imul(plane, 0x9e3779b1), 0x85ebca6b) >>> (32 - bits);
    for (;;) {
      if (taken[at] === 0) {
        normals[at] = normal;
        planes[at] = plane;
        taken[at] = next + 1;
        return next;
      }
      if (normals[at] === normal && planes[at] === plane) return taken[at]! - 1;
      at = (at + 1) & (2 ** bits - 1);
    }
  };
  /** Of every face: its area, its normal weighted by it (three numbers), and how many triangles it has. */
  const areas: number[] = [];
  const sums: number[] = [];
  const sizes: number[] = [];
  for (let t = 0; t < triangles; t++) {
    const o = t * 9;
    const ax = positions[o]!;
    const ay = positions[o + 1]!;
    const az = positions[o + 2]!;
    const ux = positions[o + 3]! - ax;
    const uy = positions[o + 4]! - ay;
    const uz = positions[o + 5]! - az;
    const vx = positions[o + 6]! - ax;
    const vy = positions[o + 7]! - ay;
    const vz = positions[o + 8]! - az;
    // Its length is twice the area.
    const cx = uy * vz - uz * vy;
    const cy = uz * vx - ux * vz;
    const cz = ux * vy - uy * vx;
    const length = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (!(length > 1e-9 && length < Infinity)) continue;
    const [nx, ny, nz] = [cx / length, cy / length, cz / length];
    const step = (value: number) => Math.round(value / NORMAL_STEP) + 128;
    const distance = Math.round((nx * ax + ny * ay + nz * az) / PLANE_STEP_MM);
    const face = faceAt(
      (step(nx) << 16) | (step(ny) << 8) | step(nz),
      Math.max(-MAX_PLANE, Math.min(MAX_PLANE, distance)),
      areas.length,
    );
    if (face === areas.length) {
      areas.push(0);
      sums.push(0, 0, 0);
      sizes.push(0);
    }
    faceOfTriangle[t] = face;
    areas[face]! += length / 2;
    sums[face * 3]! += cx;
    sums[face * 3 + 1]! += cy;
    sums[face * 3 + 2]! += cz;
    sizes[face]! += 1;
  }

  // The triangles face by face.
  const first = new Uint32Array(areas.length + 1);
  for (let face = 0; face < sizes.length; face++) first[face + 1] = first[face]! + sizes[face]!;
  const free = first.slice();
  const sorted = new Uint32Array(first[areas.length]!);
  for (let t = 0; t < triangles; t++) {
    const face = faceOfTriangle[t]!;
    if (face >= 0) sorted[free[face]!++] = t;
  }

  const largest: number[] = [];
  for (let face = 0; face < areas.length; face++) {
    if (largest.length === LARGEST && areas[face]! <= areas[largest[LARGEST - 1]!]!) continue;
    let at = largest.length;
    while (at > 0 && areas[largest[at - 1]!]! < areas[face]!) at -= 1;
    largest.splice(at, 0, face);
    if (largest.length > LARGEST) largest.pop();
  }

  return {
    count: areas.length,
    largest,
    faceOfTriangle,
    face: (index) => {
      const area = areas[index];
      if (area === undefined) return undefined;
      const [x, y, z] = [sums[index * 3]!, sums[index * 3 + 1]!, sums[index * 3 + 2]!];
      const length = Math.hypot(x, y, z) || 1;
      return {
        normal: [x / length, y / length, z / length],
        area,
        triangles: sorted.subarray(first[index]!, first[index + 1]!),
      };
    },
  };
}

/** Whether the face points straight down already (it is the side the model stands on). */
export function liesDown(face: FlatFace, q: Quat): boolean {
  return rotateVector(q, face.normal)[2] < -0.9995;
}

/**
 * The faces to offer: the largest ones, at most `count`, without the one the model stands on and without faces of
 * less than a twentieth of the largest's area (a curved model has no face worth standing on).
 */
export function faceCandidates(index: FaceIndex, q: Quat, count = 3): number[] {
  const out: number[] = [];
  let least = 0;
  for (const number of index.largest) {
    const face = index.face(number)!;
    least ||= face.area / 20;
    if (out.length === count || face.area < least) break;
    if (!liesDown(face, q)) out.push(number);
  }
  return out;
}

/** The size of a face once the model lies on it: its extent along the bed's X and Y, in mm. */
export function faceExtent(positions: ArrayLike<number>, face: FlatFace, q: Quat): [number, number] {
  const laid = layOnFace(q, face.normal);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const t of face.triangles) {
    for (let corner = 0; corner < 3; corner++) {
      const o = t * 9 + corner * 3;
      const [x, y] = rotateVector(laid, [positions[o]!, positions[o + 1]!, positions[o + 2]!]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minX)) return [0, 0];
  return [maxX - minX, maxY - minY];
}
