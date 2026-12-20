// The routes' error page for a lazy page that did not load: it repairs by itself only on proof of a broken cache
// (the cache holds HTML under the chunk's name, or the server sends JavaScript now); a dropped request (a network
// error) shows the page and its button reloads; Safari names no URL, so only the button repairs. Any other error
// keeps the plain reload to the start page.
import { fireEvent, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RouteErrorPage } from '../../src/client/components/RouteErrorPage';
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

/** Cache Storage with `cached` under every name, and a server that answers with `server` (or fails). */
function network(cached: Response | undefined, server: Response | Error) {
  vi.stubGlobal('caches', { match: () => Promise.resolve(cached) });
  vi.stubGlobal(
    'fetch',
    vi.fn(() => (server instanceof Error ? Promise.reject(server) : Promise.resolve(server))),
  );
}

const button = () => screen.getByRole('button', { name: 'Reload app' });

describe('the routes’ error page for a lazy page that did not load', () => {
  it('the cache holds HTML under the chunk’s name: repairs by itself, once', async () => {
    network(answer('text/html'), new TypeError('Failed to fetch'));
    failWith(chunkError());
    await settle();
    expect(repair).toHaveBeenCalledOnce();
  });

  it('the server sends JavaScript now: repairs by itself', async () => {
    network(undefined, answer('text/javascript'));
    failWith(chunkError());
    await settle();
    expect(repair).toHaveBeenCalledOnce();
  });

  it('a network error (a weak signal): no repair, the button reloads the start page', async () => {
    network(undefined, new TypeError('Failed to fetch'));
    failWith(chunkError());
    await settle();
    expect(repair).not.toHaveBeenCalled();
    fireEvent.click(button());
    await settle();
    expect(repair).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith('/');
  });

  it('Safari names no URL: no repair by itself, the button repairs', async () => {
    network(undefined, new TypeError('Failed to fetch'));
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
    network(undefined, new TypeError('Failed to fetch'));
    failWith(new TypeError('Importing a module script failed.'));
    await settle();
    fireEvent.click(button());
    await settle();
    expect(repair).toHaveBeenCalledOnce();
    expect(assign).toHaveBeenCalledWith('/');
  });

  it('any other error never repairs: the button reloads the start page', async () => {
    network(answer('text/html'), answer('text/javascript'));
    failWith(new Error('Cannot read properties of undefined'));
    await settle();
    expect(screen.getByText('Cannot read properties of undefined')).toBeTruthy();
    fireEvent.click(button());
    await settle();
    expect(repair).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith('/');
  });
});
