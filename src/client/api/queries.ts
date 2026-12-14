// TanStack-Query-Hooks. Listen: eigene Aufträge (`['jobs', 'mine']`) und alle (`['jobs', 'all']`, nur Admin).
// Ein einzelner Auftrag (`['job', id]`) startet mit dem Stand aus einer Liste und lädt dann frisch.
// Nach jeder Änderung werden beide Listen neu geladen (Plätze in der Warteschlange verschieben sich).

import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { Language } from '../../shared/i18n/core';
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
  UserCreateInput,
  UserPatch,
} from '../../shared/schemas';
import { i18n } from '../i18n';
import { forgetAuthStatus, rememberAuthStatus, rememberedAuthStatus } from '../lib/offlineAdmin';
import { forgetPushDevice } from '../lib/push';
import { ApiError, api } from './client';

declare module '@tanstack/react-query' {
  interface Register {
    mutationMeta: {
      /** `false`: Fehler nicht als Toast zeigen (z. B. weil das Formular sie selbst anzeigt). */
      errorToast?: boolean;
    };
  }
}

export const queryKeys = {
  auth: ['auth'] as const,
  jobs: ['jobs'] as const,
  myJobs: ['jobs', 'mine'] as const,
  allJobs: ['jobs', 'all'] as const,
  job: (id: number) => ['job', id] as const,
  events: (id: number) => ['events', id] as const,
  users: ['users'] as const,
  filaments: ['filaments'] as const,
  tokens: ['tokens'] as const,
  storage: ['storage'] as const,
  backups: ['backups'] as const,
  /** Root of every key of the inventory section (api/inventory/queries.ts): none collides with the above. */
  inventory: ['inventory'] as const,
};

/** Warteschlangen ändern sich durch andere: sichtbare Listen alle 30 s auffrischen. */
const LIST_REFRESH_MS = 30_000;

// --- Anmeldung --------------------------------------------------------------------------------------------

/**
 * Sprache des Kontos übernehmen (gewählt oder Standard der Instanz). Ohne Anmeldung bleibt die zuletzt aktive
 * Sprache dieses Geräts.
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

/** Angemeldeter Nutzer (oder `null`, solange unbekannt). */
export function useCurrentUser() {
  return useAuthStatus().data?.user ?? null;
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ name, pin }: { name: string; pin: string }) => api.login(name, pin).then(applyLanguage),
    onSuccess: (status) => {
      // Daten einer vorher angemeldeten Person verwerfen.
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
      qc.setQueryData(queryKeys.auth, status);
      rememberAuthStatus(status);
    },
  });
}

/** Abmelden: Session beenden, Query-Cache und die API-Caches des Service Workers leeren. */
export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      // Gerät vom Push abmelden, solange die Session noch gilt (sonst bekäme die nächste Person fremde Nachrichten).
      await forgetPushDevice();
      await api.logout();
    },
    onSettled: async () => {
      qc.clear();
      forgetAuthStatus();
      if ('caches' in window) {
        // Every cache with data of a person starts with `api-` (vite.config.ts), the inventory's too.
        const names = await caches.keys();
        await Promise.all(names.filter((n) => n.startsWith('api-')).map((n) => caches.delete(n)));
      }
    },
  });
}

/** Sprache im Konto ändern (`null` = Standard der Instanz); gilt sofort und auf allen Geräten. */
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

// --- Aufträge lesen ---------------------------------------------------------------------------------------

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

// --- Aufträge ändern --------------------------------------------------------------------------------------

/** Nach einer Änderung: Auftrag direkt übernehmen, Listen neu laden. */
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

/** Nach Uploads und gelöschten Dateien: Auftrag und Listen neu laden. */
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
      // Statuswechsel und Nachricht stehen im Verlauf; abgezogenes Filament ändert die Spulen.
      void qc.invalidateQueries({ queryKey: queryKeys.events(job.id) });
      void qc.invalidateQueries({ queryKey: queryKeys.filaments });
      // A spool is an item of the inventory: its list (if an admin has it open) shows the new weight.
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

// --- Verlauf ----------------------------------------------------------------------------------------------

export function useJobEvents(id: number) {
  return useQuery({
    queryKey: queryKeys.events(id),
    queryFn: () => api.jobEvents(id),
    enabled: Number.isInteger(id) && id > 0,
    // Antworten kommen von anderen: offen gehaltene Aufträge auffrischen.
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

/** Lesestand setzen und `unread_count` sofort lokal auf 0, damit Punkte und Zähler verschwinden. */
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

// --- API-Tokens -------------------------------------------------------------------------------------------

export function useTokens() {
  return useQuery({ queryKey: queryKeys.tokens, queryFn: api.listTokens });
}

export function useCreateToken() {
  const qc = useQueryClient();
  return useMutation({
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

// --- Speicher und Backups (Admin) ------------------------------------------------------------------------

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

// --- Nutzer -----------------------------------------------------------------------------------------------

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
      // Umbenennen ändert `user_name` in den Aufträgen.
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
