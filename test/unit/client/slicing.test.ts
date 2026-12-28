import { describe, expect, it } from 'vitest';
import type { BridgeSlot } from '../../../src/shared/bridge';
import {
  SlicingListSchema,
  SlicingProfileListSchema,
  SlicingSchema,
  StartSlicingBodySchema,
  type Slicing,
  type SlicingProfile,
  type StartSlicingBody,
} from '../../../src/shared/bridgeSlicing';
import { bridgeBytesRequest } from '../../../src/client/api/bridge';
import { BLP_MAX_BYTES } from '../../../src/client/lib/blp';
import {
  isSlicing,
  isSlicingList,
  isSlicingProfileList,
  slicingApi,
  slicingOfLiveMessage,
  startSlicing,
} from '../../../src/client/api/slicing';
import {
  defaultProfile,
  defaultSpool,
  facetGrid,
  facetProfile,
  facetsFor,
  formatElapsed,
  IDENTITY,
  isHeldJob,
  isTurned,
  layOnFace,
  ownProfiles,
  printerReadiness,
  quatOfRotation,
  rememberedProfileId,
  rememberProfile,
  rotateVector,
  rotationOf,
  searchProfiles,
  secondsSince,
  slicingToResume,
  nextPlate,
  resultsByPlate,
  settleFacets,
  spoolRunsShort,
  stepState,
  supportsChoiceAt,
  treeSupportsOf,
  turnModel,
  variantOf,
  variantsAt,
  type ChoiceStore,
  type Quat,
  type SpoolOption,
  type Vec3,
} from '../../../src/client/lib/slicing';
import { faceCandidates, faceExtent, flatFaces, liesDown } from '../../../src/client/lib/slicingFaces';
import { NOZZLE_PROFILES, orca, profileList } from './nozzleProfiles';

const server = (name: string, layer: number, supports: boolean): SlicingProfile => ({
  id: `server:${name}`,
  name,
  source: 'server',
  layer_height_mm: layer,
  supports,
  support_type: supports ? 'tree(auto)' : null,
  inherits: null,
});
const own = (name: string, layer: number | null, inherits: string | null): SlicingProfile => ({
  id: `desktop:${name}`,
  name,
  source: 'desktop',
  layer_height_mm: layer,
  supports: false,
  support_type: null,
  inherits,
});

const PROFILES: SlicingProfile[] = [
  server('0.16mm Fine - High Quality speed', 0.16, false),
  server('0.16mm Fine - Standard speed', 0.16, false),
  server('0.20mm Standard - High Quality speed', 0.2, false),
  server('0.20mm Standard - High Quality speed - tree supports', 0.2, true),
  server('0.20mm Standard - Standard speed', 0.2, false),
  server('0.24mm Draft - Standard speed - tree supports', 0.24, true),
  own('Desk hooks strong', 0.2, '0.20mm Standard @BBL P2S'),
  own('Vase', 0.24, '0.24mm High Quality @BBL P2S'),
];

const SLICING: Slicing = {
  id: '6137daa1-ca71-404c-9d34-e620b26848db',
  request_id: 9,
  file_id: 1,
  filename: 'hook.stl',
  status: 'done',
  status_since: '2026-12-20T17:37:01Z',
  created_at: '2026-12-20T17:37:00Z',
  ended_at: '2026-12-20T17:37:01Z',
  profile: { id: 'server:0.20mm Standard', name: '0.20mm Standard' },
  target: { kind: 'ams', unit: 0, slot: 0 },
  spool_id: null,
  filament: {
    preset: 'Generic PLA @BBL P2S',
    preset_source: 'material',
    filament_id: 'GFA00',
    material: 'PLA',
    color_hex: '#FFFFFF',
  },
  rotate: { x: 0, y: 0, z: 0 },
  orient: false,
  plate_type: 'textured_plate',
  fetched_bytes: null,
  total_bytes: 1884,
  error: null,
  warnings: [],
  job_id: 6,
  result: {
    print_time_seconds: 3133,
    filament_grams: 90.14,
    support_grams: 0.86,
    filament_meters: 29.75,
    layer_count: 480,
    preview: true,
  },
};

