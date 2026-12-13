// Routen (React Router im Library-Modus mit createBrowserRouter). Formular, „Mehr“ und Nutzerverwaltung
// kommen als eigene Chunks (der Service Worker hält sie trotzdem offline vor).

import { LoaderCircle, MapPinOff, ShieldCheck, TriangleExclamationPoint } from 'lucide-react';
import { Suspense, lazy, type ReactNode } from 'react';
import { createBrowserRouter, isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { useCurrentUser } from './api/queries';
import { useT } from './i18n';
import { appName } from './lib/appConfig';
import { AppShell } from './components/AppShell';
import { EmptyState } from './components/EmptyState';
import { AdminQueuePage } from './pages/AdminQueuePage';
import { JobDetailPage } from './pages/JobDetailPage';
import { LoginPage } from './pages/LoginPage';
import { MyJobsPage } from './pages/MyJobsPage';

const JobFormPage = lazy(() => import('./pages/JobFormPage').then((m) => ({ default: m.JobFormPage })));
const MorePage = lazy(() => import('./pages/MorePage').then((m) => ({ default: m.MorePage })));
const UsersPage = lazy(() => import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })));

function Lazy({ children }: { children: ReactNode }) {
  const t = useT();
  return (
    <Suspense
      fallback={
        <div className="muted flex min-h-60 items-center justify-center gap-2" role="status">
          <LoaderCircle className="size-5 animate-spin" aria-hidden />
          {t.common.loading}
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function NotFoundPage() {
  const t = useT();
  return (
    <>
      <title>{`${t.app.notFoundTitle} · ${appName()}`}</title>
      <EmptyState
        icon={MapPinOff}
        title={t.app.notFoundTitle}
        action={
          <Link to="/" className="btn btn-primary">
            {t.app.toMyJobs}
          </Link>
        }
      >
        {t.app.notFoundText}
      </EmptyState>
    </>
  );
}

/** Admin-Seiten: Die API prüft ohnehin; hier nur eine verständliche Meldung statt leerer Listen. */
function AdminOnly({ children }: { children: ReactNode }) {
  const t = useT();
  const user = useCurrentUser();
  if (user?.role === 'admin') return children;
  return (
    <EmptyState
      icon={ShieldCheck}
      title={t.app.adminOnlyTitle}
      action={
        <Link to="/" className="btn btn-primary">
          {t.app.toMyJobs}
        </Link>
      }
    >
      {t.app.adminOnlyText}
    </EmptyState>
  );
}

function RouteErrorPage() {
  const t = useT();
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : t.common.unknownError;
  return (
    <div className="min-h-dvh lg:pl-64">
      <EmptyState
        icon={TriangleExclamationPoint}
        title={t.app.errorTitle}
        action={
          <button type="button" className="btn btn-primary" onClick={() => window.location.assign('/')}>
            {t.app.reload}
          </button>
        }
      >
        {message}
      </EmptyState>
    </div>
  );
}

export const router = createBrowserRouter([
  { path: '/login', element: <LoginPage />, errorElement: <RouteErrorPage /> },
  {
    element: <AppShell />,
    errorElement: <RouteErrorPage />,
    children: [
      {
        path: '/',
        element: <MyJobsPage />,
        children: [{ path: 'job/:id', element: <JobDetailPage /> }],
      },
      {
        path: '/job/new',
        element: (
          <Lazy>
            <JobFormPage mode="create" />
          </Lazy>
        ),
      },
      {
        path: '/job/:id/edit',
        element: (
          <Lazy>
            <JobFormPage mode="edit" />
          </Lazy>
        ),
      },
      {
        path: '/admin',
        element: (
          <AdminOnly>
            <AdminQueuePage />
          </AdminOnly>
        ),
        children: [{ path: 'job/:id', element: <JobDetailPage /> }],
      },
      {
        path: '/admin/users',
        element: (
          <AdminOnly>
            <Lazy>
              <UsersPage />
            </Lazy>
          </AdminOnly>
        ),
      },
      {
        path: '/more',
        element: (
          <Lazy>
            <MorePage />
          </Lazy>
        ),
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
