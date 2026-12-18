// Lazy chunks of the inventory section: only admins load them, and people with an inventory permission the
// everyday chunk (lib/access.ts keeps everybody else out before a page renders). The everyday pages come as one
// chunk; the scanner (zxing), the labels (qrcode), the category management and the data transfer are chunks of
// their own.
// React.lazy instead of the router's lazy, so the shell stays visible while a chunk loads.

import { lazy } from 'react';

const loaders = {
  core: () => import('./core'),
  scan: () => import('./ScanPage'),
  labels: () => import('./LabelsPage'),
  categories: () => import('./CategoriesPage'),
  categoryForm: () => import('./CategoryFormPage'),
  transfer: () => import('./DataTransferPage'),
};

export const InventoryPage = lazy(() => loaders.core().then((m) => ({ default: m.InventoryPage })));
export const ItemDetailPage = lazy(() => loaders.core().then((m) => ({ default: m.ItemDetailPage })));
export const ItemFormPage = lazy(() => loaders.core().then((m) => ({ default: m.ItemFormPage })));
export const LocationsPage = lazy(() => loaders.core().then((m) => ({ default: m.LocationsPage })));
export const LocationDetailPage = lazy(() => loaders.core().then((m) => ({ default: m.LocationDetailPage })));
export const OpenBookingsPage = lazy(() => loaders.core().then((m) => ({ default: m.OpenBookingsPage })));
export const ScanPage = lazy(() => loaders.scan().then((m) => ({ default: m.ScanPage })));
export const LabelsPage = lazy(() => loaders.labels().then((m) => ({ default: m.LabelsPage })));
export const CategoriesPage = lazy(() => loaders.categories().then((m) => ({ default: m.CategoriesPage })));
export const CategoryFormPage = lazy(() =>
  loaders.categoryForm().then((m) => ({ default: m.CategoryFormPage })),
);
export const DataTransferPage = lazy(() => loaders.transfer().then((m) => ({ default: m.DataTransferPage })));

/**
 * Loads every chunk of the section in the background. The service worker does not precache them (friends would
 * download them too, see vite.config.ts) but keeps what was loaded once: after this an admin has the whole
 * inventory offline. Failures do not matter, the page loads its chunk itself.
 */
export function preloadInventory(): void {
  for (const load of Object.values(loaders)) void load().catch(() => undefined);
}