describe('profile facets per nozzle', () => {
  const N04 = NOZZLE_PROFILES['0.4'];
  const id = (mm: number, variant: string, supports: boolean, nozzle = 0.4) =>
    orca(mm, variant, supports, nozzle).id;

  it('builds the grid of layer height × variant × tree supports, for each nozzle', () => {
    expect(facetGrid(N04)).toEqual({
      layers: [0.16, 0.2, 0.24],
      variants: ['high_quality', 'standard'],
      supportsToggle: true,
    });
    expect(facetGrid(NOZZLE_PROFILES['0.2'])).toEqual({
      layers: [0.08, 0.1, 0.12],
      variants: ['high_quality', 'balanced_quality', 'standard'],
      supportsToggle: true,
    });
    expect(facetGrid(NOZZLE_PROFILES['0.6']).layers).toEqual([0.18, 0.24, 0.3]);
    expect(facetGrid(NOZZLE_PROFILES['0.6']).variants).toEqual(['balanced_quality', 'standard']);
    expect(facetGrid(NOZZLE_PROFILES['0.8']).layers).toEqual([0.24, 0.32, 0.4]);
    expect(facetGrid([...N04, own('Mine', 0.2, '0.20mm Standard @BBL P2S')]).layers).toEqual([
      0.16, 0.2, 0.24,
    ]);
  });

  it('knows which combinations exist: the others are disabled', () => {
    expect(variantsAt(N04, 0.24)).toEqual(['standard']);
    expect(variantsAt(N04, 0.16)).toEqual(['high_quality', 'standard']);
    expect(variantsAt(NOZZLE_PROFILES['0.2'], 0.12)).toEqual(['balanced_quality']);
    expect(supportsChoiceAt(N04, 0.2, 'high_quality')).toBe(true);
    const oneSided = [orca(0.3, 'standard', false, 0.6), ...NOZZLE_PROFILES['0.6'].slice(0, 4)];
    expect(supportsChoiceAt(oneSided, 0.3, 'standard')).toBe(false);
    expect(facetProfile(N04, { layerMm: 0.24, variant: 'high_quality', supports: true })).toBeNull();
  });

  it('picks the variant itself when a layer height has only one, and keeps what exists', () => {
    // 0.20 High Quality → 0.24: only Standard there.
    expect(settleFacets(N04, { layerMm: 0.24, variant: 'high_quality', supports: true })).toEqual({
      layerMm: 0.24,
      variant: 'standard',
      supports: true,
    });
    // Back to 0.16 keeps Standard, which 0.16 has too.
    expect(settleFacets(N04, { layerMm: 0.16, variant: 'standard', supports: false })).toEqual({
      layerMm: 0.16,
      variant: 'standard',
      supports: false,
    });
    expect(
      settleFacets(NOZZLE_PROFILES['0.2'], { layerMm: 0.12, variant: 'high_quality', supports: true }),
    ).toEqual({ layerMm: 0.12, variant: 'balanced_quality', supports: true });
    // Tree supports as wished only where that preset exists.
    const oneSided = [orca(0.3, 'standard', false, 0.6)];
    expect(settleFacets(oneSided, { layerMm: 0.3, variant: 'standard', supports: true }).supports).toBe(
      false,
    );
  });

  it('starts at 0.20 mm High Quality with tree supports, else the nozzle’s middle layer height', () => {
    expect(defaultProfile(N04, null)?.id).toBe(id(0.2, 'high_quality', true));
    expect(defaultProfile(NOZZLE_PROFILES['0.6'], null)?.id).toBe(id(0.24, 'balanced_quality', true, 0.6));
    expect(defaultProfile(NOZZLE_PROFILES['0.2'], null)?.id).toBe(id(0.1, 'standard', true, 0.2));
    expect(defaultProfile(NOZZLE_PROFILES['0.8'], null)?.id).toBe(id(0.32, 'balanced_quality', true, 0.8));
    // A profile remembered from another nozzle is not in the list: the default.
    expect(defaultProfile(NOZZLE_PROFILES['0.6'], id(0.2, 'high_quality', true))?.id).toBe(
      id(0.24, 'balanced_quality', true, 0.6),
    );
    expect(defaultProfile([], null)).toBeNull();
    // An own profile chosen: the sheet's facets start where the default would.
    expect(facetsFor(N04, own('Mine', 0.28, null))).toEqual({
      layerMm: 0.2,
      variant: 'high_quality',
      supports: true,
    });
    expect(facetsFor(N04, orca(0.16, 'standard', false))).toEqual({
      layerMm: 0.16,
      variant: 'standard',
      supports: false,
    });
  });

  it('takes the bridge’s variant, else (an older bridge) its speed, the name or the inherited preset', () => {
    expect(variantOf(orca(0.12, 'balanced_quality', false, 0.2))).toBe('balanced_quality');
    // `variant` wins over `speed` and the name.
    expect(variantOf({ ...PROFILES[0]!, variant: 'standard' })).toBe('standard');
    // A variant a newer bridge names stays a variant of its own.
    expect(variantOf({ ...PROFILES[0]!, variant: 'ultra_fine' })).toBe('ultra_fine');
    // Older bridge: no `variant`.
    expect(variantOf(PROFILES[0]!)).toBe('high_quality');
    expect(variantOf(PROFILES[1]!)).toBe('standard');
    expect(variantOf({ ...PROFILES[1]!, variant: null, speed: 'high_quality' })).toBe('high_quality');
    expect(variantOf(server('0.12mm Balanced Quality @BBL P2S', 0.12, false))).toBe('balanced_quality');
    expect(variantOf(own('Desk hooks strong', 0.2, '0.20mm Standard @BBL P2S'))).toBe('standard');
    expect(variantOf(own('Vase', 0.24, '0.24mm High Quality @BBL P2S'))).toBe('high_quality');
    expect(variantOf(own('Plain', 0.2, null))).toBeNull();
    // An older bridge's list still makes a grid.
    expect(facetGrid(PROFILES).variants).toEqual(['high_quality', 'standard']);
    expect(defaultProfile(PROFILES, null)?.name).toBe('0.20mm Standard - High Quality speed - tree supports');
  });

  it('reads tree supports from the bridge, else from supports', () => {
    expect(treeSupportsOf({ ...PROFILES[3]!, tree_supports: false })).toBe(false);
    expect(treeSupportsOf({ ...PROFILES[3]!, tree_supports: null })).toBe(true);
    expect(treeSupportsOf(PROFILES[3]!)).toBe(true);
  });

  it('lists own profiles and searches by every word', () => {
    expect(ownProfiles(PROFILES).map((p) => p.name)).toEqual(['Desk hooks strong', 'Vase']);
    expect(searchProfiles(PROFILES, 'high tree').map((p) => p.name)).toEqual([
      '0.20mm Standard - High Quality speed - tree supports',
    ]);
    expect(searchProfiles(PROFILES, '  ')).toHaveLength(PROFILES.length);
  });

  it('remembers the profile on this device and survives a store that throws', () => {
    const values = new Map<string, string>();
    const store: ChoiceStore = {
      getItem: (k) => values.get(k) ?? null,
      setItem: (k, v) => void values.set(k, v),
    };
    expect(rememberedProfileId(store)).toBeNull();
    rememberProfile('desktop:Vase', store);
    expect(rememberedProfileId(store)).toBe('desktop:Vase');
    const broken: ChoiceStore = {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
    };
    expect(rememberedProfileId(broken)).toBeNull();
    expect(() => rememberProfile('x', broken)).not.toThrow();
  });
});

