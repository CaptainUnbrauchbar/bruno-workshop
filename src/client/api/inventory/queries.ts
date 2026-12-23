// TanStack Query hooks. The full list of items is the single source for items in the client: the detail page,
// the location view and the number of items per category are derived from it, and optimistic updates change
// only that list. Categories (fields, unit, chips) come as a list of their own.
//
// Inventory section of the printing queue (admins only). Every key starts with `inventory`
// (`queryKeys.inventory` in ../queries.ts), so none collides with the keys of the requests. Spools are items:
// what changes them also refreshes the filament picker of the request form (`queryKeys.filaments`), and what changes
// what the bridge's copy of them holds (quantity, name, material, colour, tags; a delete) tells the bridge set up on
// this device (lib/bridgeSpoolHint.ts).

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import type { BridgeSlot } from '../../../shared/bridge';
import type { Language } from '../../../shared/i18n/core';
import { buildCategoryIndex, type CategoryIndex } from '../../../shared/inventory/categories';
import { netWeight, numberAttribute, syncFilament } from '../../../shared/inventory/filament';
import type {
  Category,
  CategoryCreateInput,
  CategoryPatch,
  Item,
  ItemCreateInput,
  ItemPatch,
  ItemType,
  Location,
  LocationCreate,
  LocationPatch,
  StockLevel,
} from '../../../shared/inventory/schemas';
import type { UniqueSpoolKey } from '../../../shared/inventory/spoolFields';
import { applyDelta, isLowStock } from '../../../shared/inventory/stock';
import { useLanguage } from '../../i18n';
import { compareText } from '../../lib/format';
import { tellBridgeSpoolsChanged } from '../../lib/bridgeSpoolHint';
import { buildLocationIndex } from '../../lib/inventory/locations';
import { differingWeights, spoolWeights } from '../../lib/slots';
import { queryKeys } from '../queries';
import { inventoryApi as api } from './client';

export const inventoryKeys = {
  items: [...queryKeys.inventory, 'items'] as const,
  locations: [...queryKeys.inventory, 'locations'] as const,
  categories: [...queryKeys.inventory, 'categories'] as const,
  status: [...queryKeys.inventory, 'status'] as const,
  /** The bridge's bookings: per spool, and those without a spool. */
  usage: (id: number) => [...queryKeys.inventory, 'usage', id] as const,
  openBookings: [...queryKeys.inventory, 'bookings', 'open'] as const,
  openBookingCount: [...queryKeys.inventory, 'bookings', 'open', 'count'] as const,
};

/** The lists count as fresh for half a minute. */
const STALE_MS = 30_000;

/** Spools changed (quantity, material, colour, photo …): the filament picker of the request form reads them. */
function refreshFilamentPicker(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: queryKeys.filaments });
}

/** A spool changed in what the bridge's copy holds: the filament picker, and the bridge is told. */
function spoolChanged(qc: QueryClient) {
  refreshFilamentPicker(qc);
  tellBridgeSpoolsChanged(qc);
}

// --- Reading ----------------------------------------------------------------------------------------------

export function useItems() {
  return useQuery({ queryKey: inventoryKeys.items, queryFn: api.listItems, staleTime: STALE_MS });
}

/** One item from the cached full list (`null` if it does not exist). */
export function useItem(id: number) {
  const select = useCallback((items: Item[]) => items.find((i) => i.id === id) ?? null, [id]);
  return useQuery({ queryKey: inventoryKeys.items, queryFn: api.listItems, staleTime: STALE_MS, select });
}

/**
 * The grams left per filament spool (`lib/slots.ts`, `spoolWeights`) from the cached full list, for the printer
 * view's slots; asked only while `enabled` (admins with a bridge). With the bridge's `slots` the list is read again,
 * once, when the bridge says other grams: somebody weighed the spool on another device, or a print was booked. Its
 * copy may also be the older one: then the list stays as it is.
 */
