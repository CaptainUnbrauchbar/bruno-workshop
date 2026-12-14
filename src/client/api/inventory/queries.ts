// TanStack-Query-Hooks. Die Gesamtliste der Teile ist die einzige Quelle für Teile im Client:
// Detailseite, Ortsansicht und die Anzahl Teile je Kategorie leiten sich daraus ab, optimistische Updates
// ändern nur sie. Kategorien (Felder, Einheit, Chips) kommen als eigene Liste.

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo } from 'react';
import { buildCategoryIndex, type CategoryIndex } from '../../shared/categories';
import { netWeight, numberAttribute, syncFilament } from '../../shared/filament';
import type { Language } from '../../shared/i18n/core';
import type {
  AuthStatus,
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
  PasswordChange,
  StockLevel,
} from '../../shared/schemas';
import { applyDelta, isLowStock } from '../../shared/stock';
import { i18n, useLanguage } from '../i18n';
import { compareText } from '../lib/format';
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
  categories: ['categories'] as const,
  backups: ['backups'] as const,
  tokens: ['tokens'] as const,
  auth: ['auth'] as const,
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

export function useCategoryList() {
  return useQuery({ queryKey: queryKeys.categories, queryFn: api.listCategories });
}

// Ein Index je geladener Liste, gemeinsam für alle Komponenten (z. B. jede Card).
const indexCache = new WeakMap<Category[], CategoryIndex & { language: Language }>();

const EMPTY: Category[] = [];

/** Kategorien nach Name, für Vorlagenfelder, Einheiten und Chips. Leer, solange nichts geladen ist. */
export function useCategoryIndex(): CategoryIndex {
  const { data = EMPTY } = useCategoryList();
  // Neu je Sprache (Beschriftung der Filament-Gewichtsfelder); ein Sprachwechsel baut die Seiten ohnehin neu auf.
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
  /** Definition vom Server; `null` = nur von Teilen benutzt (noch nicht in der Kategorienliste). */
  category: Category | null;
  /** Anzahl Teile laut gecachter Teileliste. */
  count: number;
  /** Arten der Teile in dieser Kategorie (für passende Vorschläge im Formular). */
  types: Set<ItemType>;
}

/** Alle Kategorien (definiert oder benutzt) mit Anzahl Teile aus der Teileliste, alphabetisch. */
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
      void qc.invalidateQueries({ queryKey: queryKeys.categories });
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
      void qc.invalidateQueries({ queryKey: queryKeys.categories });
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

// --- Kategorien -------------------------------------------------------------------------------------------

/** Nach Umbenennen oder Löschen ändern sich Kategorien von Teilen: beide Listen neu laden. */
function refreshAfterCategoryChange(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: queryKeys.categories });
  void qc.invalidateQueries({ queryKey: queryKeys.items });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (body: CategoryCreateInput) => api.createCategory(body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.categories }),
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

// --- Backups ---------------------------------------------------------------------------------------------

/** Gespeicherte Backups; nur laden, wenn die Liste sichtbar ist. */
export function useBackups(enabled: boolean) {
  return useQuery({ queryKey: queryKeys.backups, queryFn: api.listBackups, enabled });
}

export function useCreateBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.createBackup(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.backups }),
  });
}

// --- API-Tokens -------------------------------------------------------------------------------------------

export function useTokens() {
  return useQuery({ queryKey: queryKeys.tokens, queryFn: api.listTokens });
}

export function useCreateToken() {
  const qc = useQueryClient();
  return useMutation({
    // Fehler zeigt das Formular selbst.
    meta: { errorToast: false },
    mutationFn: (name: string) => api.createToken(name),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.tokens }),
  });
}

export function useDeleteToken() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteToken(id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.tokens }),
  });
}

// --- Fotos ------------------------------------------------------------------------------------------------

export function useUploadImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, image }: { id: number; image: Blob }) => api.uploadImage(id, image),
    onSuccess: (item) => upsertItem(qc, item),
  });
}

export function useDeleteImage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteImage(id),
    onSuccess: (item) => upsertItem(qc, item),
  });
}

// --- Anmeldung --------------------------------------------------------------------------------------------

export function useAuthStatus() {
  return useQuery({ queryKey: queryKeys.auth, queryFn: api.authStatus, staleTime: 5 * 60_000 });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (password: string) => api.login(password),
    onSuccess: async () => {
      await qc.invalidateQueries();
    },
  });
}

/** Sprache des Kontos setzen (`null` = Standard der Instanz) und sofort anwenden. */
export function useSetAccountLanguage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (language: Language | null) => api.setAccountLanguage(language),
    onSuccess: async (status) => {
      qc.setQueryData<AuthStatus>(queryKeys.auth, status);
      await i18n.setLanguage(status.language ?? status.default_language);
    },
  });
}

/** Passwort ändern. Dieses Gerät bleibt angemeldet (die Antwort setzt ein neues Cookie). */
export function useChangePassword() {
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (body: PasswordChange) => api.changePassword(body),
  });
}

/** Abmelden: Cookie löschen, Query-Cache und die API-Caches des Service Workers leeren. */
export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.logout(),
    onSettled: async () => {
      qc.clear();
      if ('caches' in window) {
        const names = await caches.keys();
        await Promise.all(names.filter((n) => n.startsWith('api-')).map((n) => caches.delete(n)));
      }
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