const option = (key: string, extra: Partial<SpoolOption> = {}): SpoolOption => ({
  key,
  target: { kind: 'ams', unit: 0, slot: Number(key.split('/')[1] ?? 0) },
  slot: { in_use: false } as unknown as BridgeSlot,
  external: false,
  name: 'PLA',
  material: 'PLA',
  colorHex: '#FFFFFFFF',
  grams: 500,
  empty: false,
  ...extra,
});

describe('spools', () => {
  const options = [
    option('0/0'),
    option('0/1', { empty: true, material: null, colorHex: null }),
    option('0/2', { colorHex: '#FF8000FF', slot: { in_use: true } as unknown as BridgeSlot }),
    option('0/3', { material: null }),
  ];

  it('prefers the last spool, then the request colour, then the one feeding', () => {
    expect(defaultSpool(options, '0/0', '#FF8000')?.key).toBe('0/0');
    expect(defaultSpool(options, null, '#ff8000')?.key).toBe('0/2');
    expect(defaultSpool(options, null, null)?.key).toBe('0/2');
    expect(defaultSpool(options, '0/1', null)?.key).toBe('0/2');
    expect(defaultSpool([options[1]!, options[3]!], null, null)).toBeNull();
  });

  it('warns only when the spool holds less than the print takes', () => {
    expect(spoolRunsShort(90, option('0/0', { grams: 40 }))).toEqual({ left: 40, needed: 90 });
    expect(spoolRunsShort(90, option('0/0', { grams: 400 }))).toBeNull();
    expect(spoolRunsShort(90, option('0/0', { grams: null }))).toBeNull();
    expect(spoolRunsShort(null, option('0/0', { grams: 10 }))).toBeNull();
  });
});

