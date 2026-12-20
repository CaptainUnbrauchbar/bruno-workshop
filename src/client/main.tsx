// The two faces of the design (docs/DESIGN.md in the umbrella repo), served by the app itself: Inter for the
// interface, JetBrains Mono for figures, codes and states.
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './index.css';
import './lib/theme';

import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import { i18n, useLanguage } from './i18n';
import type { AuthStatus } from '../shared/schemas';
import { ApiError, errorMessage, setUnauthorizedHandler } from './api/client';
import { queryKeys } from './api/queries';
import { router } from './App';
import { STARTED_EVENT, START_FAILED_EVENT } from './startWatchdog';
import { lockZoomWhenInstalled } from './lib/installedZoom';
import { forgetAuthStatus } from './lib/offlineAdmin';
import { answerAlivePings } from './lib/swAlive';
import { toast } from './lib/toast';

// The installed app does not zoom (a browser tab does): set before anything renders.
lockZoomWhenInstalled();

const isUnauthorized = (error: unknown) => error instanceof ApiError && error.status === 401;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      retry: (failures, error) =>
        failures < 1 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      // Request even when offline: the service worker then answers from its cache.
      networkMode: 'offlineFirst',
    },
    // Writing needs the network: offline, fail at once (toast) instead of waiting silently.
    mutations: { retry: 0, networkMode: 'always' },
  },
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (mutation.meta?.errorToast === false || isUnauthorized(error)) return;
      toast.error(errorMessage(error));
    },
  }),
});

// 401 from the API (session expired, PIN changed, access revoked): to the sign-in, then back.
setUnauthorizedHandler(() => {
  const { pathname, search } = window.location;
  // The session is gone: no offline start with it either (lib/offlineAdmin.ts).
  forgetAuthStatus();
  if (pathname === '/login') return;
  queryClient.setQueryData<AuthStatus>(queryKeys.auth, (status) =>
    status ? { ...status, authenticated: false, user: null } : status,
  );
  void router.navigate(`/login?next=${encodeURIComponent(pathname + search)}`, { replace: true });
});

/** Rebuild everything when the language changes (also texts that do not come through useT). */
function Root() {
  const language = useLanguage();
  return <RouterProvider key={language} router={router} />;
}

// A new service worker asks whether this page runs; it answers only after the first render, so a page whose start
// failed lets the worker take over and reload it (lib/swAlive.ts, public/sw-repair.js).
const markRendered =
  'serviceWorker' in navigator ? answerAlivePings(navigator.serviceWorker) : () => undefined;

const root = document.getElementById('root');
if (!root) throw new Error('#root is missing in index.html');

// Load the catalog of the language last active (or the default language) before the first render. The start
// watchdog in index.html (startWatchdog.ts) waits for one of the two events: started, or failed (a catalog chunk did
// not load) – then it repairs the page.
void i18n.init().then(
  () => {
    createRoot(root).render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <Root />
        </QueryClientProvider>
      </StrictMode>,
    );
    markRendered();
    window.dispatchEvent(new Event(STARTED_EVENT));
  },
  (error: unknown) => {
    console.error('The app could not start', error);
    window.dispatchEvent(new Event(START_FAILED_EVENT));
  },
);
