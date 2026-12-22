// The live state of a request and the printer's reports about it, for the request's page.
//
// The page of a request that prints asks `GET /api/jobs/{id}/progress` every 30 seconds while it is visible (the
// bridge sends no more often), once a minute while the printer is silent, and not at all for a request that waits,
// is done or closed: `progressPollInterval` (lib/requestProgress.ts). Everything else of the request – its status
// in full, its machine jobs, its bookings, its history – is loaded again only when `revision` in that answer
// changes, so an open page costs one small call per interval and nothing more.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isProgressEndState } from '../../shared/bridgeRules';
import type { Job } from '../../shared/schemas';
import { keptView, progressPollInterval, progressView, type ProgressView } from '../lib/requestProgress';
import { tellBridgeSpoolsChanged } from '../lib/bridgeSpoolHint';
import { api } from './client';
import { inventoryApi } from './inventory/client';
import { queryKeys } from './queries';

export const requestKeys = {
  progress: (id: number) => ['job-progress', id] as const,
  reports: (id: number) => ['job-reports', id] as const,
};

function subscribeVisibility(listener: () => void) {
  document.addEventListener('visibilitychange', listener);
  return () => document.removeEventListener('visibilitychange', listener);
}

/** Whether the page is visible (not a hidden tab, not a locked phone). */
function useDocumentVisible(): boolean {
  return useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === 'visible',
    () => true,
  );
}

/** The time, moving on every few seconds while `active`: a snapshot grows old also when no answer comes. */
function useNow(active: boolean, everyMs = 5000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [active, everyMs]);
  return now;
}

/**
 * The live progress of a request as its page shows it (`null`: nothing to show). Keeps the request, its history
 * and the lists current: they are loaded again when the answer says something of the request changed.
 */
export function useRequestProgress(
  request: Pick<Job, 'id' | 'printer' | 'status'> | undefined,
): ProgressView | null {
  const qc = useQueryClient();
  const visible = useDocumentVisible();
  // Until the request is loaded there is nothing to ask about.
  const job = request ?? { id: 0, printer: 'paper' as const, status: 'queued' as const };
  const open = job.printer === '3d' && job.status !== 'picked_up' && job.status !== 'rejected';

  const query = useQuery({
    queryKey: requestKeys.progress(job.id),
    queryFn: () => api.jobProgress(job.id),
    enabled: open,
    refetchInterval: (q) => {
      const live = q.state.data;
      const view = progressView(live, { fetchedAt: q.state.dataUpdatedAt, now: Date.now() });
      // The request says it prints, or the last answer did: either is reason enough to ask on.
      const status = job.status === 'printing' ? job.status : (live?.status ?? job.status);
      return progressPollInterval({ visible, printer: job.printer, status, phase: view?.phase ?? null });
    },
    refetchIntervalInBackground: false,
  });

  const live = open ? query.data : undefined;
  // Only a snapshot of a running print grows old, and only while the request waits or prints; the end of one stays
  // what it is.
  const now = useNow(
    live?.progress != null &&
      !isProgressEndState(live.progress.state) &&
      (live.status === 'printing' || live.status === 'queued'),
  );
  const current = progressView(live, { fetchedAt: query.dataUpdatedAt, now });
  // Between the "started" of the next plate and its first snapshot the last card stays (`keptView`).
  const last = useRef<ProgressView | null>(null);
  const view = keptView(current, last.current, live);
  useEffect(() => {
    last.current = view;
  }, [view]);

  // Something of the request changed on the server: load it again, with its history, and the lists it is in.
  const revision = live?.revision;
  const seen = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (revision === undefined) return;
    const changed = seen.current !== undefined && seen.current !== revision;
    seen.current = revision;
    if (!changed) return;
    void qc.invalidateQueries({ queryKey: queryKeys.job(job.id) });
    void qc.invalidateQueries({ queryKey: queryKeys.events(job.id) });
    void qc.invalidateQueries({ queryKey: queryKeys.jobs });
    void qc.invalidateQueries({ queryKey: requestKeys.reports(job.id) });
  }, [revision, job.id, qc]);

  // The page learned of a new status another way (a list, a change by the admin): ask for the live state at once.
  const polled = live?.status;
  useEffect(() => {
    if (open && polled !== undefined && polled !== job.status) {
      void qc.invalidateQueries({ queryKey: requestKeys.progress(job.id) });
    }
  }, [open, polled, job.status, job.id, qc]);

  return view;
}

/**
 * Admins: the answer to "was the spool empty?" of a print of request `id`, once. The request and the inventory are
 * read again, also after a refusal (somebody else answered first); the caller shows it.
 */
export function useAnswerBookingRunout(id: number) {
  const qc = useQueryClient();
  return useMutation({
    meta: { errorToast: false },
    mutationFn: ({ booking, empty }: { booking: string; empty: boolean }) =>
      inventoryApi.answerBookingRunout(booking, empty),
    onSuccess: ({ corrected_g: corrected }) => {
      if (corrected !== null) {
        void qc.invalidateQueries({ queryKey: queryKeys.inventory });
        void qc.invalidateQueries({ queryKey: queryKeys.filaments });
        tellBridgeSpoolsChanged(qc);
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: queryKeys.job(id) }),
  });
}

/** Admins: what the printer bridge reported for a request. */
export function useBridgeReports(id: number, enabled: boolean) {
  return useQuery({
    queryKey: requestKeys.reports(id),
    queryFn: () => api.bridgeReports(id),
    enabled: enabled && Number.isInteger(id) && id > 0,
  });
}
