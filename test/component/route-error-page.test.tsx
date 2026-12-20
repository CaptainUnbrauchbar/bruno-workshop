// The routes' error page: a lazy page that did not load (a broken cache serving HTML under the chunk's name) asks
// the start watchdog to repair once, since a plain reload would get the same cache; any other error keeps the plain
// reload to the start page.
import { render, screen, fireEvent } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RouteErrorPage } from '../../src/client/components/RouteErrorPage';
import { REPAIR_HOOK } from '../../src/client/startWatchdog';
import { settle } from './harness';

type Hooked = Window & { [REPAIR_HOOK]?: () => boolean };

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

const CHUNK = new TypeError(
  'Failed to fetch dynamically imported module: https://app.example.net/assets/JobFormPage-a1b2.js',
);

afterEach(() => {
  delete (window as Hooked)[REPAIR_HOOK];
});

describe('the routes’ error page', () => {
  it('a lazy page that did not load: asks the watchdog to repair, once', async () => {
    const repair = vi.fn(() => true);
    (window as Hooked)[REPAIR_HOOK] = repair;
    failWith(CHUNK);
    await settle();
    expect(repair).toHaveBeenCalledOnce();
  });

  it('within the guard the button tries the repair again, then reloads the start page', async () => {
    const repair = vi.fn(() => false);
    (window as Hooked)[REPAIR_HOOK] = repair;
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign });
    failWith(CHUNK);
    await settle();
    fireEvent.click(screen.getByRole('button', { name: 'Reload app' }));
    expect(repair).toHaveBeenCalledTimes(2);
    expect(assign).toHaveBeenCalledWith('/');
  });

  it('any other error never repairs: the button reloads the start page', async () => {
    const repair = vi.fn(() => true);
    (window as Hooked)[REPAIR_HOOK] = repair;
    const assign = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, assign });
    failWith(new Error('Cannot read properties of undefined'));
    await settle();
    expect(screen.getByText('Cannot read properties of undefined')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reload app' }));
    expect(repair).not.toHaveBeenCalled();
    expect(assign).toHaveBeenCalledWith('/');
  });
});
