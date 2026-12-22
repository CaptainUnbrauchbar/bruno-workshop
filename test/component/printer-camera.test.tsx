// The printer's camera view (AP-15): the chip and the line in the frame for every phase of the connection, the
// retry, the places the view takes (card, compact box, the sheet's bare frame), and that the connection closes with
// the page. The bridge's calls and go2rtc's player are replaced: the test is the player, and says when a picture
// plays or the relay closes.
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { BridgeError, bridgeApi } from '../../src/client/api/bridge';
import { bridgeKeys } from '../../src/client/api/bridgeQueries';
import { queryKeys } from '../../src/client/api/queries';
import { getT } from '../../src/client/i18n';
import { PrinterCamera } from '../../src/client/components/printer/PrinterCamera';
import type { CameraPlayerHooks } from '../../src/client/lib/printerCamera';
import {
  CAMERA_CLOSE,
  CAMERA_DESKTOP_MEDIA,
  CAMERA_QUALITY_SETTLE_MS,
  CAMERA_RETRY_GAP_MS,
} from '../../src/client/lib/printerCamera';
import type { PrinterSnapshot } from '../../src/shared/bridge';
import {
  CATALOGS,
  newQueryClient,
  PRINTING,
  renderApp,
  REVISION,
  SETTINGS,
  settle,
  useLanguage,
} from './harness';

const player = vi.hoisted(() => ({
  hooks: null as CameraPlayerHooks | null,
  open: vi.fn<(url: string) => void>(),
  close: vi.fn<() => void>(),
  created: 0,
}));

vi.mock('../../src/client/components/printer/cameraPlayer', () => ({
  createCameraPlayer: async (_host: HTMLElement, hooks: CameraPlayerHooks) => {
    player.hooks = hooks;
    player.created += 1;
    return { open: player.open, close: player.close };
  },
}));

type Variant = 'view' | 'sheet';
const camera = (variant: Variant = 'view', queryClient = newQueryClient()) =>
  renderApp(<PrinterCamera settings={SETTINGS} revision={REVISION} variant={variant} />, queryClient);

// The frame's name is in the language of the moment.
const frame = () => screen.getByRole('group', { name: getT().printerCamera.label });
const chip = () => frame().querySelector('.camera-chip .led') as HTMLElement;
const retryButton = () => screen.queryByRole('button', { name: 'Try now' }) as HTMLButtonElement | null;
const hooks = () => {
  if (!player.hooks) throw new Error('the player was not created');
  return player.hooks;
};

/** The layout's media query: the desktop unless a test narrows the window. */
const layout = vi.hoisted(() => ({ desktop: true, listeners: new Set<() => void>() }));
function stubLayout() {
  layout.desktop = true;
  layout.listeners.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === CAMERA_DESKTOP_MEDIA && layout.desktop;
    },
    media: query,
    addEventListener: (_type: string, listener: () => void) => layout.listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => layout.listeners.delete(listener),
  }));
}
/** The window crosses the breakpoint (a tablet rotated, a window resized). */
function setDesktop(desktop: boolean) {
  layout.desktop = desktop;
  act(() => layout.listeners.forEach((listener) => listener()));
}

let ticket: MockInstance<typeof bridgeApi.cameraTicket>;
let status: MockInstance<typeof bridgeApi.camera>;
let report: MockInstance<typeof bridgeApi.cameraViewing>;
let reportEnd: MockInstance<typeof bridgeApi.cameraViewingEnd>;

/** The bridge has a camera, this browser can play it, and the page is visible. */
beforeEach(() => {
  player.hooks = null;
  player.created = 0;
  player.open.mockReset();
  player.close.mockReset();
  vi.stubGlobal('RTCPeerConnection', class {});
  stubLayout();
  setVisible(true);
  Object.defineProperty(document, 'fullscreenEnabled', { value: false, configurable: true });
  status = vi.spyOn(bridgeApi, 'camera').mockResolvedValue({ available: true });
  ticket = vi.spyOn(bridgeApi, 'cameraTicket').mockResolvedValue({ ticket: 'ticket-1' } as never);
  report = vi.spyOn(bridgeApi, 'cameraViewing').mockResolvedValue(undefined);
  reportEnd = vi.spyOn(bridgeApi, 'cameraViewingEnd').mockResolvedValue(undefined);
  return () => vi.unstubAllGlobals();
});