const close = (a: Vec3, b: Vec3) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, 6));

describe('the turn of the model', () => {
  it('turns about the bed axes and sends the angles the bridge takes', () => {
    const q = turnModel(IDENTITY, 'z', 45);
    expect(rotationOf(q)).toEqual({ x: 0, y: 0, z: 45 });
    expect(rotationOf(turnModel(IDENTITY, 'x', -90))).toEqual({ x: -90, y: 0, z: 0 });
    expect(isTurned(IDENTITY)).toBe(false);
    expect(isTurned(q)).toBe(true);
  });

  it('extracts angles that rebuild the same turn (R = Rz · Ry · Rx)', () => {
    let q: Quat = IDENTITY;
    q = turnModel(q, 'x', 30);
    q = turnModel(q, 'y', 45);
    q = turnModel(q, 'z', 15);
    const back = quatOfRotation(rotationOf(q));
    for (const v of [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ] as Vec3[]) {
      close(rotateVector(back, v), rotateVector(q, v));
    }
  });

  it('keeps a turn straight up or down whole (gimbal case)', () => {
    const q = turnModel(turnModel(IDENTITY, 'z', 30), 'y', 90);
    const back = quatOfRotation(rotationOf(q));
    close(rotateVector(back, [1, 0, 0]), rotateVector(q, [1, 0, 0]));
    close(rotateVector(back, [0, 1, 0]), rotateVector(q, [0, 1, 0]));
  });

  it('lays a face down: its normal then points at the bed', () => {
    const q = layOnFace(IDENTITY, [1, 0, 0]);
    close(rotateVector(q, [1, 0, 0]), [0, 0, -1]);
    const turned = turnModel(IDENTITY, 'z', 90);
    close(rotateVector(layOnFace(turned, [0, 1, 0]), [0, 1, 0]), [0, 0, -1]);
  });
});

