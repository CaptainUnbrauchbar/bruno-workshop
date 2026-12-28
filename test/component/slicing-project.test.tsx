// A 3MF project on both slicing pages (docs/SLICING_3MF.md in the umbrella repo, section 8), with the example projects
// of the bridge read for real: the plates to choose from, a filament for every colour or everything in one, what is
// sent, what the result shows, and what is refused before anything is sent. The pages' hooks are replaced, the 3D
// view is only named (happy-dom has no WebGL).
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BridgeSlot } from '../../src/shared/bridge';
import type { Slicing } from '../../src/shared/bridgeSlicing';
import { exampleProject } from '../../src/shared/example-projects';
import { cube, model, project as projectOf } from '../unit/client/project/zip';
import type { UserSlicing } from '../../src/shared/userSlicing';
import { SlicingPage } from '../../src/client/pages/SlicingPage';
import { UserSlicingPage } from '../../src/client/pages/UserSlicingPage';
import { NOZZLE_PROFILES, profileList } from '../unit/client/nozzleProfiles';
import { IDLE, newQueryClient, REVISION, SETTINGS, settle, useLanguage } from './harness';

const state = vi.hoisted(() => ({
  filename: 'box.3mf',
  desktop: true,
  /** How many the request asks for. */
  quantity: 1,
  /** Further files of the request, by their names; their ids follow from 2 on. */
  more: [] as string[],
  /** The worker answers with the triangles of a plate once this is settled. */
  drawing: Promise.resolve(),
  profiles: {} as Record<string, unknown>,
  catalog: {} as Record<string, unknown>,
  slots: [] as unknown[],
  spools: [] as unknown[],
  slicings: [] as { id: string }[],
  start: null as unknown as ReturnType<typeof vi.fn>,
}));

const query = (data: unknown) => ({ data, isPending: false, isError: false, error: null });
const mutation = () => ({ mutate: vi.fn(), isPending: false });
const job = () => ({
  id: 9,
  title: 'Storage box',
  user_id: 3,
  user_name: 'Requester',
  status: 'queued',
  quantity: state.quantity,
  material: null,
  color_hex: null,
  spool_id: null,
  files: [state.filename, ...state.more].map((filename, index) => ({
    id: index + 1,
    kind: 'model',
    filename,
    url: `/api/files/${index + 1}/box`,
    size: 1000,
    deleted_at: filename.startsWith('gone') ? '2026-12-20T10:00:00Z' : null,
  })),
});

vi.mock('../../src/client/components/slicing/SlicingStage', () => ({
  default: ({ model, colors }: { model: { seeThrough: unknown[] }; colors: Record<number, string> }) => (
    <div data-testid="stage" data-colors={JSON.stringify(colors)} data-cut-outs={model.seeThrough.length} />
  ),
}));
vi.mock('../../src/client/lib/project', async (importOriginal) => {
  const { readProject } = await import('../../src/client/lib/project/read');
  const { plateModel } = await import('../../src/client/lib/project/geometry');
  return {
    ...(await importOriginal<typeof import('../../src/client/lib/project')>()),
    openProject: async (file: ArrayBuffer) => {
      const { project, shapes } = await readProject(new Uint8Array(file));
      const draw = async (plate: number) => {
        await state.drawing;
        return plateModel(shapes, plate, 100_000);
      };
      return { project, draw, measure: () => Promise.resolve(null) };
    },
  };
});
vi.mock('../../src/client/api/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/client/api/queries')>()),
  useJob: () => query(job()),
  useCurrentUser: () => ({ id: 3 }),
  useFilaments: () => query({ spools: state.spools }),
}));
vi.mock('../../src/client/api/inventory/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/client/api/inventory/queries')>()),
  useSpoolWeights: () => new Map(),
}));
vi.mock('../../src/client/api/bridgeQueries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/client/api/bridgeQueries')>()),
  useBridgeSettings: () => ({ settings: SETTINGS, revision: REVISION, save: vi.fn(), remove: vi.fn() }),
  useBridgePrinterLive: () => 'live',
  useBridgeHealth: () => query({ slicing: true }),
  useBridgePrinter: () => query({ ...IDLE, plate: { ...IDLE.plate, type: 'textured_plate' } }),
  useBridgePlug: () => query(undefined),
  useBridgeSlots: () => query({ slots: state.slots }),
  useBridgeQueueActions: () => ({ setPlateType: mutation() }),
}));
vi.mock('../../src/client/api/slicingQueries', () => ({
  useSlicingProfiles: () => query(state.profiles),
  useRequestSlicings: () => query({ slicings: state.slicings }),
  useSlicing: (_settings: unknown, _revision: number, id: string | null) =>
    query(state.slicings.find((entry) => entry.id === id)),
  useSlicingJobState: () => query('on_hold'),
  useSlicingPreview: () => query(undefined),
  useStartSlicing: () => ({ mutate: state.start, isPending: false }),
  useCancelSlicing: () => mutation(),
}));
vi.mock('../../src/client/api/userSlicing', () => ({
  useSlicingCatalog: () => query(state.catalog),
  useUserSlicings: () => query({ slicings: state.slicings }),
  useUserSlicing: (id: string | null) => query(state.slicings.find((entry) => entry.id === id)),
  useUserSlicingPreview: () => query(undefined),
  useStartUserSlicing: () => ({ mutate: state.start, isPending: false }),
  useCancelUserSlicing: () => mutation(),
  useDiscardUserSlicing: () => mutation(),
}));

