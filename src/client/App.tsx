// Routes (React Router in library mode with createBrowserRouter). The job form, “More”, the printer view, the
// slicing view and the user management come as chunks of their own (the service worker still keeps them available offline).
//
// Pages for admins (the queue of all requests, the users, the inventory section) and the Camera tab need no wrapper
// here: the shell asks lib/access.ts for every address and shows a notice instead of the page to everybody else.

import { LoaderCircle, MapPinOff } from 'lucide-react';
import { Suspense, lazy, type ReactNode } from 'react';
import { createBrowserRouter, Link, useParams, type RouteObject } from 'react-router';
import { useT } from './i18n';
import { CAMERA_PATH } from './lib/access';
import { appName } from './lib/appConfig';
import { INVENTORY_PATHS, TRANSFER_PATH } from './lib/inventory/routes';
import { AppShell } from './components/AppShell';
import { RouteErrorPage } from './components/RouteErrorPage';
import { EmptyState } from './components/EmptyState';
import { AdminQueuePage } from './pages/AdminQueuePage';
import {
  CategoriesPage,
  CategoryFormPage,
  DataTransferPage,
  InventoryPage,
  ItemDetailPage,
  ItemFormPage,
  LabelsPage,
  LocationDetailPage,
  LocationsPage,
  OpenBookingsPage,
  ScanPage,
} from './pages/inventory/lazy';
import { JobDetailPage } from './pages/JobDetailPage';
import { LoginPage } from './pages/LoginPage';
import { MyJobsPage } from './pages/MyJobsPage';

const JobFormPage = lazy(() => import('./pages/JobFormPage').then((m) => ({ default: m.JobFormPage })));
const MorePage = lazy(() => import('./pages/MorePage').then((m) => ({ default: m.MorePage })));
const CameraPage = lazy(() => import('./pages/CameraPage').then((m) => ({ default: m.CameraPage })));
const PrinterPage = lazy(() => import('./pages/PrinterPage').then((m) => ({ default: m.PrinterPage })));
const SlicingPage = lazy(() => import('./pages/SlicingPage').then((m) => ({ default: m.SlicingPage })));
const UserSlicingPage = lazy(() =>
  import('./pages/UserSlicingPage').then((m) => ({ default: m.UserSlicingPage })),
);

/** A new request or file is a new slicing view: none of the set-up, the model or the slicing carries over. */
function KeyedSlicingPage() {
  const { id, fileId } = useParams();
  return <SlicingPage key={`${id}/${fileId}`} />;
}

function KeyedUserSlicingPage() {
  const { id, fileId } = useParams();
  return <UserSlicingPage key={`${id}/${fileId}`} />;
}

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

const lazyPage = (page: ReactNode) => <Lazy>{page}</Lazy>;

// Inventory section (admins only, every page a lazy chunk). The list lives at /inventory; the other pages have
// short top-level paths that must not change, because printed QR labels contain /item/:id and /location/:id.
const inventoryRoutes: RouteObject[] = [
  {
    // The item detail is a child of the list, so that both stand side by side on a desktop.
    element: lazyPage(<InventoryPage />),
    children: [
      { path: INVENTORY_PATHS.list, element: null },
      { path: INVENTORY_PATHS.item, element: lazyPage(<ItemDetailPage />) },
    ],
  },
  { path: INVENTORY_PATHS.itemNew, element: lazyPage(<ItemFormPage mode="create" />) },
  { path: INVENTORY_PATHS.itemEdit, element: lazyPage(<ItemFormPage mode="edit" />) },
  { path: INVENTORY_PATHS.locations, element: lazyPage(<LocationsPage />) },
  { path: INVENTORY_PATHS.location, element: lazyPage(<LocationDetailPage />) },
  { path: INVENTORY_PATHS.scan, element: lazyPage(<ScanPage />) },
  { path: INVENTORY_PATHS.labels, element: lazyPage(<LabelsPage />) },
  { path: INVENTORY_PATHS.categories, element: lazyPage(<CategoriesPage />) },
  { path: INVENTORY_PATHS.categoryNew, element: lazyPage(<CategoryFormPage mode="create" />) },
  { path: INVENTORY_PATHS.category, element: lazyPage(<CategoryFormPage mode="edit" />) },
  { path: TRANSFER_PATH, element: lazyPage(<DataTransferPage />) },
  { path: INVENTORY_PATHS.filamentUsage, element: lazyPage(<OpenBookingsPage />) },
];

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
        // Slicing one's own request (slicing for users): full screen like the admin's slicing view.
        path: '/job/:id/slice/:fileId',
        element: (
          <Lazy>
            <KeyedUserSlicingPage />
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
        element: <AdminQueuePage />,
        children: [{ path: 'job/:id', element: <JobDetailPage /> }],
      },
      {
        // The slicing view (AP-61): full screen over the shell, its own chunk with three.js.
        path: '/admin/job/:id/slice/:fileId',
        element: (
          <Lazy>
            <KeyedSlicingPage />
          </Lazy>
        ),
      },
      {
        path: '/admin/printer',
        element: (
          <Lazy>
            <PrinterPage />
          </Lazy>
        ),
      },
      {
        path: '/admin/users',
        element: (
          <Lazy>
            <UsersPage />
          </Lazy>
        ),
      },
      {
        // The Camera tab (camera.always; lib/access.ts keeps everybody else out).
        path: CAMERA_PATH,
        element: (
          <Lazy>
            <CameraPage />
          </Lazy>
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
      ...inventoryRoutes,
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