describe('flat faces', () => {
  // A box 40 × 20 × 10 mm as twelve triangles.
  const box = (() => {
    const [x, y, z] = [40, 20, 10];
    const quad = (a: Vec3, b: Vec3, c: Vec3, d: Vec3) => [...a, ...b, ...c, ...a, ...c, ...d];
    return new Float32Array([
      ...quad([0, 0, 0], [0, y, 0], [x, y, 0], [x, 0, 0]), // bottom (−Z)
      ...quad([0, 0, z], [x, 0, z], [x, y, z], [0, y, z]), // top (+Z)
      ...quad([0, 0, 0], [x, 0, 0], [x, 0, z], [0, 0, z]), // front (−Y)
      ...quad([0, y, 0], [0, y, z], [x, y, z], [x, y, 0]), // back (+Y)
      ...quad([0, 0, 0], [0, 0, z], [0, y, z], [0, y, 0]), // left (−X)
      ...quad([x, 0, 0], [x, y, 0], [x, y, z], [x, 0, z]), // right (+X)
    ]);
  })();

  it('merges the triangles of a face and knows the largest ones', () => {
    const index = flatFaces(box);
    expect(index.count).toBe(6);
    expect(index.largest.map((face) => Math.round(index.face(face)!.area))).toEqual([
      800, 800, 400, 400, 200, 200,
    ]);
    expect([...index.faceOfTriangle]).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
    const top = index.face(1)!;
    expect(top.normal).toEqual([0, 0, 1]);
    expect([...top.triangles]).toEqual([2, 3]);
    expect(index.face(6)).toBeUndefined();
    // A triangle without an area belongs to none.
    expect([...flatFaces(new Float32Array(9)).faceOfTriangle]).toEqual([-1]);
    expect(flatFaces(new Float32Array(0)).count).toBe(0);
  });

  it('finds them in a rough model, where every triangle is a face of its own', () => {
    const triangles = 200_000;
    let seed = 1;
    const positions = Float32Array.from({ length: triangles * 9 }, () => {
      seed = (seed * 16_807) % 2_147_483_647;
      return (seed % 200_000) / 1000;
    });
    const index = flatFaces(positions);
    expect(index.count).toBeGreaterThan(triangles * 0.9);
    const areas = index.largest.map((face) => index.face(face)!.area);
    expect(areas).toEqual([...areas].sort((a, b) => b - a));
  });

  it('offers the largest faces that do not already lie down', () => {
    const index = flatFaces(box);
    const down = index.largest.find((face) => liesDown(index.face(face)!, IDENTITY));
    expect(down).toBe(0);
    const candidates = faceCandidates(index, IDENTITY, 3);
    expect(candidates).not.toContain(down);
    expect(candidates).toHaveLength(3);
    const [w, h] = faceExtent(box, index.face(candidates[0]!)!, IDENTITY);
    expect([w, h].sort((a, b) => b - a)).toEqual([40, 20]);
  });
});

describe('a slicing’s state', () => {
  const at = (extra: Partial<Slicing>): Slicing => ({ ...SLICING, ...extra });

  it('resumes one under way, else the named one, else the newest result still in the queue', () => {
    const active = at({ id: 'a', status: 'slicing', job_id: null, result: null });
    const named = at({ id: 'n', status: 'failed', job_id: null, result: null });
    const held = at({ id: 'h' });
    const gone = at({ id: 'g', job_id: null });
    const other = at({ id: 'o', file_id: 2, status: 'fetching' });
    expect(slicingToResume([other, held, active], 1, null)?.id).toBe('a');
    expect(slicingToResume([held, named], 1, 'n')?.id).toBe('n');
    expect(slicingToResume([gone, held], 1, null)?.id).toBe('h');
    expect(slicingToResume([gone, other], 1, null)).toBeNull();
  });

  it('keeps the plates of a project apart', () => {
    const first = at({ id: 'p1', plate: 1 });
    const older = at({ id: 'p1 before', plate: 1 });
    const second = at({ id: 'p2', plate: 2 });
    const gone = at({ id: 'p3', plate: 3, job_id: null });
    const all = [second, first, older, gone, at({ id: 'other', file_id: 2, plate: 4 })];
    expect(slicingToResume(all, 1, null, 1)?.id).toBe('p1');
    expect(slicingToResume(all, 1, null)?.id).toBe('p2');
    expect(slicingToResume(all, 1, null, 3)).toBeNull();
    const results = resultsByPlate(all, 1);
    expect([...results].map(([plate, slicing]) => [plate, slicing.id])).toEqual([
      [2, 'p2'],
      [1, 'p1'],
    ]);
    // An STL, also from a bridge that knows no plates.
    expect(resultsByPlate([at({ plate: undefined })], 1).get(null)).toBeDefined();
    const plates = [1, 2, 3, 5].map((number) => ({ number }));
    expect(nextPlate(plates, 2, results)).toBe(3);
    expect(nextPlate(plates, 5, results)).toBe(3);
    expect(nextPlate(plates, 3, new Set([1, 2, 5]))).toBeNull();
  });

  it('places the steps', () => {
    expect(stepState('fetching', 'slicing')).toBe('done');
    expect(stepState('slicing', 'slicing')).toBe('running');
    expect(stepState('importing', 'slicing')).toBe('waiting');
    expect(stepState('importing', 'done')).toBe('done');
  });

  it('counts the time since a state began, never below zero', () => {
    const now = Date.parse('2026-12-20T17:00:38Z');
    expect(secondsSince('2026-12-20T17:00:00Z', now)).toBe(38);
    expect(secondsSince('2026-12-20T17:01:00Z', now)).toBe(0);
    expect(secondsSince('nonsense', now)).toBe(0);
    expect(formatElapsed(38)).toBe('0:38');
    expect(formatElapsed(725)).toBe('12:05');
    expect(formatElapsed(3723)).toBe('1:02:03');
  });

  it('names the printer in one word', () => {
    const snap = (reachable: boolean, state: string) => ({ connection: { reachable }, state });
    expect(printerReadiness(undefined, false)).toBeNull();
    expect(printerReadiness(snap(true, 'idle'), true)).toBe('off');
    expect(printerReadiness(snap(false, 'idle'), false)).toBe('offline');
    expect(printerReadiness(snap(true, 'printing'), false)).toBe('busy');
    expect(printerReadiness(snap(true, 'idle'), false)).toBe('ready');
  });

  it('replaces only a job that still waits on hold', () => {
    expect(isHeldJob({ status: 'QUEUED', on_hold: true })).toBe(true);
    expect(isHeldJob({ status: 'QUEUED', on_hold: false })).toBe(false);
    expect(isHeldJob({ status: 'PRINTING', on_hold: false })).toBe(false);
  });
});

