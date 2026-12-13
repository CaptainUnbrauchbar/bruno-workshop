import './index.css';
import './lib/theme';

import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from 'react-router/dom';
import type { AuthStatus } from '../shared/schemas';
import { ApiError, errorMessage, setUnauthorizedHandler } from './api/client';
import { queryKeys, useAuthStatus } from './api/queries';
import { router } from './App';
import { i18n, useLanguage } from './i18n';
import { toast } from './lib/toast';

const isUnauthorized = (error: unknown) => error instanceof ApiError && error.status === 401;

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: true,
      retry: (failures, error) =>
        failures < 1 && !(error instanceof ApiError && error.status >= 400 && error.status < 500),
      // Auch offline anfragen: Der Service Worker antwortet dann aus seinem Cache.
      networkMode: 'offlineFirst',
    },
    // Schreiben braucht Netz: offline sofort scheitern (Rollback + Toast) statt still zu warten.
    mutations: { retry: 0, networkMode: 'always' },
  },
  mutationCache: new MutationCache({
    onError: (error, _variables, _context, mutation) => {
      if (mutation.meta?.errorToast === false || isUnauthorized(error)) return;
      toast.error(errorMessage(error));
    },
  }),
});

// 401 von der API: zur Anmeldung und danach zurück zur aktuellen Seite.
setUnauthorizedHandler(() => {
  const { pathname, search } = window.location;
  if (pathname === '/login') return;
  queryClient.setQueryData<AuthStatus>(
    queryKeys.auth,
    (status) => status && { ...status, authenticated: false },
  );
  void router.navigate(`/login?next=${encodeURIComponent(pathname + search)}`, { replace: true });
});

/** Übernimmt die Sprache des Kontos (gilt auf allen Geräten). Ohne Anmeldung bleibt die zuletzt aktive. */
function LanguageSync() {
  const { data } = useAuthStatus();
  useEffect(() => {
    if (data?.authenticated) void i18n.setLanguage(data.language ?? data.default_language);
  }, [data]);
  return null;
}

function Root() {
  const language = useLanguage();
  return (
    <>
      <LanguageSync />
      {/* Sprachwechsel baut die Seiten neu auf, damit auch Formatierung und abgeleitete Texte stimmen. */}
      <RouterProvider key={language} router={router} />
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('#root fehlt in index.html');

// Erst das Wörterbuch laden (zuletzt aktive Sprache dieses Geräts, sonst der Standard der Instanz), dann rendern.
void i18n.init().then(() =>
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <Root />
      </QueryClientProvider>
    </StrictMode>,
  ),
);
