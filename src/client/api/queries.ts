// TanStack-Query-Hooks. Die Gesamtliste der Teile ist die einzige Quelle für Teile im Client:
// Detailseite, Ortsansicht und Kategorien leiten sich daraus ab, optimistische Updates ändern nur sie.

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { CATEGORY_TEMPLATES } from '../../shared/categories';
import { netWeight, numberAttribute, syncFilament } from '../../shared/filament';
import type {
  Item,
  ItemCreateInput,
  ItemPatch,
  ItemType,
  Location,
  LocationCreate,
  LocationPatch,
  StockLevel,
} from '../../shared/schemas';
import { applyDelta, isLowStock } from '../../shared/stock';
import { buildLocationIndex } from '../lib/locations';
import { api } from './client';

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** `false`: Fehler nicht als Toast zeigen (z. B. weil das Formular sie selbst anzeigt). */
      errorToast?: boolean;
    };
  }
}

export const queryKeys = {
  items: ['items'] as const,
  locations: ['locations'] as const,
};

// --- Lesen ------------------------------------------------------------------------------------------------

export function useItems() {
  return useQuery({ queryKey: queryKeys.items, queryFn: api.listItems });
}

/** Ein Teil aus der gecachten Gesamtliste (`null`, wenn es nicht existiert). */
export function useItem(id: number) {
  const select = useCallback((items: Item[]) => items.find((i) => i.id === id) ?? null, [id]);
  return useQuery({ queryKey: queryKeys.items, queryFn: api.listItems, select });
}

export function useLocations() {
  return useQuery({ queryKey: queryKeys.locations, queryFn: api.listLocations });
}

export function useLocationIndex() {
  const { data } = useLocations();
  return useMemo(() => buildLocationIndex(data ?? []), [data]);
}

export interface UsedCategory {
  name: string;
  count: number;
  /** Arten der Teile in dieser Kategorie (für passende Vorschläge im Formular). */
  types: Set<ItemType>;
}

/** Kategorie-Vorlagen plus die tatsächlich verwendeten Kategorien mit Anzahl (aus der Teileliste). */
export function useCategories() {
  const { data: items } = useItems();
  return useMemo(() => {
    const counts = new Map<string, UsedCategory>();
    for (const item of items ?? []) {
      const key = item.category.toLowerCase();
      const entry = counts.get(key) ?? { name: item.category, count: 0, types: new Set<ItemType>() };
      entry.count += 1;
      entry.types.add(item.item_type);
      counts.set(key, entry);
    }
    const used = [...counts.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
    return { templates: CATEGORY_TEMPLATES, used };
  }, [items]);
}

// --- Cache-Helfer -----------------------------------------------------------------------------------------

function nowIso(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

export function getCachedItem(qc: QueryClient, id: number): Item | undefined {
  return qc.getQueryData<Item[]>(queryKeys.items)?.find((i) => i.id === id);
}

function upsertItem(qc: QueryClient, item: Item): void {
  qc.setQueryData<Item[]>(queryKeys.items, (items) => {
    if (!items) return items;
    const index = items.findIndex((i) => i.id === item.id);
    if (index === -1) return [...items, item];
    const next = [...items];
    next[index] = item;
    return next;
  });
}

function removeItem(qc: QueryClient, id: number): void {
  qc.setQueryData<Item[]>(queryKeys.items, (items) => items?.filter((i) => i.id !== id));
}

/** Optimistische Kopie mit neuer Menge – gleiche Regeln wie der Server (is_low, Filament-Brutto). */
export function withQuantity(item: Item, quantity: number): Item {
  return {
    ...item,
    quantity,
    is_low: isLowStock(quantity, item.min_quantity, item.stock_level),
    attributes: item.item_type === 'filament' ? syncFilament(item.attributes, quantity) : item.attributes,
    updated_at: nowIso(),
  };
}

const QUANTITY_KEY = 'quantity';

/** Laufende Mengen-Mutationen (adjust/weigh) für ein Teil, inkl. der gerade abschließenden. */
function pendingQuantityMutations(qc: QueryClient, id: number): number {
  return qc.isMutating({
    mutationKey: [QUANTITY_KEY],
    predicate: (mutation) => (mutation.state.variables as { id?: number } | undefined)?.id === id,
  });
}

// --- Menge ändern -----------------------------------------------------------------------------------------

type QuantityContext = { previous?: Item };

/** Mengenänderung ±delta, sofort sichtbar; bei Fehler zurückgerollt. */
export function useAdjust() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: [QUANTITY_KEY],
    mutationFn: ({ id, delta }: { id: number; delta: number }) => api.adjust(id, delta),
    onMutate: async ({ id, delta }): Promise<QuantityContext> => {
      await qc.cancelQueries({ queryKey: queryKeys.items });
      const previous = getCachedItem(qc, id);
      if (previous) upsertItem(qc, withQuantity(previous, applyDelta(previous.quantity, delta)));
      return { previous };
    },
    onError: (_error, { id }, context) => {
      if (context?.previous && pendingQuantityMutations(qc, id) <= 1) upsertItem(qc, context.previous);
      void qc.invalidateQueries({ queryKey: queryKeys.items });
    },
    onSuccess: (item) => {
      // Bei schnellen Mehrfach-Tipps erst die letzte Antwort übernehmen, sonst springt die Zahl zurück.
      if (pendingQuantityMutations(qc, item.id) <= 1) upsertItem(qc, item);
    },
  });
}

