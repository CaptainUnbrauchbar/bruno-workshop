// Reads an unsliced 3MF project of Bambu Studio or OrcaSlicer to show it before it is sliced (docs/SLICING_3MF.md in
// the umbrella repo, section 4): its plates with their objects, the parts with their kinds and places, the colours
// each plate uses, and the author's settings for a hint. The bridge reads the same file again by the same rules and
// decides; both are tested against src/shared/example-projects.ts. The file is a stranger's: everything in it is
// checked and bounded. DOM-free; the app runs it in a worker (worker.ts).

import { openArchive, PROJECT_LIMITS, type Archive, type ProjectLimits } from './archive';
import { invalid, ProjectError, prusaSlicer, unsupported } from './error';
import { addBox, addPoint, combine, emptyBox, heightIsExact, IDENTITY } from './matrix';
import { paintingOf } from './paint';
import {
  PART_KINDS,
  type AuthorSettings,
  type Box,
  type Footprint,
  type Matrix,
  type PartKind,
  type Placed,
  type Project,
  type ProjectFilament,
  type ProjectMesh,
  type ProjectObject,
  type ProjectPlate,
  type ProjectShapes,
} from './types';
import { readXml, type Attributes } from './xml';

/** As in the bridge's API: the highest number of a filament and of a plate. */
const MAX_COLOUR = 64;
const MAX_PLATE = 1000;
/** Components of components, and all the parts of a project together. */
const MAX_NESTING = 8;
const MAX_PARTS = 5000;
/** Objects and components in all model files together, used or not. */
const MAX_OBJECTS = 20_000;
const MAX_COMPONENTS = 20_000;
/** The parts of every object on every plate, each as often as it is placed. */
const MAX_PLACED_PARTS = 50_000;
/** A larger file of the project's settings is no hint any more. */
const MAX_HINT_BYTES = 1024 * 1024;
/** mm an object may be higher than another one and still stand beside it. */
const ON_BED_MM = 0.05;
/** Nothing of a model is a kilometre away. */
const MAX_NUMBER = 1_000_000;
/** More triangles than a phone draws: the project is still read, but not shown in 3D. */
export const MAX_DRAWN_TRIANGLES = 2_000_000;
/** As many as triangles that share no corner have. */
const MAX_DRAWN_VERTICES = 3 * MAX_DRAWN_TRIANGLES;
const MAX_PICTURE_BYTES = 2 * 1024 * 1024;
const MAX_PICTURE_SIDE = 2048;
const MAX_NAME = 80;

const UNITS: Record<string, number> = {
  micron: 0.001,
  millimeter: 1,
  centimeter: 10,
  inch: 25.4,
  foot: 304.8,
  meter: 1000,
};
const ROOT_RELATIONSHIPS = '_rels/.rels';
const MODEL_RELATIONSHIP = 'http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel';
const MODEL_SETTINGS = 'Metadata/model_settings.config';
const PROJECT_SETTINGS = 'Metadata/project_settings.config';
const LAYER_CHANGES = 'Metadata/custom_gcode_per_layer.xml';
/** Settings of single height ranges and a variable layer height, by object. */
const HEIGHT_SETTINGS = ['Metadata/layer_config_ranges.xml', 'Metadata/layer_heights_profile.txt'];
const SLICED = /^Metadata\/plate_\d+\.gcode$/i;
/** The settings of the parts as PrusaSlicer and its relatives write them (`Slic3r_PE_model.config`, …). */
const isPrusaSettings = (name: string) => {
  const [folder, file, ...deeper] = name.toLowerCase().split('/');
  return (
    folder === 'metadata' && deeper.length === 0 && !!file?.endsWith('_model.config') && file.includes('slic')
  );
};
const PRUSA_PAINTING = ['mmu_segmentation', 'custom_supports'];
/** What `model_settings.config` notes about an object or a part besides settings. */
const NOTES = /^(name|extruder|matrix|module|source_.+|text_info|thumbnail.*)$/;

