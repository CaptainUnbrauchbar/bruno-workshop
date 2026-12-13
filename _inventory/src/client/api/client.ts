// fetch-Wrapper für die eigene API: JSON rein/raus, Fehler als ApiError. Schickt die aktive Sprache als
// Accept-Language, damit der Server seine Meldungen darin formuliert.

import type { Language } from '../../shared/i18n/core';
import type {
  AccountPatch,
  ApiToken,
  ApiTokenCreated,
  AuthStatus,
  Backup,
  Category,
  CategoryCreateInput,
  CategoryPatch,
  ErrorResponse,
  Item,
  ItemCreateInput,
  ItemPatch,
  Location,
  LocationCreate,
  LocationPatch,
  PasswordChange,
} from '../../shared/schemas';
import { getLanguage, getT } from '../i18n';

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly details: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function isErrorResponse(value: unknown): value is ErrorResponse {
  return (
    typeof value === 'object' &&
    value !== null &&
    'error' in value &&
    typeof (value as ErrorResponse).error?.message === 'string'
  );
}

// Wird bei 401 aufgerufen (außer beim Login selbst): leitet zur Login-Seite um. Gesetzt in main.tsx.
let unauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(handler: () => void) {
  unauthorizedHandler = handler;
}

interface RequestInit {
  method?: string;
  /** JSON-Body. */
  body?: unknown;
  /** Roher Body (z. B. ein Bild) samt Content-Type. */
  raw?: { data: Blob; type: string };
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', 'Accept-Language': getLanguage() };
  let body: BodyInit | undefined;
  if (init.raw) {
    headers['Content-Type'] = init.raw.type;
    body = init.raw.data;
  } else if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }

  let res: Response;
  try {
    res = await fetch(path, { method: init.method ?? 'GET', headers, body, credentials: 'same-origin' });
  } catch {
    throw new ApiError(getT().common.networkError, 0, 'network');
  }

  if (res.status === 401 && path !== '/api/auth/login') unauthorizedHandler?.();
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    if (isErrorResponse(data)) {
      throw new ApiError(data.error.message, res.status, data.error.code, data.error.details);
    }
    throw new ApiError(getT().common.unexpectedResponse(res.status), res.status, 'internal');
  }
  return data as T;
}

export const api = {
  listItems: () => request<{ items: Item[] }>('/api/items').then((r) => r.items),
  createItem: (body: ItemCreateInput) => request<Item>('/api/items', { method: 'POST', body }),
  updateItem: (id: number, body: ItemPatch) => request<Item>(`/api/items/${id}`, { method: 'PATCH', body }),
  deleteItem: (id: number) => request<void>(`/api/items/${id}`, { method: 'DELETE' }),
  adjust: (id: number, delta: number) =>
    request<Item>(`/api/items/${id}/adjust`, { method: 'POST', body: { delta } }),
  weigh: (id: number, bruttogewicht_g: number) =>
    request<Item>(`/api/items/${id}/weigh`, { method: 'POST', body: { bruttogewicht_g } }),
  uploadImage: (id: number, image: Blob) =>
    request<Item>(`/api/items/${id}/image`, { method: 'PUT', raw: { data: image, type: image.type } }),
  deleteImage: (id: number) => request<Item>(`/api/items/${id}/image`, { method: 'DELETE' }),

  listLocations: () => request<{ locations: Location[] }>('/api/locations').then((r) => r.locations),
  createLocation: (body: LocationCreate) => request<Location>('/api/locations', { method: 'POST', body }),
  updateLocation: (id: number, body: LocationPatch) =>
    request<Location>(`/api/locations/${id}`, { method: 'PATCH', body }),
  deleteLocation: (id: number) => request<void>(`/api/locations/${id}`, { method: 'DELETE' }),

  listCategories: () => request<{ categories: Category[] }>('/api/categories').then((r) => r.categories),
  createCategory: (body: CategoryCreateInput) =>
    request<Category>('/api/categories', { method: 'POST', body }),
  updateCategory: (id: number, body: CategoryPatch) =>
    request<Category>(`/api/categories/${id}`, { method: 'PATCH', body }),
  deleteCategory: (id: number) => request<void>(`/api/categories/${id}`, { method: 'DELETE' }),

  listBackups: () => request<{ backups: Backup[] }>('/api/backups').then((r) => r.backups),
  createBackup: () => request<Backup>('/api/backups', { method: 'POST' }),

  listTokens: () => request<{ tokens: ApiToken[] }>('/api/tokens').then((r) => r.tokens),
  createToken: (name: string) => request<ApiTokenCreated>('/api/tokens', { method: 'POST', body: { name } }),
  deleteToken: (id: number) => request<void>(`/api/tokens/${id}`, { method: 'DELETE' }),

  authStatus: () => request<AuthStatus>('/api/auth/me'),
  setAccountLanguage: (language: Language | null) =>
    request<AuthStatus>('/api/auth/me', { method: 'PATCH', body: { language } satisfies AccountPatch }),
  login: (password: string) => request<void>('/api/auth/login', { method: 'POST', body: { password } }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  changePassword: (body: PasswordChange) => request<void>('/api/auth/password', { method: 'POST', body }),
};

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return getT().common.unknownError;
}
