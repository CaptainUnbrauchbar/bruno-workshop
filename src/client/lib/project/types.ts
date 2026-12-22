// What the app knows of an unsliced 3MF project: `Project` is what the worker hands over to the page, `ProjectShapes`
// what it keeps.

export const PART_KINDS = [
  'normal_part',
  'negative_part',
  'modifier_part',
  'support_blocker',
  'support_enforcer',
] as const;
export type PartKind = (typeof PART_KINDS)[number];

/** Twelve numbers, a point as a row before the matrix (3MF core specification, 3.3); the shift in mm. */
export type Matrix = readonly number[];

export interface Box {
  min: [number, number, number];
  max: [number, number, number];
}

export interface ProjectMesh {
  /** x, y, z in mm; empty when the project is too large to be drawn. */
  vertices: Float32Array;
  /** Three vertices per triangle. */
  triangles: Uint32Array;
  /** The painted colour of each triangle, 0 for the part's own; `null` when nothing is painted. */
  paint: Uint8Array | null;
  box: Box;
}

export interface ProjectPart {
  mesh: ProjectMesh;
  kind: PartKind;
  /** The project's filament number. */
  colour: number;
  matrix: Matrix;
}

export interface ProjectObject {
  parts: ProjectPart[];
}

/** An object where it lies on a plate, in the coordinates of the whole project. */
export interface Placed {
  object: ProjectObject;
  matrix: Matrix;
  /** Around what is printed of it, there; infinite for an object that prints nothing (a lone cut-out). */
  box: Box;
}

/** What is drawn of a project. It stays in the worker, which makes the triangles of a plate when it is chosen. */
export interface ProjectShapes {
  /** The objects of each plate, by its number. */
  plates: ReadonlyMap<number, readonly Placed[]>;
  /** The meshes are there: `false` for a project of too many triangles, which is sliced but not drawn. */
  drawable: boolean;
}

/** An object seen from above: its box on the bed, in mm. */
export interface Footprint {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export interface ProjectPlate {
  number: number;
  /** As its author called it. */
  name: string | null;
  /** How many objects lie on it; a single one can be turned. */
  objects: number;
  /** Those that print something, from above: for a plate without a picture. */
  plan: Footprint[];
  /** The project's filament numbers it uses, ascending: each needs a filament. */
  colours: number[];
  /** Its painting cannot be read: it can be printed in one filament only. */
  paintUnreadable: boolean;
  /** Settings of single objects, parts or heights, which are not taken. */
  partSettings: boolean;
  /** A colour change or a pause at a layer, which is not taken. */
  layerChanges: boolean;
  /** The picture in the file (PNG), checked; `null` without one. */
  picture: Uint8Array<ArrayBuffer> | null;
}

/** A filament as the author had it: for the look only. */
export interface ProjectFilament {
  /** #RRGGBB */
  color: string | null;
  material: string | null;
}

/** The author's settings, for a hint; `null`: the file does not say, or not in a way the app understands. */
export interface AuthorSettings {
  layerHeightMm: number | null;
  walls: number | null;
  infillPercent: number | null;
  supports: boolean | null;
  brim: boolean | null;
  /** The printer's name. */
  printer: string | null;
}

/** What the page knows of a project: nothing in it grows with the triangles. */
export interface Project {
  plates: ProjectPlate[];
  /** Colour 1 first. */
  filaments: ProjectFilament[];
  settings: AuthorSettings;
  /** It has colours in the general form of 3MF (colour groups, base materials), which are not taken. */
  generalColours: boolean;
}
