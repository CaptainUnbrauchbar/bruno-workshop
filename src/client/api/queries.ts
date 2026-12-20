// TanStack Query hooks. Lists: one's own jobs (`['jobs', 'mine']`) and all (`['jobs', 'all']`, admins only).
// A single job (`['job', id]`) starts with the state from a list and then loads afresh.
// After every change both lists are loaded again (places in the queue shift).

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { ApiTokenKind } from '../../shared/bridgeRules';
import type { Language } from '../../shared/i18n/core';
import type { PushEvent } from '../../shared/pushEvents';
import type {
  AdminJobPatch,
  AuthStatus,
  Job,
  JobCreateInput,
  JobEvent,
  JobList,
  JobPatch,
  MoveDirection,
  PinChange,
  PushPreference,
  UserCreateInput,
  UserPatch,
} from '../../shared/schemas';
import { i18n } from '../i18n';
import { forgetBridgeSettings } from '../lib/bridge';
import { forgetAuthStatus, rememberAuthStatus, rememberedAuthStatus } from '../lib/offlineAdmin';
import { forgetPushDevice } from '../lib/push';
import { withSwitch, withSwitchFrom } from '../lib/pushSwitches';
import { ApiError, api } from './client';

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** `false`: do not show errors as a toast (for example because the form shows them itself). */
      errorToast?: boolean;
    };
  }
}

export const queryKeys = {
  // lib/bridgeSpoolHint.ts reads it under the same key (SPOOL_HINT_KEYS).
  auth: ['auth'] as const,
  jobs: ['jobs'] as const,
  myJobs: ['jobs', 'mine'] as const,
  allJobs: ['jobs', 'all'] as const,
  job: (id: number) => ['job', id] as const,
  events: (id: number) => ['events', id] as const,
  users: ['users'] as const,
  filaments: ['filaments'] as const,
  tokens: ['tokens'] as const,
  pushPreferences: ['push', 'preferences'] as const,
  storage: ['storage'] as const,
  backups: ['backups'] as const,
  /** Root of every key of the inventory section (api/inventory/queries.ts): none collides with the above. */
  inventory: ['inventory'] as const,
};

/** Others change the queues: refresh visible lists every 30 s. */
const LIST_REFRESH_MS = 30_000;

// --- Sign-in ----------------------------------------------------------------------------------------------

/**
 * Takes over the language of the account (chosen or the default of the instance). Without a sign-in, the
 * language last active on this device stays.
 */
async function applyLanguage(status: AuthStatus): Promise<AuthStatus> {
  if (status.authenticated) await i18n.setLanguage(status.language ?? status.default_language);
  return status;
}

/**
 * Who is signed in. Without any answer from the server (offline) an admin starts with the status this device saw
 * last, so that the inventory stays readable from the caches of the service worker (lib/offlineAdmin.ts).
 */
async function loadAuthStatus(): Promise<AuthStatus> {
  try {
    const status = await api.authStatus();
    rememberAuthStatus(status);
    return status;
  } catch (error) {
    const remembered = error instanceof ApiError && error.status === 0 ? rememberedAuthStatus() : null;
    if (!remembered) throw error;
    return remembered;
  }
}

export function useAuthStatus() {
  return useQuery({
    queryKey: queryKeys.auth,
    queryFn: () => loadAuthStatus().then(applyLanguage),
    staleTime: 5 * 60_000,
  });
}

/** The signed-in user (or `null` while unknown). */
export function useCurrentUser() {
  return useAuthStatus().data?.user ?? null;
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ name, pin }: { name: string; pin: string }) => api.login(name, pin).then(applyLanguage),
    onSuccess: (status) => {
      // Discard the data of a person signed in before.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
      qc.setQueryData(queryKeys.auth, status);
      rememberAuthStatus(status);
    },
  });
}

/** Sign-out: end the session, clear the query cache and the API caches of the service worker. */
export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      // Unsubscribe the device from push while the session is still valid (otherwise the next person would get
      // someone else's messages).
      await forgetPushDevice();
      await api.logout();
    },
    onSettled: async () => {
      qc.clear();
      forgetAuthStatus();
      // The bridge token is a secret of this admin on this device: it leaves with the sign-out.
      forgetBridgeSettings();
      if ('caches' in window) {
        // Every cache with data of a person starts with `api-` (vite.config.ts), the inventory's too.
        const names = await caches.keys();
        await Promise.all(names.filter((n) => n.startsWith('api-')).map((n) => caches.delete(n)));
      }
    },
  });
}

