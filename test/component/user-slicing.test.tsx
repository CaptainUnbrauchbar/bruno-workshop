// Slicing for users in the client: the request's cards (the owner's slicings, the admin's "sliced by the requester –
// sliced"), the sheets of the person's slicing page (waiting in the server's line, the check with the cost),
// the filament picker and the defaults of the page. The API calls are replaced.
import { fireEvent, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { userSlicingApi } from '../../src/client/api/userSlicing';
import { FilamentPicker } from '../../src/client/components/slicing/FilamentPicker';
import { SlicingFailed } from '../../src/client/components/slicing/SlicingSheets';
import { UserSlicingCheck, UserSlicingProgress } from '../../src/client/components/slicing/UserSlicingSheets';
import {
  AdminSlicedCard,
  latestPerFile,
  OwnerSlicingCard,
} from '../../src/client/components/RequestSlicingCard';
import { catalogProfiles, defaultChoice, slicingToShow } from '../../src/client/pages/UserSlicingPage';
import { de } from '../../src/client/i18n/de';
import { BLP_MAX_BYTES } from '../../src/client/lib/blp';
import type { Spool } from '../../src/shared/schemas';
import type { SlicingCatalog, UserSlicing } from '../../src/shared/userSlicing';
import { renderApp, settle, useLanguage } from './harness';

const DONE: UserSlicing = {
  id: '6f1c0b1e-8a43-4b1f-9a0e-2d3c4b5a6f70',
  request_id: 2,
  file_id: 11,
  filename: 'clip.stl',
  plate: null,
  user_id: 3,
  status: 'done',
  status_since: '2026-12-21T14:05:00Z',
  created_at: '2026-12-21T14:03:00Z',
  ended_at: '2026-12-21T14:05:00Z',
  position: null,
  fetched_bytes: 1200,
  total_bytes: 1200,
  profile: { id: 'server:0.20mm Standard @BBL P2S', name: '0.20mm Standard @BBL P2S' },
  filament: { spool_id: 7, material: 'PETG', color_hex: '#1A1A1A', preset: 'Generic PETG' },
  filaments: [
    { colours: [], spool_id: 7, material: 'PETG', color_hex: '#1A1A1A', grams: 23.4, purged_grams: 0 },
  ],
  filament_changes: 0,
  rotate: { x: 0, y: 0, z: 0 },
  orient: false,
  copies: 1,
  others: [],
  nozzle: { diameter_mm: 0.4, flow: 'standard' },
  plate_type: 'textured_pei',
  result: {
    print_time_seconds: 4500,
    filament_grams: 23.4,
    support_grams: 0,
    filament_meters: 7.8,
    layer_count: 120,
    preview: true,
  },
  cost_eur: 0.51,
  error: null,
  warnings: [],
  job_id: 41,
  current: true,
  outdated: null,
};

const SPOOLS: Spool[] = [
  {
    id: 7,
    name: 'PETG Black',
    material: 'PETG',
    color_name: 'Black',
    color_hex: '#1A1A1A',
    manufacturer: 'eSUN',
    remaining_g: 930,
    price_per_kg: null,
    image_url: null,
  },
];

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('the pure parts', () => {
  it('shows per file the newest slicing under way or the current result', () => {
    const older = { ...DONE, id: 'a', current: false, status: 'done' as const };
    const failed = { ...DONE, id: 'b', file_id: 12, status: 'failed' as const, current: false, result: null };
    expect(latestPerFile([DONE, older, failed]).map((s) => s.id)).toEqual([DONE.id, 'b']);
    expect(slicingToShow([older, DONE], 11)?.id).toBe(DONE.id);
    expect(slicingToShow([DONE], 99)).toBeNull();
  });

  it('starts from the request’s spool, else a spool of its material, else the material', () => {
    expect(defaultChoice(SPOOLS, { spool_id: 7, material: 'PLA', color_hex: null })).toEqual({
      kind: 'spool',
      spool_id: 7,
    });
    expect(defaultChoice(SPOOLS, { spool_id: null, material: 'petg', color_hex: null })).toEqual({
      kind: 'spool',
      spool_id: 7,
    });
    expect(defaultChoice([], { spool_id: null, material: 'PLA', color_hex: '#FFFFFF' })).toEqual({
      kind: 'material',
      material: 'PLA',
      color_hex: '#FFFFFF',
    });
    expect(defaultChoice([], { spool_id: null, material: null, color_hex: null })).toBeNull();
  });

  it('takes the catalog’s presets as the server’s profiles', () => {
    const catalog = {
      profiles: [
        {
          id: 'server:x',
          name: 'x',
          layer_height_mm: 0.2,
          variant: 'standard',
          tree_supports: null,
          supports: false,
        },
      ],
    } as SlicingCatalog;
    expect(catalogProfiles(catalog)?.[0]).toMatchObject({ id: 'server:x', source: 'server', inherits: null });
  });
});

describe('the sheets', () => {
  it('says how many are ahead while it waits, and cancels', () => {
    const onCancel = vi.fn();
    renderApp(
      <UserSlicingProgress
        slicing={{ ...DONE, status: 'waiting', position: 3, result: null }}
        now={Date.parse('2026-12-21T14:05:42Z')}
        onCancel={onCancel}
        cancelling={false}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('2 slicings ahead of yours');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('shows time, grams and the cost, says an admin prints it, and offers again and discard', () => {
    useLanguage('de');
    const onAgain = vi.fn();
    const onDiscard = vi.fn();
    renderApp(
      <UserSlicingCheck
        slicing={{ ...DONE, outdated: 'spool_changed' }}
        filamentLabel="PETG Black"
        profileTitle="0,20 mm Standard"
        profileSupports={null}
        mock={false}
        waiting
        mine
        onAgain={onAgain}
        onDiscard={onDiscard}
        discarding={false}
      />,
    );
    expect(screen.getByText('1 h 15 min')).toBeTruthy();
    expect(screen.getByText(/0,51/)).toBeTruthy();
    expect(screen.getByText(/Ein Admin druckt es/)).toBeTruthy();
    expect(screen.getByText(/Filament des Auftrags hat sich seitdem geändert/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Neu slicen' }));
    fireEvent.click(screen.getByRole('button', { name: 'Verwerfen' }));
    expect(onAgain).toHaveBeenCalled();
    expect(onDiscard).toHaveBeenCalled();
  });

  it('makes the next plate the main thing to do, while there is one', () => {
    const next = { label: 'Go on with plate 2', onClick: vi.fn() };
    const check = (more: object) =>
      renderApp(
        <UserSlicingCheck
          slicing={DONE}
          filamentLabel="PETG Black"
          profileTitle="0.20 mm Standard"
          profileSupports={null}
          mock={false}
          waiting
          mine
          onAgain={vi.fn()}
          onDiscard={vi.fn()}
          discarding={false}
          {...more}
        />,
      );
    const main = () =>
      screen
        .getAllByRole('button')
        .filter((button) => button.className.includes('btn-primary'))
        .map((button) => button.textContent);
    const { unmount } = check({ next });
    expect(main()).toEqual(['Go on with plate 2']);
    expect(screen.getByText('This plate is ready: an admin prints it.')).toBeTruthy();
    expect(screen.getAllByRole('button')).toHaveLength(3);
    unmount();
    check({});
    expect(main()).toEqual(['Slice again']);
  });

  it('offers nothing to end a slicing somebody else started', () => {
    const { unmount } = renderApp(
      <UserSlicingCheck
        slicing={DONE}
        filamentLabel="PETG Black"
        profileTitle="0.20 mm Standard"
        profileSupports={null}
        mock={false}
        waiting
        mine={false}
        onAgain={vi.fn()}
        onDiscard={vi.fn()}
        discarding={false}
      />,
    );
    expect(screen.getByText(/an admin prints it/i)).toBeTruthy();
    expect(screen.queryAllByRole('button')).toEqual([]);
    unmount();
    for (const status of ['waiting', 'slicing'] as const) {
      const shown = renderApp(
        <UserSlicingProgress
          slicing={{ ...DONE, status, position: 1, result: null }}
          now={Date.parse('2026-12-21T14:05:42Z')}
          cancelling={false}
        />,
      );
      expect(screen.queryAllByRole('button')).toEqual([]);
      shown.unmount();
    }
  });

  it('says calmly that an admin sliced the model already', () => {
    useLanguage('de');
    const message = 'Ein Admin hat dieses Modell schon gesliced, du musst also nichts weiter tun.';
    renderApp(
      <SlicingFailed
        slicing={{ error: { code: 'sliced_by_admin', message, detail: null } }}
        calm={de.userSlicing.slicedByAdmin}
        onBack={vi.fn()}
      />,
    );
    expect(screen.getByRole('status').textContent).toContain('schon gesliced');
    expect(screen.getByText(message)).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByText(de.slicing.failed.title)).toBeNull();
  });

  it('picks a spool or a material', () => {
    const onChange = vi.fn();
    renderApp(<FilamentPicker spools={SPOOLS} value={null} onChange={onChange} />);
    fireEvent.click(screen.getByRole('radio', { name: /PETG Black/ }));
    fireEvent.click(screen.getByRole('radio', { name: 'PLA' }));
    expect(onChange.mock.calls).toEqual([
      [{ kind: 'spool', spool_id: 7 }],
      [{ kind: 'material', material: 'PLA', color_hex: null }],
    ]);
  });
});

describe('the request’s cards', () => {
  it('the owner sees the hint while nothing is sliced, then the result with its figures', async () => {
    const list = vi.spyOn(userSlicingApi, 'list').mockResolvedValue({ slicings: [] });
    const { unmount } = renderApp(
      <OwnerSlicingCard requestId={2} sliceable={[{ id: 11, filename: 'clip.stl' }]} />,
    );
    await settle();
    expect(screen.getByText(/You can slice your model yourself/)).toBeTruthy();
    unmount();
    list.mockResolvedValue({ slicings: [DONE] });
    renderApp(<OwnerSlicingCard requestId={2} sliceable={[]} />);
    await settle();
    const link = screen.getByRole('link', { name: /clip\.stl/ });
    expect(link.getAttribute('href')).toBe('/job/2/slice/11');
    expect(link.textContent).toContain('1 h 15 min · 23.4 g');
    expect(link.textContent).not.toMatch(/cop(y|ies)/);
  });

  it('name the further models on the plate, to the owner and to the admin who prints them', async () => {
    const others = [
      { file_id: 12, filename: 'foot.stl', copies: 2 },
      { file_id: 13, filename: 'lid.stl', copies: 1 },
    ];
    vi.spyOn(userSlicingApi, 'list').mockResolvedValue({ slicings: [{ ...DONE, others }] });
    renderApp(
      <>
        <OwnerSlicingCard requestId={2} sliceable={[]} />
        <AdminSlicedCard requestId={2} ownerId={3} />
      </>,
    );
    await settle();
    expect(screen.getAllByText(/1 copy · 1 h 15 min/)).toHaveLength(2);
    expect(screen.getAllByText('with 2 × foot.stl, 1 × lid.stl')).toHaveLength(2);
  });

  it('say how many copies the figures are for, to the owner and to the admin who prints them', async () => {
    vi.spyOn(userSlicingApi, 'list').mockResolvedValue({ slicings: [{ ...DONE, copies: 4 }] });
    renderApp(
      <>
        <OwnerSlicingCard requestId={2} sliceable={[]} />
        <AdminSlicedCard requestId={2} ownerId={3} />
      </>,
    );
    await settle();
    expect(screen.getAllByText(/4 copies · 1 h 15 min · 23\.4 g/)).toHaveLength(2);
  });

  it('the owner sees no failure when an admin sliced the model already, and no result whose job is gone', async () => {
    const byAdmin: UserSlicing = {
      ...DONE,
      id: '7a1c0b1e-8a43-4b1f-9a0e-2d3c4b5a6f71',
      plate: 2,
      filename: null,
      status: 'failed',
      result: null,
      job_id: null,
      current: false,
      error: { code: 'sliced_by_admin', message: 'x', detail: null },
    };
    const list = vi.spyOn(userSlicingApi, 'list').mockResolvedValue({ slicings: [byAdmin] });
    const { unmount } = renderApp(
      <OwnerSlicingCard requestId={2} sliceable={[{ id: 11, filename: 'clip.3mf' }]} />,
    );
    await settle();
    expect(screen.getByRole('link').textContent).toContain('already sliced');
    expect(screen.getByRole('link').textContent).toContain('Plate 2 · clip.3mf');
    expect(screen.getByRole('link').getAttribute('href')).toBe('/job/2/slice/11?plate=2');
    expect(screen.queryByText('failed')).toBeNull();
    unmount();
    list.mockResolvedValue({ slicings: [{ ...DONE, current: false }] });
    const { container } = renderApp(
      <>
        <OwnerSlicingCard requestId={2} sliceable={[]} />
        <AdminSlicedCard requestId={2} ownerId={3} />
      </>,
    );
    await settle();
    expect(container.textContent).toBe('');
  });

  it('the admin sees the requester’s sliced result, with the way to the queue, and discards it', async () => {
    vi.spyOn(userSlicingApi, 'list').mockResolvedValue({ slicings: [DONE] });
    const discard = vi.spyOn(userSlicingApi, 'discard').mockResolvedValue({ ...DONE, status: 'discarded' });
    renderApp(<AdminSlicedCard requestId={2} ownerId={3} />);
    await settle();
    expect(screen.getByText('Sliced by the requester')).toBeTruthy();
    // Not "ready to print": its spool may not be loaded.
    expect(screen.getByText('sliced')).toBeTruthy();
    expect(screen.queryByText(/ready to print/)).toBeNull();
    expect(screen.getByRole('link', { name: 'Print' }).getAttribute('href')).toBe('/admin/printer?tab=queue');
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await settle();
    expect(discard).toHaveBeenCalledWith(DONE.id);
  });

  it('the admin reads there, before the way to the queue, what became of the layout', async () => {
    const warnings = [
      { code: 'objects_arranged', message: 'The objects lie differently.', detail: null },
      { code: 'filament_preset_fallback', message: 'A general preset was used.', detail: null },
    ];
    vi.spyOn(userSlicingApi, 'list').mockResolvedValue({ slicings: [{ ...DONE, warnings }] });
    renderApp(<AdminSlicedCard requestId={2} ownerId={3} />);
    await settle();
    expect(screen.getByText('The objects lie differently.')).toBeTruthy();
    expect(screen.queryByText('A general preset was used.')).toBeNull();
    expect(screen.getByRole('link', { name: 'Show result' }).getAttribute('href')).toBe(
      '/admin/job/2/slice/11',
    );
  });

  it('the admin sees nothing of a result someone else sliced', async () => {
    vi.spyOn(userSlicingApi, 'list').mockResolvedValue({ slicings: [{ ...DONE, user_id: 1 }] });
    const { container } = renderApp(<AdminSlicedCard requestId={2} ownerId={3} />);
    await settle();
    expect(container.textContent).toBe('');
  });
});

describe('the preview’s download', () => {
  it('unpacks what the app sends, but never more than the viewer’s limit', async () => {
    const gzip = async (bytes: Uint8Array<ArrayBuffer>) =>
      new Uint8Array(
        await new Response(
          new Blob([bytes]).stream().pipeThrough(new CompressionStream('gzip')),
        ).arrayBuffer(),
      );
    const answer = (body: Uint8Array<ArrayBuffer>) =>
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(body, { status: 200 }));
    answer(await gzip(new TextEncoder().encode('BLPV small')));
    expect(new TextDecoder().decode(await userSlicingApi.preview(DONE.id))).toBe('BLPV small');
    // Zeros pack a thousandfold: a small file that would fill the memory.
    answer(await gzip(new Uint8Array(BLP_MAX_BYTES + 1)));
    await expect(userSlicingApi.preview(DONE.id)).rejects.toMatchObject({ reason: 'too_large' });
    // Packing and unpacking 64 MiB takes a few seconds, on a busy machine more than the usual limit.
  }, 30_000);
});