/** A whole number, as an id or a colour is one. */
function whole(text: string | undefined, min: number, max = 2 ** 31 - 1): number {
  const value = text !== undefined && /^\s*\d{1,10}\s*$/.test(text) ? Number(text) : Number.NaN;
  if (!(value >= min && value <= max)) throw invalid('an id or a number of the project is none');
  return value;
}

function finite(text: string | undefined): number {
  const value = text === undefined || text.length > 64 || text.trim() === '' ? Number.NaN : Number(text);
  if (!(Math.abs(value) <= MAX_NUMBER)) throw invalid('a number of a model is none');
  return value;
}

function matrixOf(text: string | undefined, unit: number): Matrix {
  if (text === undefined) return IDENTITY;
  if (text.length > 1000) throw invalid('a transform has not twelve numbers');
  const values = text.trim().split(/\s+/);
  if (values.length !== 12) throw invalid('a transform has not twelve numbers');
  return values.map((value, index) => finite(value) * (index >= 9 ? unit : 1));
}

/** The name of an entry as the project writes it, from the root. */
const entryName = (target: string) => target.replaceAll('\\', '/').replace(/^\/+/, '');

/** A text of the file to show: one short line, or nothing. */
function shown(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ')
    .trim();
  if (text === '') return null;
  return text.length > MAX_NAME ? `${text.slice(0, MAX_NAME - 1)}…` : text;
}

