// API layer of the inventory section, through the same request() as the rest of the app (JSON in and out, errors as
// ApiError, Accept-Language). Types come from src/shared/inventory/schemas.ts. The lists of items and categories
// come from /api/inventory/… for everybody who may read (admins: everything; people with an inventory permission:
// the kinds granted to them); every other call goes to /api/admin/inventory/… and is for admins only.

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
  SpoolFieldsWrite,
} from '../../../shared/inventory/schemas';
import type {
  BookingAssignResult,
  BookingRunoutResult,
  OpenBookingCount,
  OpenBookingList,
  SpoolUsage,
} from '../../../shared/inventory/usage';
import { request } from '../client';

const BASE = '/api/admin/inventory';
const READ = '/api/inventory';

export const inventoryApi = {
  listItems: () => request<{ items: Item[] }>(`${READ}/items`).then((r) => r.items),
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
  /** Only the spool fields sent (`null` removes one); with `if_current`, only if they still hold what was read. */
  setSpoolFields: (id: number, body: SpoolFieldsWrite) =>
    request<Item>(`${BASE}/items/${id}/spool-fields`, { method: 'PATCH', body }),

  listLocations: () => request<{ locations: Location[] }>(`${BASE}/locations`).then((r) => r.locations),
  createLocation: (body: LocationCreate) => request<Location>(`${BASE}/locations`, { method: 'POST', body }),
  updateLocation: (id: number, body: LocationPatch) =>
    request<Location>(`${BASE}/locations/${id}`, { method: 'PATCH', body }),
  deleteLocation: (id: number) => request<void>(`${BASE}/locations/${id}`, { method: 'DELETE' }),

  listCategories: () => request<{ categories: Category[] }>(`${READ}/categories`).then((r) => r.categories),
  createCategory: (body: CategoryCreateInput) =>
    request<Category>(`${BASE}/categories`, { method: 'POST', body }),
  updateCategory: (id: number, body: CategoryPatch) =>
    request<Category>(`${BASE}/categories/${id}`, { method: 'PATCH', body }),
  deleteCategory: (id: number) => request<void>(`${BASE}/categories/${id}`, { method: 'DELETE' }),

  /** Row counts, ID counters and the base address of the QR labels. */
  status: () => request<InventoryStatus>(`${BASE}/status`),

  spoolUsage: (id: number) => request<SpoolUsage>(`${BASE}/items/${id}/usage`),
  openBookings: () => request<OpenBookingList>(`${BASE}/bookings/open`).then((r) => r.bookings),
  openBookingCount: () => request<OpenBookingCount>(`${BASE}/bookings/open/count`).then((r) => r.count),
  /** "Was the spool empty?" of a print whose filament ran out, once. */
  answerBookingRunout: (id: string, empty: boolean) =>
    request<BookingRunoutResult>(`${BASE}/bookings/${encodeURIComponent(id)}/runout`, {
      method: 'PUT',
      body: { empty },
    }),
  assignBooking: (id: string, spoolId: number, deduct: boolean) =>
    request<BookingAssignResult>(`${BASE}/bookings/${encodeURIComponent(id)}/assign`, {
      method: 'POST',
      body: { spool_id: spoolId, deduct },
    }),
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