export function useSpoolWeights(enabled: boolean, slots?: readonly BridgeSlot[]) {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: inventoryKeys.items,
    queryFn: api.listItems,
    staleTime: STALE_MS,
    enabled,
    select: spoolWeights,
  });
  const weights = data ?? NO_WEIGHTS;
  const differing = differingWeights(slots, weights);
  useEffect(() => {
    if (differing !== '') void qc.invalidateQueries({ queryKey: inventoryKeys.items });
  }, [differing, qc]);
  return weights;
}

const NO_WEIGHTS: ReadonlyMap<number, number> = new Map();

/** `enabled = false` for people who may only read the inventory: the list of locations is for admins. */
export function useLocations(enabled = true) {
  return useQuery({
    queryKey: inventoryKeys.locations,
    queryFn: api.listLocations,
    staleTime: STALE_MS,
    enabled,
  });
}

export function useLocationIndex(enabled = true) {
  const { data } = useLocations(enabled);
  return useMemo(() => buildLocationIndex(data ?? []), [data]);
}

export function useCategoryList() {
  return useQuery({ queryKey: inventoryKeys.categories, queryFn: api.listCategories, staleTime: STALE_MS });
}

// One index per loaded list, shared by all components (each card, for example).
const indexCache = new WeakMap<Category[], CategoryIndex & { language: Language }>();

const EMPTY: Category[] = [];

/** Categories by name, for the template fields, units and chips. Empty while nothing is loaded. */
export function useCategoryIndex(): CategoryIndex {
  const { data = EMPTY } = useCategoryList();
  // New per language (labels of the filament weight fields); a change of language rebuilds the pages anyway.
  const language = useLanguage();
  let index = indexCache.get(data);
  if (!index || index.language !== language) {
    index = Object.assign(buildCategoryIndex(data, language), { language });
    indexCache.set(data, index);
  }
  return index;
}

export interface CategoryEntry {
  name: string;
  /** Definition from the server; `null` = only used by items (not yet in the list of categories). */
  category: Category | null;
  /** Number of items according to the cached list of items. */
  count: number;
  /** Types of the items in this category (for fitting suggestions in the form). */
  types: Set<ItemType>;
}

/** All categories (defined or used) with the number of items from the list of items, alphabetical. */
export function useCategories() {
  const { data: items } = useItems();
  const list = useCategoryList();
  const index = useCategoryIndex();
  const entries = useMemo(() => {
    const byName = new Map<string, CategoryEntry>();
    for (const category of list.data ?? []) {
      byName.set(category.name.toLowerCase(), {
        name: category.name,
        category,
        count: 0,
        types: new Set<ItemType>(),
      });
    }
    for (const item of items ?? []) {
      const key = item.category.toLowerCase();
      const entry: CategoryEntry = byName.get(key) ?? {
        name: item.category,
        category: null,
        count: 0,
        types: new Set<ItemType>(),
      };
      entry.count += 1;
      entry.types.add(item.item_type);
      byName.set(key, entry);
    }
    return [...byName.values()].sort((a, b) => compareText(a.name, b.name));
  }, [items, list.data]);
  return { entries, index, list };
}

// --- Cache helpers ----------------------------------------------------------------------------------------

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function getCachedItem(qc: QueryClient, id: number): Item | undefined {
  return qc.getQueryData<Item[]>(inventoryKeys.items)?.find((i) => i.id === id);
}

function upsertItem(qc: QueryClient, item: Item): void {
  qc.setQueryData<Item[]>(inventoryKeys.items, (items) => {
    if (!items) return items;
    const index = items.findIndex((i) => i.id === item.id);
    if (index === -1) return [...items, item];
    const next = [...items];
    next[index] = item;
    return next;
  });
}

function removeItem(qc: QueryClient, id: number): void {
  qc.setQueryData<Item[]>(inventoryKeys.items, (items) => items?.filter((i) => i.id !== id));
}