describe('the guards agree with the schemas', () => {
  it('a slicing as the bridge sends it passes both', () => {
    expect(SlicingSchema.safeParse(SLICING).success).toBe(true);
    expect(isSlicing(SLICING)).toBe(true);
    const list = { slicings: [SLICING], active_id: null };
    expect(SlicingListSchema.safeParse(list).success).toBe(true);
    expect(isSlicingList(list)).toBe(true);
  });

  it.each([
    ['no id', { id: '' }],
    ['a request id of 0', { request_id: 0 }],
    ['a target without a slot', { target: { kind: 'ams', unit: 0 } }],
    ['a rotation without z', { rotate: { x: 0, y: 0 } }],
    ['negative grams', { result: { ...SLICING.result, filament_grams: -1 } }],
    ['a warning without a message', { warnings: [{ code: 'slicer_warning', detail: null }] }],
  ])('both refuse %s', (_name, change) => {
    const broken = { ...SLICING, ...change };
    expect(SlicingSchema.safeParse(broken).success).toBe(false);
    expect(isSlicing(broken)).toBe(false);
  });

  it('a newer status or warning code passes (open enums)', () => {
    const newer = {
      ...SLICING,
      status: 'queued_later',
      warnings: [{ code: 'new', message: 'm', detail: null }],
    };
    expect(SlicingSchema.safeParse(newer).success).toBe(true);
    expect(isSlicing(newer)).toBe(true);
  });

  it('reads the slicing of a live message', () => {
    expect(slicingOfLiveMessage({ type: 'slicing', slicing: SLICING })?.id).toBe(SLICING.id);
    expect(slicingOfLiveMessage({ type: 'snapshot', slicing: SLICING })).toBeNull();
    expect(slicingOfLiveMessage({ type: 'slicing', slicing: { id: 'x' } })).toBeNull();
  });

  it('a profile with the bridge’s facets passes both, a wrong type neither', () => {
    const profile = { ...PROFILES[0]!, speed: 'high_quality', quality: 'fine', tree_supports: null };
    const list = { profiles: [profile], machine: null, max_model_bytes: 1, formats: ['stl'], mock: false };
    expect(SlicingProfileListSchema.safeParse(list).success).toBe(true);
    expect(isSlicingProfileList(list)).toBe(true);
    for (const wrong of [{ speed: 1 }, { quality: true }, { tree_supports: 'yes' }]) {
      const broken = { ...list, profiles: [{ ...profile, ...wrong }] };
      expect(SlicingProfileListSchema.safeParse(broken).success).toBe(false);
      expect(isSlicingProfileList(broken)).toBe(false);
    }
  });

  it('a list with the nozzle passes both, an older one without it too, a broken nozzle neither', () => {
    const lists = [
      profileList(NOZZLE_PROFILES['0.6'], { diameter_mm: 0.6, flow: 'standard', known: true }),
      profileList(NOZZLE_PROFILES['0.8'], { diameter_mm: 0.8, flow: 'high_flow', known: true }),
      profileList([], { diameter_mm: null, flow: null, known: false }),
      profileList(PROFILES),
    ];
    for (const list of lists) {
      expect(SlicingProfileListSchema.safeParse(list).success).toBe(true);
      expect(isSlicingProfileList(list)).toBe(true);
    }
    for (const nozzle of [
      { diameter_mm: 0, flow: null, known: true },
      { diameter_mm: 0.4, flow: null },
    ]) {
      const broken = { ...profileList([]), nozzle };
      expect(SlicingProfileListSchema.safeParse(broken).success).toBe(false);
      expect(isSlicingProfileList(broken)).toBe(false);
    }
    const sliced = { ...SLICING, nozzle: { diameter_mm: 0.4, flow: 'standard' } };
    expect(SlicingSchema.safeParse(sliced).success).toBe(true);
    expect(isSlicing(sliced)).toBe(true);
    expect(isSlicing({ ...SLICING, nozzle: { diameter_mm: '0.4', flow: null } })).toBe(false);
  });

  it('the profile list passes both', () => {
    const list = {
      profiles: PROFILES,
      machine: 'P2S 0.4 nozzle',
      max_model_bytes: 104857600,
      formats: ['stl'],
      mock: true,
    };
    expect(SlicingProfileListSchema.safeParse(list).success).toBe(true);
    expect(isSlicingProfileList(list)).toBe(true);
    const broken = { ...list, profiles: [{ ...PROFILES[0], layer_height_mm: 0 }] };
    expect(SlicingProfileListSchema.safeParse(broken).success).toBe(false);
    expect(isSlicingProfileList(broken)).toBe(false);
  });
});

