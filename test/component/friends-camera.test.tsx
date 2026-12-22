// The camera for people who are not admins (camera for friends): the Realtime player in the shared camera frame
// (the chip, the spinner, “Try now”; `denied` hides it), the camera on the page of an own request with the colour of
// the filament, the Camera page (never the name of someone else's request), and the Camera tab in the navigation.
// The Realtime player and the status call are replaced: the test says which state the player reports.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cameraApi } from '../../src/client/api/camera';
import { api, type JobWithMachine } from '../../src/client/api/client';
import { queryKeys } from '../../src/client/api/queries';
import { AppShell } from '../../src/client/components/AppShell';
import { RealtimeCamera } from '../../src/client/components/camera/RealtimeCamera';
import { RequestCamera } from '../../src/client/components/camera/RequestCamera';
import type { RealtimeCameraOptions } from '../../src/client/lib/realtimeCamera';
import type { ProgressView } from '../../src/client/lib/requestProgress';
import { CameraPage } from '../../src/client/pages/CameraPage';
import type { Permission } from '../../src/shared/permissions';
import type { CameraStatus } from '../../src/shared/realtimeCamera';
import type { SessionUser } from '../../src/shared/schemas';
import { newQueryClient, renderApp, settle } from './harness';

const player = vi.hoisted(() => ({
  starts: [] as { video: HTMLVideoElement; options: RealtimeCameraOptions }[],
  stops: 0,
  status: null as CameraStatus | null,
}));

vi.mock('../../src/client/lib/realtimeCamera', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  startRealtimeCamera: (video: HTMLVideoElement, options: RealtimeCameraOptions) => {
    player.starts.push({ video, options });
    options.onState('connecting');
    return () => {
      player.stops += 1;
    };
  },
}));

// The service worker's update prompt needs Vite's virtual module; the shell's navigation does not.
vi.mock('../../src/client/components/AppBanners', () => ({
  OfflineBanner: () => null,
  UpdatePrompt: () => null,
}));

beforeEach(() => {
  player.starts = [];
  player.stops = 0;
  player.status = null;
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
  Object.defineProperty(document, 'fullscreenEnabled', { value: false, configurable: true });
  vi.spyOn(cameraApi, 'status').mockImplementation(async () => {
    if (!player.status) throw new Error('no status');
    return player.status;
  });
  return () => vi.unstubAllGlobals();
});

const lastStart = () => {
  const start = player.starts.at(-1);
  if (!start) throw new Error('the player did not start');
  return start;
};
/** The player reports a state. */
const report = (state: Parameters<RealtimeCameraOptions['onState']>[0]) =>
  act(() => lastStart().options.onState(state));
const frame = () => screen.queryByRole('group', { name: 'Live picture of the printer' });
const chip = () => frame()?.querySelector('.camera-chip .led')?.textContent;

const user = (role: 'user' | 'admin', ...permissions: Permission[]): SessionUser => ({
  id: role === 'admin' ? 1 : 3,
  name: role === 'admin' ? 'Admin' : 'Max',
  role,
  permissions,
});