/** Optimistic copy with a new quantity – the same rules as the server (is_low, filament gross weight). */
export function withQuantity(item: Item, quantity: number): Item {
  return {
    ...item,
    quantity,
    is_low: isLowStock(quantity, item.min_quantity, item.stock_level),
    attributes: item.item_type === 'filament' ? syncFilament(item.attributes, quantity) : item.attributes,
    updated_at: nowIso(),
  };
}

const QUANTITY_KEY = [...queryKeys.inventory, 'quantity'] as const;

/** Running quantity mutations (adjust/weigh) for an item, including the one that is just finishing. */
function pendingQuantityMutations(qc: QueryClient, id: number): number {
  return qc.isMutating({
    mutationKey: QUANTITY_KEY,
    predicate: (mutation) => (mutation.state.variables as { id?: number } | undefined)?.id === id,
  });
}

// --- Changing the quantity --------------------------------------------------------------------------------

type QuantityContext = { previous?: Item };

/** Change of quantity by ±delta, visible at once; rolled back on an error. */
export function useAdjust() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: QUANTITY_KEY,
    mutationFn: ({ id, delta }: { id: number; delta: number }) => api.adjust(id, delta),
    onMutate: async ({ id, delta }): Promise<QuantityContext> => {
      await qc.cancelQueries({ queryKey: inventoryKeys.items });
      const previous = getCachedItem(qc, id);
      if (previous) upsertItem(qc, withQuantity(previous, applyDelta(previous.quantity, delta)));
      return { previous };
    },
    onError: (_error, { id }, context) => {
      if (context?.previous && pendingQuantityMutations(qc, id) <= 1) upsertItem(qc, context.previous);
      void qc.invalidateQueries({ queryKey: inventoryKeys.items });
    },
    onSuccess: (item) => {
      // With quick repeated taps, take over only the last answer, otherwise the number jumps back.
      if (pendingQuantityMutations(qc, item.id) <= 1) upsertItem(qc, item);
      if (item.item_type === 'filament') spoolChanged(qc);
    },
  });
}

/** Weighing filament: the net weight at once from gross − empty, the server confirms. */
export function useWeigh() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: QUANTITY_KEY,
    mutationFn: ({ id, brutto }: { id: number; brutto: number }) => api.weigh(id, brutto),
    onMutate: async ({ id, brutto }): Promise<QuantityContext> => {
      await qc.cancelQueries({ queryKey: inventoryKeys.items });
      const previous = getCachedItem(qc, id);
      const leer = previous ? numberAttribute(previous.attributes, 'leergewicht_g') : undefined;
      if (previous && leer !== undefined) {
        const weighed = { ...previous, attributes: { ...previous.attributes, bruttogewicht_g: brutto } };
        upsertItem(qc, withQuantity(weighed, netWeight(brutto, leer)));
      }
      return { previous };
    },
    onError: (_error, { id }, context) => {
      if (context?.previous && pendingQuantityMutations(qc, id) <= 1) upsertItem(qc, context.previous);
      void qc.invalidateQueries({ queryKey: inventoryKeys.items });
    },
    onSuccess: (item) => {
      if (pendingQuantityMutations(qc, item.id) <= 1) upsertItem(qc, item);
      spoolChanged(qc);
    },
  });
}

/** Sets the estimated stock level (Low/Medium/High) – visible at once, saved with a PATCH. */
export function useSetStockLevel() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: QUANTITY_KEY,
    mutationFn: ({ id, level }: { id: number; level: StockLevel }) =>
      api.updateItem(id, { stock_level: level }),
    onMutate: async ({ id, level }): Promise<QuantityContext> => {
      await qc.cancelQueries({ queryKey: inventoryKeys.items });
      const previous = getCachedItem(qc, id);
      if (previous) {
        upsertItem(qc, {
          ...previous,
          stock_level: level,
          is_low: isLowStock(previous.quantity, previous.min_quantity, level),
          updated_at: nowIso(),
        });
      }
      return { previous };
    },
    onError: (_error, { id }, context) => {
      if (context?.previous && pendingQuantityMutations(qc, id) <= 1) upsertItem(qc, context.previous);
      void qc.invalidateQueries({ queryKey: inventoryKeys.items });
    },
    onSuccess: (item) => {
      if (pendingQuantityMutations(qc, item.id) <= 1) upsertItem(qc, item);
    },
  });
}

