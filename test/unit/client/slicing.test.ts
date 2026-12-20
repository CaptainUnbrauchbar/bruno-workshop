import { describe, expect, it } from 'vitest';
import type { BridgeSlot } from '../../../src/shared/bridge';
import {
  SlicingListSchema,
  SlicingProfileListSchema,
  SlicingSchema,
  type Slicing,
  type SlicingProfile,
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
  type StartSlicingCalls,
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
  qualityWordOf,
  quatOfRotation,
  rememberedProfileId,
  rememberProfile,
  rotateVector,
  rotationOf,
  searchProfiles,
  secondsSince,
  slicingToResume,
  speedOf,
  spoolRunsShort,
  stepState,
  turnModel,
  type ChoiceStore,
  type Quat,
  type SpoolOption,
  type Vec3,
} from '../../../src/client/lib/slicing';
import { faceCandidates, faceExtent, flatFaces, liesDown } from '../../../src/client/lib/slicingFaces';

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

describe('profile facets', () => {
  it('reads the speed from the name, else from the inherited system preset', () => {
    expect(speedOf(PROFILES[0]!)).toBe('high_quality');
    expect(speedOf(PROFILES[1]!)).toBe('standard');
    expect(speedOf(PROFILES[6]!)).toBe('standard');
    expect(speedOf(PROFILES[7]!)).toBe('high_quality');
    expect(speedOf(own('Plain', 0.2, null))).toBeNull();
  });

  it('reads the quality word after the layer height', () => {
    expect(qualityWordOf('0.16mm Fine - High Quality speed')).toBe('fine');
    expect(qualityWordOf('0.08mm Extra Fine @BBL P2S')).toBe('extra_fine');
    expect(qualityWordOf('0.28mm Extra Draft - Standard speed')).toBe('extra_draft');
    expect(qualityWordOf('My own profile')).toBeNull();
  });

  it('builds the grid from the server presets only', () => {
    const grid = facetGrid(PROFILES);
    expect(grid.layers.map((l) => l.mm)).toEqual([0.16, 0.2, 0.24]);
    expect(grid.layers.map((l) => l.word)).toEqual(['fine', 'standard', 'draft']);
    expect(grid.speeds).toEqual(['standard', 'high_quality']);
    expect(grid.supportsToggle).toBe(true);
  });

  it('finds the server preset of a set of facets, or none', () => {
    expect(facetProfile(PROFILES, { layerMm: 0.2, speed: 'high_quality', supports: true })?.name).toBe(
      '0.20mm Standard - High Quality speed - tree supports',
    );
    expect(facetProfile(PROFILES, { layerMm: 0.16, speed: 'high_quality', supports: true })).toBeNull();
  });

  it('starts at 0.20 mm, High Quality, tree supports, or at what was used last', () => {
    expect(facetsFor(PROFILES, null)).toEqual({ layerMm: 0.2, speed: 'high_quality', supports: true });
    expect(defaultProfile(PROFILES, null)?.name).toBe('0.20mm Standard - High Quality speed - tree supports');
    expect(defaultProfile(PROFILES, 'desktop:Vase')?.name).toBe('Vase');
    expect(defaultProfile(PROFILES, 'server:gone')?.name).toBe(
      '0.20mm Standard - High Quality speed - tree supports',
    );
    expect(defaultProfile([], null)).toBeNull();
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

  it('merges the triangles of a face and sorts by area', () => {
    const index = flatFaces(box);
    expect(index.faces).toHaveLength(6);
    expect(index.faces[0]!.area).toBeCloseTo(800, 3);
    expect(index.faces[5]!.area).toBeCloseTo(200, 3);
    expect(index.faceOfTriangle).toHaveLength(12);
  });

  it('offers the largest faces that do not already lie down', () => {
    const index = flatFaces(box);
    const down = index.faces.findIndex((f) => liesDown(f, IDENTITY));
    expect(down).toBeGreaterThanOrEqual(0);
    const candidates = faceCandidates(index, IDENTITY, 3);
    expect(candidates).not.toContain(down);
    expect(candidates).toHaveLength(3);
    const [w, h] = faceExtent(box, index.faces[candidates[0]!]!, IDENTITY);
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

describe('slicing again replaces the held job only after the start', () => {
  const SETTINGS = { url: 'https://bridge.example.net', token: 'b'.repeat(40) };
  const BODY = { request_id: 9, file_id: 1, profile_id: 'server:p', target: { kind: 'external' as const } };
  const calls = (options: { refuse?: boolean; job?: { status: string; on_hold: boolean } | null } = {}) => {
    const log: string[] = [];
    const fake: StartSlicingCalls = {
      start: async () => {
        log.push('start');
        if (options.refuse) throw new Error('409 busy');
        return SLICING;
      },
      job: async (_s, id) => {
        log.push(`job ${id}`);
        if (options.job === null) throw new Error('404');
        return options.job ?? { status: 'QUEUED', on_hold: true };
      },
      deleteJob: async (_s, id) => void log.push(`delete ${id}`),
    };
    return { fake, log };
  };

  it('starts first, then deletes the previous held job', async () => {
    const { fake, log } = calls();
    expect(await startSlicing(SETTINGS, BODY, 6, fake)).toBe(SLICING);
    expect(log).toEqual(['start', 'job 6', 'delete 6']);
  });

  it('keeps the previous job when the bridge refuses the start', async () => {
    const { fake, log } = calls({ refuse: true });
    await expect(startSlicing(SETTINGS, BODY, 6, fake)).rejects.toThrow('409 busy');
    expect(log).toEqual(['start']);
  });

  it('keeps a job that was released since, and copes with one that is gone', async () => {
    const released = calls({ job: { status: 'QUEUED', on_hold: false } });
    await startSlicing(SETTINGS, BODY, 6, released.fake);
    expect(released.log).toEqual(['start', 'job 6']);
    const gone = calls({ job: null });
    await startSlicing(SETTINGS, BODY, 6, gone.fake);
    expect(gone.log).toEqual(['start', 'job 6']);
  });

  it('touches no job on a first slicing', async () => {
    const { fake, log } = calls();
    await startSlicing(SETTINGS, BODY, null, fake);
    expect(log).toEqual(['start']);
  });
});
