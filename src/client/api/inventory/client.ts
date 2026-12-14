// API layer of the inventory section (admins only): every call goes to /api/admin/inventory/…, through the same
// request() as the rest of the app (JSON in and out, errors as ApiError, Accept-Language). Types come from
// src/shared/inventory/schemas.ts.

import type {
  Category,
  CategoryCreateInput,
  CategoryPatch,
  InventoryImportResult,
  InventoryStatus,
  Item,
  ItemCreateInput,
  ItemPatch,
  Location,
  LocationCreate,
  LocationPatch,
} from '../../../shared/inventory/schemas';
import { request } from '../client';

const BASE = '/api/admin/inventory';

export const inventoryApi = {
  listItems: () => request<{ items: Item[] }>(`${BASE}/items`).then((r) => r.items),
  createItem: (body: ItemCreateInput) => request<Item>(`${BASE}/items`, { method: 'POST', body }),
  updateItem: (id: number, body: ItemPatch) =>
    request<Item>(`${BASE}/items/${id}`, { method: 'PATCH', body }),
  deleteItem: (id: number) => request<void>(`${BASE}/items/${id}`, { method: 'DELETE' }),
  adjust: (id: number, delta: number) =>
    request<Item>(`${BASE}/items/${id}/adjust`, { method: 'POST', body: { delta } }),
  weigh: (id: number, bruttogewicht_g: number) =>
    request<Item>(`${BASE}/items/${id}/weigh`, { method: 'POST', body: { bruttogewicht_g } }),
  uploadImage: (id: number, image: Blob) =>
    request<Item>(`${BASE}/items/${id}/image`, { method: 'PUT', raw: { data: image, type: image.type } }),
  deleteImage: (id: number) => request<Item>(`${BASE}/items/${id}/image`, { method: 'DELETE' }),

  listLocations: () => request<{ locations: Location[] }>(`${BASE}/locations`).then((r) => r.locations),
  createLocation: (body: LocationCreate) => request<Location>(`${BASE}/locations`, { method: 'POST', body }),
  updateLocation: (id: number, body: LocationPatch) =>
    request<Location>(`${BASE}/locations/${id}`, { method: 'PATCH', body }),
  deleteLocation: (id: number) => request<void>(`${BASE}/locations/${id}`, { method: 'DELETE' }),

  listCategories: () => request<{ categories: Category[] }>(`${BASE}/categories`).then((r) => r.categories),
  createCategory: (body: CategoryCreateInput) =>
    request<Category>(`${BASE}/categories`, { method: 'POST', body }),
  updateCategory: (id: number, body: CategoryPatch) =>
    request<Category>(`${BASE}/categories/${id}`, { method: 'PATCH', body }),
  deleteCategory: (id: number) => request<void>(`${BASE}/categories/${id}`, { method: 'DELETE' }),

  /** Where spool data comes from, the row counts and the base address of the QR labels. */
  status: () => request<InventoryStatus>(`${BASE}/status`),
  /** `true` = use the app's own tables, `false` = read the former inventory-app again (the way back). */
  setMigrated: (migrated: boolean) =>
    request<InventoryStatus>(`${BASE}/status`, { method: 'PUT', body: { migrated } }),
  /**
   * Import of an export file (the parsed JSON as it is; the worker validates it). Replaces locations, categories
   * and items as a whole; `replace` confirms that existing data may go.
   */
  importFile: (file: unknown, replace: boolean) =>
    request<InventoryImportResult>(`${BASE}/import${replace ? '?replace=true' : ''}`, {
      method: 'POST',
      body: file,
    }),
};