const slot = (tray: number, name: string, material: string, color: string, spoolId: number) =>
  ({
    ams_id: 0,
    tray_id: tray,
    external: false,
    present: true,
    state: 11,
    in_use: false,
    reported: { tray_type: material, color_hex: color },
    assignment: null,
    spool: { id: spoolId, name, material, color_hex: color, quantity_g: 500 },
    unknown_bambu_spool: false,
  }) as unknown as BridgeSlot;
const spool = (id: number, material: string, colorName: string, color: string) => ({
  id,
  name: `${material} ${colorName}`,
  material,
  color_name: colorName,
  color_hex: color,
  manufacturer: null,
  remaining_g: 700,
  price_per_kg: null,
  image_url: null,
});

async function open(page: 'admin' | 'own', project: string | Uint8Array, search = '') {
  const file = new Uint8Array(typeof project === 'string' ? exampleProject(project) : project);
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(new Response(file)));
  render(
    <QueryClientProvider client={newQueryClient()}>
      <MemoryRouter initialEntries={[`/${page}/9/1${search}`]}>
        <Routes>
          <Route path="/admin/:id/:fileId" element={<SlicingPage />} />
          <Route path="/own/:id/:fileId" element={<UserSlicingPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 60));
  });
  await settle();
}

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
const colors = () => JSON.parse(screen.getByTestId('stage').dataset.colors!) as unknown;
const sent = () => {
  fireEvent.click(button('Slice'));
  return state.start.mock.lastCall![0] as { body: Record<string, unknown>; replaceJob: number | null };
};

