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

export interface FaceIndex {
  /** Largest first. */
  faces: FlatFace[];
  /** For every triangle the index of its face in `faces`; -1 for a degenerate one. */
  faceOfTriangle: Int32Array;
}

/** Normals that differ by less than about half a degree, and planes less than 0.05 mm apart, are one face. */
const NORMAL_STEP = 0.01;
const PLANE_STEP_MM = 0.05;

export function flatFaces(positions: ArrayLike<number>): FaceIndex {
  const count = Math.floor(positions.length / 9);
  const faceOfTriangle = new Int32Array(count).fill(-1);
  const groups = new Map<string, { area: number; nx: number; ny: number; nz: number; tris: number[] }>();
  const keyOfTriangle: (string | null)[] = new Array<string | null>(count).fill(null);
  for (let t = 0; t < count; t++) {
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
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz);
    if (!(length > 1e-9)) continue;
    nx /= length;
    ny /= length;
    nz /= length;
    const d = nx * ax + ny * ay + nz * az;
    const key = [
      Math.round(nx / NORMAL_STEP),
      Math.round(ny / NORMAL_STEP),
      Math.round(nz / NORMAL_STEP),
      Math.round(d / PLANE_STEP_MM),
    ].join(',');
    keyOfTriangle[t] = key;
    const area = length / 2;
    const group = groups.get(key);
    if (group) {
      group.area += area;
      group.nx += nx * area;
      group.ny += ny * area;
      group.nz += nz * area;
      group.tris.push(t);
    } else {
      groups.set(key, { area, nx: nx * area, ny: ny * area, nz: nz * area, tris: [t] });
    }
  }
  const sorted = [...groups.entries()].sort((a, b) => b[1].area - a[1].area);
  const indexOfKey = new Map<string, number>();
  const faces = sorted.map(([key, group], index) => {
    indexOfKey.set(key, index);
    const length = Math.hypot(group.nx, group.ny, group.nz) || 1;
    return {
      normal: [group.nx / length, group.ny / length, group.nz / length] as Vec3,
      area: group.area,
      triangles: Uint32Array.from(group.tris),
    };
  });
  for (let t = 0; t < count; t++) {
    const key = keyOfTriangle[t];
    if (key !== null && key !== undefined) faceOfTriangle[t] = indexOfKey.get(key) ?? -1;
  }
  return { faces, faceOfTriangle };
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
  const largest = index.faces[0]?.area ?? 0;
  const out: number[] = [];
  for (let i = 0; i < index.faces.length && out.length < count; i++) {
    const face = index.faces[i]!;
    if (face.area < largest / 20) break;
    if (!liesDown(face, q)) out.push(i);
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
