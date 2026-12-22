// fetch wrapper for the app's own API: JSON in and out, errors as ApiError with the message in the active language
// (`Accept-Language`). Files are uploaded with XMLHttpRequest, because fetch reports no upload progress.

import type { Machine } from '../../shared/bridgeChannel';
import type { BridgeRecordsImportResult } from '../../shared/bridgeRecords';
import type { ApiTokenKind } from '../../shared/bridgeRules';
import type { FileKind } from '../../shared/jobs';
import type {
  AccountPatch,
  AdminJobPatch,
  ApiToken,
  ApiTokenCreated,
  AuthStatus,
  Backup,
  ErrorResponse,
  FilamentOverview,
  Job,
  JobCreateInput,
  JobEvent,
  JobFile,
  JobList,
  JobPatch,
  MoveDirection,
  PinChange,
  PurgeResult,
  PushPreferences,
  PushPreferencesPatch,
  PushSubscriptionInput,
  PushTestResult,
  Storage,
  User,
  UserCreateInput,
  UserPatch,
} from '../../shared/schemas';
import type { BridgeReport, RequestProgress } from '../../shared/requestProgress';
import { getLanguage, getT } from '../i18n';

/**
 * A job as its detail page holds it: `GET /api/jobs/{id}` adds `machine` (what the printer reported). A job taken
 * from a list, or returned by a change, comes without it until the detail is loaded again.
 */
export type JobWithMachine = Job & { machine?: Machine };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: { path: string; message: string }[];

  constructor(
    message: string,
    status: number,
    code: string,
    details: { path: string; message: string }[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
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

function toApiError(status: number, data: unknown): ApiError {
  if (isErrorResponse(data)) {
    return new ApiError(data.error.message, status, data.error.code, data.error.details);
  }
  return new ApiError(getT().common.unexpectedResponse(status), status, 'internal');
}

const networkError = () => new ApiError(getT().common.networkError, 0, 'network');

// Called on a 401 (except for /api/auth/*): redirects to the sign-in page. Set in main.tsx.
let unauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(handler: () => void) {
  unauthorizedHandler = handler;
}

export interface RequestOptions {
  method?: string;
  /** JSON body. */
  body?: unknown;
  /** Raw body (for example a photo of the inventory) with its content type. */
  raw?: { data: Blob; type: string };
}

/** One call to the own API. Exported for the API layers next to this one (api/inventory/client.ts). */
export async function request<T>(path: string, init: RequestOptions = {}): Promise<T> {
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
    throw networkError();
  }

  if (res.status === 401 && !path.startsWith('/api/auth/')) unauthorizedHandler?.();
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) throw toApiError(res.status, data);
  return data as T;
}

function uploadContentType(kind: FileKind, file: Blob): string {
  if (kind === 'image') return file.type || 'image/jpeg';
  if (kind === 'document') return 'application/pdf';
  return 'application/octet-stream';
}

/** Key figures of a 3D model, computed in the browser (for the filament estimate). */
export interface ModelStats {
  volumeCm3: number;
  /** `null` for a project of several plates: across all of them it says nothing. */
  sizeMm: [number, number, number] | null;
}

/** Uploads a file; `onProgress` receives the fraction 0…1. */
export function uploadFile(
  jobId: number,
  kind: FileKind,
  file: Blob,
  name: string,
  onProgress?: (fraction: number) => void,
  stats?: ModelStats | null,
): Promise<JobFile> {
  const query = new URLSearchParams({ kind, name });
  if (stats) {
    const round = (n: number) => String(Math.round(n * 100) / 100);
    query.set('volume_cm3', round(stats.volumeCm3));
    if (stats.sizeMm) {
      query.set('size_x', round(stats.sizeMm[0]));
      query.set('size_y', round(stats.sizeMm[1]));
      query.set('size_z', round(stats.sizeMm[2]));
    }
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', `/api/jobs/${jobId}/files?${query.toString()}`);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.setRequestHeader('Accept-Language', getLanguage());
    xhr.setRequestHeader('Content-Type', uploadContentType(kind, file));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.(event.loaded / event.total);
    };
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = JSON.parse(xhr.responseText) as unknown;
      } catch {
        // not JSON
      }
      if (xhr.status === 401) unauthorizedHandler?.();
      if (xhr.status >= 200 && xhr.status < 300) resolve(data as JobFile);
      else reject(toApiError(xhr.status, data));
    };
    xhr.onerror = () => reject(networkError());
    xhr.send(file);
  });
}