/** Typed arrays that grow: a mesh's size is not known before it ends. Small at first: a project has thousands. */
const FIRST = 64;
class Floats {
  private data = new Float32Array(3 * FIRST);
  length = 0;
  push3(a: number, b: number, c: number): void {
    if (this.length + 3 > this.data.length) {
      const grown = new Float32Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data[this.length] = a;
    this.data[this.length + 1] = b;
    this.data[this.length + 2] = c;
    this.length += 3;
  }
  done = () => this.data.slice(0, this.length);
}
class Corners {
  private data = new Uint32Array(3 * FIRST);
  length = 0;
  push3(a: number, b: number, c: number): void {
    if (this.length + 3 > this.data.length) {
      const grown = new Uint32Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data[this.length] = a;
    this.data[this.length + 1] = b;
    this.data[this.length + 2] = c;
    this.length += 3;
  }
  done = () => this.data.slice(0, this.length);
}

interface RawMesh {
  vertices: number;
  triangles: number;
  points: Floats;
  corners: Corners;
  paint: number[] | null;
  /** The colours painted on it, without 0 (the part's own). */
  painted: Set<number>;
  paintUnreadable: boolean;
  /** In mm. */
  box: Box;
  /** As a part has it, once a plate uses it. */
  shape: ProjectMesh | null;
}
interface RawObject {
  /** Of the type `model`; no text of the file is kept, it would keep the piece of the file it was cut from. */
  isModel: boolean;
  mesh: RawMesh | null;
  components: { file: string; id: number; matrix: Matrix }[];
}
interface ModelFile {
  objects: Map<number, RawObject>;
  items: { id: number; matrix: Matrix; printable: boolean }[];
}

async function* wholeEntry(archive: Archive, name: string): AsyncGenerator<Uint8Array, void, void> {
  yield await archive.bytes(name);
}

async function rootModel(archive: Archive): Promise<string> {
  if (!archive.has(ROOT_RELATIONSHIPS)) throw invalid('the archive is no 3MF');
  const targets: string[] = [];
  await readXml(wholeEntry(archive, ROOT_RELATIONSHIPS), {
    open(name, at) {
      if (name === 'Relationship' && at.get('Type') === MODEL_RELATIONSHIP)
        targets.push(at.get('Target') ?? '');
    },
  });
  if (targets.length !== 1) throw invalid('the archive does not name one model');
  return entryName(targets[0]!);
}

/** What all model files of a project share: their objects, and how much of them is kept to be drawn. */
interface Budget {
  objects: number;
  components: number;
  vertices: number;
  triangles: number;
  drawable: boolean;
  /** The colours in the general form of 3MF: only whether there are several. */
  generalColours: Set<string>;
}

async function readModel(
  archive: Archive,
  pieces: AsyncIterable<Uint8Array>,
  file: string,
  isRoot: boolean,
  budget: Budget,
): Promise<ModelFile> {
  const objects: ModelFile['objects'] = new Map();
  const items: ModelFile['items'] = [];
  let unit = 1;
  let object: RawObject | null = null;
  let mesh: RawMesh | null = null;

  const addTriangle = (into: RawMesh, at: Attributes) => {
    into.triangles += 1;
    budget.triangles += 1;
    // The vertices of a mesh stand before its triangles.
    const a = whole(at.get('v1'), 0, into.vertices - 1);
    const b = whole(at.get('v2'), 0, into.vertices - 1);
    const c = whole(at.get('v3'), 0, into.vertices - 1);
    if (budget.triangles > MAX_DRAWN_TRIANGLES) budget.drawable = false;
    if (budget.drawable) into.corners.push3(a, b, c);
    if (at.size === 3) {
      if (budget.drawable) into.paint?.push(0);
      return;
    }
    if (PRUSA_PAINTING.some((painting) => at.local(painting) !== undefined))
      throw prusaSlicer('a painted project of PrusaSlicer, whose painting is not read');
    const text = at.get('paint_color');
    let main = 0;
    if (text !== undefined && text !== '') {
      const painting = paintingOf(text);
      if (painting === null) into.paintUnreadable = true;
      else {
        main = painting.main;
        for (const colour of painting.colours) if (colour !== 0) into.painted.add(colour);
      }
    }
    if (!budget.drawable) return;
    if (main !== 0) into.paint ??= new Array<number>(into.triangles - 1).fill(0);
    into.paint?.push(main);
  };

  await readXml(pieces, {
    open(name, at) {
      // The two that make up nearly all of a model come first.
      if (name === 'vertex' && mesh) {
        const x = finite(at.get('x')) * unit;
        const y = finite(at.get('y')) * unit;
        const z = finite(at.get('z')) * unit;
        mesh.vertices += 1;
        addPoint(mesh.box, x, y, z);
        budget.vertices += 1;
        if (budget.vertices > MAX_DRAWN_VERTICES) budget.drawable = false;
        if (budget.drawable) mesh.points.push3(x, y, z);
      } else if (name === 'triangle' && mesh) {
        addTriangle(mesh, at);
      } else if (name === 'model') {
        const said = at.get('unit') ?? 'millimeter';
        if (!Object.hasOwn(UNITS, said)) throw invalid('the unit of a model is unknown');
        unit = UNITS[said]!;
      } else if (name === 'object') {
        const id = whole(at.get('id'), 1);
        if (object || objects.has(id)) throw invalid('an object stands twice in a model');
        budget.objects += 1;
        if (budget.objects > MAX_OBJECTS) throw unsupported('too many objects');
        object = { isModel: (at.get('type') ?? 'model') === 'model', mesh: null, components: [] };
        objects.set(id, object);
      } else if (name === 'mesh' && object) {
        if (object.mesh) throw invalid('an object has two meshes');
        mesh = object.mesh = {
          vertices: 0,
          triangles: 0,
          points: new Floats(),
          corners: new Corners(),
          paint: null,
          painted: new Set(),
          paintUnreadable: false,
          box: emptyBox(),
          shape: null,
        };
      } else if (name === 'component' && object) {
        const path = at.local('path');
        if (path !== undefined && !isRoot) throw unsupported('a model file names another one');
        budget.components += 1;
        if (budget.components > MAX_COMPONENTS) throw unsupported('too many parts');
        object.components.push({
          file: path === undefined ? file : archive.own(entryName(path)),
          id: whole(at.get('objectid'), 1),
          matrix: matrixOf(at.get('transform'), unit),
        });
      } else if (name === 'item' && isRoot) {
        if (at.local('path') !== undefined) throw unsupported('an object of another model file on the plate');
        items.push({
          id: whole(at.get('objectid'), 1),
          matrix: matrixOf(at.get('transform'), unit),
          printable: at.local('printable') !== '0',
        });
        if (items.length > MAX_PARTS) throw unsupported('too many objects');
      } else if (budget.generalColours.size < 2) {
        const local = name.slice(name.indexOf(':') + 1);
        const color = local === 'color' ? at.get('color') : local === 'base' ? at.get('displaycolor') : null;
        if (color && color.length <= 9) budget.generalColours.add(color.toUpperCase());
      }
    },
    close(name) {
      if (name === 'object') object = null;
      else if (name === 'mesh') mesh = null;
    },
  });
  return { objects, items };
}

interface PartSettings {
  kind: PartKind;
  colour: number | null;
  /** It carries settings of its own. */
  own: boolean;
}
interface ObjectSettings {
  colour: number | null;
  own: boolean;
  /** By the id of their mesh: one used several times in an object has an entry per use, in their order. */
  parts: Map<number, PartSettings[]>;
}
interface Instance {
  object: number;
  instance: number;
}
interface PlateSettings {
  number: number;
  name: string | null;
  picture: string | null;
  instances: Instance[];
}
interface Settings {
  /** Whether the project has the file at all; without it, it is a plain 3MF. */
  there: boolean;
  objects: Map<number, ObjectSettings>;
  /** `null`: the file lists none. */
  plates: PlateSettings[] | null;
}

/** A filament number of the settings; 0 is "the default". */
function colourOf(value: string | undefined): number | null {
  const colour = whole(value, 0, MAX_COLOUR);
  return colour === 0 ? null : colour;
}

async function readSettings(archive: Archive): Promise<Settings> {
  const file = archive.find(MODEL_SETTINGS);
  const settings: Settings = { there: file !== null, objects: new Map(), plates: null };
  if (file === null) return settings;
  // What the reader is inside of; one holder, so that both handlers see the same.
  const inside: {
    object: ObjectSettings | null;
    part: PartSettings | null;
    plate: (Omit<PlateSettings, 'number'> & { number: number | null }) | null;
    instance: { object: number | null; instance: number } | null;
  } = { object: null, part: null, plate: null, instance: null };
  await readXml(wholeEntry(archive, file), {
    open(name, at) {
      if (name === 'object') {
        const id = whole(at.get('id'), 1);
        if (settings.objects.has(id)) throw invalid('an object stands twice in the settings');
        inside.object = { colour: null, own: false, parts: new Map() };
        settings.objects.set(id, inside.object);
      } else if (name === 'part' && inside.object) {
        const said = at.get('subtype') ?? 'normal_part';
        const kind = PART_KINDS.find((known) => known === said);
        if (!kind) throw unsupported('a part of an unknown kind');
        const id = whole(at.get('id'), 0);
        inside.part = { kind, colour: null, own: false };
        const uses = inside.object.parts.get(id);
        if (uses) uses.push(inside.part);
        else inside.object.parts.set(id, [inside.part]);
      } else if (name === 'plate') {
        inside.plate = { number: null, name: null, picture: null, instances: [] };
      } else if (name === 'model_instance' && inside.plate) {
        inside.instance = { object: null, instance: 0 };
      } else if (name === 'metadata') {
        const key = at.get('key');
        const value = at.get('value');
        if (inside.instance) {
          if (key === 'object_id') inside.instance.object = whole(value, 1);
          else if (key === 'instance_id') inside.instance.instance = whole(value, 0);
        } else if (inside.plate) {
          if (key === 'plater_id') inside.plate.number = whole(value, 1, MAX_PLATE);
          else if (key === 'plater_name') inside.plate.name = shown(value);
          else if (key === 'thumbnail_file' && value) inside.plate.picture = entryName(value);
        } else {
          const holder = inside.part ?? inside.object;
          if (!holder) return;
          if (key === 'extruder') holder.colour = colourOf(value);
          else if (key !== undefined && !NOTES.test(key)) holder.own = true;
        }
      }
    },
    close(name) {
      if (name === 'object') inside.object = null;
      else if (name === 'part') inside.part = null;
      else if (name === 'model_instance' && inside.plate && inside.instance) {
        const { object, instance } = inside.instance;
        if (object === null) throw invalid('a plate names no object');
        inside.plate.instances.push({ object, instance });
        inside.instance = null;
      } else if (name === 'plate' && inside.plate) {
        const { number, ...plate } = inside.plate;
        inside.plate = null;
        if (number === null) throw invalid('a plate has no number');
        settings.plates ??= [];
        if (settings.plates.some((known) => known.number === number))
          throw invalid('a plate stands twice in the settings');
        settings.plates.push({ number, ...plate });
      }
    },
  });
  return settings;
}

/**
 * PrusaSlicer keeps the parts of an object as ranges of the triangles of one mesh, and says only in its own settings
 * what each is. Read as a plain 3MF, a cut-out would be filled and a second colour lost without a word: refused.
 */
async function refuseSpecialVolumes(archive: Archive): Promise<void> {
  const colours = new Set<number>();
  for (const file of archive.names.filter(isPrusaSettings)) {
    const inside: { object: number; volume: number | null } = { object: 1, volume: null };
    await readXml(wholeEntry(archive, file), {
      open(name, at) {
        if (name === 'object') inside.object = 1;
        else if (name === 'volume') inside.volume = inside.object;
        else if (name === 'metadata') {
          const key = at.get('key');
          const value = at.get('value');
          if ((key === 'volume_type' && value !== 'ModelPart') || (key === 'modifier' && value !== '0'))
            throw prusaSlicer('a cut-out, a modifier or a support part of PrusaSlicer');
          if (key !== 'extruder') return;
          const colour = colourOf(value) ?? 1;
          if (inside.volume === null) inside.object = colour;
          else inside.volume = colour;
        }
      },
      close(name) {
        if (name !== 'volume' || inside.volume === null) return;
        colours.add(inside.volume);
        inside.volume = null;
      },
    });
  }
  if (colours.size > 1) throw prusaSlicer('a project of PrusaSlicer in several colours');
}

/** The number at the beginning of a setting ("0.28", "15%"), when it is in a range that makes sense. */
function setting(value: unknown, min: number, max: number): number | null {
  const first: unknown = Array.isArray(value) ? value[0] : value;
  const number =
    typeof first === 'number' ? first : typeof first === 'string' ? Number.parseFloat(first) : NaN;
  return number >= min && number <= max ? number : null;
}
function toggle(value: unknown): boolean | null {
  if (value === '1' || value === 1 || value === true) return true;
  return value === '0' || value === 0 || value === false ? false : null;
}

function filamentColor(value: unknown): string | null {
  const found =
    typeof value === 'string' ? /^#([0-9A-Fa-f]{6})(?:[0-9A-Fa-f]{2})?$/.exec(value.trim()) : null;
  return found ? `#${found[1]!.toUpperCase()}` : null;
}

const NO_SETTINGS: AuthorSettings = {
  layerHeightMm: null,
  walls: null,
  infillPercent: null,
  supports: null,
  brim: null,
  printer: null,
};

/** The author's filaments and settings: only a hint, so that a file of nonsense costs no more than that. */
async function readHints(
  archive: Archive,
): Promise<{ filaments: ProjectFilament[]; settings: AuthorSettings }> {
  const none = { filaments: [{ color: null, material: null }], settings: NO_SETTINGS };
  const file = archive.find(PROJECT_SETTINGS);
  if (file === null || archive.size(file) > MAX_HINT_BYTES) return none;
  let found: Record<string, unknown>;
  const bytes = await archive.bytes(file);
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed !== 'object' || parsed === null) return none;
    found = parsed as Record<string, unknown>;
  } catch {
    return none;
  }
  const colors = Array.isArray(found.filament_colour) ? (found.filament_colour as unknown[]) : [];
  const materials = Array.isArray(found.filament_type) ? (found.filament_type as unknown[]) : [];
  const count = Math.min(Math.max(colors.length, 1), MAX_COLOUR);
  const brim = typeof found.brim_type === 'string' ? found.brim_type : null;
  return {
    filaments: Array.from({ length: count }, (_, index) => ({
      color: filamentColor(colors[index]),
      material: shown(materials[index]),
    })),
    settings: {
      layerHeightMm: setting(found.layer_height, 0.01, 2),
      walls: setting(found.wall_loops, 0, 100),
      infillPercent: setting(found.sparse_infill_density, 0, 100),
      supports: toggle(found.enable_support),
      // "auto_brim" leaves it to the slicer: that says nothing.
      brim: brim === null || brim === 'auto_brim' ? null : brim !== 'no_brim',
      printer: shown(found.printer_model) ?? shown(found.printer_settings_id),
    },
  };
}