function setVisible(visible: boolean) {
  Object.defineProperty(document, 'visibilityState', {
    value: visible ? 'visible' : 'hidden',
    configurable: true,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

/**
 * The printer's snapshot query, as the printer view leaves it in the cache: it had a snapshot, and the last call
 * failed – the error says the bridge is away (the snapshot stays, so that the error stays while it asks again).
 */
async function printerQueryFails(queryClient: ReturnType<typeof newQueryClient>, error: unknown) {
  vi.spyOn(bridgeApi, 'printer').mockRejectedValue(error);
  queryClient.setQueryData(bridgeKeys.printer(REVISION), PRINTING);
  await act(async () => {
    await queryClient
      .fetchQuery({ queryKey: bridgeKeys.printer(REVISION), queryFn: () => bridgeApi.printer(SETTINGS) })
      .catch(() => undefined);
  });
}

describe('the phases of the connection', () => {
  it('shows "connecting" with a spinner while it asks and connects, in a frame that never moves', async () => {
    camera();
    expect(chip().textContent).toBe('connecting');
    expect(within(frame()).getByRole('status').textContent).toBe('connecting');
    await settle();
    // Asked, the player created, the ticket fetched and handed to the player: now it waits for the picture.
    expect(ticket).toHaveBeenCalledTimes(1);
    expect(player.open).toHaveBeenCalledTimes(1);
    expect(player.open.mock.calls[0]?.[0]).toBe('wss://bridge.example.net/api/camera/live?ticket=ticket-1');
    expect(chip().textContent).toBe('connecting');
    expect(chip().className).not.toContain('led-live');
  });

  it('shows "live" on the chip once the picture plays, and no line over it', async () => {
    camera();
    await settle();
    act(() => hooks().playing());
    expect(chip().textContent).toBe('live');
    expect(chip().className).toContain('led-live');
    expect(within(frame()).queryByRole('status')).toBeNull();
    expect(retryButton()).toBeNull();
  });

  it('offers full screen only while live and only where the browser has it', async () => {
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true });
    camera();
    await settle();
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
    act(() => hooks().playing());
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeTruthy();
  });

  it.each([
    ['the camera does not answer', CAMERA_CLOSE.away, 'unreachable', 'The camera does not answer'],
    ['the relay is full', CAMERA_CLOSE.tryAgainLater, 'full', 'Too many viewers'],
    ['the connection breaks', 1006, 'interrupted', 'The picture broke off'],
  ] as const)('says so, with a retry, when %s', async (_, code, chipText, title) => {
    camera();
    await settle();
    act(() => hooks().closed(code, true));
    expect(chip().textContent).toBe(chipText);
    const line = within(frame()).getByRole('status');
    expect(within(line).getByText(title)).toBeTruthy();
    expect(retryButton()?.disabled).toBe(false);
  });

  it('gives up with "refused" when the bridge refuses the camera for this sign-in, and offers a retry', async () => {
    ticket.mockRejectedValue(new BridgeError('forbidden', 'No.', 403, 'forbidden'));
    camera();
    await settle();
    expect(chip().textContent).toBe('refused');
    expect(screen.getByText('The bridge refuses the camera for this sign-in')).toBeTruthy();
    expect(retryButton()).toBeTruthy();
  });

  it('says there is no camera on the bridge, in a compact box without a frame or a retry', async () => {
    status.mockResolvedValue({ available: false });
    camera();
    await settle();
    expect(screen.queryByRole('group', { name: 'Live picture of the printer' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Camera' })).toBeTruthy();
    expect(screen.getByText('No camera on the bridge')).toBeTruthy();
    expect(screen.getByText('It shows here once go2rtc is set up on the server.')).toBeTruthy();
    expect(retryButton()).toBeNull();
    expect(player.created).toBe(0);
  });

  it('is the compact box at once for a bridge that is known to have none', async () => {
    window.localStorage.setItem('bridge-camera', JSON.stringify({ url: SETTINGS.url, value: false }));
    status.mockReturnValue(new Promise(() => undefined));
    camera();
    expect(screen.queryByRole('group', { name: 'Live picture of the printer' })).toBeNull();
    expect(screen.getByText('No camera on the bridge')).toBeTruthy();
    await settle();
    expect(ticket).not.toHaveBeenCalled();
  });

  it('keeps its frame and says "off" in the sheet, where nothing may move', async () => {
    status.mockResolvedValue({ available: false });
    camera('sheet');
    await settle();
    expect(chip().textContent).toBe('off');
    expect(within(frame()).getByText('No camera on the bridge')).toBeTruthy();
    expect(retryButton()).toBeNull();
  });

  it('says that this browser cannot play the camera, and tries nothing', async () => {
    vi.unstubAllGlobals();
    vi.stubGlobal('RTCPeerConnection', undefined);
    delete (window as { RTCPeerConnection?: unknown }).RTCPeerConnection;
    camera();
    await settle();
    expect(chip().textContent).toBe('unsupported');
    expect(screen.getByText('This browser cannot play the camera')).toBeTruthy();
    expect(screen.getByText('It needs WebRTC or Media Source Extensions.')).toBeTruthy();
    expect(retryButton()).toBeNull();
    expect(ticket).not.toHaveBeenCalled();
    expect(player.created).toBe(0);
  });
});

describe('the bridge does not answer', () => {
  const away = new BridgeError('network', 'No answer');

  it('says "offline" with the bridge’s state, closes the connection and keeps it closed', async () => {
    const queryClient = newQueryClient();
    camera('view', queryClient);
    await settle();
    act(() => hooks().playing());
    expect(chip().textContent).toBe('live');
    await printerQueryFails(queryClient, away);
    expect(chip().textContent).toBe('offline');
    expect(screen.getByText('The bridge does not answer')).toBeTruthy();
    expect(screen.getByText('The picture comes back with the bridge.')).toBeTruthy();
    expect(player.close).toHaveBeenCalled();
    expect(ticket).toHaveBeenCalledTimes(1);
  });

  it('asks the bridge again through the printer’s own query, and shows that it does', async () => {
    const queryClient = newQueryClient();
    camera('view', queryClient);
    await settle();
    await printerQueryFails(queryClient, away);
    let answer: (snapshot: PrinterSnapshot) => void = () => undefined;
    const printer = vi.mocked(bridgeApi.printer);
    printer.mockClear();
    printer.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    fireEvent.click(retryButton()!);
    await settle();
    expect(printer).toHaveBeenCalledTimes(1);
    expect(retryButton()?.disabled).toBe(true);
    await act(async () => answer(PRINTING));
    await settle();
    // The bridge answered: the camera starts again with the next connection.
    expect(chip().textContent).toBe('connecting');
    expect(ticket.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('does not start a connection in a hidden page, and closes the one it has when the page is hidden', async () => {
    camera();
    await settle();
    act(() => hooks().playing());
    expect(ticket).toHaveBeenCalledTimes(1);
    act(() => setVisible(false));
    expect(player.close).toHaveBeenCalled();
    await settle();
    expect(ticket).toHaveBeenCalledTimes(1);
    act(() => setVisible(true));
    await settle();
    expect(ticket).toHaveBeenCalledTimes(2);
  });

  it('closes the connection when the view goes away', async () => {
    const { unmount } = camera();
    await settle();
    player.close.mockClear();
    unmount();
    expect(player.close).toHaveBeenCalled();
  });
});

describe('who watches, for the touch panel at the printer', () => {
  const signedIn = () => {
    const queryClient = newQueryClient();
    queryClient.setQueryData(queryKeys.auth, { user: { id: 7, name: 'Mara Beispiel' } });
    return queryClient;
  };
  const person = { id: 'user:7', name: 'Mara Beispiel' };

  it('names the person with the ticket, reports once the picture plays, and ends with the view', async () => {
    const { unmount } = camera('view', signedIn());
    await settle();
    const viewing = ticket.mock.calls[0]?.[1]?.viewing;
    expect(viewing).toEqual({ viewer_id: expect.any(String), person, watching_seconds: 0 });
    expect(report).not.toHaveBeenCalled();
    act(() => hooks().playing());
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[1]).toMatchObject({ viewer_id: viewing?.viewer_id, person });
    expect(reportEnd).not.toHaveBeenCalled();
    unmount();
    expect(reportEnd.mock.calls.map((call) => call[1])).toEqual([{ viewer_id: viewing?.viewer_id }]);
  });

  it('ends when the page is hidden and when the picture drops', async () => {
    camera('view', signedIn());
    await settle();
    act(() => hooks().playing());
    act(() => setVisible(false));
    expect(reportEnd).toHaveBeenCalledTimes(1);
    act(() => setVisible(true));
    await settle();
    act(() => hooks().playing());
    act(() => hooks().closed(CAMERA_CLOSE.away, true));
    expect(reportEnd).toHaveBeenCalledTimes(2);
  });

  it('plays without a name while the person is unknown, and when the reports fail', async () => {
    report.mockRejectedValue(new BridgeError('http', 'not found', 404));
    camera();
    await settle();
    expect(ticket.mock.calls[0]?.[1]?.viewing?.person).toBeNull();
    act(() => hooks().playing());
    await settle();
    expect(chip().textContent).toBe('live');
  });
});

describe('the quality for the layout', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });

  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const opened = () => player.open.mock.calls.map(([url]) => url);

  it('asks for 720p in the phone layout', async () => {
    layout.desktop = false;
    camera();
    await advance(0);
    expect(opened()).toEqual(['wss://bridge.example.net/api/camera/live?ticket=ticket-1&quality=720p']);
  });

  it('keeps the camera’s 1080p on the desktop, in the plate confirmation’s sheet as well', async () => {
    camera('sheet');
    await advance(0);
    expect(opened()).toEqual(['wss://bridge.example.net/api/camera/live?ticket=ticket-1']);
  });

  it('reconnects once with the other quality when the layout changes while it plays and stays', async () => {
    camera();
    await advance(0);
    act(() => hooks().playing());
    setDesktop(false);
    await advance(CAMERA_QUALITY_SETTLE_MS - 100);
    expect(player.open).toHaveBeenCalledTimes(1);
    expect(chip().textContent).toBe('live');
    await advance(100);
    expect(player.close).toHaveBeenCalled();
    expect(opened()).toHaveLength(2);
    expect(opened()[1]).toContain('&quality=720p');
    expect(chip().textContent).toBe('connecting');
  });

  it('does not reconnect for a resize that crosses the breakpoint and comes back', async () => {
    camera();
    await advance(0);
    act(() => hooks().playing());
    setDesktop(false);
    await advance(500);
    setDesktop(true);
    await advance(CAMERA_QUALITY_SETTLE_MS * 2);
    expect(player.open).toHaveBeenCalledTimes(1);
    expect(chip().textContent).toBe('live');
  });
});

describe('the retry', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  });

  const advance = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  it('waits out the gap since the last try when “Try now” comes too soon', async () => {
    camera();
    await advance(0);
    act(() => hooks().closed(CAMERA_CLOSE.away, true));
    fireEvent.click(retryButton()!);
    await advance(CAMERA_RETRY_GAP_MS - 100);
    expect(ticket).toHaveBeenCalledTimes(1);
    await advance(200);
    expect(ticket).toHaveBeenCalledTimes(2);
    expect(chip().textContent).toBe('connecting');
  });

  it('tries again at once with “Try now” when the last try is long enough ago, with a new ticket', async () => {
    camera();
    await advance(0);
    act(() => hooks().playing());
    await advance(10_000);
    act(() => hooks().closed(1006, true));
    expect(chip().textContent).toBe('interrupted');
    fireEvent.click(retryButton()!);
    await advance(0);
    expect(ticket).toHaveBeenCalledTimes(2);
    expect(chip().textContent).toBe('connecting');
  });

  it('tries again by itself after a pause, and shows "connecting" again', async () => {
    camera();
    await advance(0);
    act(() => hooks().closed(CAMERA_CLOSE.tryAgainLater, true));
    expect(chip().textContent).toBe('full');
    await advance(14_000);
    expect(chip().textContent).toBe('full');
    await advance(2_000);
    expect(chip().textContent).toBe('connecting');
    expect(ticket).toHaveBeenCalledTimes(2);
  });

  it('shows "unreachable" for a camera that never sends a picture', async () => {
    camera();
    await advance(0);
    expect(chip().textContent).toBe('connecting');
    await advance(20_001);
    expect(chip().textContent).toBe('unreachable');
    expect(screen.getByText('Printer on, LAN-only liveview on? Tries again by itself.')).toBeTruthy();
  });
});