/** Changes the language of the account (`null` = default of the instance); applies at once and on all devices. */
export function useSetLanguage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (language: Language | null) => api.updateAccount({ language }).then(applyLanguage),
    onSuccess: (status) => {
      qc.setQueryData(queryKeys.auth, status);
      rememberAuthStatus(status);
    },
  });
}

export function useChangePin() {
  return useMutation({ meta: { errorToast: false }, mutationFn: (body: PinChange) => api.changePin(body) });
}

// --- Reading jobs -----------------------------------------------------------------------------------------

export function useMyJobs() {
  return useQuery({ queryKey: queryKeys.myJobs, queryFn: api.myJobs, refetchInterval: LIST_REFRESH_MS });
}

export function useAllJobs(enabled = true) {
  return useQuery({
    queryKey: queryKeys.allJobs,
    queryFn: api.allJobs,
    refetchInterval: LIST_REFRESH_MS,
    enabled,
  });
}

/**
 * Restores the printer's records of a file; afterwards the request pages and the inventory (its open bookings and
 * a spool's usage, all under `queryKeys.inventory`) read them anew.
 */
export function useRestoreBridgeRecords() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (file: unknown) => api.restoreBridgeRecords(file),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
      void qc.invalidateQueries({ queryKey: queryKeys.inventory });
    },
  });
}

function findInLists(qc: QueryClient, id: number): Job | undefined {
  for (const key of [queryKeys.myJobs, queryKeys.allJobs]) {
    const job = qc.getQueryData<JobList>(key)?.jobs.find((j) => j.id === id);
    if (job) return job;
  }
  return undefined;
}

export function useJob(id: number) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: queryKeys.job(id),
    queryFn: () => api.getJob(id),
    placeholderData: () => findInLists(qc, id),
    enabled: Number.isInteger(id) && id > 0,
  });
}

// --- Changing jobs ----------------------------------------------------------------------------------------

/** After a change: take over the job directly, reload the lists. */
function afterJobChange(qc: QueryClient, job: Job) {
  qc.setQueryData(queryKeys.job(job.id), job);
  void qc.invalidateQueries({ queryKey: queryKeys.jobs });
}

export function useCreateJob() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (body: JobCreateInput) => api.createJob(body),
    onSuccess: (job) => afterJobChange(qc, job),
  });
}

export function useUpdateJob() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, patch }: { id: number; patch: JobPatch }) => api.updateJob(id, patch),
    onSuccess: (job) => afterJobChange(qc, job),
  });
}

export function useDeleteJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteJob(id),
    onSuccess: (_result, id) => {
      qc.removeQueries({ queryKey: queryKeys.job(id) });
      for (const key of [queryKeys.myJobs, queryKeys.allJobs]) {
        qc.setQueryData<JobList>(
          key,
          (list) => list && { ...list, jobs: list.jobs.filter((j) => j.id !== id) },
        );
      }
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

/** After uploads and deleted files: reload the job and the lists. */
export function useRefreshJob() {
  const qc = useQueryClient();
  return (id: number) =>
    Promise.all([
      qc.invalidateQueries({ queryKey: queryKeys.job(id) }),
      qc.invalidateQueries({ queryKey: queryKeys.jobs }),
    ]);
}

export function useAdminUpdateJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, patch }: { id: number; patch: AdminJobPatch }) => api.adminUpdateJob(id, patch),
    onSuccess: (job) => {
      afterJobChange(qc, job);
      // Status change and message are in the history.
      void qc.invalidateQueries({ queryKey: queryKeys.events(job.id) });
      void qc.invalidateQueries({ queryKey: queryKeys.filaments });
      // The recorded usage (spool, grams, cost) is shown with the spool's own data.
      void qc.invalidateQueries({ queryKey: queryKeys.inventory });
    },
  });
}

export function usePurgeJobFiles() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.purgeJobFiles(id),
    onSuccess: (_result, id) => {
      void qc.invalidateQueries({ queryKey: queryKeys.job(id) });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
      void qc.invalidateQueries({ queryKey: queryKeys.storage });
    },
  });
}

export function useMoveJob() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, direction }: { id: number; direction: MoveDirection }) => api.moveJob(id, direction),
    onSuccess: (job) => afterJobChange(qc, job),
  });
}

// --- History ----------------------------------------------------------------------------------------------

