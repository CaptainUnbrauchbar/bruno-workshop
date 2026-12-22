// The triangles of one plate of a project, ready for the stage (components/slicing/SlicingStage.tsx), DOM-free. The
// parts that are printed are one list, sorted by colour, so that "lay on face" counts its triangles as for an STL;
// what is cut out and the regions of a modifier are drawn see-through beside them.

import { combine } from './read';
import type { Matrix, Project, ProjectMesh, ProjectPlate } from './types';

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

/** Writes the triangles of a mesh in their place; only those that `takes` (by their colour). */
function write(piece: Piece, into: Float32Array, from: number, takes: (colour: number) => boolean): number {
  const { mesh, matrix: m, colour } = piece;
  const { vertices, triangles, paint } = mesh;
  // A mirrored part turns its triangles inside out: their corners go the other way round.
  const mirrored =
    m[0]! * (m[4]! * m[8]! - m[5]! * m[7]!) -
      m[1]! * (m[3]! * m[8]! - m[5]! * m[6]!) +
      m[2]! * (m[3]! * m[7]! - m[4]! * m[6]!) <
    0;
  const order = mirrored ? [0, 2, 1] : [0, 1, 2];
  let at = from;
  for (let t = 0; t < triangles.length / 3; t += 1) {
    if (!takes((paint && paint[t]) || colour)) continue;
    for (const corner of order) {
      const v = triangles[t * 3 + corner]! * 3;
      const [x, y, z] = [vertices[v]!, vertices[v + 1]!, vertices[v + 2]!];
      into[at] = x * m[0]! + y * m[3]! + z * m[6]! + m[9]!;
      into[at + 1] = x * m[1]! + y * m[4]! + z * m[7]! + m[10]!;
      into[at + 2] = x * m[2]! + y * m[5]! + z * m[8]! + m[11]!;
      at += 3;
    }
  }
  return at;
}

/** `null`: nothing to draw, or more than `maxTriangles` with every copy of an object counted. */
export function plateModel(project: Project, plate: ProjectPlate, maxTriangles: number): StageModel | null {
  if (!project.drawable) return null;
  const printed: Piece[] = [];
  const beside: (Piece & { cutOut: boolean })[] = [];
  let total = 0;
  for (const { object, matrix } of plate.placed) {
    for (const part of project.objects[object]!.parts) {
      const mesh = project.meshes[part.mesh]!;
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
  let at = 0;
  for (const colour of [...counts.keys()].sort((a, b) => a - b)) {
    const start = at / 9;
    for (const piece of printed) at = write(piece, positions, at, (own) => own === colour);
    colours.push({ colour, start, count: at / 9 - start });
  }

  // A modifier shows where it changes the colour; one that only had other settings has nothing to show.
  const base = colours.length === 1 ? colours[0]!.colour : null;
  const groups = new Map<number | null, Piece[]>();
  for (const { cutOut, ...piece } of beside) {
    if (!cutOut && piece.colour === base) continue;
    const key = cutOut ? null : piece.colour;
    groups.set(key, [...(groups.get(key) ?? []), piece]);
  }
  const seeThrough = [...groups].map(([colour, pieces]) => {
    const size = pieces.reduce((sum, { mesh }) => sum + mesh.triangles.length / 3, 0);
    const own = new Float32Array(size * 9);
    let end = 0;
    for (const piece of pieces) end = write(piece, own, end, () => true);
    return { colour, positions: own };
  });
  return { positions, colours, seeThrough };
}

/** An object seen from above: its box on the bed, in mm. */
export interface Footprint {
  x: number;
  y: number;
  width: number;
  depth: number;
  colour: number;
}

/** The objects of a plate from above, for a plate without a picture; empty when the project is not drawn. */
export function platePlan(project: Project, plate: ProjectPlate): Footprint[] {
  if (!project.drawable) return [];
  return plate.placed.flatMap(({ object, matrix }) => {
    let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
    let colour = 1;
    for (const part of project.objects[object]!.parts) {
      if (part.kind !== 'normal_part') continue;
      colour = part.colour;
      const m = combine(part.matrix, matrix);
      const { vertices } = project.meshes[part.mesh]!;
      for (let v = 0; v < vertices.length; v += 3) {
        const [x, y, z] = [vertices[v]!, vertices[v + 1]!, vertices[v + 2]!];
        const px = x * m[0]! + y * m[3]! + z * m[6]! + m[9]!;
        const py = x * m[1]! + y * m[4]! + z * m[7]! + m[10]!;
        minX = Math.min(minX, px);
        maxX = Math.max(maxX, px);
        minY = Math.min(minY, py);
        maxY = Math.max(maxY, py);
      }
    }
    return Number.isFinite(minX)
      ? [{ x: minX, y: minY, width: maxX - minX, depth: maxY - minY, colour }]
      : [];
  });
}
