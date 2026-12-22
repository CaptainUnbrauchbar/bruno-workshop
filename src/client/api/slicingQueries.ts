// React side of the slicing view (AP-61): the profiles, the slicings of a request, one slicing followed live, its
// preview, and starting and cancelling. A slicing follows the `slicing` messages of the bridge's live connection
// (the view opens it with `useBridgePrinterLive`) and is polled while the connection does not deliver. The query keys
// hold neither the address nor the token.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import type { Slicing, SlicingList, StartSlicingBody } from '../../shared/bridgeSlicing';
import type { BridgeSettings } from '../lib/bridge';
import { readBlp } from '../lib/blp';
import { isActiveSlicing, isHeldJob } from '../lib/slicing';
import { bridgeApi, BRIDGE_READ_RETRY_DELAY_MS, BridgeError, retryBridgeRead } from './bridge';
import { bridgeKeys, subscribeLiveMessages, useDocumentVisible, usePrinterLiveState } from './bridgeQueries';
import { slicingApi, slicingOfLiveMessage, startSlicing } from './slicing';

export const slicingKeys = {
  profiles: (revision: number) => ['bridge', 'slicing', 'profiles', revision] as const,
  list: (revision: number, requestId: number) => ['bridge', 'slicing', 'list', revision, requestId] as const,
  one: (revision: number, id: string) => ['bridge', 'slicing', 'one', revision, id] as const,
  preview: (revision: number, id: string) => ['bridge', 'slicing', 'preview', revision, id] as const,
  job: (revision: number, id: number) => ['bridge', 'slicing', 'job', revision, id] as const,
};

/** A slicing under way, while the live connection does not deliver: asked every 2 s; with it, every 15 s as a net. */
export const SLICING_POLL_MS = { polled: 2_000, live: 15_000 } as const;

const requireSettings = (settings: BridgeSettings | null): BridgeSettings => {
  if (!settings) throw new Error('bridge not configured');
  return settings;
};

/** The process profiles; read again whenever the view opens (a preset saved on the desktop shows at once). */
export function useSlicingProfiles(settings: BridgeSettings | null, revision: number, enabled = true) {
  return useQuery({
    queryKey: slicingKeys.profiles(revision),
    queryFn: ({ signal }) => slicingApi.profiles(requireSettings(settings), { signal }),
    enabled: settings !== null && enabled,
    staleTime: 30_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
}

/** The slicings of a request: what the view resumes when it opens (one under way, or the one its address names). */
export function useRequestSlicings(settings: BridgeSettings | null, revision: number, requestId: number) {
  return useQuery({
    queryKey: slicingKeys.list(revision, requestId),
    queryFn: ({ signal }) => slicingApi.list(requireSettings(settings), requestId, { signal }),
    enabled: settings !== null && Number.isInteger(requestId) && requestId > 0,
    staleTime: 5_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
}

/** One slicing, followed until it ends: live messages go straight into the query, polling covers the rest. */
export function useSlicing(
  settings: BridgeSettings | null,
  revision: number,
  id: string | null,
  initial?: Slicing,
) {
  const queryClient = useQueryClient();
  const visible = useDocumentVisible();
  const live = usePrinterLiveState() === 'live';
  useEffect(() => {
    if (!id) return;
    return subscribeLiveMessages((type, message) => {
      if (type !== 'slicing') return;
      const slicing = slicingOfLiveMessage(message);
      if (!slicing || slicing.id !== id) return;
      queryClient.setQueryData(slicingKeys.one(revision, id), slicing);
    });
  }, [id, revision, queryClient]);
  const query = useQuery({
    queryKey: slicingKeys.one(revision, id ?? ''),
    queryFn: ({ signal }) => slicingApi.get(requireSettings(settings), id ?? '', { signal }),
    enabled: settings !== null && id !== null,
    initialData: initial && initial.id === id ? initial : undefined,
    initialDataUpdatedAt: 0,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      if (!visible || !status || !isActiveSlicing(status)) return false;
      return live ? SLICING_POLL_MS.live : SLICING_POLL_MS.polled;
    },
    refetchIntervalInBackground: false,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
  // The request's list follows: it says which plates of a project have a result.
  const { data } = query;
  useEffect(() => {
    if (!data) return;
    queryClient.setQueryData<SlicingList>(slicingKeys.list(revision, data.request_id), (old) =>
      old
        ? { ...old, slicings: old.slicings.map((entry) => (entry.id === data.id ? data : entry)) }
        : undefined,
    );
  }, [data, revision, queryClient]);
  return query;
}

/** The preview of a done slicing, read and checked once (it never changes). */
export function useSlicingPreview(
  settings: BridgeSettings | null,
  revision: number,
  id: string | null,
  enabled: boolean,
) {
  return useQuery({
    queryKey: slicingKeys.preview(revision, id ?? ''),
    queryFn: async ({ signal }) =>
      readBlp(await slicingApi.preview(requireSettings(settings), id ?? '', { signal })),
    enabled: settings !== null && id !== null && enabled,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
}

/**
 * Where the result's job stands in the queue: still on hold (the way to release it), no longer on hold (released,
 * printing or printed since) or gone (deleted). Asked again whenever the view comes back to the foreground.
 */
export type SlicingJobState = 'on_hold' | 'moved_on' | 'gone';

export function useSlicingJobState(settings: BridgeSettings | null, revision: number, jobId: number | null) {
  return useQuery({
    queryKey: slicingKeys.job(revision, jobId ?? 0),
    queryFn: async ({ signal }): Promise<SlicingJobState> => {
      try {
        const job = await bridgeApi.job(requireSettings(settings), jobId ?? 0, { signal });
        return isHeldJob(job) ? 'on_hold' : 'moved_on';
      } catch (error) {
        if (error instanceof BridgeError && error.status === 404) return 'gone';
        throw error;
      }
    },
    enabled: settings !== null && jobId !== null,
    staleTime: 5_000,
    retry: retryBridgeRead,
    retryDelay: BRIDGE_READ_RETRY_DELAY_MS,
    networkMode: 'always',
  });
}

/**
 * Starts a slicing (`startSlicing`: the bridge replaces the previous result's held job, `replaces_job_id`). The caller
 * shows a refusal itself (the bridge's message), so the app-wide toast stays off.
 */
export function useStartSlicing(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ body, replaceJob }: { body: StartSlicingBody; replaceJob?: number | null }) =>
      startSlicing(requireSettings(settings), body, replaceJob),
    onSuccess: (slicing) => {
      queryClient.setQueryData(slicingKeys.one(revision, slicing.id), slicing);
      queryClient.setQueryData<SlicingList>(slicingKeys.list(revision, slicing.request_id), (old) =>
        old ? { slicings: [slicing, ...old.slicings], active_id: slicing.id } : old,
      );
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: bridgeKeys.queue(revision) }),
  });
}

export function useCancelSlicing(settings: BridgeSettings | null, revision: number) {
  const queryClient = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (id: string) => slicingApi.cancel(requireSettings(settings), id),
    onSuccess: (slicing) => queryClient.setQueryData(slicingKeys.one(revision, slicing.id), slicing),
    onSettled: (_data, _error, id) =>
      void queryClient.invalidateQueries({ queryKey: slicingKeys.one(revision, id) }),
  });
}