export const api = {
  authStatus: () => request<AuthStatus>('/api/auth/me'),
  login: (name: string, pin: string) =>
    request<AuthStatus>('/api/auth/login', { method: 'POST', body: { name, pin } }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  changePin: (body: PinChange) => request<void>('/api/auth/pin', { method: 'POST', body }),
  updateAccount: (body: AccountPatch) => request<AuthStatus>('/api/auth/me', { method: 'PATCH', body }),

  myJobs: () => request<JobList>('/api/jobs'),
  getJob: (id: number) => request<JobWithMachine>(`/api/jobs/${id}`),
  /** The live state of a job, for the page that stays open while it prints. */
  jobProgress: (id: number) => request<RequestProgress>(`/api/jobs/${id}/progress`),
  /** Admins: the reports of the printer bridge about a job. */
  bridgeReports: (id: number) =>
    request<{ events: BridgeReport[] }>(`/api/admin/jobs/${id}/bridge-events`).then((r) => r.events),
  createJob: (body: JobCreateInput) => request<Job>('/api/jobs', { method: 'POST', body }),
  updateJob: (id: number, body: JobPatch) => request<Job>(`/api/jobs/${id}`, { method: 'PATCH', body }),
  deleteJob: (id: number) => request<void>(`/api/jobs/${id}`, { method: 'DELETE' }),
  deleteFile: (jobId: number, fileId: number) =>
    request<Job>(`/api/jobs/${jobId}/files/${fileId}`, { method: 'DELETE' }),

  allJobs: () => request<JobList>('/api/admin/jobs'),
  /** What the printer bridge reported, from an export or backup: adds, never replaces, deducts nothing. */
  restoreBridgeRecords: (file: unknown) =>
    request<BridgeRecordsImportResult>('/api/admin/bridge-records/import', { method: 'POST', body: file }),
  adminUpdateJob: (id: number, body: AdminJobPatch) =>
    request<Job>(`/api/admin/jobs/${id}`, { method: 'PATCH', body }),
  moveJob: (id: number, direction: MoveDirection) =>
    request<Job>(`/api/admin/jobs/${id}/move`, { method: 'POST', body: { direction } }),

  jobEvents: (id: number) => request<{ events: JobEvent[] }>(`/api/jobs/${id}/events`).then((r) => r.events),
  addComment: (id: number, body: string) =>
    request<JobEvent>(`/api/jobs/${id}/comments`, { method: 'POST', body: { body } }),
  deleteComment: (id: number, eventId: number) =>
    request<void>(`/api/jobs/${id}/comments/${eventId}`, { method: 'DELETE' }),
  markRead: (id: number, lastEventId: number) =>
    request<void>(`/api/jobs/${id}/read`, { method: 'POST', body: { last_event_id: lastEventId } }),

  filaments: () => request<FilamentOverview>('/api/filaments'),

  pushKey: () => request<{ public_key: string }>('/api/push/key').then((r) => r.public_key),
  pushSubscribe: (body: PushSubscriptionInput) =>
    request<void>('/api/push/subscriptions', { method: 'POST', body }),
  pushUnsubscribe: (endpoint: string) =>
    request<void>('/api/push/subscriptions', { method: 'DELETE', body: { endpoint } }),
  pushTest: () => request<PushTestResult>('/api/push/test', { method: 'POST' }),
  pushPreferences: () => request<PushPreferences>('/api/push/preferences').then((r) => r.preferences),
  setPushPreferences: (body: PushPreferencesPatch) =>
    request<PushPreferences>('/api/push/preferences', { method: 'PATCH', body }).then((r) => r.preferences),

  listTokens: () => request<{ tokens: ApiToken[] }>('/api/tokens').then((r) => r.tokens),
  createToken: (name: string, kind: ApiTokenKind = 'personal') =>
    request<ApiTokenCreated>('/api/tokens', { method: 'POST', body: { name, kind } }),
  deleteToken: (id: number) => request<void>(`/api/tokens/${id}`, { method: 'DELETE' }),

  purgeJobFiles: (id: number) => request<PurgeResult>(`/api/admin/jobs/${id}/files`, { method: 'DELETE' }),
  storage: () => request<Storage>('/api/admin/storage'),
  purgeExpired: () => request<PurgeResult>('/api/admin/storage/purge', { method: 'POST' }),
  listBackups: () => request<{ backups: Backup[] }>('/api/admin/backups').then((r) => r.backups),
  createBackup: () => request<Backup>('/api/admin/backups', { method: 'POST' }),

  listUsers: () => request<{ users: User[] }>('/api/admin/users').then((r) => r.users),
  createUser: (body: UserCreateInput) => request<User>('/api/admin/users', { method: 'POST', body }),
  updateUser: (id: number, body: UserPatch) =>
    request<User>(`/api/admin/users/${id}`, { method: 'PATCH', body }),
  deleteUser: (id: number) => request<void>(`/api/admin/users/${id}`, { method: 'DELETE' }),
};

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return getT().common.unknownError;
}
