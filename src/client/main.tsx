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
import { forgetAuthStatus } from './lib/offlineAdmin';
import { toast } from './lib/toast';

const isUnauthorized = (error: unknown) => error instanceof ApiError && error.status === 401;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 15_000,
      refetchOnWindowFocus: true,
      retry: (failures, error) =>
        failures < 1 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      // Auch offline anfragen: Der Service Worker antwortet dann aus seinem Cache.
      networkMode: 'offlineFirst',
    },
    // Schreiben braucht Netz: offline sofort scheitern (Toast) statt still zu warten.
    mutations: { retry: 0, networkMode: 'always' },
  },
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (mutation.meta?.errorToast === false || isUnauthorized(error)) return;
      toast.error(errorMessage(error));
    },
  }),
});

// 401 von der API (Session abgelaufen, PIN geändert, Zugang gesperrt): zur Anmeldung und danach zurück.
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

/** Bei einem Sprachwechsel alles neu aufbauen (auch Texte, die nicht über useT kommen). */
function Root() {
  const language = useLanguage();
  return <RouterProvider key={language} router={router} />;
}

const root = document.getElementById('root');
if (!root) throw new Error('#root fehlt in index.html');

// Wörterbuch der zuletzt aktiven bzw. der Standardsprache vor dem ersten Rendern laden.
void i18n.init().then(() =>
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <Root />
      </QueryClientProvider>
    </StrictMode>,
  ),
);