describe('the guards of a bridge that slices 3MF projects', () => {
  const used = {
    ...SLICING.filament!,
    colours: [1, 3],
    spool_id: 7,
    target: null,
    grams: 12.5,
    purged_grams: 2,
  };
  const PLATE = { ...SLICING, plate: 2, filaments: [used], filament_changes: 4 };

  it('take its plate, filaments and changes, and refuse what they cannot be', () => {
    expect(SlicingSchema.safeParse(PLATE).success).toBe(true);
    expect(isSlicing(PLATE)).toBe(true);
    const broken = [
      { plate: 0 },
      { filaments: [{ ...used, colours: ['1'] }] },
      { filaments: [{ ...used, grams: -1 }] },
      { filaments: [{ ...used, target: { kind: 'shelf' } }] },
      { filament_changes: 1.5 },
    ];
    for (const change of broken) {
      expect(SlicingSchema.safeParse({ ...PLATE, ...change }).success, JSON.stringify(change)).toBe(false);
      expect(isSlicing({ ...PLATE, ...change }), JSON.stringify(change)).toBe(false);
    }
  });

  it('take the further models on the plate, also before the bridge knows their names', () => {
    const other = { file_id: 12, filename: 'foot.stl', copies: 2 };
    for (const others of [undefined, [], [other], [{ ...other, filename: null }]]) {
      expect(SlicingSchema.safeParse({ ...PLATE, others }).success).toBe(true);
      expect(isSlicing({ ...PLATE, others })).toBe(true);
    }
    for (const others of [null, [{ ...other, copies: 0 }], [{ file_id: 12, copies: 1 }], [7]]) {
      expect(SlicingSchema.safeParse({ ...PLATE, others }).success, JSON.stringify(others)).toBe(false);
      expect(isSlicing({ ...PLATE, others }), JSON.stringify(others)).toBe(false);
    }
  });

  it('take what it slices, and an older bridge without a word of it', () => {
    const old = { profiles: [], machine: 'P2S', max_model_bytes: 1, formats: ['stl'], mock: false };
    const list = { ...old, model_formats: ['stl', '3mf'], max_filaments: 4, max_copies: 100, max_models: 16 };
    for (const good of [old, list]) {
      expect(SlicingProfileListSchema.safeParse(good).success).toBe(true);
      expect(isSlicingProfileList(good)).toBe(true);
    }
    for (const change of [
      { model_formats: [3] },
      { max_filaments: 0 },
      { max_copies: 0 },
      { max_models: 0 },
    ]) {
      expect(SlicingProfileListSchema.safeParse({ ...list, ...change }).success).toBe(false);
      expect(isSlicingProfileList({ ...list, ...change })).toBe(false);
    }
  });
});