beforeEach(() => {
  Object.assign(state, {
    filename: 'box.3mf',
    desktop: true,
    quantity: 1,
    more: [],
    drawing: Promise.resolve(),
    profiles: {
      ...profileList(NOZZLE_PROFILES['0.4']),
      model_formats: ['stl', '3mf'],
      max_filaments: 4,
      max_copies: 100,
      max_models: 3,
    },
    catalog: {
      connected: true,
      available: true,
      reason: null,
      profiles: [
        {
          id: 'server:0.20',
          name: '0.20mm Standard @BBL P2S',
          layer_height_mm: 0.2,
          supports: false,
          tree_supports: false,
          variant: 'standard',
        },
      ],
      nozzle: { diameter_mm: 0.4, flow: 'standard' },
      max_model_bytes: 1_000_000,
      model_formats: ['stl', '3mf'],
      max_filaments: 4,
      max_copies: 100,
      max_models: 3,
      mock: false,
      left_today: null,
    },
    slots: [
      slot(0, 'PLA White', 'PLA', '#FFFFFF', 7),
      slot(1, 'PLA Black', 'PLA', '#1A1A1A', 8),
      slot(2, 'PETG Black', 'PETG', '#101010', 9),
    ],
    spools: [
      spool(7, 'PLA', 'White', '#FFFFFF'),
      spool(8, 'PLA', 'Black', '#1A1A1A'),
      spool(12, 'PLA', 'Red', '#E00000'),
      spool(13, 'PETG', 'Red', '#E00000'),
    ],
    slicings: [],
    start: vi.fn(),
  });
  vi.stubGlobal(
    'matchMedia',
    (q: string) =>
      ({
        matches: state.desktop,
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
  return () => vi.unstubAllGlobals();
});

describe('a project on the admin’s slicing page', () => {
  it('offers the plates, and slices the chosen one', async () => {
    await open('admin', 'plates.3mf');
    const plates = within(screen.getByRole('radiogroup', { name: 'Plates in the project' })).getAllByRole(
      'radio',
    );
    expect(plates.map((entry) => entry.textContent)).toEqual(['Plate 11 object', 'Plate 23 objects']);
    expect(plates[0]!.getAttribute('aria-checked')).toBe('true');
    expect(screen.getByTestId('stage').dataset.cutOuts).toBe('1');
    expect(screen.getByText('Cut-out')).toBeTruthy();
    // One object: it can be turned. Several stay as their author laid them out.
    expect(screen.getByRole('button', { name: 'Auto' })).toBeTruthy();
    expect(sent().body).toMatchObject({ plate: 1, target: { kind: 'ams', unit: 0, slot: 0 } });
    expect(sent().body).not.toHaveProperty('rotate');
    fireEvent.click(plates[1]!);
    await settle();
    expect(screen.queryByRole('button', { name: 'Auto' })).toBeNull();
    expect(screen.queryByText('Cut-out')).toBeNull();
    const { body } = sent();
    expect(body).toMatchObject({ plate: 2 });
    expect(body).not.toHaveProperty('orient');
  });

  it('takes as many copies as the request asks for, and as many as are chosen', async () => {
    state.quantity = 3;
    await open('admin', 'cut-out.3mf');
    const copies = screen.getByRole('textbox', { name: 'Copies' }) as HTMLInputElement;
    expect(copies.value).toBe('3');
    expect(screen.getByText('requested: 3 · OrcaSlicer arranges them')).toBeTruthy();
    expect(sent().body).toMatchObject({ copies: 3 });
    fireEvent.click(button('One copy more'));
    expect(sent().body).toMatchObject({ copies: 4 });
    // Empty while a number is typed: the last one stands until then, and when the field is left.
    fireEvent.change(copies, { target: { value: '' } });
    expect(copies.value).toBe('');
    fireEvent.blur(copies);
    expect(copies.value).toBe('4');
    fireEvent.change(copies, { target: { value: '250' } });
    expect(copies.value).toBe('100');
    expect(button('One copy more').disabled).toBe(true);
    fireEvent.change(copies, { target: { value: '1' } });
    fireEvent.blur(copies);
    expect(button('One copy less').disabled).toBe(true);
    expect(sent().body).not.toHaveProperty('copies');
  });

  it('copies a plate with several objects as a whole, once unless chosen', async () => {
    state.quantity = 3;
    await open('admin', 'plates.3mf');
    fireEvent.click(screen.getByRole('radio', { name: /Plate 2/ }));
    await settle();
    expect((screen.getByRole('textbox', { name: 'Copies' }) as HTMLInputElement).value).toBe('1');
    expect(screen.getByText('requested: 3 · the whole plate each time')).toBeTruthy();
    fireEvent.click(button('One copy more'));
    expect(sent().body).toMatchObject({ plate: 2, copies: 2 });
  });

  it('offers no copies where the bridge takes one', async () => {
    state.quantity = 3;
    state.profiles = { ...(state.profiles as object), max_copies: undefined };
    await open('admin', 'cut-out.3mf');
    expect(screen.queryByRole('textbox', { name: 'Copies' })).toBeNull();
    expect(sent().body).not.toHaveProperty('copies');
  });

  it('shows no choice of plates for a single one, and a spool as for an STL for one colour', async () => {
    await open('admin', 'cut-out.3mf');
    expect(screen.queryByText('Plates in the project')).toBeNull();
    expect(screen.queryByRole('switch', { name: /one colour/ })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Spool' })).toBeTruthy();
    expect(screen.getByText('Settings of the author')).toBeTruthy();
  });

  it('proposes a filament for every colour, and lets the person choose another', async () => {
    await open('admin', 'painted.3mf');
    expect(button('Colour 1: PLA White. Change')).toBeTruthy();
    expect(button('Colour 2: PLA Black. Change')).toBeTruthy();
    // Not in the AMS: the spool on the shelf is much nearer than white and black.
    expect(button('Colour 3: PLA Red, not in the AMS. Change').textContent).toContain(
      'not in the AMS · 700 g',
    );
    expect(colors()).toMatchObject({ 1: '#FFFFFF', 2: '#1A1A1A', 3: '#E00000' });
    fireEvent.click(button(/^Colour 4: /));
    fireEvent.click(screen.getByRole('radio', { name: /A1.*PLA White/ }));
    expect(sent()).toMatchObject({
      replaceJob: null,
      body: {
        plate: 1,
        filaments: [
          { colour: 1, filament: { kind: 'slot', target: { kind: 'ams', unit: 0, slot: 0 } } },
          { colour: 2, filament: { kind: 'slot', target: { kind: 'ams', unit: 0, slot: 1 } } },
          { colour: 3, filament: { kind: 'spool', spool_id: 12 } },
          { colour: 4, filament: { kind: 'slot', target: { kind: 'ams', unit: 0, slot: 0 } } },
        ],
      },
    });
    expect(sent().body).not.toHaveProperty('target');
  });

  it('lets the other colours follow another material', async () => {
    await open('admin', 'two-colours.3mf');
    fireEvent.click(button(/^Colour 1: /));
    fireEvent.click(screen.getByRole('radio', { name: /PETG Red/ }));
    expect(button('Colour 1: PETG Red, not in the AMS. Change')).toBeTruthy();
    expect(button('Colour 2: PETG Black. Change')).toBeTruthy();
    expect(button('Slice').disabled).toBe(false);
  });

  it('prints in one colour at a tap of the switch', async () => {
    await open('admin', 'two-colours.3mf');
    const one = screen.getByRole('switch', { name: /Print in one colour/ });
    expect(one.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(one);
    expect(screen.queryByRole('button', { name: /^Colour 1/ })).toBeNull();
    const { body } = sent();
    expect(body).toMatchObject({ target: { kind: 'ams', unit: 0, slot: 0 } });
    expect(body).not.toHaveProperty('filaments');
    expect(colors()).toEqual({ 1: '#FFFFFF', 2: '#FFFFFF' });
  });

  it('allows only one colour where the painting cannot be read, or the printer takes one filament', async () => {
    await open('admin', 'painting-unreadable.3mf');
    const one = screen.getByRole('switch', { name: /cannot be read/ }) as HTMLButtonElement;
    expect(one.disabled).toBe(true);
    expect(one.getAttribute('aria-checked')).toBe('true');
    expect(sent().body).toHaveProperty('target');
  });

  it('says what is not taken over', async () => {
    await open('admin', 'modifier.3mf');
    expect(screen.getByText('Settings of single objects, parts or heights')).toBeTruthy();
  });

  it('says on the phone too what is not taken over, without opening a sheet', async () => {
    state.desktop = false;
    const colours =
      '<m:colorgroup id="9"><m:color color="#FF0000"/><m:color color="#0000FF"/></m:colorgroup>';
    const changes =
      '<custom_gcodes_per_layer><plate><plate_info id="1"/><layer top_z="2" type="1"/></plate></custom_gcodes_per_layer>';
    const file = projectOf(model(colours + cube(1), '<item objectid="1"/>'), {
      'Metadata/custom_gcode_per_layer.xml': changes,
    });
    for (const page of ['admin', 'own'] as const) {
      await open(page, file);
      expect(
        screen.getByText(
          'Not taken over: Colour changes or pauses at a layer · Colours that are not from Bambu Studio or OrcaSlicer',
        ),
      ).toBeTruthy();
      cleanup();
    }
  });

  it('takes the bodies of a plain 3MF that stand on each other as one object, which can be turned', async () => {
    await open('admin', 'stacked.3mf');
    expect(screen.getByRole('button', { name: 'Auto' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /\+45/ }));
    expect(sent().body).toMatchObject({ rotate: { x: 0, y: 0, z: 45 } });
  });

  it('slices nothing before the plate is shown: its turn would be lost', async () => {
    let drawn = () => {};
    state.drawing = new Promise((resolve) => (drawn = resolve));
    await open('admin', 'cut-out.3mf');
    expect(screen.queryByTestId('stage')).toBeNull();
    expect(button('Slice').disabled).toBe(true);
    drawn();
    await settle();
    expect(screen.getByTestId('stage')).toBeTruthy();
    expect(button('Slice').disabled).toBe(false);
  });

  it('refuses in the browser what the bridge would refuse', async () => {
    await open('admin', 'prusa.3mf');
    expect(screen.getByText('This project cannot be sliced here')).toBeTruthy();
    expect(screen.getByText(/Export it from PrusaSlicer as an STL/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Slice' })).toBeNull();
  });

  it('sends a sliced file to the queue', async () => {
    state.filename = 'box.gcode.3mf';
    await open('admin', 'sliced.3mf');
    expect(screen.getByText(/sliced already/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'To the queue' })).toBeTruthy();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('says that an older bridge slices no projects', async () => {
    state.profiles = { ...profileList(NOZZLE_PROFILES['0.4']) };
    await open('admin', 'cut-out.3mf');
    expect(screen.getByText('This bridge does not slice 3MF projects yet.')).toBeTruthy();
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  const DONE = {
    id: 'one',
    request_id: 9,
    file_id: 1,
    filename: 'box.3mf',
    plate: 2,
    status: 'done',
    status_since: '2026-12-22T14:05:00Z',
    profile: { id: 'server:0.20mm Standard @BBL P2S', name: '0.20mm Standard @BBL P2S' },
    target: { kind: 'ams', unit: 0, slot: 0 },
    spool_id: 7,
    filament: { preset: '', preset_source: '', filament_id: null, material: 'PLA', color_hex: '#FFFFFF' },
    filaments: [
      {
        colours: [1],
        target: { kind: 'ams', unit: 0, slot: 0 },
        spool_id: 7,
        material: 'PLA',
        color_hex: '#FFFFFF',
        grams: 520,
        purged_grams: 12.5,
      },
      {
        colours: [2],
        target: null,
        spool_id: 12,
        material: 'PLA',
        color_hex: '#E00000',
        grams: 8,
        purged_grams: 6,
      },
    ],
    filament_changes: 14,
    rotate: { x: 0, y: 0, z: 0 },
    orient: false,
    error: null,
    warnings: [],
    job_id: 77,
    result: {
      print_time_seconds: 9000,
      filament_grams: 528,
      support_grams: 0,
      filament_meters: 40,
      layer_count: 120,
      preview: false,
    },
  } as unknown as Slicing;

  it('shows what each filament takes, how much is purged, and goes on with the next plate', async () => {
    state.slicings = [DONE];
    await open('admin', 'plates.3mf');
    expect(screen.getByText('14 filament changes')).toBeTruthy();
    const rows = screen.getAllByRole('listitem').map((entry) => entry.textContent);
    expect(rows).toContain('A1PLA White520 g12.5 g of it purged');
    // The print cannot start before it is loaded.
    expect(rows).toContain('PLA Rednot in the AMS8 g6 g of it purged');
    // A1 holds 500 g.
    expect(screen.getByText('Spool runs short')).toBeTruthy();
    fireEvent.click(button('Go on with plate 1'));
    await settle();
    expect(screen.getByRole('radio', { name: /Plate 1/ }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: /Plate 2.*sliced/ })).toBeTruthy();
    // The result of the other plate stays.
    expect(sent()).toMatchObject({ replaceJob: null, body: { plate: 1 } });
    fireEvent.click(screen.getByRole('radio', { name: /Plate 2/ }));
    await settle();
    expect(sent()).toMatchObject({ replaceJob: 77, body: { plate: 2 } });
    fireEvent.click(button('Show result'));
    expect(screen.getByText('14 filament changes')).toBeTruthy();
  });

  const ARRANGED = { code: 'objects_arranged', message: 'The objects lie differently.', detail: null };
  const SET_DOWN = { code: 'objects_set_down', message: 'An object was set onto the bed.', detail: null };

  it('says before the release what became of the layout, and what was not taken over', async () => {
    state.slicings = [{ ...DONE, plate: 1, warnings: [SET_DOWN, ARRANGED] } as unknown as Slicing];
    await open('admin', 'modifier.3mf');
    const release = screen.getByRole('link', { name: 'Release in the queue' });
    for (const text of [SET_DOWN.message, ARRANGED.message, 'Settings of single objects, parts or heights'])
      expect(
        screen.getByText(text).compareDocumentPosition(release) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
  });

  it('finds a spool in the slot it was put into since', async () => {
    state.slicings = [DONE];
    state.slots = [
      slot(0, 'PLA White', 'PLA', '#FFFFFF', 7),
      slot(2, 'PLA Red', 'PLA', '#E00000', 12),
      slot(3, 'PLA Black', 'PLA', '#1A1A1A', 8),
    ];
    await open('admin', 'plates.3mf');
    expect(screen.queryByText('not in the AMS')).toBeNull();
    expect(screen.getAllByRole('listitem').map((entry) => entry.textContent)).toContain(
      'A3PLA Red8 g6 g of it purged',
    );
  });

  it('says it also of the one spool a person sliced for through the app', async () => {
    const { filaments, ...rest } = DONE;
    state.slicings = [
      { ...rest, target: null, spool_id: 12, filaments: [filaments![1]!], filament_changes: 0 } as Slicing,
    ];
    await open('admin', 'plates.3mf');
    expect(screen.getByText('PLA Red · not in the AMS')).toBeTruthy();
  });

  it('opens at the plate its address names', async () => {
    state.slicings = [DONE];
    await open('admin', 'plates.3mf', '?plate=1');
    expect(screen.getByRole('radio', { name: /Plate 1/ }).getAttribute('aria-checked')).toBe('true');
  });

  it('says how many copies fit, and offers that number in the set-up', async () => {
    const message = 'Only 16 of 40 copies fit on the plate.';
    const error = { code: 'copies_do_not_fit', message, detail: '16 of 40', exit_code: null };
    state.slicings = [
      {
        ...DONE,
        id: 'bad',
        plate: 1,
        copies: 40,
        status: 'failed',
        job_id: null,
        result: null,
        error,
      } as unknown as Slicing,
    ];
    await open('admin', 'plates.3mf', '?slicing=bad');
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByText(/OrcaSlicer says/)).toBeNull();
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button'));
    await settle();
    expect((screen.getByRole('textbox', { name: 'Copies' }) as HTMLInputElement).value).toBe('16');
  });

  it('says a refusal in the app’s own words, in German', async () => {
    useLanguage('de');
    state.slicings = [
      {
        ...DONE,
        id: 'bad',
        status: 'failed',
        job_id: null,
        result: null,
        error: { code: 'does_not_fit', message: 'x', detail: null, exit_code: null },
      } as unknown as Slicing,
    ];
    await open('admin', 'plates.3mf', '?slicing=bad');
    expect(screen.getByText(/Es liegt nicht alles auf der Druckplatte/)).toBeTruthy();
  });

  it.each([
    ['2', /Colour 2 left nothing.*Give it the same filament as the colour next to it/],
    ['2, 3', /Colours 2, 3 left nothing.*Give them the same filament as the colour next to them/],
    ['filaments not asked for: 3', /does not use the filaments as you chose them/],
  ])('says which colours are lost (%s) and the way out', async (detail, says) => {
    const error = { code: 'colours_lost', message: 'x', detail, exit_code: null };
    state.slicings = [
      { ...DONE, id: 'bad', status: 'failed', job_id: null, result: null, error } as unknown as Slicing,
    ];
    await open('admin', 'plates.3mf', '?slicing=bad');
    expect(screen.getByText(says)).toBeTruthy();
    // The numbers stand in the sentence: not once more below it.
    if (/^\d/.test(detail)) expect(within(screen.getByRole('alert')).queryByText(detail)).toBeNull();
  });

  it.each([
    ['a part of an unknown kind', /Simplify it in Bambu Studio or OrcaSlicer/, /PrusaSlicer/],
    ['a painted project of PrusaSlicer', /Export it from PrusaSlicer as an STL/, /Simplify/],
  ])('knows a way out where the bridge refuses %s', async (detail, says, not) => {
    state.slicings = [
      {
        ...DONE,
        id: 'bad',
        status: 'failed',
        job_id: null,
        result: null,
        error: { code: 'project_unsupported', message: 'x', detail, exit_code: null },
      } as unknown as Slicing,
    ];
    await open('admin', 'plates.3mf', '?slicing=bad');
    const text = screen.getByText(says).textContent!;
    expect(text).not.toMatch(not);
  });
});

describe('a project on a person’s own slicing page', () => {
  const body = () => {
    fireEvent.click(button('Slice'));
    return state.start.mock.lastCall![0] as Record<string, unknown>;
  };

  it('proposes spools of the workshop, not what is in the printer', async () => {
    await open('own', 'two-colours.3mf');
    fireEvent.click(button(/^Colour 1: /));
    expect(screen.queryByText('In the AMS')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: /PLA Red/ }));
    expect(screen.queryByText(/not in the AMS/)).toBeNull();
    expect(body()).toMatchObject({
      plate: 1,
      filaments: [
        { colour: 1, filament: { kind: 'spool', spool_id: 12 } },
        { colour: 2, filament: { kind: 'spool', spool_id: 8 } },
      ],
    });
  });

  it('sends how many copies the person wants', async () => {
    state.quantity = 2;
    await open('own', 'cut-out.3mf');
    expect(body()).toMatchObject({ copies: 2 });
    fireEvent.click(button('One copy less'));
    expect(body()).toMatchObject({ copies: 1 });
  });

  it('takes the project’s own colours in a material without spools', async () => {
    await open('own', 'two-colours.3mf');
    fireEvent.click(button(/^Colour 1: /));
    fireEvent.click(screen.getByRole('radio', { name: 'TPU' }));
    expect(body().filaments).toEqual([
      { colour: 1, filament: { kind: 'material', material: 'TPU', color_hex: '#FFFFFF' } },
      { colour: 2, filament: { kind: 'material', material: 'TPU', color_hex: '#000000' } },
    ]);
  });

  it('shows the result with purge and changes', async () => {
    state.slicings = [
      {
        id: 'mine',
        request_id: 9,
        file_id: 1,
        filename: 'box.3mf',
        plate: 1,
        user_id: 3,
        status: 'done',
        status_since: '2026-12-22T14:05:00Z',
        profile: { id: 'server:0.20', name: '0.20mm Standard @BBL P2S' },
        filament: { spool_id: 7, material: 'PLA', color_hex: '#FFFFFF', preset: null },
        filaments: [
          { colours: [1], spool_id: 7, material: 'PLA', color_hex: '#FFFFFF', grams: 20, purged_grams: 3 },
          { colours: [2], spool_id: null, material: 'PLA', color_hex: '#000000', grams: 5, purged_grams: 3 },
        ],
        filament_changes: 1,
        rotate: null,
        orient: false,
        copies: 1,
        others: [],
        result: {
          print_time_seconds: 3600,
          filament_grams: 25,
          support_grams: 0,
          filament_meters: 8,
          layer_count: 100,
          preview: false,
        },
        cost_eur: 0.6,
        error: null,
        warnings: [],
        job_id: 5,
        current: true,
        outdated: null,
      } as unknown as UserSlicing,
    ];
    await open('own', 'two-colours.3mf');
    expect(screen.getByText('1 filament change')).toBeTruthy();
    expect(screen.getAllByRole('listitem').map((entry) => entry.textContent)).toContain(
      'PLA White20 g3 g of it purged',
    );
    expect(screen.queryByRole('button', { name: /Go on with plate/ })).toBeNull();
  });

  it('tells a friend that a sliced project cannot be sliced again', async () => {
    await open('own', 'sliced.3mf');
    expect(screen.getByText(/ask the admin/)).toBeTruthy();
  });
});

describe.each(['admin', 'own'] as const)('further models on the plate, on the page of %s', (page) => {
  /** A box as an ASCII STL. */
  const STL = new TextEncoder().encode(
    `solid box\n${[
      [0, 0, 0, 10, 0, 0, 0, 10, 0],
      [0, 0, 0, 0, 10, 0, 0, 0, 10],
      [0, 0, 0, 0, 0, 10, 10, 0, 0],
      [10, 0, 0, 0, 0, 10, 0, 10, 0],
    ]
      .map(
        (c) =>
          `facet normal 0 0 1\nouter loop\n${[0, 3, 6].map((at) => `vertex ${c.slice(at, at + 3).join(' ')}`).join('\n')}\nendloop\nendfacet`,
      )
      .join('\n')}\nendsolid box\n`,
  );
  const openStl = (search = '') => open(page, STL, search);
  const body = () => {
    const call = sent() as unknown as Record<string, unknown>;
    return (page === 'admin' ? call.body : call) as Record<string, unknown>;
  };
  beforeEach(() => {
    Object.assign(state, {
      filename: 'pad.stl',
      quantity: 2,
      more: ['foot.stl', 'box.3mf', 'gone.stl', 'lid.stl', 'rim.stl'],
    });
  });

  it('each get a number, and go along with it', async () => {
    await openStl();
    expect(screen.getByRole('heading', { name: 'Add more models' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Copies of box.3mf' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Copies of gone.stl' })).toBeNull();
    expect(body()).not.toHaveProperty('others');

    const foot = screen.getByRole('textbox', { name: 'Copies of foot.stl' }) as HTMLInputElement;
    expect(foot.value).toBe('0');
    expect(button('One copy less of foot.stl').disabled).toBe(true);
    fireEvent.click(button('One copy more of foot.stl'));
    fireEvent.click(button('One copy more of foot.stl'));
    expect(body()).toMatchObject({ file_id: 1, copies: 2, others: [{ file_id: 2, copies: 2 }] });

    // No more pieces than the bridge takes, all of them together.
    fireEvent.change(foot, { target: { value: '250' } });
    expect(foot.value).toBe('99');
    const copies = screen.getByRole('textbox', { name: 'Copies' }) as HTMLInputElement;
    expect(copies.value).toBe('1');
    expect(button('One copy more').disabled).toBe(true);
    fireEvent.change(foot, { target: { value: '0' } });
    fireEvent.blur(foot);
    expect(copies.value).toBe('2');
    expect(body()).not.toHaveProperty('others');
  });

  it('are at most as many as the bridge takes', async () => {
    await openStl();
    fireEvent.click(button('One copy more of foot.stl'));
    fireEvent.click(button('One copy more of lid.stl'));
    expect(button('One copy more of rim.stl').disabled).toBe(true);
    expect(button('One copy more of lid.stl').disabled).toBe(false);
    fireEvent.click(button('One copy less of foot.stl'));
    expect(button('One copy more of rim.stl').disabled).toBe(false);
  });

  it('open from a row of the phone’s dock, which says how many there are', async () => {
    state.desktop = false;
    await openStl();
    fireEvent.click(button(/Add more models.*None/));
    fireEvent.click(button('One copy more of foot.stl'));
    fireEvent.click(button('One copy more of lid.stl'));
    fireEvent.click(button('One copy more of lid.stl'));
    expect(screen.getByText('2 models · 3 copies')).toBeTruthy();
  });

  it('say that OrcaSlicer lays all of them down with "Auto"', async () => {
    await openStl();
    expect(screen.getByText(/The other models lie as in their files/)).toBeTruthy();
    fireEvent.click(button('Auto'));
    expect(screen.getByText(/OrcaSlicer lays all models down itself/)).toBeTruthy();
  });

  it.each([
    ['the bridge takes one', { max_models: undefined }, ['foot.stl'], 'pad.stl'],
    ['the request has no other STL', {}, ['box.3mf'], 'pad.stl'],
  ])('are not offered when %s', async (_name, change, more, filename) => {
    Object.assign(state, { filename, more });
    state.profiles = { ...state.profiles, ...change };
    state.catalog = { ...state.catalog, ...change };
    await openStl();
    expect(button('Slice')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Add more models' })).toBeNull();
  });

  it('are not offered beside a project', async () => {
    Object.assign(state, { filename: 'cut-out.3mf', more: ['foot.stl'] });
    await open(page, 'cut-out.3mf');
    expect(button('Slice')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Add more models' })).toBeNull();
  });
});
