// fetch-Wrapper für die eigene API: JSON rein/raus, Fehler als ApiError mit deutscher Meldung.

import type {
  ErrorResponse,
  Item,
  ItemCreateInput,
  ItemPatch,
  Location,
  LocationCreate,
  LocationPatch,
} from '../../shared/schemas';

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

async function request<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  let body: string | undefined;
  if (init.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.body);
  }

  let res: Response;
  try {
    res = await fetch(path, { method: init.method ?? 'GET', headers, body, credentials: 'same-origin' });
  } catch {
    throw new ApiError('Keine Verbindung zum Server. Bist du offline?', 0, 'network');
  }

  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    if (isErrorResponse(data)) {
      throw new ApiError(data.error.message, res.status, data.error.code, data.error.details);
    }
    throw new ApiError(`Unerwartete Antwort vom Server (HTTP ${res.status}).`, res.status, 'internal');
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

  listLocations: () => request<{ locations: Location[] }>('/api/locations').then((r) => r.locations),
  createLocation: (body: LocationCreate) => request<Location>('/api/locations', { method: 'POST', body }),
  updateLocation: (id: number, body: LocationPatch) =>
    request<Location>(`/api/locations/${id}`, { method: 'PATCH', body }),
  deleteLocation: (id: number) => request<void>(`/api/locations/${id}`, { method: 'DELETE' }),
};

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return 'Unbekannter Fehler';
}
