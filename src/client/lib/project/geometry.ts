// The triangles of one plate of a project, ready for the stage (components/slicing/SlicingStage.tsx), DOM-free; made in
// the project's worker, so that no file holds up the page: every triangle is touched twice, whatever its colours. The
// parts that are printed are one list, sorted by colour, so that "lay on face" counts its triangles as for an STL;
// what is cut out and the regions of a modifier are drawn see-through beside them.

import { statsFromTriangles, type MeshStats } from '../model';
import { combine } from './matrix';
import type { Matrix, ProjectMesh, ProjectShapes } from './types';

export interface StageModel {
  /** What is printed: 9 numbers per triangle in mm, Z up. */
  positions: Float32Array;
  /** Its colours, as ranges of triangles. */
  colours: { colour: number; start: number; count: number }[];
  /** Cut-outs (`colour` null) and the regions that print in another colour. */
  seeThrough: { colour: number | null; positions: Float32Array }[];
}

/** An STL: one colour, nothing cut out. */
export function plainModel(positions: Float32Array): StageModel {
  return {
    positions,
    colours: [{ colour: 1, start: 0, count: positions.length / 9 }],
    seeThrough: [],
  };
}

interface Piece {
  mesh: ProjectMesh;
  matrix: Matrix;
  colour: number;
}

/** Writes the triangles of a mesh in their place, each where `next` says for its colour. */
function write(
  { mesh, matrix: m, colour }: Piece,
  into: Float32Array,
  next: (colour: number) => number,
): void {
  const { vertices, triangles, paint } = mesh;
  // A mirrored part turns its triangles inside out: their corners go the other way round.
  const mirrored =
    m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) -
      m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) +
      m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!) <
    0;
  const order = mirrored ? [0, 2, 1] : [0, 1, 2];
  for (let t = 0; t < triangles.length / 3; t += 1) {
    let at = next((paint && paint[t]) || colour) * 9;
    for (const corner of order) {
      const v = triangles[t * 3 + corner]! * 3;
      const [x, y, z] = [vertices[v]!, vertices[v + 1]!, vertices[v + 2]!];
      into[at] = x * m[0]! + y * m[3]! + z * m[6]! + m[9]!;
      into[at + 1] = x * m[1]! + y * m[4]! + z * m[7]! + m[10]!;
      into[at + 2] = x * m[2]! + y * m[5]! + z * m[8]! + m[11]!;
      at += 3;
    }
  }
}

/**
 * The triangles of a plate, or with `null` of all of them, beside each other as the project has them. `null`: nothing to
 * draw, or more than `maxTriangles` with every copy of an object counted.
 */
export function plateModel(
  shapes: ProjectShapes,
  plate: number | null,
  maxTriangles: number,
): StageModel | null {
  if (!shapes.drawable) return null;
  const printed: Piece[] = [];
  const beside: (Piece & { cutOut: boolean })[] = [];
  let total = 0;
  for (const { object, matrix } of plate === null
    ? [...shapes.plates.values()].flat()
    : (shapes.plates.get(plate) ?? [])) {
    for (const part of object.parts) {
      const { mesh } = part;
      const cutOut = part.kind === 'negative_part';
      if (part.kind !== 'normal_part' && part.kind !== 'modifier_part' && !cutOut) continue;
      total += mesh.triangles.length / 3;
      if (total > maxTriangles) return null;
      const piece: Piece = { mesh, matrix: combine(part.matrix, matrix), colour: part.colour };
      if (part.kind === 'normal_part') printed.push(piece);
      else beside.push({ ...piece, cutOut });
    }
  }
  /** Triangles of each colour. */
  const counts = new Map<number, number>();
  for (const { mesh, colour } of printed) {
    if (!mesh.paint) counts.set(colour, (counts.get(colour) ?? 0) + mesh.triangles.length / 3);
    else for (const own of mesh.paint) counts.set(own || colour, (counts.get(own || colour) ?? 0) + 1);
  }
  const triangles = [...counts.values()].reduce((sum, count) => sum + count, 0);
  if (triangles === 0) return null;
  const positions = new Float32Array(triangles * 9);
  const colours: StageModel['colours'] = [];
  /** Where the next triangle of each colour goes. */
  const free: number[] = [];
  let start = 0;
  for (const [colour, count] of [...counts].sort(([a], [b]) => a - b)) {
    colours.push({ colour, start, count });
    free[colour] = start;
    start += count;
  }
  for (const piece of printed) write(piece, positions, (colour) => free[colour]!++);

  // A modifier shows where it changes the colour; one that only had other settings has nothing to show.
  const base = colours.length === 1 ? colours[0]!.colour : null;
  const groups = new Map<number | null, Piece[]>();
  for (const { cutOut, ...piece } of beside) {
    if (!cutOut && piece.colour === base) continue;
    const key = cutOut ? null : piece.colour;
    const group = groups.get(key);
    if (group) group.push(piece);
    else groups.set(key, [piece]);
  }
  const seeThrough = [...groups].map(([colour, pieces]) => {
    const size = pieces.reduce((sum, { mesh }) => sum + mesh.triangles.length / 3, 0);
    const own = new Float32Array(size * 9);
    let end = 0;
    for (const piece of pieces) write(piece, own, () => end++);
    return { colour, positions: own };
  });
  return { positions, colours, seeThrough };
}

/**
 * Volume and size of what a plate prints, or with `null` of all of them. A cut-out is no material and is not counted;
 * what it takes away is not known without the slicer, so with one the volume is at most this.
 */
export function measureProject(
  shapes: ProjectShapes,
  plate: number | null,
  maxTriangles: number,
): MeshStats | null {
  const model = plateModel(shapes, plate, maxTriangles);
  return model && statsFromTriangles(model.positions);
}