describe('the Realtime camera in the shared frame', () => {
  it('connects with the scope and the phone’s quality, shows the spinner, then [live] with full screen', async () => {
    renderApp(<RealtimeCamera scope={{ kind: 'request', requestId: 7 }} />);
    expect(lastStart().options.scope).toEqual({ kind: 'request', requestId: 7 });
    expect(lastStart().options.quality).toBe('720p');
    expect(lastStart().video.tagName).toBe('VIDEO');
    expect(chip()).toBe('connecting');
    expect(within(frame()!).getByRole('status')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();

    report('waiting');
    expect(chip()).toBe('waiting');
    expect(within(frame()!).getByRole('status')).toBeTruthy();

    report('live');
    expect(chip()).toBe('live');
    expect(frame()!.querySelector('.camera-live')).not.toBeNull();
    expect(within(frame()!).queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeTruthy();
  });

  it('an error shows a line and “Try now”, which connects again', () => {
    renderApp(<RealtimeCamera scope={{ kind: 'printer' }} />);
    report('error');
    expect(screen.getByText('No picture right now')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try now' }));
    expect(player.stops).toBe(1);
    expect(player.starts).toHaveLength(2);
    expect(chip()).toBe('connecting');
  });

  it('denied hides the camera and closes the connection; a fallback stands in when given', () => {
    const { unmount } = renderApp(
      <RealtimeCamera scope={{ kind: 'printer' }} fallback={<p>refused here</p>} />,
    );
    report('denied');
    expect(frame()).toBeNull();
    expect(screen.getByText('refused here')).toBeTruthy();
    expect(player.stops).toBe(1);
    expect(player.starts).toHaveLength(1);
    unmount();
  });

  it('says below the picture that the viewer’s name is shown at the printer, not where the camera is refused', () => {
    renderApp(<RealtimeCamera scope={{ kind: 'printer' }} />);
    const line = 'While you watch, your name is shown at the printer.';
    expect(screen.getByText(line)).toBeTruthy();
    report('live');
    expect(screen.getByText(line)).toBeTruthy();
    report('denied');
    expect(screen.queryByText(line)).toBeNull();
  });

  it('closes when the page is hidden and the component goes', () => {
    const { unmount } = renderApp(<RealtimeCamera scope={{ kind: 'printer' }} />);
    act(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(player.stops).toBe(1);
    act(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(player.starts).toHaveLength(2);
    unmount();
    expect(player.stops).toBe(2);
  });
});

const PRINTING: ProgressView = {
  phase: 'printing',
  percent: 64,
  layer: { current: 76, total: 120 },
  remainingMinutes: 80,
  expectedEndAt: '2026-12-21T16:20:00Z',
  reportedAt: '2026-12-21T15:00:00Z',
  plate: null,
  platesDone: 0,
};
const job = (overrides: Partial<JobWithMachine> = {}) =>
  ({
    id: 7,
    user_id: 3,
    printer: '3d',
    status: 'printing',
    finished_at: null,
    ...overrides,
  }) as JobWithMachine;

const STATUS: CameraStatus = {
  state: 'printing',
  percent: 64,
  layer: 76,
  total_layers: 120,
  remaining_minutes: 80,
  expected_end_at: '2026-12-21T16:20:00Z',
  filament_hex: '#D9822B',
  own_request_id: 7,
  live: true,
  captured_at: '2026-12-21T14:59:50Z',
  updated_at: '2026-12-21T14:59:52Z',
  stale: false,
};

describe('the camera on the page of an own request', () => {
  it('stands above the progress card for the owner with camera.own, with the filament’s colour', async () => {
    player.status = STATUS;
    renderApp(<RequestCamera job={job()} user={user('user', 'camera.own')} progress={PRINTING} />);
    await settle();
    expect(frame()).not.toBeNull();
    expect(lastStart().options.scope).toEqual({ kind: 'request', requestId: 7 });
    const card = screen.getByRole('region', { name: 'Print' });
    expect(frame()!.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(card).getByText('Filament')).toBeTruthy();
    expect(within(card).getByText('#D9822B')).toBeTruthy();
  });

  it('no colour when the printing request is another one', async () => {
    player.status = { ...STATUS, own_request_id: 9 };
    renderApp(<RequestCamera job={job()} user={user('user', 'camera.own')} progress={PRINTING} />);
    await settle();
    expect(screen.queryByText('Filament')).toBeNull();
  });

  it('nothing but the card without the permission, on someone else’s request, and for admins', () => {
    for (const [viewer, request] of [
      [user('user'), job()],
      [user('user', 'camera.own'), job({ user_id: 4 })],
      [user('admin'), job({ user_id: 1 })],
    ] as const) {
      const { unmount } = renderApp(<RequestCamera job={request} user={viewer} progress={PRINTING} />);
      expect(frame()).toBeNull();
      expect(screen.getByRole('region', { name: 'Print' })).toBeTruthy();
      unmount();
    }
    expect(player.starts).toHaveLength(0);
  });

  it('stays ten minutes after the print ended, then goes', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(Date.parse('2026-12-21T15:00:00Z'));
    const done = job({ status: 'done', finished_at: '2026-12-21T14:52:00Z' });
    renderApp(<RequestCamera job={done} user={user('user', 'camera.own')} progress={null} />);
    expect(frame()).not.toBeNull();
    act(() => vi.advanceTimersByTime(2 * 60_000 + 100));
    expect(frame()).toBeNull();
  });

  it('denied hides the camera; the progress card stays', () => {
    renderApp(<RequestCamera job={job()} user={user('user', 'camera.own')} progress={PRINTING} />);
    report('denied');
    expect(frame()).toBeNull();
    expect(screen.getByRole('region', { name: 'Print' })).toBeTruthy();
  });
});

function signedIn(viewer: SessionUser) {
  const queryClient = newQueryClient();
  queryClient.setQueryData(queryKeys.auth, {
    authenticated: true,
    user: viewer,
    setup_required: false,
    language: null,
  });
  vi.spyOn(api, 'myJobs').mockResolvedValue({
    jobs: [],
    queues: { '3d': { waiting: 0, printing: 0 }, paper: { waiting: 0, printing: 0 } },
  });
  vi.spyOn(api, 'allJobs').mockResolvedValue({
    jobs: [],
    queues: { '3d': { waiting: 0, printing: 0 }, paper: { waiting: 0, printing: 0 } },
  });
  return queryClient;
}

describe('the Camera page', () => {
  const page = (viewer: SessionUser) => renderApp(<CameraPage />, signedIn(viewer));

  it('someone else’s print: the figures and that a print runs, never whose or what', async () => {
    player.status = { ...STATUS, own_request_id: null };
    page(user('user', 'camera.always'));
    await settle();
    expect(lastStart().options.scope).toEqual({ kind: 'printer' });
    const card = screen.getByRole('region', { name: 'Printer' });
    expect(within(card).getByText('printing')).toBeTruthy();
    expect(within(card).getByText('76 / 120')).toBeTruthy();
    expect(screen.getByText('A print is running.')).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Open request' })).toBeNull();
  });

  it('the viewer’s own print links to the request', async () => {
    player.status = STATUS;
    page(user('user', 'camera.always'));
    await settle();
    expect(screen.getByText('Your request is printing.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open request' }).getAttribute('href')).toBe('/job/7');
  });

  it('idle: the state word and one line', async () => {
    player.status = { ...STATUS, state: 'idle', percent: null, own_request_id: null };
    page(user('user', 'camera.always'));
    await settle();
    const card = screen.getByRole('region', { name: 'Printer' });
    expect(within(card).getByText('idle')).toBeTruthy();
    expect(within(card).getByText('No print running.')).toBeTruthy();
  });

  it('old values: “no signal” and the last report, no figures and no word of a running print', async () => {
    player.status = { ...STATUS, stale: true };
    page(user('user', 'camera.always'));
    await settle();
    const card = screen.getByRole('region', { name: 'Printer' });
    expect(within(card).getByText('no signal')).toBeTruthy();
    expect(within(card).getByText(/^No current values from the printer\. Last report /)).toBeTruthy();
    expect(screen.queryByText('76 / 120')).toBeNull();
    expect(screen.queryByText('Your request is printing.')).toBeNull();
  });

  it('denied: a line in the camera’s place, the status stays', async () => {
    player.status = { ...STATUS, own_request_id: null };
    page(user('user', 'camera.always'));
    await settle();
    report('denied');
    expect(frame()).toBeNull();
    expect(screen.getByText('The camera is not available')).toBeTruthy();
    expect(screen.getByRole('region', { name: 'Printer' })).toBeTruthy();
  });
});

describe('the Camera tab', () => {
  function shell(viewer: SessionUser, path = '/') {
    const router = createMemoryRouter(
      [
        {
          element: <AppShell />,
          children: [
            { path: '/', element: <p>home</p> },
            { path: '/camera', element: <p>camera page</p> },
          ],
        },
      ],
      { initialEntries: [path] },
    );
    render(
      <QueryClientProvider client={signedIn(viewer)}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
  }
  const phoneTabs = () =>
    within(screen.getAllByRole('navigation', { name: 'Main navigation' })[1]!)
      .getAllByRole('link')
      .map((link) => link.textContent);

  it('camera.always: the tab on the phone and in the rail; five tabs with “New” and the inventory', async () => {
    shell(user('user', 'jobs.3d', 'camera.always', 'inventory.part'));
    await settle();
    expect(phoneTabs()).toEqual(['Mine', '+New', 'Inventory', 'Camera', 'More']);
    const rail = within(screen.getAllByRole('navigation', { name: 'Main navigation' })[0]!);
    expect(rail.getByRole('link', { name: 'Camera' }).getAttribute('href')).toBe('/camera');
  });

  it('no tab with camera.own alone, nor for admins', async () => {
    shell(user('user', 'camera.own'));
    await settle();
    expect(phoneTabs()).not.toContain('Camera');
  });

  it('no tab for admins', async () => {
    shell(user('admin'));
    await settle();
    expect(phoneTabs()).not.toContain('Camera');
  });

  it('the page without camera.always: the notice instead', async () => {
    shell(user('user', 'camera.own'), '/camera');
    await settle();
    expect(screen.queryByText('camera page')).toBeNull();
    expect(screen.getByText('No camera access')).toBeTruthy();
  });
});