/** The plates with a change at a layer; `null`: there is one, and the file does not say (or not readably) where. */
async function readLayerChanges(archive: Archive): Promise<Set<number> | null> {
  const plates = new Set<number>();
  if (!archive.has(LAYER_CHANGES)) return plates;
  let plate: number | null = null;
  let somewhere = false;
  try {
    await readXml(wholeEntry(archive, LAYER_CHANGES), {
      open(name, at) {
        if (name === 'plate') plate = null;
        else if (name === 'plate_info') plate = whole(at.get('id'), 1, MAX_PLATE);
        else if (name === 'layer') {
          if (plate === null) somewhere = true;
          else plates.add(plate);
        }
      },
    });
  } catch {
    return null;
  }
  return somewhere ? null : plates;
}

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** A plate's picture, if it is a PNG of a size a picture has. A broken one is only left out. */
async function readPicture(archive: Archive, name: string): Promise<Uint8Array<ArrayBuffer> | null> {
  const size = archive.size(name);
  if (size < 33 || size > MAX_PICTURE_BYTES) return null;
  try {
    const bytes = Uint8Array.from(await archive.bytes(name));
    if (PNG.some((byte, index) => bytes[index] !== byte)) return null;
    const header = new DataView(bytes.buffer);
    const [width, height] = [header.getUint32(16), header.getUint32(20)];
    return width > 0 && height > 0 && width <= MAX_PICTURE_SIDE && height <= MAX_PICTURE_SIDE ? bytes : null;
  } catch {
    return null;
  }
}

