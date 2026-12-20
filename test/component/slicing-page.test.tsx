// The slicing view as a page (AP-61): which state it shows for the bridge's profile list. A bridge that does not know
// the printer's nozzle has no printer preset either (`machine: null`): the page then shows the set-up with the nozzle
// unknown and "Slice" off, not the page for a server without presets. The page's hooks are replaced; the model's
// download never answers, so no 3D view is drawn.
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Job } from '../../src/shared/schemas';
import type { SlicingProfileList } from '../../src/shared/bridgeSlicing';
import { SlicingPage } from '../../src/client/pages/SlicingPage';
import { NOZZLE_PROFILES, profileList } from '../unit/client/nozzleProfiles';
import { IDLE, newQueryClient, REVISION, SETTINGS, settle, useLanguage } from './harness';

const state = vi.hoisted(() => ({ profiles: null as unknown }));

const query = (data: unknown) => ({ data, isPending: false, isError: false });
const mutation = () => ({ mutate: vi.fn(), isPending: false });

const JOB = {
  id: 9,
  title: 'Headphone hook',
  user_name: 'Requester',
  color_hex: null,
  files: [{ id: 1, filename: 'hook.stl', url: '/api/files/1/hook.stl', size: 1000, deleted_at: null }],
} as unknown as Job;

vi.mock('../../src/client/api/queries', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../src/client/api/queries')>()),
  useJob: () => ({ data: JOB, isPending: false }),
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
  useBridgePrinter: () => query(IDLE),
  useBridgePlug: () => query(undefined),
  useBridgeSlots: () => query(undefined),
  useBridgeQueueActions: () => ({ setPlateType: mutation() }),
}));
vi.mock('../../src/client/api/slicingQueries', () => ({
  useSlicingProfiles: () => query(state.profiles),
  useRequestSlicings: () => query({ slicings: [] }),
  useSlicing: () => query(undefined),
  useSlicingJobState: () => query(undefined),
  useSlicingPreview: () => query(undefined),
  useStartSlicing: () => mutation(),
  useCancelSlicing: () => mutation(),
}));

function renderPage() {
  return render(
    <QueryClientProvider client={newQueryClient()}>
      <MemoryRouter initialEntries={['/admin/job/9/slice/1']}>
        <Routes>
          <Route path="/admin/job/:id/slice/:fileId" element={<SlicingPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const sliceButton = () => screen.getByRole('button', { name: 'Slice' }) as HTMLButtonElement;

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    (q: string) =>
      ({
        matches: false,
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
  vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise<Response>(() => {}));
  return () => vi.unstubAllGlobals();
});

describe('SlicingPage', () => {
  it('shows the set-up with the nozzle unknown when the bridge has no preset for want of a nozzle', async () => {
    const list: SlicingProfileList = {
      ...profileList([]),
      machine: null,
      nozzle: { diameter_mm: null, flow: null, known: false },
    };
    state.profiles = list;
    renderPage();
    await settle();
    expect(screen.queryByText(/no printer preset/)).toBeNull();
    expect(screen.getByText('unknown')).toBeTruthy();
    expect(screen.getByText(/switch the printer on once/)).toBeTruthy();
    expect(screen.getByText('No profiles')).toBeTruthy();
    expect(sliceButton().disabled).toBe(true);
  });

  it('shows the diameter of a nozzle whose kind it cannot read, in German', async () => {
    useLanguage('de');
    state.profiles = {
      ...profileList([]),
      machine: null,
      nozzle: { diameter_mm: 0.4, flow: null, known: false },
    } satisfies SlicingProfileList;
    renderPage();
    await settle();
    expect(screen.queryByText(/kein Druckerprofil/)).toBeNull();
    expect(screen.getByText('0,4 mm')).toBeTruthy();
    expect(screen.getByText('Art unbekannt')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Slicen' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('still blocks a known nozzle the server has no preset for', async () => {
    state.profiles = {
      ...profileList(NOZZLE_PROFILES['0.4']),
      machine: null,
      nozzle: { diameter_mm: 0.4, flow: 'standard', known: true },
    } satisfies SlicingProfileList;
    renderPage();
    await settle();
    expect(screen.getByText('The server has no printer preset: nothing can be sliced.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Slice' })).toBeNull();
  });

  it('blocks a bridge before the nozzle’s profiles that has no preset', async () => {
    state.profiles = { ...profileList(NOZZLE_PROFILES['0.4']), machine: null, nozzle: undefined };
    renderPage();
    await settle();
    expect(screen.getByText('The server has no printer preset: nothing can be sliced.')).toBeTruthy();
  });

  it('names the preset in the dock, with the nozzle', async () => {
    state.profiles = profileList(NOZZLE_PROFILES['0.6'], { diameter_mm: 0.6, flow: 'standard', known: true });
    renderPage();
    await settle();
    expect(screen.getByText('0.24 mm Balanced Quality')).toBeTruthy();
    expect(screen.getByText('0.6 mm')).toBeTruthy();
    expect(screen.queryByText(/@BBL P2S|\(server\)/)).toBeNull();
  });
});