// --- Creating, changing, deleting items -------------------------------------------------------------------

export function useCreateItem() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (body: ItemCreateInput) => api.createItem(body),
    onSuccess: (item) => {
      upsertItem(qc, item);
      void qc.invalidateQueries({ queryKey: inventoryKeys.locations });
      void qc.invalidateQueries({ queryKey: inventoryKeys.categories });
      if (item.item_type === 'filament') spoolChanged(qc);
    },
  });
}

export function useUpdateItem() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, patch }: { id: number; patch: ItemPatch }) => api.updateItem(id, patch),
    onSuccess: (item) => {
      upsertItem(qc, item);
      void qc.invalidateQueries({ queryKey: inventoryKeys.locations });
      void qc.invalidateQueries({ queryKey: inventoryKeys.categories });
      if (item.item_type === 'filament') spoolChanged(qc);
    },
  });
}

/**
 * Removes a spool's NFC tag or Bambu spool ID (`PATCH …/spool-fields` with `null`), only if it still holds the value
 * shown (`if_current`): a tag linked anew at the touch panel meanwhile gives 409 `precondition_failed` and stays.
 * Tags are changed only this way in the app; linking happens at the touch panel. Either way the list is read
 * again, and after a removal the bridge is told, so the panel no longer knows the tag.
 */
export function useRemoveSpoolId() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, key, current }: { id: number; key: UniqueSpoolKey; current: string }) =>
      api.setSpoolFields(id, { [key]: null, if_current: { [key]: current } }),
    onSuccess: (item) => {
      upsertItem(qc, item);
      spoolChanged(qc);
    },
    onError: () => {
      void qc.invalidateQueries({ queryKey: inventoryKeys.items });
    },
  });
}

export function useDeleteItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteItem(id),
    onSuccess: (_result, id) => {
      // A spool (or an item the list did not hold) leaves the bridge's copy too.
      const cached = getCachedItem(qc, id);
      const tellBridge = !cached || cached.item_type === 'filament';
      removeItem(qc, id);
      void qc.invalidateQueries({ queryKey: inventoryKeys.locations });
      refreshFilamentPicker(qc);
      if (tellBridge) tellBridgeSpoolsChanged(qc);
    },
  });
}

// --- Categories -------------------------------------------------------------------------------------------

/** Renaming or deleting changes the categories of items: reload both lists. */
function refreshAfterCategoryChange(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: inventoryKeys.categories });
  void qc.invalidateQueries({ queryKey: inventoryKeys.items });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (body: CategoryCreateInput) => api.createCategory(body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: inventoryKeys.categories }),
  });
}

export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, patch }: { id: number; patch: CategoryPatch }) => api.updateCategory(id, patch),
    onSuccess: () => refreshAfterCategoryChange(qc),
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteCategory(id),
    onSuccess: () => refreshAfterCategoryChange(qc),
  });
}

// --- Photos -----------------------------------------------------------------------------------------------

export function useUploadImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, image }: { id: number; image: Blob }) => api.uploadImage(id, image),
    onSuccess: (item) => {
      upsertItem(qc, item);
      if (item.item_type === 'filament') refreshFilamentPicker(qc);
    },
  });
}

export function useDeleteImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteImage(id),
    onSuccess: (item) => {
      upsertItem(qc, item);
      if (item.item_type === 'filament') refreshFilamentPicker(qc);
    },
  });
}