describe('reading the preview', () => {
  const SETTINGS = { url: 'https://bridge.example.net', token: 'b'.repeat(40) };
  /** A body of `chunks` chunks of 1 MiB, made only as they are read. */
  const endless = (chunks: number) => {
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent++ < chunks) controller.enqueue(chunk);
        else controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });
    return { body, cancelled: () => cancelled };
  };

  it('stops a body above the cap and cancels it', async () => {
    const big = endless(Infinity);
    const fetch = async () => new Response(big.body, { status: 200 });
    await expect(
      bridgeBytesRequest(SETTINGS, '/api/x', { fetch, maxBytes: 3 * 1024 * 1024 }),
    ).rejects.toMatchObject({ reason: 'too_large' });
    // The response passes the cancel on to its source a moment later.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(big.cancelled()).toBe(true);
  });

  it('refuses a preview larger than BLP_MAX_BYTES, and unpacks a gzipped one', async () => {
    const huge = endless(BLP_MAX_BYTES / (1024 * 1024) + 1);
    await expect(
      slicingApi.preview(SETTINGS, 's1', { fetch: async () => new Response(huge.body) }),
    ).rejects.toMatchObject({ reason: 'too_large' });

    const plain = new TextEncoder().encode('BLPV preview bytes');
    const gz = new Uint8Array(
      await new Response(new Blob([plain]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer(),
    );
    const bytes = await slicingApi.preview(SETTINGS, 's1', { fetch: async () => new Response(gz) });
    expect(new TextDecoder().decode(bytes)).toBe('BLPV preview bytes');
  });
});

describe('slicing again names the job to replace', () => {
  const SETTINGS = { url: 'https://bridge.example.net', token: 'b'.repeat(40) };
  const BODY = { request_id: 9, file_id: 1, profile_id: 'server:p', target: { kind: 'external' as const } };
  const recorder = (refuse = false) => {
    const sent: StartSlicingBody[] = [];
    const start = async (_settings: unknown, body: StartSlicingBody) => {
      sent.push(body);
      if (refuse) throw new Error('409 busy');
      return SLICING;
    };
    return { start, sent };
  };

  it('sends replaces_job_id in the start and nothing else (the bridge deletes the old job)', async () => {
    const { start, sent } = recorder();
    expect(await startSlicing(SETTINGS, BODY, 6, start)).toBe(SLICING);
    expect(sent).toEqual([{ ...BODY, replaces_job_id: 6 }]);
    expect(StartSlicingBodySchema.safeParse(sent[0]).success).toBe(true);
  });

  it('leaves the field out on a first slicing', async () => {
    const { start, sent } = recorder();
    await startSlicing(SETTINGS, BODY, null, start);
    expect(sent).toEqual([BODY]);
    expect('replaces_job_id' in sent[0]!).toBe(false);
  });

  it('a refused start is the only call: the old job stays the bridge’s', async () => {
    const { start, sent } = recorder(true);
    await expect(startSlicing(SETTINGS, BODY, 6, start)).rejects.toThrow('409 busy');
    expect(sent).toHaveLength(1);
  });

  it('a kept job arrives as a warning the guard and the schema take', () => {
    const kept: Slicing = {
      ...SLICING,
      replaces_job_id: 6,
      warnings: [
        { code: 'replaced_job_kept', message: 'The earlier job was released and stays.', detail: 'released' },
      ],
    };
    expect(SlicingSchema.safeParse(kept).success).toBe(true);
    expect(isSlicing(kept)).toBe(true);
    expect(isSlicing({ ...kept, replaces_job_id: 0 })).toBe(false);
    expect(SlicingSchema.safeParse({ ...kept, replaces_job_id: 0 }).success).toBe(false);
  });
});