export function useJobEvents(id: number) {
  return useQuery({
    queryKey: queryKeys.events(id),
    queryFn: () => api.jobEvents(id),
    enabled: Number.isInteger(id) && id > 0,
    // Replies come from others: refresh jobs that are kept open.
    refetchInterval: LIST_REFRESH_MS,
  });
}

export function useAddComment(jobId: number) {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (body: string) => api.addComment(jobId, body),
    onSuccess: (event) => {
      qc.setQueryData<JobEvent[]>(queryKeys.events(jobId), (list) => (list ? [...list, event] : [event]));
      void qc.invalidateQueries({ queryKey: queryKeys.job(jobId) });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

export function useDeleteComment(jobId: number) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (eventId: number) => api.deleteComment(jobId, eventId),
    onSuccess: (_result, eventId) => {
      qc.setQueryData<JobEvent[]>(queryKeys.events(jobId), (list) => list?.filter((e) => e.id !== eventId));
      void qc.invalidateQueries({ queryKey: queryKeys.job(jobId) });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

/** Sets how far was read and `unread_count` locally to 0 at once, so that dots and counters disappear. */
export function useMarkRead() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ jobId, lastEventId }: { jobId: number; lastEventId: number }) =>
      api.markRead(jobId, lastEventId),
    onMutate: ({ jobId }) => {
      const clear = (job: Job) => (job.id === jobId ? { ...job, unread_count: 0 } : job);
      qc.setQueryData<Job>(queryKeys.job(jobId), (job) => job && clear(job));
      for (const key of [queryKeys.myJobs, queryKeys.allJobs]) {
        qc.setQueryData<JobList>(key, (list) => list && { ...list, jobs: list.jobs.map(clear) });
      }
    },
  });
}

// --- Filament ---------------------------------------------------------------------------------------------

export function useFilaments(enabled = true) {
  return useQuery({ queryKey: queryKeys.filaments, queryFn: api.filaments, staleTime: 60_000, enabled });
}

// --- API tokens -------------------------------------------------------------------------------------------

// --- Notifications ----------------------------------------------------------------------------------------

/** The person's switches per kind of push (they apply on all devices). */
export function usePushPreferences() {
  return useQuery({ queryKey: queryKeys.pushPreferences, queryFn: api.pushPreferences });
}

/**
 * Sets one switch; the list shows it at once and goes back if the server refuses. Every answer and every refusal
 * touches its own switch only, so two quick taps on different switches do not flicker (lib/pushSwitches.ts).
 */
export function useSetPushPreference() {
  const qc = useQueryClient();
  const key = queryKeys.pushPreferences;
  return useMutation({
    mutationFn: ({ event, enabled }: { event: PushEvent; enabled: boolean }) =>
      api.setPushPreferences({ [event]: enabled }),
    onMutate: async ({ event, enabled }) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<PushPreference[]>(key);
      qc.setQueryData<PushPreference[]>(key, (list) => withSwitch(list, event, enabled));
      return { before };
    },
    onError: (_error, { event }, context) =>
      qc.setQueryData<PushPreference[]>(key, (list) => withSwitchFrom(list, context?.before, event)),
    onSuccess: (answer, { event }) =>
      qc.setQueryData<PushPreference[]>(key, (list) => withSwitchFrom(list ?? answer, answer, event)),
  });
}

export function useTokens() {
  return useQuery({ queryKey: queryKeys.tokens, queryFn: api.listTokens });
}

export function useCreateToken() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ name, kind }: { name: string; kind: ApiTokenKind }) => api.createToken(name, kind),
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

// --- Storage and backups (admin) -------------------------------------------------------------------------

export function useStorage(enabled = true) {
  return useQuery({ queryKey: queryKeys.storage, queryFn: api.storage, enabled });
}

export function usePurgeExpired() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.purgeExpired(),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.storage });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

export function useBackups(enabled = true) {
  return useQuery({ queryKey: queryKeys.backups, queryFn: api.listBackups, enabled });
}

export function useCreateBackup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.createBackup(),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.backups }),
  });
}

// --- Users ------------------------------------------------------------------------------------------------

export function useUsers() {
  return useQuery({ queryKey: queryKeys.users, queryFn: api.listUsers });
}

export function useCreateUser() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: (body: UserCreateInput) => api.createUser(body),
    onSuccess: () => void qc.invalidateQueries({ queryKey: queryKeys.users }),
  });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ id, patch }: { id: number; patch: UserPatch }) => api.updateUser(id, patch),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.users });
      // Renaming changes `user_name` in the jobs.
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}

export function useDeleteUser() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.deleteUser(id),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: queryKeys.users });
      void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    },
  });
}