describe('full screen and zoom', () => {
  /** The picture's layer, which the zoom scales (the player's host). */
  const layer = () => frame().firstElementChild as HTMLElement;
  const wheel = () => fireEvent.wheel(frame(), { deltaY: -200, clientX: 10, clientY: 10 });
  const live = async () => {
    await settle();
    act(() => hooks().playing());
  };

  // happy-dom's history does not go back: the fake drops the entry and says so, as a browser does.
  let back: MockInstance<() => void>;
  beforeEach(() => {
    window.history.replaceState(null, '');
    back = vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.history.replaceState(null, '');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    return () => back.mockRestore();
  });

  it('does not zoom outside full screen: the wheel, a pinch and a double tap leave the picture alone', async () => {
    Object.defineProperty(document, 'fullscreenEnabled', { value: true, configurable: true });
    camera();
    await live();
    wheel();
    fireEvent.dblClick(frame(), { clientX: 10, clientY: 10 });
    fireEvent.pointerDown(frame(), { pointerId: 1, pointerType: 'touch', clientX: 10, clientY: 10 });
    fireEvent.pointerDown(frame(), { pointerId: 2, pointerType: 'touch', clientX: 20, clientY: 20 });
    fireEvent.pointerMove(frame(), { pointerId: 2, pointerType: 'touch', clientX: 80, clientY: 80 });
    expect(layer().style.transform).toBe('');
    expect(frame().className).not.toContain('touch-none');
  });

  it('takes the screen itself where the browser has no full screen (the iPhone), and zooms there', async () => {
    camera();
    await live();
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(frame().className).toContain('fixed');
    expect(frame().className).toContain('touch-none');
    expect(document.documentElement.style.overflow).toBe('hidden');
    wheel();
    expect(layer().style.transform).toMatch(/scale\(/);
    fireEvent.keyDown(document, { key: '0' });
    expect(layer().style.transform).toBe('');
    fireEvent.keyDown(document, { key: '+' });
    expect(layer().style.transform).toMatch(/scale\(1\.25\)/);
  });

  it('leaves its own full screen with the button, Escape or back, and drops the zoom', async () => {
    camera();
    await live();
    const enter = () => fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    enter();
    wheel();
    fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }));
    expect(frame().className).not.toContain('fixed');
    expect(layer().style.transform).toBe('');
    expect(document.documentElement.style.overflow).toBe('');
    enter();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(frame().className).not.toContain('fixed');
    enter();
    act(() => window.history.back());
    expect(frame().className).not.toContain('fixed');
    // Each way took its history entry back, none more.
    expect(back).toHaveBeenCalledTimes(3);
  });

  it('keeps full screen and a valid zoom through a quality switch, and drops the zoom on leaving', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const advance = (ms: number) =>
      act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    camera();
    await advance(0);
    act(() => hooks().playing());
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    wheel();
    const zoomedIn = layer().style.transform;
    expect(zoomedIn).toMatch(/scale\(/);
    // The window crosses the breakpoint: the camera starts again with 720p in the same host.
    setDesktop(false);
    await advance(CAMERA_QUALITY_SETTLE_MS);
    expect(player.open.mock.calls.at(-1)?.[0]).toContain('&quality=720p');
    expect(frame().className).toContain('fixed');
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeTruthy();
    expect(layer().style.transform).toBe(zoomedIn);
    act(() => hooks().playing());
    fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }));
    expect(frame().className).not.toContain('fixed');
    expect(layer().style.transform).toBe('');
  });

  it('keeps the button to leave full screen when the picture drops', async () => {
    camera();
    await live();
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    act(() => hooks().closed(1006, true));
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeTruthy();
  });
});

