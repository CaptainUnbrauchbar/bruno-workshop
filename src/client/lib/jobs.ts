// DOM-freie Logik für die Auftragslisten: Gruppieren, Sortieren, Filtern, Texte zum Warteschlangenplatz.

import { daysUntil, tokenizeSearch } from '../../shared/format';
import {
  CLOSED_STATUSES,
  COLOR_ANY,
  MATERIAL_ANY,
  MATERIAL_UNDECIDED,
  type JobStatus,
  type Printer,
} from '../../shared/jobs';
import type { Job, QueueSummary } from '../../shared/schemas';
import type { Messages } from '../i18n';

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

/** Kurzer Text zum Stand: „Platz 2 von 5“, „Wird gerade gedruckt“ … */
export function positionText(job: Job, queues: QueueSummary | undefined, t: Messages): string {
  switch (job.status) {
    case 'queued': {
      const total = queues?.[job.printer].waiting;
      return job.queue_position === null
        ? t.api.status.queued
        : total
          ? t.jobs.placeOf(job.queue_position, total)
          : t.jobs.place(job.queue_position);
    }
    case 'printing':
      return t.jobs.printingNow;
    case 'done':
      return t.jobs.readyNow;
    case 'picked_up':
    case 'rejected':
      return t.api.status[job.status];
  }
}

/** Ausführlicher Satz für die Detailseite (`own`: aus Sicht der Person, der der Auftrag gehört). */
export function positionSentence(
  job: Job,
  queues: QueueSummary | undefined,
  t: Messages,
  own = true,
): string {
  if (job.status !== 'queued' || job.queue_position === null) return positionText(job, queues, t);
  return t.jobs.sentence({
    position: positionText(job, queues, t),
    printer: t.api.printer[job.printer],
    ahead: job.queue_position - 1,
    own,
    printing: queues?.[job.printer].printing ?? 0,
    viaApi: job.via_api,
  });
}

/** Text zum Wunschtermin: „heute“, „morgen“, „in 5 Tagen“, „seit 2 Tagen überfällig“. */
export function describeDue(value: string, t: Messages, now = new Date()): string {
  const days = daysUntil(value, now);
  return days === null ? value : t.jobs.due(days);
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

/** Material eines Auftrags zum Anzeigen: Codes („undecided“, „any“) übersetzt, sonst wie eingegeben. */
export function displayMaterial(value: string, t: Messages): string {
  const key = value.trim().toLowerCase();
  return key === MATERIAL_UNDECIDED ? t.filament.undecided : key === MATERIAL_ANY ? t.filament.any : value;
}

/** Farbe eines Auftrags zum Anzeigen: Code „any“ übersetzt. */
export function displayColor(value: string, t: Messages): string {
  return value.trim().toLowerCase() === COLOR_ANY ? t.filament.anyColor : value;
}
