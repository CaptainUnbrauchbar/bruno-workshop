// Routen (React Router im Library-Modus mit createBrowserRouter).

import { MapPinOff, TriangleExclamationPoint } from 'lucide-react';
import { createBrowserRouter, isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { AppShell } from './components/AppShell';
import { EmptyState } from './components/EmptyState';
import { InventoryPage } from './pages/InventoryPage';
import { ItemDetailPage } from './pages/ItemDetailPage';
import { ItemFormPage } from './pages/ItemFormPage';
import { LocationDetailPage } from './pages/LocationDetailPage';
import { LocationsPage } from './pages/LocationsPage';
import { MorePage } from './pages/MorePage';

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
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