describe('the places', () => {
  it('is the bare frame in the sheet: no heading, no card around it', async () => {
    camera('sheet');
    await settle();
    expect(screen.queryByRole('heading')).toBeNull();
    expect(frame().parentElement?.tagName).not.toBe('SECTION');
  });

  it('is a card with a heading in the printer view (the heading hidden on a phone)', async () => {
    camera('view');
    await settle();
    const heading = screen.getByRole('heading', { name: 'Camera' });
    expect(heading.className).toContain('sr-only');
    expect(heading.closest('section')?.contains(frame())).toBe(true);
  });
});

describe('English and German', () => {
  const phases = [
    ['live', (h: CameraPlayerHooks) => h.playing()],
    ['away', (h: CameraPlayerHooks) => h.closed(CAMERA_CLOSE.away, true)],
    ['busy', (h: CameraPlayerHooks) => h.closed(CAMERA_CLOSE.tryAgainLater, true)],
    ['failed', (h: CameraPlayerHooks) => h.closed(1006, true)],
  ] as const;

  it.each(['en', 'de'] as const)('says every phase in %s, with its title and hint', async (lang) => {
    useLanguage(lang);
    const c = CATALOGS[lang].printerCamera;
    for (const [phase, drive] of phases) {
      const { unmount } = camera();
      await settle();
      act(() => drive(hooks()));
      expect(screen.getByRole('group', { name: c.label })).toBeTruthy();
      expect(chip().textContent).toBe(c.state[phase]);
      if (phase !== 'live') {
        expect(screen.getByText(c.title[phase])).toBeTruthy();
        expect(screen.getByText(c.hint[phase])).toBeTruthy();
        expect(screen.getByRole('button', { name: c.retry })).toBeTruthy();
      }
      expect(document.body.textContent).not.toMatch(/undefined|\[object/);
      unmount();
    }
  });

  it.each(['en', 'de'] as const)('says "no camera" and "bridge away" in %s', async (lang) => {
    useLanguage(lang);
    const c = CATALOGS[lang].printerCamera;
    status.mockResolvedValue({ available: false });
    const first = camera();
    await settle();
    expect(screen.getByText(c.title.off)).toBeTruthy();
    expect(screen.getByText(c.hint.off)).toBeTruthy();
    first.unmount();
    status.mockResolvedValue({ available: true });
    window.localStorage.clear();
    const queryClient = newQueryClient();
    camera('view', queryClient);
    await settle();
    await printerQueryFails(queryClient, new BridgeError('timeout', 'No answer'));
    expect(chip().textContent).toBe(c.state.unreachable);
    expect(screen.getByText(c.title.unreachable)).toBeTruthy();
  });
});
