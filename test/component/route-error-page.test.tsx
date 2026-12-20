// The routes' error page for a lazy page that did not load: it repairs by itself only on proof of a broken cache
// (Cache Storage holds something that is not JavaScript under the chunk's name); anything else – a dropped request,
// the server answering again – shows the page and its button reloads; Safari names no URL, so only the button
// repairs. Any other error keeps the plain reload to the start page.
import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouteErrorPage } from '../../src/client/components/RouteErrorPage';
import { PROBE_TIMEOUT_MS } from '../../src/client/lib/startRepair';
import { REPAIR_HOOK } from '../../src/client/startWatchdog';
import { settle } from './harness';

type Hooked = Window & { [REPAIR_HOOK]?: () => boolean };

const ORIGIN = window.location.origin;

function failWith(error: Error) {
  const router = createMemoryRouter([
    {
      path: '/',
      errorElement: <RouteErrorPage />,
      loader: () => {
        throw error;
      },
      element: <p>page</p>,
    },
  ]);
  return render(<RouterProvider router={router} />);
}

const chunkError = () =>
  new TypeError(`Failed to fetch dynamically imported module: ${ORIGIN}/assets/JobFormPage-a1b2.js`);
const answer = (type: string) => new Response('x', { headers: { 'content-type': type } });

let repair: ReturnType<typeof vi.fn<() => boolean>>;
let assign: ReturnType<typeof vi.fn<(url: string | URL) => void>>;
beforeEach(() => {
  repair = vi.fn(() => true);
  (window as Hooked)[REPAIR_HOOK] = repair;
  assign = vi.fn<(url: string | URL) => void>();
  vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, origin: ORIGIN, assign });
});
afterEach(() => {
  delete (window as Hooked)[REPAIR_HOOK];
  vi.unstubAllGlobals();
});

/** Cache Storage with `cached` under every name (a lookup that never ends for `'hang'`). */
function cacheHolds(cached: Response | undefined | 'hang') {
  vi.stubGlobal('caches', {
    match: () => (cached === 'hang' ? new Promise(() => undefined) : Promise.resolve(cached)),
  });
}

const button = () => screen.getByRole('button', { name: 'Reload app' });

describe('the routes’ error page for a lazy page that did not load', () => {
  it('the cache holds HTML under the chunk’s name: repairs by itself, once', async () => {
    cacheHolds(answer('text/html'));
    failWith(chunkError());
    await settle();
    expect(repair).toHaveBeenCalledOnce();
  });

  it('JavaScript in the cache, or nothing cached (a dropped request): no repair, the button reloads', async () => {
    // The server answering with JavaScript again proves nothing either (a dropped request that recovered).
    const server = vi.fn(() => Promise.resolve(answer('text/javascript')));
    vi.stubGlobal('fetch', server);
    for (const cached of [answer('text/javascript'), undefined]) {
      cacheHolds(cached);
      const { unmount } = failWith(chunkError());
      await settle();
      expect(repair).not.toHaveBeenCalled();
      fireEvent.click(button());
      await settle();
      expect(repair).not.toHaveBeenCalled();
      expect(assign).toHaveBeenLastCalledWith('/');
      unmount();
    }
    expect(server).not.toHaveBeenCalled();
  });

  it('a lookup that hangs: the button reloads the start page within the timeout', async () => {
    cacheHolds('hang');
    failWith(chunkError());
    await settle();
    vi.useFakeTimers();
    try {
      fireEvent.click(button());
      await vi.advanceTimersByTimeAsync(PROBE_TIMEOUT_MS);
      expect(assign).toHaveBeenCalledWith('/');
      expect(repair).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('Safari names no URL: no repair by itself, the button repairs', async () => {
    cacheHolds(undefined);
    failWith(new TypeError('Importing a module script failed.'));
    await settle();
    expect(repair).not.toHaveBeenCalled();
    fireEvent.click(button());
    await settle();
    expect(repair).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
  });

  it('within the guard the button reloads the start page', async () => {
    repair.mockReturnValue(false);
    cacheHolds(undefined);
    failWith(new TypeError('Importing a module script failed.'));
    await settle();
    fireEvent.click(button());
    await settle();
    expect(repair).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledWith('/');
  });

  it('any other error never repairs: the button reloads the start page', async () => {
    cacheHolds(answer('text/html'));
    failWith(new Error('Cannot read properties of undefined'));
    await settle();
    expect(screen.getByText('Cannot read properties of undefined')).toBeTruthy();
    fireEvent.click(button());
    await settle();
    expect(repair).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith('/');
  });
});
