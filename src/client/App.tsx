// Routen (React Router im Library-Modus mit createBrowserRouter).

import { LoaderCircle, MapPinOff, TriangleExclamationPoint } from 'lucide-react';
import { lazy, Suspense, type ReactNode } from 'react';
import { createBrowserRouter, isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { AppShell } from './components/AppShell';
import { EmptyState } from './components/EmptyState';
import { InventoryPage } from './pages/InventoryPage';
import { ItemDetailPage } from './pages/ItemDetailPage';
import { ItemFormPage } from './pages/ItemFormPage';
import { LocationDetailPage } from './pages/LocationDetailPage';
import { LocationsPage } from './pages/LocationsPage';
import { LoginPage } from './pages/LoginPage';
import { MorePage } from './pages/MorePage';

// Eigene Chunks: Scanner (zxing), Etiketten (qrcode) und die selten genutzte Kategorienverwaltung nur bei Bedarf laden. React.lazy statt Router-lazy,
// damit die AppShell beim direkten Aufruf sichtbar bleibt, während der Chunk lädt.
const ScanPage = lazy(() => import('./pages/ScanPage').then((m) => ({ default: m.ScanPage })));
const LabelsPage = lazy(() => import('./pages/LabelsPage').then((m) => ({ default: m.LabelsPage })));
const CategoriesPage = lazy(() =>
  import('./pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage })),
);
const CategoryFormPage = lazy(() =>
  import('./pages/CategoryFormPage').then((m) => ({ default: m.CategoryFormPage })),
);

function Lazy({ children }: { children: ReactNode }) {
  return (
    <Suspense
      fallback={
        <div className="muted flex min-h-[50dvh] items-center justify-center gap-2" role="status">
          <LoaderCircle className="size-5 animate-spin" aria-hidden />
          Lade …
        </div>
      }
    >
      {children}
    </Suspense>
  );
}

function NotFoundPage() {
  return (
    <EmptyState
      icon={MapPinOff}
      title="Seite nicht gefunden"
      action={
        <Link to="/" className="btn btn-primary">
          Zum Inventar
        </Link>
      }
    >
      Diese Adresse gibt es in der App nicht.
    </EmptyState>
  );
}

function RouteErrorPage() {
  const error = useRouteError();
  const message = isRouteErrorResponse(error)
    ? `${error.status} ${error.statusText}`
    : error instanceof Error
      ? error.message
      : 'Unbekannter Fehler';
  return (
    <div className="min-h-dvh lg:pl-64">
      <EmptyState
        icon={TriangleExclamationPoint}
        title="Da ist etwas schiefgegangen"
        action={
          <button type="button" className="btn btn-primary" onClick={() => window.location.assign('/')}>
            App neu laden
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
        element: <InventoryPage />,
        children: [{ path: 'item/:id', element: <ItemDetailPage /> }],
      },
      { path: '/item/new', element: <ItemFormPage mode="create" /> },
      { path: '/item/:id/edit', element: <ItemFormPage mode="edit" /> },
      { path: '/locations', element: <LocationsPage /> },
      { path: '/location/:id', element: <LocationDetailPage /> },
      { path: '/more', element: <MorePage /> },
      {
        path: '/scan',
        element: (
          <Lazy>
            <ScanPage />
          </Lazy>
        ),
      },
      {
        path: '/print-labels',
        element: (
          <Lazy>
            <LabelsPage />
          </Lazy>
        ),
      },
      {
        path: '/categories',
        element: (
          <Lazy>
            <CategoriesPage />
          </Lazy>
        ),
      },
      {
        path: '/categories/new',
        element: (
          <Lazy>
            <CategoryFormPage mode="create" />
          </Lazy>
        ),
      },
      {
        path: '/categories/:id',
        element: (
          <Lazy>
            <CategoryFormPage mode="edit" />
          </Lazy>
        ),
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