/** Filament wiegen: Netto-Gewicht sofort aus Brutto − Leer, Server bestätigt. */
export function useWeigh() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: [QUANTITY_KEY],
    mutationFn: ({ id, brutto }: { id: number; brutto: number }) => api.weigh(id, brutto),
    onMutate: async ({ id, brutto }): Promise<QuantityContext> => {
      await qc.cancelQueries({ queryKey: queryKeys.items });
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
      void qc.invalidateQueries({ queryKey: queryKeys.items });
    },
    onSuccess: (item) => {
      if (pendingQuantityMutations(qc, item.id) <= 1) upsertItem(qc, item);
    },
  });
}

/** Geschätzten Füllstand setzen (Wenig/Mittel/Viel) – sofort sichtbar, per PATCH gespeichert. */
export function useSetStockLevel() {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: [QUANTITY_KEY],
    mutationFn: ({ id, level }: { id: number; level: StockLevel }) =>
      api.updateItem(id, { stock_level: level }),
    onMutate: async ({ id, level }): Promise<QuantityContext> => {
      await qc.cancelQueries({ queryKey: queryKeys.items });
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
      void qc.invalidateQueries({ queryKey: queryKeys.items });
    },
    onSuccess: (item) => {
      if (pendingQuantityMutations(qc, item.id) <= 1) upsertItem(qc, item);
    },
  });
}

// --- Teile anlegen, ändern, löschen -----------------------------------------------------------------------

export function useCreateItem() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (body: ItemCreateInput) => api.createItem(body),
    onSuccess: (item) => {
      upsertItem(qc, item);
      void qc.invalidateQueries({ queryKey: queryKeys.locations });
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
      void qc.invalidateQueries({ queryKey: queryKeys.locations });
    },
  });
}

export function useDeleteItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteItem(id),
    onSuccess: (_result, id) => {
      removeItem(qc, id);
      void qc.invalidateQueries({ queryKey: queryKeys.locations });
    },
  });
}

// --- Orte -------------------------------------------------------------------------------------------------

function upsertLocation(qc: QueryClient, location: Location): void {
  qc.setQueryData<Location[]>(queryKeys.locations, (locations) => {
    if (!locations) return locations;
    const index = locations.findIndex((l) => l.id === location.id);
    if (index === -1) return [...locations, location];
    const next = [...locations];
    next[index] = location;
    return next;
  });
}

/** Nach Änderungen an Orten: Liste (Reihenfolge, Zähler) und Ortspfade der Teile neu laden. */
function refreshAfterLocationChange(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: queryKeys.locations });
  void qc.invalidateQueries({ queryKey: queryKeys.items });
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
      qc.setQueryData<Location[]>(queryKeys.locations, (locations) => locations?.filter((l) => l.id !== id));
      refreshAfterLocationChange(qc);
    },
  });
}
