// DOM-freie Logik für die Auftragslisten: Gruppieren, Sortieren, Filtern, Texte zum Warteschlangenplatz.

import { daysUntil, tokenizeSearch } from '../../shared/format';
import { CLOSED_STATUSES, PRINTER_LABELS, type JobStatus, type Printer } from '../../shared/jobs';
import type { Job, QueueSummary } from '../../shared/schemas';

const OPEN_ORDER: Record<JobStatus, number> = { done: 0, printing: 1, queued: 2, picked_up: 3, rejected: 3 };

const byTime = (a: string | null, b: string | null) => (a ?? '').localeCompare(b ?? '');

/** Eigene Aufträge: offene (abholbereit → im Druck → wartend nach Platz) und erledigte (neueste zuerst). */
export function groupMyJobs(jobs: Job[]): { open: Job[]; closed: Job[] } {
  const open = jobs
    .filter((j) => !CLOSED_STATUSES.includes(j.status))
    .sort(
      (a, b) =>
        OPEN_ORDER[a.status] - OPEN_ORDER[b.status] ||
        (a.queue_position ?? 0) - (b.queue_position ?? 0) ||
        a.id - b.id,
    );
  const closed = jobs
    .filter((j) => CLOSED_STATUSES.includes(j.status))
    .sort((a, b) => byTime(b.status_changed_at, a.status_changed_at) || b.id - a.id);
  return { open, closed };
}

const QUEUE_ORDER: Record<JobStatus, number> = { printing: 0, queued: 1, done: 2, picked_up: 3, rejected: 3 };

/**
 * Admin-Reihenfolge: im Druck → wartend nach Platz → abholbereit (am längsten wartend zuerst) → Archiv
 * (neueste zuerst).
 */
export function sortForQueue(jobs: Job[]): Job[] {
  return [...jobs].sort((a, b) => {
    const order = QUEUE_ORDER[a.status] - QUEUE_ORDER[b.status];
    if (order !== 0) return order;
    if (a.status === 'queued') return (a.queue_position ?? 0) - (b.queue_position ?? 0);
    if (a.status === 'printing' || a.status === 'done')
      return byTime(a.status_changed_at, b.status_changed_at);
    return byTime(b.status_changed_at, a.status_changed_at) || b.id - a.id;
  });
}

export const ADMIN_STATUS_FILTERS = ['open', 'queued', 'printing', 'done', 'closed'] as const;
export type AdminStatusFilter = (typeof ADMIN_STATUS_FILTERS)[number];

export const ADMIN_STATUS_FILTER_LABELS: Record<AdminStatusFilter, string> = {
  open: 'Offen',
  queued: 'Wartet',
  printing: 'Im Druck',
  done: 'Abholbereit',
  closed: 'Archiv',
};

export function matchesStatusFilter(status: JobStatus, filter: AdminStatusFilter): boolean {
  switch (filter) {
    case 'open':
      return !CLOSED_STATUSES.includes(status);
    case 'closed':
      return CLOSED_STATUSES.includes(status);
    default:
      return status === filter;
  }
}

function haystack(job: Job): string {
  return [
    `#${job.id}`,
    job.title,
    job.description,
    job.user_name,
    job.material,
    job.color,
    job.paper_size,
    ...job.files.map((f) => f.filename),
    ...job.links.map((l) => `${l.url} ${l.label ?? ''}`),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

export interface AdminJobQuery {
  printer: Printer | 'all';
  status: AdminStatusFilter;
  q: string;
}

export function filterAdminJobs(jobs: Job[], query: AdminJobQuery): Job[] {
  const tokens = tokenizeSearch(query.q);
  return sortForQueue(
    jobs.filter((job) => {
      if (query.printer !== 'all' && job.printer !== query.printer) return false;
      if (!matchesStatusFilter(job.status, query.status)) return false;
      if (tokens.length === 0) return true;
      const text = haystack(job);
      return tokens.every((t) => text.includes(t));
    }),
  );
}

/** Anzahl je Statusfilter (für die Chips), bezogen auf den gewählten Drucker. */
export function countByStatusFilter(
  jobs: Job[],
  printer: Printer | 'all',
): Record<AdminStatusFilter, number> {
  const counts: Record<AdminStatusFilter, number> = { open: 0, queued: 0, printing: 0, done: 0, closed: 0 };
  for (const job of jobs) {
    if (printer !== 'all' && job.printer !== printer) continue;
    for (const filter of ADMIN_STATUS_FILTERS)
      if (matchesStatusFilter(job.status, filter)) counts[filter] += 1;
  }
  return counts;
}

/** Kurzer Text zum Stand: „Platz 2 von 5“, „Wird gedruckt“ … */
export function positionText(job: Job, queues: QueueSummary | undefined): string {
  switch (job.status) {
    case 'queued': {
      const total = queues?.[job.printer].waiting;
      return job.queue_position === null
        ? 'Wartet'
        : total
          ? `Platz ${job.queue_position} von ${total}`
          : `Platz ${job.queue_position}`;
    }
    case 'printing':
      return 'Wird gerade gedruckt';
    case 'done':
      return 'Fertig – bereit zum Abholen';
    case 'picked_up':
      return 'Abgeholt';
    case 'rejected':
      return 'Abgelehnt';
  }
}

/** Ausführlicher Satz für die Detailseite (`own`: aus Sicht der Person, der der Auftrag gehört). */
export function positionSentence(job: Job, queues: QueueSummary | undefined, own = true): string {
  if (job.status !== 'queued' || job.queue_position === null) return positionText(job, queues);
  const printer = PRINTER_LABELS[job.printer];
  const printing = queues?.[job.printer].printing ?? 0;
  const ahead = job.queue_position - 1;
  const aheadText =
    ahead === 0
      ? own
        ? 'Du bist als Nächstes dran'
        : 'Als Nächstes dran'
      : `${ahead} ${ahead === 1 ? 'Auftrag ist' : 'Aufträge sind'} ${own ? 'vor dir' : 'davor'}`;
  const printingText =
    printing === 1
      ? ', einer wird gerade gedruckt'
      : printing > 1
        ? `, ${printing} werden gerade gedruckt`
        : '';
  const apiText = job.via_api ? ' Über die API eingereicht: Neue Aufträge aus der App haben Vorrang.' : '';
  return `${positionText(job, queues)} beim ${printer}. ${aheadText}${printingText}.${apiText}`;
}

export type DueTone = 'overdue' | 'soon' | 'normal';

/** Wie dringend ist der Wunschtermin? Nur für offene Aufträge. */
export function dueTone(job: Pick<Job, 'needed_by' | 'status'>, now = new Date()): DueTone | null {
  if (!job.needed_by || CLOSED_STATUSES.includes(job.status) || job.status === 'done') return null;
  const days = daysUntil(job.needed_by, now);
  if (days === null) return null;
  if (days < 0) return 'overdue';
  if (days <= 2) return 'soon';
  return 'normal';
}
