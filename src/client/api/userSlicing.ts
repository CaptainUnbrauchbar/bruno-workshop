// Slicing for users (`/api/slicing/*`, routes/slicing.ts): a person slices their own 3D request through the app; the
// bridge slices on the server. Typed calls and their queries. A slicing under way is asked for every 2 s while the
// page is visible; a push says when it has ended while the page is closed.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  isOpenSlicing,
  USER_SLICING_LIMITS,
  type SlicingCatalog,
  type StartSlicingBody,
  type UserSlicing,
  type UserSlicingList,
} from '../../shared/userSlicing';
import { gunzipIfNeeded, readBlp, readCapped } from '../lib/blp';
import { ApiError, request } from './client';

export const userSlicingApi = {
  catalog: () => request<SlicingCatalog>('/api/slicing/catalog'),
  list: (requestId: number) => request<UserSlicingList>(`/api/slicing/requests/${requestId}`),
  get: (id: string) => request<UserSlicing>(`/api/slicing/${id}`),
  start: (requestId: number, body: StartSlicingBody) =>
    request<UserSlicing>(`/api/slicing/requests/${requestId}`, { method: 'POST', body }),
  cancel: (id: string) => request<UserSlicing>(`/api/slicing/${id}/cancel`, { method: 'POST' }),
  discard: (id: string) => request<UserSlicing>(`/api/slicing/${id}/discard`, { method: 'POST' }),
  /**
   * The layer preview, unpacked here (the app sends it gzipped as `application/gzip`). Neither the body nor its
   * unpacking may pass `BLP_MAX_BYTES` (`BlpError` `too_large`), as in the admin's view.
   */
  preview: async (id: string, signal?: AbortSignal): Promise<Uint8Array> => {
    const res = await fetch(`/api/slicing/${id}/preview`, { credentials: 'same-origin', signal });
    if (!res.ok) throw new ApiError(`HTTP ${res.status}`, res.status, 'preview');
    if (!res.body) throw new ApiError('HTTP 200 without a body', 200, 'preview');
    return gunzipIfNeeded(await readCapped(res.body));
  },
};

export const userSlicingKeys = {
  catalog: ['slicing-catalog'] as const,
  list: (requestId: number) => ['user-slicings', requestId] as const,
  one: (id: string) => ['user-slicing', id] as const,
  preview: (id: string) => ['user-slicing-preview', id] as const,
};

/** What may be chosen now; asked again every 30 s (the bridge sends a new catalog when the nozzle or plate change). */
export function useSlicingCatalog(enabled = true) {
  return useQuery<SlicingCatalog, ApiError>({
    queryKey: userSlicingKeys.catalog,
    queryFn: () => userSlicingApi.catalog(),
    enabled,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
    retry: (failures, error) => error.status !== 403 && error.status !== 401 && failures < 2,
  });
}

/** The slicings of a request, newest first; every 2 s while one is under way. */
export function useUserSlicings(requestId: number, enabled = true) {
  return useQuery<UserSlicingList, ApiError>({
    queryKey: userSlicingKeys.list(requestId),
    queryFn: () => userSlicingApi.list(requestId),
    enabled,
    refetchInterval: (query) =>
      query.state.data?.slicings.some((s) => isOpenSlicing(s.status)) ? USER_SLICING_LIMITS.poll_ms : false,
    refetchIntervalInBackground: false,
  });
}

/** One slicing; every 2 s while it is under way. */
export function useUserSlicing(id: string | null, initial?: UserSlicing) {
  return useQuery<UserSlicing, ApiError>({
    queryKey: userSlicingKeys.one(id ?? ''),
    queryFn: () => userSlicingApi.get(id ?? ''),
    enabled: id !== null,
    initialData: initial,
    refetchInterval: (query) =>
      query.state.data && isOpenSlicing(query.state.data.status) ? USER_SLICING_LIMITS.poll_ms : false,
    refetchIntervalInBackground: false,
  });
}

export function useUserSlicingPreview(id: string | null, enabled: boolean) {
  return useQuery({
    queryKey: userSlicingKeys.preview(id ?? ''),
    queryFn: async ({ signal }) => readBlp(await userSlicingApi.preview(id ?? '', signal)),
    enabled: id !== null && enabled,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: 1,
  });
}

function useSettle(requestId: number) {
  const client = useQueryClient();
  return (slicing: UserSlicing) => {
    client.setQueryData(userSlicingKeys.one(slicing.id), slicing);
    void client.invalidateQueries({ queryKey: userSlicingKeys.list(requestId) });
    void client.invalidateQueries({ queryKey: userSlicingKeys.catalog });
  };
}

export function useStartUserSlicing(requestId: number) {
  const settle = useSettle(requestId);
  return useMutation<UserSlicing, ApiError, StartSlicingBody>({
    mutationFn: (body) => userSlicingApi.start(requestId, body),
    onSuccess: settle,
  });
}

export function useCancelUserSlicing(requestId: number) {
  const settle = useSettle(requestId);
  return useMutation<UserSlicing, ApiError, string>({
    mutationFn: (id) => userSlicingApi.cancel(id),
    onSuccess: settle,
  });
}

export function useDiscardUserSlicing(requestId: number) {
  const settle = useSettle(requestId);
  return useMutation<UserSlicing, ApiError, string>({
    mutationFn: (id) => userSlicingApi.discard(id),
    onSuccess: settle,
  });
}