function placedAt(object: ProjectObject, matrix: Matrix): Placed {
  const box = emptyBox();
  for (const part of object.parts)
    if (part.kind === 'normal_part') addBox(box, part.mesh.box, combine(part.matrix, matrix));
  return { object, matrix, box };
}

/** Whether the lowest point of the box is the object's own; that of a tilted one may lie higher. */
const lowestIsExact = ({ object, matrix }: Placed) =>
  object.parts.every((part) => part.kind !== 'normal_part' || heightIsExact(combine(part.matrix, matrix)));

/**
 * Whether one of the objects of a plain 3MF stands on another one instead of the bed: CAD programs write the bodies of
 * one thing as objects of their own. A tilted object, whose height is not known, counts as one.
 */
function stands(placed: readonly Placed[]): boolean {
  if (placed.length < 2) return false;
  const lowest = placed.reduce((least, { box }) => Math.min(least, box.min[2]), Infinity);
  return placed.some((entry) => entry.box.min[2] > lowest + ON_BED_MM || !lowestIsExact(entry));
}

/** Everything on the plate as the parts of one object, where they are. */
function asOne(placed: readonly Placed[]): Placed {
  const parts = placed.flatMap(({ object, matrix }) =>
    object.parts.map((part) => ({ ...part, matrix: combine(part.matrix, matrix) })),
  );
  if (parts.length > MAX_PARTS) throw unsupported('too many parts');
  return placedAt({ parts }, IDENTITY);
}