// --- Locations --------------------------------------------------------------------------------------------

function upsertLocation(qc: QueryClient, location: Location): void {
  qc.setQueryData<Location[]>(inventoryKeys.locations, (locations) => {
    if (!locations) return locations;
    const index = locations.findIndex((l) => l.id === location.id);
    if (index === -1) return [...locations, location];
    const next = [...locations];
    next[index] = location;
    return next;
  });
}

/** After changes to locations: reload the list (order, counters) and the location paths of the items. */
function refreshAfterLocationChange(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: inventoryKeys.locations });
  void qc.invalidateQueries({ queryKey: inventoryKeys.items });
}

export function useCreateLocation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (body: LocationCreate) => api.createLocation(body),
    onSuccess: (location) => {
      upsertLocation(qc, location);
      refreshAfterLocationChange(qc);
    },
  });
}

export function useUpdateLocation() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, patch }: { id: number; patch: LocationPatch }) => api.updateLocation(id, patch),
    onSuccess: (location) => {
      upsertLocation(qc, location);
      refreshAfterLocationChange(qc);
    },
  });
}

export function useDeleteLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteLocation(id),
    onSuccess: (_result, id) => {
      qc.setQueryData<Location[]>(inventoryKeys.locations, (locations) =>
        locations?.filter((l) => l.id !== id),
      );
      refreshAfterLocationChange(qc);
    },
  });
}

// --- Import & restore ----------------------------------------------------------------------------------------

/** Row counts, ID counters and the base address of the QR labels. */
export function useInventoryStatus() {
  return useQuery({ queryKey: inventoryKeys.status, queryFn: api.status, staleTime: STALE_MS });
}

/** Everything that depends on the inventory tables: the section, its status and the filament picker. */
function refreshAfterImport(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: queryKeys.inventory });
  spoolChanged(qc);
}

/** Import of an export file; the screen shows the error itself. */
export function useImportInventory() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ file, replace }: { file: unknown; replace: boolean }) => api.importFile(file, replace),
    onSuccess: () => refreshAfterImport(qc),
  });
}

// --- Filament usage (the bridge's bookings, admins) -------------------------------------------------------------

/** What prints took from a spool; asked only for an admin looking at a spool. */
export function useSpoolUsage(id: number, enabled: boolean) {
  return useQuery({ queryKey: inventoryKeys.usage(id), queryFn: () => api.spoolUsage(id), enabled });
}

/** Bookings that deducted nothing (no spool named, or one that no longer exists); asked for admins only. */
export function useOpenBookings(enabled: boolean) {
  return useQuery({
    queryKey: inventoryKeys.openBookings,
    queryFn: api.openBookings,
    enabled,
    staleTime: STALE_MS,
  });
}

/** How many bookings wait for a spool: the notice in the head of the item list (a count, not the list). */
export function useOpenBookingCount(enabled: boolean) {
  return useQuery({
    queryKey: inventoryKeys.openBookingCount,
    queryFn: api.openBookingCount,
    enabled,
    staleTime: STALE_MS,
  });
}

/**
 * Assigns a booking to a spool afterwards (`deduct: false`: recorded without taking anything off): the spool, its
 * usage and the open bookings (with their count) are read again.
 */
export function useAssignBooking() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, spoolId, deduct }: { id: string; spoolId: number; deduct: boolean }) =>
      api.assignBooking(id, spoolId, deduct),
    // A deduction changed what is left on the spool.
    onSuccess: (_result, { deduct }) => {
      if (deduct) tellBridgeSpoolsChanged(qc);
    },
    onSettled: (_result, _error, { spoolId }) => {
      void qc.invalidateQueries({ queryKey: inventoryKeys.openBookings });
      void qc.invalidateQueries({ queryKey: inventoryKeys.usage(spoolId) });
      void qc.invalidateQueries({ queryKey: inventoryKeys.items });
      refreshFilamentPicker(qc);
    },
  });
}