const footprint = ({ box: { min, max } }: Placed): Footprint[] =>
  Number.isFinite(min[0]) ? [{ x: min[0], y: min[1], width: max[0] - min[0], depth: max[1] - min[1] }] : [];

/** Reads a project: what the page shows of it, and its shapes. Rejects with a `ProjectError`. */
export async function readProject(
  bytes: Uint8Array,
  limits: ProjectLimits = PROJECT_LIMITS,
  /** The models' bytes read so far, and all of them. */
  onProgress: (read: number, of: number) => void = () => {},
): Promise<{ project: Project; shapes: ProjectShapes }> {
  const archive = openArchive(bytes, limits);
  if (archive.names.some((name) => SLICED.test(name)))
    throw new ProjectError('project_sliced', 'sliced already');
  const root = await rootModel(archive);
  await refuseSpecialVolumes(archive);
  const settings = await readSettings(archive);
  const hints = await readHints(archive);

  const modelBytes = archive.names
    .filter((name) => /\.model$/i.test(name))
    .reduce((sum, name) => sum + archive.size(name), 0);
  let readBytes = 0;
  async function* counted(name: string): AsyncGenerator<Uint8Array, void, void> {
    for await (const piece of archive.read(name)) {
      yield piece;
      readBytes += piece.byteLength;
      onProgress(readBytes, Math.max(modelBytes, readBytes));
    }
  }
  const budget: Budget = {
    objects: 0,
    components: 0,
    vertices: 0,
    triangles: 0,
    drawable: true,
    generalColours: new Set(),
  };
  const main = await readModel(archive, counted(root), root, true, budget);

  // The items of each object in their order: a plate names them by their number among them.
  const itemsOf = new Map<number, ModelFile['items']>();
  const inOrder: Instance[] = main.items.map((item) => {
    const of = itemsOf.get(item.id) ?? [];
    itemsOf.set(item.id, of);
    return { object: item.id, instance: of.push(item) - 1 };
  });
  const said = settings.plates ?? [{ number: 1, name: null, picture: null, instances: inOrder }];
  const listed = said.map(({ instances, ...plate }) => ({
    ...plate,
    items: instances.flatMap(({ object, instance }) => {
      const item = itemsOf.get(object)?.[instance];
      if (!item) throw invalid('a plate names an object that is not there');
      return item.printable ? [item] : [];
    }),
  }));

  // Only what lies on a plate is read any further.
  const files = new Map<string, ModelFile>([[root, main]]);
  const reached = new Set<RawObject>();
  const next = listed.flatMap((plate) => plate.items.map((item) => main.objects.get(item.id)));
  while (next.length > 0) {
    const object = next.pop();
    if (!object || reached.has(object)) continue;
    reached.add(object);
    for (const { file, id } of object.components) {
      if (!files.has(file)) files.set(file, await readModel(archive, counted(file), file, false, budget));
      if (file === root) next.push(main.objects.get(id));
    }
  }
  const { drawable } = budget;
  const shapeOf = (raw: RawMesh): ProjectMesh =>
    (raw.shape ??= {
      vertices: drawable ? raw.points.done() : new Float32Array(0),
      triangles: drawable ? raw.corners.done() : new Uint32Array(0),
      paint: drawable && raw.paint ? Uint8Array.from(raw.paint) : null,
      box: raw.box,
    });

  type Found = { raw: RawMesh; matrix: Matrix };
  let parts = 0;
  /** The meshes of an object in their places, for a component of components as well, and whether all are models. */
  const meshesOf = (
    file: string,
    id: number,
    matrix: Matrix,
    above: readonly RawObject[],
  ): { found: Found[]; models: boolean } => {
    const raw = files.get(file)?.objects.get(id);
    if (!raw) throw invalid('an object of the project is not there');
    if (above.includes(raw)) throw invalid('an object contains itself');
    if (above.length >= MAX_NESTING) throw unsupported('objects are nested too deeply');
    // Counted for every step, so that components of components cannot multiply without an end.
    parts += 1;
    if (parts > MAX_PARTS) throw unsupported('too many parts');
    const found: Found[] = raw.mesh && raw.mesh.triangles > 0 ? [{ raw: raw.mesh, matrix }] : [];
    let models = raw.isModel;
    for (const component of raw.components) {
      const place = combine(component.matrix, matrix);
      const below = meshesOf(component.file, component.id, place, [...above, raw]);
      found.push(...below.found);
      models &&= below.models;
    }
    return { found, models };
  };

  /** What a plate says of an object, besides what is drawn of it. */
  interface Read {
    object: ProjectObject;
    own: boolean;
    colours: Set<number>;
    paintUnreadable: boolean;
  }
  const objects = new Map<number, Read>();
  const objectOf = (id: number): Read => {
    const known = objects.get(id);
    if (known) return known;
    const raw = main.objects.get(id);
    if (!raw) throw invalid('an object of the project is not there');
    const said = settings.objects.get(id);
    const read: Read = {
      object: { parts: [] },
      own: said?.own ?? false,
      colours: new Set(),
      paintUnreadable: false,
    };
    const uses = new Map<number, number>();
    const add = (partId: number, { found, models }: ReturnType<typeof meshesOf>) => {
      const use = uses.get(partId) ?? 0;
      uses.set(partId, use + 1);
      const entries = said?.parts.get(partId) ?? [];
      // One entry speaks for every use of its mesh; several have to say each of them.
      if (entries.length > 1 && use >= entries.length) throw invalid('the settings do not name every part');
      const part = entries[entries.length === 1 ? 0 : use];
      // Without a word of the settings on it, only a plain model is one.
      if (!part && !models) throw unsupported('an object of an unknown kind');
      read.own ||= part?.own ?? false;
      const kind = part?.kind ?? 'normal_part';
      const colour = part?.colour ?? said?.colour ?? 1;
      for (const { raw, matrix } of found) {
        read.object.parts.push({ mesh: shapeOf(raw), kind, colour, matrix });
        if (kind !== 'normal_part' && kind !== 'modifier_part') continue;
        read.colours.add(colour);
        if (kind !== 'normal_part') continue;
        for (const painted of raw.painted) read.colours.add(painted);
        read.paintUnreadable ||= raw.paintUnreadable;
      }
    };
    if (raw.mesh) add(id, meshesOf(root, id, IDENTITY, []));
    else
      for (const component of raw.components)
        add(component.id, meshesOf(component.file, component.id, component.matrix, [raw]));
    // A cut-out the settings name and the model does not have would be printed as if it had never been there.
    for (const [partId, entries] of said?.parts ?? []) {
      const use = uses.get(partId) ?? 0;
      if (use === 0 || (entries.length > 1 && use !== entries.length))
        throw invalid('the settings name a part that is not there');
    }
    objects.set(id, read);
    return read;
  };

  const layerChanges = await readLayerChanges(archive);
  const byHeight = HEIGHT_SETTINGS.some((name) => archive.size(name) > 0);
  const plates: ProjectPlate[] = [];
  const shapes = new Map<number, readonly Placed[]>();
  let placedInAll = 0;
  let piecesInAll = 0;
  for (const { number, name, picture, items } of listed) {
    let placed: Placed[] = [];
    const used = new Set<Read>();
    for (const item of items) {
      placedInAll += 1;
      if (placedInAll > MAX_PARTS) throw unsupported('too many objects');
      const read = objectOf(item.id);
      // Nothing but objects without a triangle: there is nothing of it to print or to cut.
      if (read.object.parts.length === 0) continue;
      piecesInAll += read.object.parts.length;
      if (piecesInAll > MAX_PLACED_PARTS) throw unsupported('too many parts on the plates');
      used.add(read);
      placed.push(placedAt(read.object, item.matrix));
    }
    if (!settings.there && stands(placed)) placed = [asOne(placed)];
    if (![...used].some(({ object }) => object.parts.some((part) => part.kind === 'normal_part'))) continue;
    const colours = new Set([...used].flatMap((read) => [...read.colours]));
    const paintUnreadable = [...used].some((read) => read.paintUnreadable);
    if (paintUnreadable)
      for (let colour = 1; colour <= hints.filaments.length; colour += 1) colours.add(colour);
    shapes.set(number, placed);
    plates.push({
      number,
      name,
      objects: placed.length,
      plan: placed.flatMap(footprint),
      colours: [...colours].sort((a, b) => a - b),
      paintUnreadable,
      partSettings: byHeight || [...used].some((read) => read.own),
      layerChanges: layerChanges === null || layerChanges.has(number),
      picture: await readPicture(archive, picture ?? `Metadata/plate_${number}.png`),
    });
  }
  if (plates.length === 0) throw invalid('nothing to print lies on a plate');
  return {
    project: {
      plates: plates.sort((a, b) => a.number - b.number),
      filaments: hints.filaments,
      settings: hints.settings,
      generalColours: budget.generalColours.size > 1,
    },
    shapes: { plates: shapes, drawable },
  };
}
